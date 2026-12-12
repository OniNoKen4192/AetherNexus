import { rowToEvent } from "../../db/events.js";
import type { Role } from "../../providers/adapter.js";
import { dependencyState } from "../commands/deps.js";
import { mapView } from "../commands/map-state.js";
import { planetActions, planetState, type PlanetAction } from "../commands/planets.js";
import { availableActions } from "../commands/query.js";
import { parseReconciles } from "../commands/reconcile.js";
import { stopCovering } from "../commands/traffic.js";
import { loadMoon } from "../dispatch.js";
import type { Galaxy } from "../galaxy.js";
import { chooseProvider, type Capacity } from "../limiter/limiter.js";
import { pidAlive } from "../lock.js";
import { mayResend } from "../commands/park.js";
import { shakedownReturned } from "../commands/shakedown.js";
import { shakedownView } from "../commands/shakedown-state.js";
import { suiteBusy } from "../suite.js";
import { nextToOpen } from "../commands/expedition.js";
import { expeditionDue, putBackSystem } from "../commands/frontier-state.js";
import { courseHistory, courseView } from "../commands/course-state.js";
import { courseRefusal } from "../commands/course.js";

export type Rung = "manual" | "verdicts" | "roundabout" | "highways";

/** highways is itself; autopilot behaves as highways until its slice lands. Anything unrecognised is manual. */
export function effectiveRung(level: string): Rung {
  if (level === "verdicts") return "verdicts";
  if (level === "roundabout") return "roundabout";
  if (level === "highways" || level === "autopilot") return "highways";
  return "manual";
}

/** True when `rung` is `floor` or higher, in the order manual < verdicts < roundabout < highways. */
export function atLeast(rung: Rung, floor: Rung): boolean {
  const order: Rung[] = ["manual", "verdicts", "roundabout", "highways"];
  return order.indexOf(rung) >= order.indexOf(floor);
}

export type PlannedAction = {
  action: "dock" | "park_stale" | "recall_stale" | "record_verdict" | "inspect" | "send" | "resend" | "transfer" | "supply"
    | "survey" | "park_stale_survey" | "recall_stale_survey"
    | "draw_map" | "finish_map" | "fail_stale_map" | "recall_stale_map"
    | "shakedown" | "finish_shakedown" | "fail_stale_shakedown" | "recall_stale_shakedown"
    | "check_landing" | "open_prospect" | "return_expedition"
    | "plot_course" | "finish_course" | "fail_stale_course" | "recall_stale_course";
  taskId: string;
  /** true when this would be the first delivery sent to the moon under its current assignment */
  first: boolean;
  /** Present only when the limiter sent the ship somewhere other than a plain flight: a reroute or a refuel. */
  provider?: string;
  /** Present only on a refuel: the cheaper model the delivery flies. */
  model?: string;
  /** Present (true) only on a refuel. */
  refuel?: true;
  /** Present only for a planet action: the planet the ship flies for. */
  planetId?: string;
  /** Present only for a system action. */
  systemId?: string;
  /** Present only on open_prospect. */
  prospectId?: string;
  /** Present only on return_expedition. */
  expeditionId?: string;
  /** Present only on plot_course. */
  askedBy?: "owner" | "return";
};

export type Hold = { taskId: string; role: Role; provider: string; reason: "dry" | "low"; until?: string; planetId?: string;
  /** Present only for a system action waiting on fuel (role "map" or "shakedown", taskId ""). */
  systemId?: string };

export type PlanCtx = {
  ownPid: number;
  tracks?: (voyageId: string) => boolean;
  /** task ids that already have a scheduler action running; never planned */
  busy?: ReadonlySet<string>;
  /** plan as if at this rung; default effectiveRung(g.config.automation.level) */
  rung?: Rung;
};

type Candidate = PlannedAction & { assignmentId: number; tier: string | null };

const group = (candidate: Candidate): number => {
  if (candidate.action === "dock") return 0;
  if (candidate.action === "park_stale" || candidate.action === "recall_stale" || candidate.action === "resend") return 1;
  if (candidate.action === "record_verdict" || candidate.action === "inspect") return 2;
  return candidate.first ? 4 : 3;
};

