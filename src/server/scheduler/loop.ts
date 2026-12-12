import { GitRefusal } from "../../core/git.js";
import { TransitionRefused } from "../../core/transitions.js";
import { append, rowToEvent, type EventRow } from "../../db/events.js";
import { reloadConfig } from "../commands/config.js";
import { approveMap, drawMap, failStaleMap, recallStaleMap } from "../commands/map.js";
import { dockCargo } from "../commands/dock.js";
import { sendDelivery } from "../commands/delivery.js";
import { parkMoonOnly, parkStaleMoon, recallStaleMoon, resendDelivery } from "../commands/park.js";
import { recordVerdict, sendCustoms } from "../commands/customs.js";
import { parkStaleSurvey, recallStaleSurvey, sendSurvey } from "../commands/survey.js";
import { sendSupplies, sendTransfer } from "../commands/transfer.js";
import { stopCovering } from "../commands/traffic.js";
import { loadMoon, moonScope } from "../dispatch.js";
import { Refusal } from "../errors.js";
import { followEvents } from "../follow.js";
import type { Galaxy } from "../galaxy.js";
import type { VoyageRunner } from "../http/runner.js";
import { effectiveRung, planWithHolds, type Hold, type PlanCtx, type PlannedAction } from "./plan.js";
import { checkLanding } from "../commands/landing.js";
import { failStaleShakedown, recallStaleShakedown, runShakedown } from "../commands/shakedown.js";
import { landingSettings } from "../../config/schema.js";
import { openProspect } from "../commands/expedition.js";
import { settleExpedition } from "../commands/expedition-return.js";
import { failStaleCourse, plotCourse, recallStaleCourse, recordCourse } from "../commands/course.js";
import { courseView } from "../commands/course-state.js";

export type Scheduler = {
  /** Ask for a pass. Calls during a pass coalesce into one further pass. */
  wake(): void;
  /** Resolves when no pass is running and none is pending. */
  settled(): Promise<void>;
  /** Stop the follower and the timer, wait for the running pass. Voyages in flight are not touched. */
  stop(): Promise<void>;
};

function messageOf(error: unknown): string {
  try {
    const message: unknown = error instanceof Error ? error.message : error;
    return typeof message === "string" ? message : String(message);
  } catch {
    return "unknown error";
  }
}

/**
 * The loop that acts on what `plan` decides: it sends deliveries, has customs inspect, docks, and parks a moon whose
 * voyage's process is gone. Woken by every new event and by a slow tick. One pass at a time; an error never stops it.
 * A ship the limiter holds for fuel is not an action and never a failure: the hold is written to the log once
 * (`limiter.held`), and the tick sends the ship when the pool is back.
 */
export function createScheduler(g: Galaxy, opts: { runner: VoyageRunner; pollMs: number; tickMs?: number }): Scheduler {
  const { runner } = opts;
  /** Moons with a delivery or customs run started here that has not settled yet. */
  const busy = new Set<string>();
  /** One failed attempt per (moon, action), with the moon's status at the time. A second failure in a row parks the moon. */
  const failed = new Map<string, { taskId: string; status: string | null; gaveUp?: true }>();
  /** One reported failure per unchanged planet database state. Kept separate from the moon retry/park policy. */
  const failedPlanets = new Map<string, string>();
  /** One reported failure per unchanged system map database state. */
  const failedSystems = new Map<string, string>();
  /** Frontier actions stop after two failures until the expedition's database state changes. */
  const failedFrontier = new Map<string, { state: string; count: number }>();
  /** Course actions stop after two failures until the course's database state changes. */
  const failedCourse = new Map<string, { state: string; count: number }>();
  let frontierState: string | undefined;
  let courseState: string | undefined;
  /** Last pull-request ask and last unchanged failure are separate from the system retry memo. */
  const landingPolled = new Map<string, number>();
  const landingNotices = new Map<string, string>();
  let stopped = false;
  let again = false;
  let current: Promise<void> | undefined;
  let lastNotice: string | undefined;

  const key = (a: PlannedAction): string => `${a.action}\n${a.taskId}`;
  const ctx = (): PlanCtx => ({ ownPid: process.pid, tracks: (id) => runner.tracks(id), busy });
  const statusOf = (taskId: string): string | null => {
    try { return loadMoon(g, taskId).status; } catch { return null; }
  };
  const planetKey = (a: PlannedAction): string => `${a.action}\n${a.planetId}`;
  const planetStateKey = (planetId: string): string => {
    const planet = g.db.get("planets.byId", { id: planetId });
    if (!planet) return "missing";
    const highestDelivered = g.db.all("planets.bySystem", { system_id: planet["system_id"] })
      .reduce((highest, row) => Math.max(highest, Number(row["delivered_event_id"]) || 0), 0);
    const newest = g.db.all("voyages.carryByPlanet", { planet_id: planetId }).at(-1);
    const newestSurvey = g.db.all("voyages.planByPlanet", { planet_id: planetId }).at(-1);
    const rejected = g.db.all("events.kindByPlanet", { kind: "survey.rejected", planet_id: planetId }).length;
    const pending = g.db.all("decisions.pendingByTarget", { target_id: planetId }).length;
    return [planet["cargo_event_id"], planet["delivered_event_id"], planet["supplied_event_id"], highestDelivered,
      newest?.["id"] ?? null, newest?.["status"] ?? null,
      newestSurvey?.["id"] ?? null, newestSurvey?.["status"] ?? null, rejected, planet["surveyed_event_id"], pending,
      planet["mission"], planet["territory"], planet["tasks_from"]].join("\n");
  };
  const systemStateKey = (systemId: string): string => {
    const newest = g.db.all("voyages.mapBySystem", { system_id: systemId }).at(-1);
    const newestShakedown = g.db.all("voyages.shakedownBySystem", { system_id: systemId }).at(-1);
    const mapEvents = g.db.all("events.mapBySystem", { system_id: systemId }).length;
    const shakedownEvents = g.db.all("events.shakedownBySystem", { system_id: systemId }).length;
    const system = g.db.get("systems.byId", { id: systemId });
    const pending = g.db.all("decisions.pendingByTarget", { target_id: systemId }).length;
    const assigned = g.db.all("planets.bySystem", { system_id: systemId })
      .filter((planet) => planet["body_status"] === "assigned").length;
    return [newest?.["id"] ?? null, newest?.["status"] ?? null, mapEvents,
      newestShakedown?.["id"] ?? null, newestShakedown?.["status"] ?? null, shakedownEvents,
      system?.["status"] ?? null, system?.["landing_event_id"] ?? null, pending, assigned,
      stopCovering(g, { systemId }) !== null].join("\n");
  };
  const frontierStateKey = (): string => {
    const expedition = g.db.get("expeditions.out");
    const expeditionId = typeof expedition?.["id"] === "string" ? expedition["id"] : null;
    const prospects = expeditionId === null ? [] : g.db.all("expeditionProspects.byExpedition", { expedition_id: expeditionId })
      .map((row) => {
        const prospectId = row["prospect_id"] as string;
        const prospect = g.db.get("prospects.byId", { id: prospectId });
        const systemId = typeof prospect?.["system_id"] === "string" ? prospect["system_id"] : null;
        const system = systemId === null ? undefined : g.db.get("systems.byId", { id: systemId });
        return [prospectId, row["put_back_event_id"] ?? null, systemId, system?.["status"] ?? null];
      });
    return JSON.stringify([expeditionId, prospects, stopCovering(g, {}) !== null]);
  };
  const courseStateKey = (): string => {
    const view = courseView(g);
    const pending = g.db.all("decisions.pendingByTarget", { target_id: "" })
      .filter((decision) => decision["target_kind"] === "galaxy")
      .map((decision) => decision["id"]);
    return JSON.stringify([view.status, view.round, view.ended, view.stale, view.debrief_due, view.unrecorded,
      pending, stopCovering(g, {}) !== null]);
  };
  /** A notice for the Bridge that is not about one moon's attempt. The same text is not repeated pass after pass. */
  const notice = (message: string): void => {
    if (message === lastNotice) return;
    lastNotice = message;
    runner.report({ taskId: "scheduler", message });
  };

  async function execute(a: PlannedAction): Promise<boolean> {
    if (a.action === "finish_course") {
      const voyage = g.db.all("voyages.courseAll").filter((row) => row["status"] === "docked").at(-1);
      recordCourse(g, String(voyage!["id"]));
      return true;
    }
    if (a.action === "fail_stale_course") { failStaleCourse(g); return true; }
    if (a.action === "recall_stale_course") { recallStaleCourse(g); return true; }
    if (a.action === "plot_course") {
      busy.add("galaxy");
      try {
        await runner.start("galaxy", ({ signal, onLaunched }) => plotCourse(g, { askedBy: a.askedBy!, signal, onLaunched }).finally(() => {
          busy.delete("galaxy");
          wake();
        }));
      } catch (error) {
        busy.delete("galaxy");
        throw error;
      }
      return true;
    }
    if (a.action === "open_prospect") { openProspect(g, { id: a.prospectId! }); return true; }
    if (a.action === "return_expedition") return settleExpedition(g) !== null;
    if (a.action === "transfer") { sendTransfer(g, { planetId: a.planetId! }); return true; }
    if (a.action === "supply") { sendSupplies(g, { planetId: a.planetId! }); return true; }
    if (a.action === "park_stale_survey") { parkStaleSurvey(g, { planetId: a.planetId! }); return true; }
    if (a.action === "recall_stale_survey") { recallStaleSurvey(g, { planetId: a.planetId! }); return true; }
    if (a.action === "fail_stale_map") { failStaleMap(g, { systemId: a.systemId! }); return true; }
    if (a.action === "recall_stale_map") { recallStaleMap(g, { systemId: a.systemId! }); return true; }
    if (a.action === "finish_map") { approveMap(g, { systemId: a.systemId! }); return true; }
    if (a.action === "fail_stale_shakedown") { failStaleShakedown(g, { systemId: a.systemId! }); return true; }
    if (a.action === "recall_stale_shakedown") { recallStaleShakedown(g, { systemId: a.systemId! }); return true; }
    if (a.action === "check_landing") {
      const systemId = a.systemId!;
      const now = g.now();
      const previous = landingPolled.get(systemId);
      if (previous !== undefined && now - previous < landingSettings(g.config).pollMs) return false;
      landingPolled.set(systemId, now);
      const result = checkLanding(g, systemId);
      landingNotices.delete(systemId);
      return result?.outcome === "landed" || result?.outcome === "closed";
    }
    if (a.action === "shakedown" || a.action === "finish_shakedown") {
      const systemId = a.systemId!;
      busy.add(systemId);
      try {
        await runner.start(systemId, ({ signal, onLaunched }) => runShakedown(g, {
          systemId, signal, onStarted: (round) => onLaunched(`${systemId}/shakedown/${round}`),
        }).finally(() => {
          busy.delete(systemId);
          wake();
        }));
      } catch (error) {
        busy.delete(systemId);
        throw error;
      }
      return true;
    }
    if (a.action === "draw_map") {
      const systemId = a.systemId!;
      busy.add(systemId);
      try {
        await runner.start(systemId, ({ signal, onLaunched }) => drawMap(g, { systemId, signal, onLaunched }).finally(() => {
          busy.delete(systemId);
          wake();
        }));
      } catch (error) {
        busy.delete(systemId);
        throw error;
      }
      return true;
    }
    if (a.action === "survey") {
      const planetId = a.planetId!;
      busy.add(planetId);
      try {
        await runner.start(planetId, ({ signal, onLaunched }) => sendSurvey(g, { planetId, signal, onLaunched }).finally(() => {
          busy.delete(planetId);
          wake();
        }));
      } catch (error) {
        busy.delete(planetId);
        throw error;
      }
      return true;
    }
    if (a.action === "dock") { dockCargo(g, { taskId: a.taskId }); return true; }
    if (a.action === "park_stale") { parkStaleMoon(g, { taskId: a.taskId, reason: "the voyage's process is gone", details: "parked by the scheduler: the voyage's process is gone" }); return true; }
    if (a.action === "recall_stale") { recallStaleMoon(g, { taskId: a.taskId }); return true; }
    if (a.action === "record_verdict") { recordVerdict(g, { taskId: a.taskId }); return true; }
    if (a.action === "resend") { resendDelivery(g, { taskId: a.taskId }); return true; }
    // No provider is passed: the command asks the limiter again and records a reroute or a refuel itself. The plan's
    // provider and model are a forecast; only its permission to refuel is handed on.
    const send: (input: { taskId: string; signal: AbortSignal; onLaunched: (voyageId: string) => void }) => Promise<unknown> =
      a.action === "send" ? (input) => sendDelivery(g, { ...input, ...(a.refuel ? { refuel: true } : {}) }) : (input) => sendCustoms(g, input);
    busy.add(a.taskId);
    try {
      // Resolves once the voyage is launched (or the command returned without one); rejects when it is refused before launch.
      // What happens to a launched voyage afterwards is the runner's business.
      await runner.start(a.taskId, ({ signal, onLaunched }) => send({ taskId: a.taskId, signal, onLaunched }).finally(() => {
        busy.delete(a.taskId);
        wake();
      }));
    } catch (error) {
      busy.delete(a.taskId);
      throw error;
    }
    return true;
  }

  /**
   * Write `limiter.held` when a ship starts waiting on fuel. The plan reports the same hold on every pass, and every
   * event wakes a pass, so it is written again only when the provider, reason or reset time changed, or a ship of the
   * same role was launched for the moon since.
   */
  function recordHold(hold: Hold): void {
    if (hold.role === "course") {
      const events = g.db.all<EventRow>("events.since", { id: 0 }).map(rowToEvent);
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i]!;
        if (e.kind === "voyage.launched" && e.payload["role"] === "course") break;
        if (e.kind !== "limiter.held" || e.payload["role"] !== "course") continue;
        if (e.payload["provider"] === hold.provider && e.payload["reason"] === hold.reason && e.payload["until"] === hold.until) return;
        break;
      }
      append(g.db, {
        kind: "limiter.held",
        payload: { role: "course", provider: hold.provider, reason: hold.reason,
          ...(hold.until !== undefined ? { until: hold.until } : {}) },
      });
      return;
    }
    if (hold.systemId) {
      const events = g.db.all<EventRow>("events.since", { id: 0 }).map(rowToEvent)
        .filter((e) => e.system_id === hold.systemId && e.planet_id == null);
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i]!;
        if (e.kind === "voyage.launched" && e.payload["role"] === hold.role) break;
        if (e.kind !== "limiter.held" || e.payload["system_id"] !== hold.systemId || e.payload["role"] !== hold.role) continue;
        if (e.payload["provider"] === hold.provider && e.payload["reason"] === hold.reason && e.payload["until"] === hold.until) return;
        break;
      }
      append(g.db, {
        kind: "limiter.held", system_id: hold.systemId,
        payload: { system_id: hold.systemId, role: hold.role, provider: hold.provider, reason: hold.reason,
          ...(hold.until !== undefined ? { until: hold.until } : {}) },
      });
      return;
    }
    if (hold.planetId) {
      const planet = g.db.get("planets.byId", { id: hold.planetId })!;
      const events = g.db.all<EventRow>("events.since", { id: 0 }).map(rowToEvent).filter((e) => e.planet_id === hold.planetId);
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i]!;
        if (e.kind === "voyage.launched" && e.payload["role"] === "plan") break;
        if (e.kind !== "limiter.held" || e.payload["planet_id"] !== hold.planetId) continue;
        if (e.payload["provider"] === hold.provider && e.payload["reason"] === hold.reason && e.payload["until"] === hold.until) return;
        break;
      }
      append(g.db, {
        kind: "limiter.held", system_id: planet["system_id"] as string, planet_id: hold.planetId,
        payload: { planet_id: hold.planetId, role: "plan", provider: hold.provider, reason: hold.reason,
          ...(hold.until !== undefined ? { until: hold.until } : {}) },
      });
      return;
    }
    const moon = loadMoon(g, hold.taskId);
    const events = g.db.all<EventRow>("events.byAssignment", { assignment_id: moon.assignment_id }).map(rowToEvent);
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if (e.kind === "voyage.launched" && e.payload["role"] === hold.role) break;
      if (e.kind !== "limiter.held" || e.payload["role"] !== hold.role) continue;
      if (e.payload["provider"] === hold.provider && e.payload["reason"] === hold.reason && e.payload["until"] === hold.until) return;
      break;
    }
    append(g.db, {
      kind: "limiter.held", ...moonScope(g, moon),
      payload: { task_id: hold.taskId, role: hold.role, provider: hold.provider, reason: hold.reason, ...(hold.until !== undefined ? { until: hold.until } : {}) },
    });
  }

  async function pass(): Promise<void> {
    const currentFrontierState = frontierStateKey();
    if (frontierState !== undefined && frontierState !== currentFrontierState) failedFrontier.clear();
    frontierState = currentFrontierState;
    const currentCourseState = courseStateKey();
    if (courseState !== undefined && courseState !== currentCourseState) failedCourse.clear();
    courseState = currentCourseState;
    const { actions, holds } = planWithHolds(g, ctx());
    for (const hold of holds) {
      if (stopped) return;
      try { recordHold(hold); }
      catch (error) { notice(`the scheduler could not record that ${hold.role === "course" ? "the course" : hold.systemId ?? hold.planetId ?? hold.taskId} is waiting on ${hold.provider} fuel: ${messageOf(error)}`); }
    }
    for (const [k, record] of failed) if (statusOf(record.taskId) !== record.status) failed.delete(k);
    for (const action of actions) {
      if (stopped) return;
      if (action.action === "plot_course" || action.action === "finish_course"
        || action.action === "fail_stale_course" || action.action === "recall_stale_course") {
        const failureKey = action.action;
        const state = courseStateKey();
        const failure = failedCourse.get(failureKey);
        if (failure?.state === state && failure.count >= 2) continue;
        if (failure && failure.state !== state) failedCourse.delete(failureKey);
        try {
          const acted = await execute(action);
          failedCourse.delete(failureKey);
          if (acted) append(g.db, {
            kind: "scheduler.acted",
            payload: { action: action.action, rung: effectiveRung(g.config.automation.level) },
          });
        } catch (error) {
          const currentState = courseStateKey();
          const currentFailure = failedCourse.get(failureKey);
          failedCourse.set(failureKey, { state: currentState,
            count: currentFailure?.state === currentState ? currentFailure.count + 1 : 1 });
          const message = action.action === "plot_course"
            ? `the scheduler could not plot a course: ${messageOf(error)}`
            : action.action === "finish_course"
              ? `the scheduler could not finish recording the course: ${messageOf(error)}`
              : `the scheduler could not end the plotting of the course: ${messageOf(error)}`;
          runner.report({ taskId: "course", message });
        }
        continue;
      }
      if (action.action === "open_prospect" || action.action === "return_expedition") {
        const id = action.action === "open_prospect" ? action.prospectId! : action.expeditionId!;
        const failureKey = `${action.action}\n${id}`;
        const state = frontierStateKey();
        const failure = failedFrontier.get(failureKey);
        if (failure?.state === state && failure.count >= 2) continue;
        if (failure && failure.state !== state) failedFrontier.delete(failureKey);
        try {
          const acted = await execute(action);
          failedFrontier.delete(failureKey);
          if (acted && action.action === "open_prospect") {
            const systemId = g.db.get("prospects.byId", { id: id })!["system_id"] as string;
            append(g.db, {
              kind: "scheduler.acted", system_id: systemId,
              payload: { action: "open_prospect", prospect_id: id, system_id: systemId, rung: effectiveRung(g.config.automation.level) },
            });
          } else if (acted) {
            append(g.db, {
              kind: "scheduler.acted",
              payload: { action: "return_expedition", expedition_id: id, rung: effectiveRung(g.config.automation.level) },
            });
          }
        } catch (error) {
          const currentState = frontierStateKey();
          const current = failedFrontier.get(failureKey);
          failedFrontier.set(failureKey, { state: currentState, count: current?.state === currentState ? current.count + 1 : 1 });
          runner.report({
            taskId: "frontier",
            message: action.action === "open_prospect"
              ? `the scheduler could not open ${id}: ${messageOf(error)}`
              : `the scheduler could not record the return of expedition ${id}: ${messageOf(error)}`,
          });
        }
        continue;
      }
      if (action.systemId) {
        const systemId = action.systemId;
        const failureKey = `${action.action}\n${systemId}`;
        const stateKey = systemStateKey(systemId);
        if (failedSystems.get(failureKey) === stateKey) continue;
        failedSystems.delete(failureKey);
        try {
          const acted = await execute(action);
          if (acted) append(g.db, {
              kind: "scheduler.acted", system_id: systemId,
              payload: { action: action.action, system_id: systemId, rung: effectiveRung(g.config.automation.level) },
            });
        } catch (error) {
          if (action.action === "check_landing") {
            const message = `the scheduler could not ask after the pull request of ${systemId}: ${messageOf(error)}`;
            if (landingNotices.get(systemId) !== message) {
              landingNotices.set(systemId, message);
              runner.report({ taskId: systemId, message });
            }
            continue;
          }
          let stillPlanned: boolean;
          try { stillPlanned = planWithHolds(g, ctx()).actions.some((a) => a.action === action.action && a.systemId === systemId); }
          catch { stillPlanned = false; }
          if (!stillPlanned) continue;
          failedSystems.set(failureKey, systemStateKey(systemId));
          const message = action.action === "shakedown"
            ? `the scheduler could not run the shakedown of ${systemId}: ${messageOf(error)}`
            : action.action === "finish_shakedown"
              ? `the scheduler could not finish the shakedown of ${systemId}: ${messageOf(error)}`
              : action.action === "fail_stale_shakedown" || action.action === "recall_stale_shakedown"
                ? `the scheduler could not end the shakedown of ${systemId}: ${messageOf(error)}`
                : action.action === "draw_map"
            ? `the scheduler could not draw the map of ${systemId}: ${messageOf(error)}`
            : action.action === "finish_map"
              ? `the scheduler could not finish assigning the map of ${systemId}: ${messageOf(error)}`
              : `the scheduler could not end the drawing of the map of ${systemId}: ${messageOf(error)}`;
          runner.report({ taskId: systemId, message });
        }
        continue;
      }
      if (action.action === "transfer" || action.action === "supply" || action.action === "survey"
        || action.action === "park_stale_survey" || action.action === "recall_stale_survey") {
        const planetId = action.planetId!;
        const failureKey = planetKey(action), stateKey = planetStateKey(planetId);
        if (failedPlanets.get(failureKey) === stateKey) continue;
        failedPlanets.delete(failureKey);
        try {
          const planet = g.db.get("planets.byId", { id: planetId })!;
          append(g.db, {
            kind: "scheduler.acted", system_id: planet["system_id"] as string, planet_id: planetId,
            payload: { action: action.action, planet_id: planetId, rung: effectiveRung(g.config.automation.level) },
          });
          await execute(action);
        } catch (error) {
          let stillPlanned: boolean;
          try { stillPlanned = planWithHolds(g, ctx()).actions.some((a) => a.action === action.action && a.planetId === planetId); }
          catch { stillPlanned = false; }
          if (!stillPlanned) continue;
          failedPlanets.set(failureKey, planetStateKey(planetId));
          const message = action.action === "transfer"
            ? `the scheduler could not send the transfer for ${planetId}: ${messageOf(error)}`
            : action.action === "supply" ? `the scheduler could not send supplies to ${planetId}: ${messageOf(error)}`
            : action.action === "survey" ? `the scheduler could not send the survey for ${planetId}: ${messageOf(error)}`
            : action.action === "park_stale_survey" ? `the scheduler could not set the survey ship of ${planetId} adrift: ${messageOf(error)}`
            : `the scheduler could not recall the survey ship of ${planetId}: ${messageOf(error)}`;
          runner.report({ taskId: planetId, message });
        }
        continue;
      }
      if (failed.get(key(action))?.gaveUp) continue;
      try {
        append(g.db, {
          kind: "scheduler.acted", ...moonScope(g, loadMoon(g, action.taskId)),
          payload: { action: action.action, task_id: action.taskId, rung: effectiveRung(g.config.automation.level) },
        });
        await execute(action);
        failed.delete(key(action));
      } catch (error) {
        // If the plan no longer asks for this, the moon's state or the capacity moved under us (a human click, another
        // voyage taking the ship): a race, not a failure.
        let stillPlanned: boolean;
        // A ship the limiter now holds is in the plan's holds, not its actions: also not a failure.
        try { stillPlanned = planWithHolds(g, ctx()).actions.some((a) => a.taskId === action.taskId && a.action === action.action); }
        catch { stillPlanned = false; }
        if (!stillPlanned) continue;
        if (!failed.has(key(action))) {
          failed.set(key(action), { taskId: action.taskId, status: statusOf(action.taskId) });
          continue;
        }
        failed.delete(key(action));
        const refused = error instanceof Refusal || error instanceof TransitionRefused || error instanceof GitRefusal;
        try {
          parkMoonOnly(g, { taskId: action.taskId, reason: refused ? "scheduler_refused" : "scheduler_error", details: messageOf(error) });
        } catch (parkError) {
          // Every attempt writes an event, and every event wakes the loop: leave this moon alone until its status changes.
          failed.set(key(action), { taskId: action.taskId, status: statusOf(action.taskId), gaveUp: true });
          runner.report({ taskId: action.taskId, message: `the scheduler could not ${action.action === "park_stale" ? "park" : action.action === "recall_stale" ? "recall the ship" :action.action === "send" ? "send the delivery" : action.action === "record_verdict" ? "record the verdict" : action.action === "resend" ? "send the delivery again" : action.action} and could not park the moon: ${messageOf(parkError)} (after: ${messageOf(error)})` });
        }
      }
    }
  }

  async function run(): Promise<void> {
    try {
      do {
        again = false;
        try { await pass(); lastNotice = undefined; }
        catch (error) { notice(`a scheduler pass failed: ${messageOf(error)}`); }
      } while (again && !stopped);
    } finally {
      // Cleared in the same turn as the loop's last check, so a wake() can never land between the two and be lost.
      current = undefined;
    }
  }

  function wake(): void {
    if (stopped) return;
    if (current) { again = true; return; }
    current = run();
  }

  const onEvents = (rows: EventRow[]): void => {
    if (rows.some((row) => row.kind === "config.changed" && row.payload["pid"] !== process.pid)) {
      const reloaded = reloadConfig(g);
      if (!reloaded.ok) runner.report({ taskId: "config", message: `.nexus/config.json was changed by another process and could not be reloaded: ${reloaded.error}` });
    }
    // An agent's own output changes nothing the plan looks at.
    if (rows.some((row) => row.kind !== "voyage.event")) wake();
  };

  const follower = followEvents(g.db, { since: g.db.get<{ id: number }>("events.maxId")?.id ?? 0, pollMs: opts.pollMs, onEvents });
  const timer = setInterval(wake, opts.tickMs ?? 5000);
  timer.unref();

  return {
    wake,
    async settled() { while (current) await current; },
    async stop() {
      stopped = true;
      follower.stop();
      clearInterval(timer);
      while (current) await current;
    },
  };
}