export function planWithHolds(g: Galaxy, ctx: PlanCtx): { actions: PlannedAction[]; holds: Hold[] } {
  const rung = ctx.rung ?? effectiveRung(g.config.automation.level);
  if (rung === "manual") return { actions: [], holds: [] };

  const planetPlanned: PlannedAction[] = [];
  const systemCleanupPlanned: PlannedAction[] = [];
  const staleMapPlanned: PlannedAction[] = [];
  const finishMapPlanned: PlannedAction[] = [];
  const mapCandidates: { systemId: string; needsFlight: boolean }[] = [];
  const staleSurveyPlanned: PlannedAction[] = [];
  const surveyCandidates: { planetId: string; needsFlight: boolean }[] = [];
  const candidates: Candidate[] = [];
  const shakedownCandidates: { action: "shakedown" | "finish_shakedown"; systemId: string }[] = [];
  let liveShakedown = false;
  for (const system of g.db.all("systems.all")) {
    const systemId = String(system["id"]);
    if (system["status"] === "landed") {
      continue;   // also a landing whose move was cut short: the owner's next `system land` finishes it, never the scheduler
    }
    const systemPlanets = g.db.all("planets.bySystem", { system_id: systemId });
    const assignedPlanets = systemPlanets.filter((planet) => planet["body_status"] === "assigned");
    const awaitingMerge = system["status"] === "open" && system["landing_event_id"] !== null;
    const systemStop = stopCovering(g, { systemId });
    // Its prospect was put back: what has begun there is finished, and nothing new is started (no flight, no carry).
    const putBack = putBackSystem(g, systemId);
    const pendingSystem = g.db.all("decisions.pendingByTarget", { target_id: systemId });
    const shake = assignedPlanets.length > 0 ? shakedownView(g, systemId) : null;
    const openShake = shake !== null && (shake.status === "taking_in" || shake.status === "suite" || shake.status === "reading");
    const liveOwner = openShake && shake.owner_pid !== null && pidAlive(shake.owner_pid, shake.started_ts);
    if (liveOwner) liveShakedown = true;

    if (awaitingMerge) {
      if (atLeast(rung, "verdicts")) systemCleanupPlanned.push({ action: "check_landing", taskId: "", first: false, systemId });
    } else if (atLeast(rung, "verdicts") && openShake && shake.owner_pid !== null && !liveOwner) {
      if (shakedownReturned(g, systemId)) {
        if (!pendingSystem.some((decision) => decision["kind"] === "main_tree_changed")) {
          systemCleanupPlanned.push({ action: "finish_shakedown", taskId: "", first: false, systemId });
        }
      } else if (systemStop) {
        systemCleanupPlanned.push({ action: "recall_stale_shakedown", taskId: "", first: false, systemId });
      } else if (shake.status === "reading" && shake.voyage_id !== null) {
        systemCleanupPlanned.push({ action: "fail_stale_shakedown", taskId: "", first: false, systemId });
      } else {
        shakedownCandidates.push({ action: "finish_shakedown", systemId });
      }
    } else if (rung === "highways" && system["status"] === "open" && shake !== null
      // a request to land is the system's normal waiting state, not a reason to leave it to the owner
      && !ctx.busy?.has(systemId) && shake.refusal === null && pendingSystem.every((decision) => decision["kind"] === "land") && !systemStop && !putBack
      && (shake.status === "ready" || shake.status === "rejected" || shake.status === "failed"
        || ((shake.status === "passed" || shake.status === "problems" || shake.status === "suite_failed") && shake.stale))) {
      shakedownCandidates.push({ action: "shakedown", systemId });
    }
    const view = mapView(g, systemId);
    if (atLeast(rung, "verdicts") && view.status === "drawing" && view.stale) {
      staleMapPlanned.push({ action: systemStop ? "recall_stale_map" : "fail_stale_map", taskId: "", first: false, systemId });
    } else if (atLeast(rung, "verdicts") && view.status === "approved" && view.assigned < view.streams.length) {
      finishMapPlanned.push({ action: "finish_map", taskId: "", first: false, systemId });
    } else if (atLeast(rung, "highways") && !ctx.busy?.has(systemId) && view.map_from === "orchestrator"
      && !systemPlanets.some((planet) => planet["body_status"] === "assigned")
      && String(system["brief"] ?? "").trim().length > 0
      && pendingSystem.length === 0
      && !view.discarded && !systemStop && !putBack) {
      if (view.unrecorded && view.status !== "drawing") mapCandidates.push({ systemId, needsFlight: false });
      else if (view.status === "none" || (view.status === "rejected" && view.rejectionsInARow === 1)) mapCandidates.push({ systemId, needsFlight: true });
    }
    for (const planet of systemPlanets) {
      const planetId = typeof planet["id"] === "string" ? planet["id"] : undefined;
      if (planetId && planet["body_status"] !== "barren" && typeof planet["stream_id"] === "string") {
        const state = planetState(g, planetId);
        const stopped = stopCovering(g, { systemId, planetId });
        if (stopped) {
          if (state.survey.status === "in_flight" && state.survey.stale) {
            staleSurveyPlanned.push({ action: "recall_stale_survey", taskId: "", first: false, planetId });
          }
        } else {
          if (state.survey.status === "in_flight" && state.survey.stale) {
            staleSurveyPlanned.push({ action: "park_stale_survey", taskId: "", first: false, planetId });
          }
          if (!awaitingMerge && !putBack && atLeast(rung, "roundabout") && !ctx.busy?.has(planetId)) {
            const actions = planetActions(g, planetId);
            if (actions.includes("survey") && g.db.all("decisions.pendingByTarget", { target_id: planetId }).length === 0) {
              if (state.survey.unrecorded) surveyCandidates.push({ planetId, needsFlight: false });
              else if (state.tasksFrom === "survey") surveyCandidates.push({ planetId, needsFlight: true });
            }
          }
        }
        if (!stopped && !state.adrift) {
          const voyages = g.db.all("voyages.carryByPlanet", { planet_id: planetId });
          const newest = voyages.at(-1);
          let actions: PlanetAction[];
          if (newest && (newest["status"] === "launched" || newest["status"] === "working")) {
            const launched = g.db.all("events.byVoyage", { voyage_id: newest["id"] }).map(rowToEvent).find((e) => e.kind === "voyage.launched");
            const owner = Number(launched?.payload["owner_pid"]);
            actions = owner !== ctx.ownPid && pidAlive(owner, launched?.ts) ? [] : newest["direction"] === "hq" ? ["transfer"] : newest["direction"] === "planet" ? ["supply"] : [];
          } else actions = putBack ? [] : planetActions(g, planetId);
          for (const action of actions) if ((action === "transfer" && !awaitingMerge) || action === "supply") planetPlanned.push({ action, taskId: "", first: false, planetId });
        }
      }
      for (const row of g.db.all("moons.byPlanet", { planet_id: planet["id"] })) {
        if (typeof row["task_id"] !== "string" || ctx.busy?.has(row["task_id"])) continue;
        if (stopCovering(g, { systemId, ...(planetId ? { planetId } : {}), ...(typeof row["id"] === "string" ? { moonId: row["id"] } : {}) })) {
          // Nothing is planned at a stopped place, with one exception: a ship whose process died there is recalled like
          // every other ship under the stop, so it does not keep a flight slot from the rest of the galaxy until the lift.
          const stopped = loadMoon(g, row["task_id"]);
          if ((stopped.status === "implementing" || stopped.status === "reviewing")
            && availableActions(g, row["task_id"], { ownPid: ctx.ownPid, ...(ctx.tracks ? { tracks: ctx.tracks } : {}) }).includes("park_stale")) {
            candidates.push({ action: "recall_stale", taskId: row["task_id"], first: false, assignmentId: stopped.assignment_id, tier: stopped.tier });
          }
          continue;
        }
        const taskId = row["task_id"];
        const moon = loadMoon(g, taskId);
        const actions = availableActions(g, taskId, { ownPid: ctx.ownPid, ...(ctx.tracks ? { tracks: ctx.tracks } : {}) });
        let action: PlannedAction["action"] | undefined;
        let first = false;

        if (actions.includes("dock") && moon.status === "reviewing") action = "dock";
        else if (actions.includes("park_stale") && (moon.status === "implementing" || moon.status === "reviewing")) action = "park_stale";
        // Customs came back and its verdict was never recorded: finishing that record flies nothing and asks no limiter.
        else if (actions.includes("record_verdict") && moon.status === "reviewing") action = "record_verdict";
        else if (actions.includes("inspect") && moon.status === "audited") action = "inspect";
        // A backend failure says nothing about the task: one second try before a person is asked.
        else if (actions.includes("reply") && !actions.includes("send") && mayResend(g, moon)) action = "resend";
        else if (actions.includes("send")) {
          if (moon.status === "awaiting_pickup") action = "send";
          else {
            const dependencies = dependencyState(g, taskId);
            const reconciliation = parseReconciles((moon as { reconciles?: string | null }).reconciles) !== null;
            first = !dependencies.visited;
            if (moon.status === "audited") action = "send";
            else if (moon.status === "adrift" || moon.status === "quarantined") {
              if (dependencies.visited || (atLeast(rung, "roundabout") && dependencies.waitingOn.length === 0 && (reconciliation || (dependencies.waitingOnPlanets.length === 0 && !dependencies.suppliesDue)))) action = "send";
            } else if (moon.status === "emitted" || moon.status === "gated") {
              // A visited moon left gated (the launch after its gate never happened) is a later visit, like a replied park.
              if (dependencies.visited || (atLeast(rung, "roundabout") && dependencies.waitingOn.length === 0 && (reconciliation || (dependencies.waitingOnPlanets.length === 0 && !dependencies.suppliesDue)))) action = "send";
            }
          }
        }

        if (awaitingMerge && (action === "send" || action === "resend")) action = undefined;
        if (putBack && (action === "send" || action === "resend" || action === "inspect")) action = undefined;
        if (action) candidates.push({ action, taskId, first: action === "send" && first, assignmentId: moon.assignment_id, tier: moon.tier });
      }
    }
  }

  candidates.sort((a, b) => group(a) - group(b) || a.assignmentId - b.assignmentId);

  const inFlight = g.db.all<{ provider: string }>("voyages.inFlight");
  const providerUse = new Map<string, number>();
  for (const voyage of inFlight) providerUse.set(voyage.provider, (providerUse.get(voyage.provider) ?? 0) + 1);
  const capacity: Capacity = {
    free: g.config.scheduler.max_concurrent_ships - inFlight.length,
    providerUse,
  };
  const dueExpedition = atLeast(rung, "verdicts") ? expeditionDue(g) : null;
  const actions: PlannedAction[] = [
    ...(dueExpedition ? [{ action: "return_expedition" as const, taskId: "", first: false, expeditionId: dueExpedition }] : []),
    ...planetPlanned,
  ];
  const holds: Hold[] = [];

  const course = courseView(g);
  const pendingGalaxy = g.db.all("decisions.pendingByTarget", { target_id: "" })
    .filter((decision) => decision["target_kind"] === "galaxy");
  const allTrafficStopped = stopCovering(g, {}) !== null;
  let courseAction: PlannedAction | undefined;
  if (atLeast(rung, "verdicts") && course.unrecorded
    && !pendingGalaxy.some((decision) => decision["kind"] === "main_tree_changed")) {
    courseAction = { action: "finish_course", taskId: "", first: false };
  } else if (atLeast(rung, "verdicts") && course.status === "plotting" && course.dead) {
    courseAction = { action: allTrafficStopped ? "recall_stale_course" : "fail_stale_course", taskId: "", first: false };
  } else if (rung === "highways" && !ctx.busy?.has("galaxy") && courseRefusal(g) === null) {
    const noDecision = pendingGalaxy.length === 0;
    const staleWaiting = course.status === "ready" && course.stale !== null && course.debrief_due !== null
      && pendingGalaxy.every((decision) => decision["kind"] === "set_course");
    let unansweredReturn = false;
    if (course.debrief_due !== null && (course.status === "none" || course.status === "set" || course.status === "discarded")
      && course.ended === null && noDecision) {
      const log = g.db.all("events.courseLog").map(rowToEvent);
      const returned = log.filter((event) => event.kind === "expedition.returned" && event.payload["id"] === course.debrief_due).at(-1);
      unansweredReturn = returned !== undefined && !log.some((event) => event.id > returned.id
        && (event.kind === "course.requested" || (event.kind === "course.set_aside" && event.payload["outcome"] === "discarded")));
    }
    const firstRejection = course.status === "rejected" && noDecision;
    const ended = course.ended !== null && noDecision;
    if (staleWaiting || unansweredReturn || firstRejection || ended) {
      const askedBy = staleWaiting || unansweredReturn ? "return" : courseHistory(g).askedBy ?? "return";
      const choice = chooseProvider(g, { role: "course", tier: null, mayRefuel: false, capacity });
      if (choice.kind === "held") {
        holds.push({ taskId: "", role: "course", provider: choice.provider, reason: choice.reason,
          ...(choice.until !== undefined ? { until: choice.until } : {}) });
      } else if (choice.kind === "fly") {
        courseAction = { action: "plot_course", taskId: "", first: false, askedBy };
      }
    }
  }
  if (courseAction) actions.push(courseAction);

  const prospectId = rung === "highways" ? nextToOpen(g) : null;
  if (prospectId) actions.push({ action: "open_prospect", taskId: "", first: false, prospectId });
  actions.push(...systemCleanupPlanned, ...staleMapPlanned, ...finishMapPlanned);
  for (const candidate of mapCandidates) {
    if (!candidate.needsFlight) {
      actions.push({ action: "draw_map", taskId: "", first: false, systemId: candidate.systemId });
      continue;
    }
    const choice = chooseProvider(g, { role: "map", tier: null, mayRefuel: false, capacity });
    if (choice.kind === "held") {
      holds.push({ taskId: "", role: "map", systemId: candidate.systemId, provider: choice.provider, reason: choice.reason,
        ...(choice.until !== undefined ? { until: choice.until } : {}) });
    } else if (choice.kind === "fly") actions.push({ action: "draw_map", taskId: "", first: false, systemId: candidate.systemId });
  }

  actions.push(...staleSurveyPlanned);
  for (const candidate of surveyCandidates) {
    if (!candidate.needsFlight) {
      actions.push({ action: "survey", taskId: "", first: false, planetId: candidate.planetId });
      continue;
    }
    const choice = chooseProvider(g, { role: "plan", tier: null, mayRefuel: false, capacity });
    if (choice.kind === "held") {
      holds.push({ taskId: "", role: "plan", planetId: candidate.planetId, provider: choice.provider, reason: choice.reason,
        ...(choice.until !== undefined ? { until: choice.until } : {}) });
    } else if (choice.kind === "fly") {
      actions.push({ action: "survey", taskId: "", first: false, planetId: candidate.planetId });
    }
  }

  for (const candidate of candidates) {
    if (candidate.action !== "send" && candidate.action !== "inspect") {
      actions.push({ action: candidate.action, taskId: candidate.taskId, first: candidate.first });
      continue;
    }
    const role: Role = candidate.action === "send" ? "implement" : "review";
    const choice = chooseProvider(g, { role, tier: candidate.tier, mayRefuel: true, capacity });
    if (choice.kind === "held") {
      holds.push({ taskId: candidate.taskId, role, provider: choice.provider, reason: choice.reason,
        ...(choice.until !== undefined ? { until: choice.until } : {}) });
      continue;
    }
    if (choice.kind !== "fly") continue;

    const planned: PlannedAction = { action: candidate.action, taskId: candidate.taskId, first: candidate.first };
    if (choice.refuelFor) {
      planned.provider = choice.provider;
      planned.model = choice.model!;
      planned.refuel = true;
    } else if (choice.reroutedFrom) planned.provider = choice.provider;
    actions.push(planned);
  }

  if (!liveShakedown && suiteBusy(g) === null && shakedownCandidates.length > 0) {
    const candidate = shakedownCandidates[0]!;
    const choice = chooseProvider(g, { role: "shakedown", tier: null, mayRefuel: false, capacity });
    if (choice.kind === "held") {
      holds.push({ taskId: "", role: "shakedown", systemId: candidate.systemId, provider: choice.provider, reason: choice.reason,
        ...(choice.until !== undefined ? { until: choice.until } : {}) });
    } else if (choice.kind === "fly") {
      actions.push({ action: candidate.action, taskId: "", first: false, systemId: candidate.systemId });
    }
  }

  return { actions, holds };
}

export function plan(g: Galaxy, ctx: PlanCtx): PlannedAction[] {
  return planWithHolds(g, ctx).actions;
}
