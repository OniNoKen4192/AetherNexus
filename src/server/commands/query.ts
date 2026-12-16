import fs from "node:fs";
import path from "node:path";
import { rowToEvent, type EventRow } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import { parseSpec } from "../../validate/spec.js";
import { loadMoon } from "../dispatch.js";
import type { Galaxy } from "../galaxy.js";
import { Refusal } from "../errors.js";
import { pidAlive } from "../lock.js";
import { pendingTreeDecision } from "./decision.js";
import { dependencyState } from "./deps.js";
import { repliedSincePark } from "./delivery.js";
import { shipRecalled } from "./park.js";
import { unrecordedReturn } from "./customs.js";
import { showSystem, type HqView, type MapAction, type PlanetView } from "./system.js";
import type { SystemAction } from "./system.js";
import type { LandingView, ShakedownView } from "./shakedown-state.js";
import type { MapView } from "./map-state.js";
import { chooseProvider, fuelHold } from "../limiter/limiter.js";
import { poolReadings, poolState } from "../limiter/pool.js";
import { PLAIN_FORMATION } from "../../core/catalogue/builtin.js";
import type { ShipFormation } from "../../core/catalogue/types.js";
import type { CargoLore } from "../../core/cargo-lore.js";
import { systemCargo, type PlanetCargo } from "../cargo-lore.js";
import { standingStops, stopCovering, trafficActions, type StopView, type TrafficAction } from "./traffic.js";
import { landingSettings } from "../../config/schema.js";
import { effectiveRung } from "../scheduler/plan.js";
import { openRefusal } from "./expedition.js";
import { expeditionView, frontierView, type ExpeditionView, type ProspectState, type ProspectView, type SectorView } from "./frontier-state.js";
import { courseRefusal } from "./course.js";
import { courseLine, courseView, pendingGalaxyTree, type CourseView } from "./course-state.js";

export type Owner = "server" | "other" | "stale";
export type SpecEntry = { path: string; taskId: string | null; touch: string[]; error: string | null };
export type Failure = { ts: string; taskId: string; voyageId: string | null; message: string };
export type Action = "send" | "inspect" | "record_verdict" | "dock" | "reply" | "cancel_delivery" | "park_stale" | "cancel" | "answer";
export type PoolView = {
  provider: string; kind: string; state: "dry" | "free" | "low" | "ok" | "unknown";
  remaining?: number; resets_at?: string; until?: string; reading_ts?: string;
  reserve_floor: number;
  refuel?: { provider: string; models: Record<string, string> };
  windows: { window: string; used: number; resets_at?: string; model_family?: string; ts: string }[];
};
export type FuelWait = { provider: string; reason: string; until?: string };
export type RefuelOffer = { provider: string; model: string };
/** What the owner may do with one prospect now. */
export type ProspectAction = "open" | "put_back" | "drop";
export type FrontierAction = "set_out";
export type CourseAction = "plot_course" | "replot_course" | "set_course" | "discard_course";
export type FrontierSnapshot = { sectors: SectorView[]; frontier: (ProspectView & { actions: ProspectAction[] })[]; elsewhere: (ProspectView & { actions: ProspectAction[] })[] };
export type ExpeditionSnapshot = Omit<ExpeditionView, "prospects"> & { prospects: (ExpeditionView["prospects"][number] & { actions: ProspectAction[] })[] };
type FuelFields = { waiting_on_fuel: FuelWait | null; can_refuel: RefuelOffer | null };
/** A ship as every read shows it: the row, with `formation` parsed. */
export type ShipView = Row & { formation: ShipFormation };
/** What a voyage row says about its ship. */
export type VoyageShip = { name: string; faction: string; weight: string; formation_name: string };
export type VoyageView = Row & {
  owner: Owner | null; refuel_for: string | null; cargo: { id: string; label: string } | null;
  ship: VoyageShip | null; direction: "hq" | "planet" | null; cargo_lore?: CargoLore[];
};
export type Snapshot = {
  cursor: number; repo: string; rung: string;
  /** First deliveries that would be sent right now if the rung were roundabout; 0 when the caller did not supply it. */
  ready_to_send: number;
  stops: StopView[]; traffic_actions: TrafficAction[];
  limits: { max_concurrent_ships: number; per_provider_max: Record<string, number>; in_flight: number };
  planning: { max_streams: number; max_prospects: number };
  landing: { via: "merge" | "pull_request"; branch: string; remote: string };
  roles: { implement: string[]; review: string[]; plan: string[]; map: string[]; shakedown: string[]; course: string[] };
  systems: (Row & { hq: HqView; planets: (PlanetView & { cargo_lore?: PlanetCargo })[]; map: MapView; map_actions: MapAction[]; shakedown: ShakedownView; landing: LandingView; system_actions: SystemAction[]; hq_line: string; waiting_on_fuel: FuelWait | null })[];
  pools: PoolView[];
  /** The catalogue's weights, lightest first: the order the page lists ships in. */
  weights: string[];
  voyages: VoyageView[];
  fleet: ShipView[]; decisions: Row[]; specs: SpecEntry[]; failures: Failure[];
  /** Sectors and prospects, each prospect with what may be done with it. */
  frontier: FrontierSnapshot;
  /** The expedition that is out, else the last one that returned, else null. */
  expedition: ExpeditionSnapshot | null;
  frontier_actions: FrontierAction[];
  course: CourseView;
  course_actions: CourseAction[];
  course_line: string;
};
export type MoonDetail = {
  moon: Row & FuelFields; spec: string | null;
  stopped: StopView | null; traffic_actions: TrafficAction[];
  voyages: VoyageView[];
  verdicts: Row[]; events: EventRow[]; decisions: Row[]; actions: Action[];
};

type OwnerCtx = { ownPid: number; tracks?: (voyageId: string) => boolean; assignmentEvents?: EventRow[] };

function ownerFromLaunch(voyage: Row, launched: EventRow | undefined, ctx: OwnerCtx): Owner | null {
  if (voyage["status"] !== "launched" && voyage["status"] !== "working") return null;
  const ownerPid = launched?.payload["owner_pid"];
  if (ownerPid === ctx.ownPid) return ctx.tracks && !ctx.tracks(String(voyage["id"])) ? "stale" : "server";
  return typeof ownerPid === "number" && pidAlive(ownerPid, launched?.ts) ? "other" : "stale";
}

function voyageOwner(g: Galaxy, voyage: Row, ctx: OwnerCtx): Owner | null {
  const launched = (ctx.assignmentEvents ?? g.db.all("events.byAssignment", { assignment_id: voyage["assignment_id"] }).map(rowToEvent))
    .find((e) => e.kind === "voyage.launched" && e.voyage_id === voyage["id"]);
  return ownerFromLaunch(voyage, launched, ctx);
}

function formation(value: unknown): ShipFormation {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (parsed !== null && typeof parsed === "object" && typeof parsed.name === "string" && Array.isArray(parsed.vessels)) return parsed as ShipFormation;
  } catch { /* Bad stored JSON falls back to the plain formation. */ }
  return { ...PLAIN_FORMATION, vessels: PLAIN_FORMATION.vessels.map((vessel) => ({ ...vessel })) };
}

function shipViews(rows: Row[]): ShipView[] {
  return rows.map((ship) => ({ ...ship, formation: formation(ship["formation"]) }));
}

function cargo(value: unknown): { id: string; label: string } | null {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed !== null && typeof parsed === "object" && typeof parsed.id === "string" && typeof parsed.label === "string"
      ? { id: parsed.id, label: parsed.label }
      : null;
  } catch { return null; }
}

function voyageRows(voyages: Row[], assignmentEvents: EventRow[], ctx: OwnerCtx, ships: Map<string, ShipView>, planetCargo?: PlanetCargo): VoyageView[] {
  return voyages.map((voyage) => {
    const launched = assignmentEvents.find((event) => event.kind === "voyage.launched" && event.voyage_id === voyage["id"]);
    const refuelFor = launched?.payload["refuel_for"];
    const found = ships.get(String(voyage["ship_id"]));
    const ship = found === undefined ? null : { name: String(found["name"]), faction: String(found["faction"]), weight: String(found["weight"]), formation_name: found.formation.name };
    const direction = voyage["role"] === "carry" && (voyage["direction"] === "hq" || voyage["direction"] === "planet") ? voyage["direction"] : null;
    const lore = direction === "planet" ? planetCargo?.incoming : direction === "hq" && planetCargo?.outgoing ? [planetCargo.outgoing] : undefined;
    return {
      ...voyage, owner: ownerFromLaunch(voyage, launched, ctx), refuel_for: typeof refuelFor === "string" ? refuelFor : null,
      cargo: cargo(voyage["cargo"]), ship, direction, ...(lore?.length ? { cargo_lore: lore } : {}),
    };
  });
}

function fuelFields(g: Galaxy, taskId: string, ctx: OwnerCtx): FuelFields {
  const actions = availableActions(g, taskId, ctx);
  const action = actions.includes("send") ? "send" : actions.includes("inspect") ? "inspect" : null;
  if (action === null) return { waiting_on_fuel: null, can_refuel: null };
  const hold = fuelHold(g, taskId, action);
  if (hold === null) return { waiting_on_fuel: null, can_refuel: null };
  return {
    waiting_on_fuel: { provider: hold.provider, reason: hold.reason, ...(hold.until !== undefined ? { until: hold.until } : {}) },
    can_refuel: hold.canRefuel ?? null,
  };
}

function pools(g: Galaxy): PoolView[] {
  const providers = [...new Set([...g.config.roles.implement, ...g.config.roles.review, ...g.config.roles.plan, ...g.config.roles.map, ...g.config.roles.shakedown, ...g.config.roles.course])];
  return providers.map((provider) => {
    const config = g.config.providers[provider]?.pool;
    const state = poolState(g, provider);
    return {
      provider, kind: config?.kind ?? "free", state: state.state,
      ...(state.state === "dry" ? { until: state.until } : {}),
      ...(state.state === "low" || state.state === "ok" ? {
        remaining: state.remaining, reading_ts: state.reading_ts,
        ...(state.resets_at !== undefined ? { resets_at: state.resets_at } : {}),
      } : {}),
      reserve_floor: config?.reserve_floor ?? 0,
      ...(config?.refuel ? { refuel: { provider: config.refuel.provider, models: config.refuel.models } } : {}),
      windows: poolReadings(g, provider),
    };
  });
}

function specEntries(g: Galaxy, assigned: Set<string>): SpecEntry[] {
  let names: string[];
  try { names = fs.readdirSync(g.paths.specs).filter((name) => name.endsWith(".md")).sort(); }
  catch { return []; }
  const out: SpecEntry[] = [];
  for (const name of names) {
    const abs = path.join(g.paths.specs, name);
    const rel = path.relative(g.repoRoot, abs).replaceAll("\\", "/");
    let taskId: string | null = null; let touch: string[] = []; let error: string | null = null;
    try {
      const parsed = parseSpec(fs.readFileSync(abs, "utf8"));
      taskId = parsed.taskId ?? null; touch = parsed.touch;
      if (!taskId) error = "spec has no Task ID";
      else if (touch.length === 0) error = "spec has an empty Touch list";
    } catch (e) {
      error = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").trim() || "spec could not be read or parsed";
    }
    if (taskId !== null && assigned.has(taskId)) continue;
    out.push({ path: rel, taskId, touch, error });
  }
  return out;
}

/** The frontier and the expedition as the reads give them, with each prospect's actions added here (the views themselves stay as they are). */
function frontierParts(g: Galaxy): Pick<Snapshot, "frontier" | "expedition" | "frontier_actions"> {
  const view = frontierView(g);
  const expedition = expeditionView(g);
  const out = g.db.get<{ id: string }>("expeditions.out");
  const aboard = new Set(out === undefined ? [] : g.db.all<{ prospect_id: string; put_back_event_id: number | null }>("expeditionProspects.byExpedition", { expedition_id: out.id })
    .filter((row) => row.put_back_event_id === null).map((row) => row.prospect_id));
  const neededBy = new Set(g.db.all<{ builds_on: string; status: string }>("prospects.all")
    .filter((row) => row.status !== "dropped").flatMap((row) => JSON.parse(row.builds_on) as string[]));
  const actionsOf = (prospect: { id: string; state: ProspectState }): ProspectAction[] => [
    ...(openRefusal(g, prospect.id) === null ? ["open" as const] : []),
    ...(aboard.has(prospect.id) && prospect.state !== "landed" ? ["put_back" as const] : []),
    ...(prospect.state === "sighted" && !neededBy.has(prospect.id) ? ["drop" as const] : []),
  ];
  const withActions = <T extends { id: string; state: ProspectState }>(prospect: T): T & { actions: ProspectAction[] } => ({ ...prospect, actions: actionsOf(prospect) });
  return {
    frontier: { sectors: view.sectors, frontier: view.frontier.map(withActions), elsewhere: view.elsewhere.map(withActions) },
    expedition: expedition === null ? null : { ...expedition, prospects: expedition.prospects.map(withActions) },
    frontier_actions: out === undefined && view.frontier.length > 0 ? ["set_out"] : [],
  };
}

export function courseActions(g: Galaxy): CourseAction[] {
  const view = courseView(g);
  const canDiscard = ["ready", "rejected", "questions", "failed"].includes(view.status) || (view.status === "plotting" && view.dead) || view.ended !== null || view.unrecorded;
  if (stopCovering(g, { systemId: null, planetId: null, moonId: null })) return canDiscard ? ["discard_course"] : [];
  const actions: CourseAction[] = [];
  if (courseRefusal(g) === null) actions.push("plot_course");
  if (["ready", "rejected", "questions", "failed"].includes(view.status) && courseRefusal(g, { replot: true }) === null) actions.push("replot_course");
  if (view.status === "ready" && view.stale === null) actions.push("set_course");
  // Also when a plotting died with its process, ran out of fuel, was recalled or came back unrecorded: discarding is
  // then the only way to tell the fleet not to plot it again.
  if (canDiscard) actions.push("discard_course");
  return actions;
}

/** The course's line, or the question that keeps a plotted course back. */
function courseLineOf(g: Galaxy, view: CourseView): string {
  const tree = pendingGalaxyTree(g);
  if (tree) return `the course is back; answer the main-tree question first: nexus decision answer ${tree.id} --mine | --not-mine`;
  return courseLine(view, { rung: g.config.automation.level });
}

export function snapshot(g: Galaxy, ctx: OwnerCtx & { failures: Failure[]; readyToSend?: number }): Snapshot {
  const cursor = g.db.get<{ id: number }>("events.maxId")?.id ?? 0;
  const systems: Snapshot["systems"] = g.db.all("systems.all").map((s) => {
    const id = String(s["id"]);
    const shown = showSystem(g, id);
    const lore = systemCargo(g, id, shown.planets);
    const planets = shown.planets.map((planet) => {
      const cargo = lore.get(String(planet["id"]));
      return cargo ? { ...planet, cargo_lore: cargo } : planet;
    });
    const choice = shown.map_actions.includes("draw_map")
      ? chooseProvider(g, { role: "map", tier: null, mayRefuel: false })
      : effectiveRung(g.config.automation.level) === "highways" && shown.shakedown.status === "ready" && shown.system_actions.includes("shakedown")
        ? chooseProvider(g, { role: "shakedown", tier: null, mayRefuel: false })
        : null;
    const waiting_on_fuel = choice?.kind === "held"
      ? { provider: choice.provider, reason: choice.reason, ...(choice.until !== undefined ? { until: choice.until } : {}) }
      : null;
    const hq_line = waiting_on_fuel && shown.system.stopped === null ? `waiting on ${waiting_on_fuel.provider} fuel` : shown.hq_line;
    return { ...shown.system, hq: shown.hq, planets, map: shown.map, map_actions: shown.map_actions, shakedown: shown.shakedown, landing: shown.landing, system_actions: shown.system_actions, hq_line, waiting_on_fuel };
  });
  const fleet = shipViews(g.db.all("ships.all"));
  const ships = new Map(fleet.map((ship) => [String(ship["id"]), ship]));
  const assigned = new Set<string>(); const voyages: VoyageView[] = [];
  for (const system of systems) for (const planet of system.planets) {
    for (const moon of planet.moons) {
      if (typeof moon["task_id"] !== "string" || typeof moon["assignment_id"] !== "number") continue;
      const dependencies = dependencyState(g, moon["task_id"]);
      moon["waiting_on"] = dependencies.visited ? [] : dependencies.waitingOn;
      moon["waiting_on_planets"] = dependencies.visited ? [] : dependencies.waitingOnPlanets;
      const assignmentEvents = g.db.all("events.byAssignment", { assignment_id: moon["assignment_id"] }).map(rowToEvent);
      Object.assign(moon, fuelFields(g, moon["task_id"], { ...ctx, assignmentEvents }));
      assigned.add(moon["task_id"]); voyages.push(...voyageRows(g.db.all("voyages.byAssignment", { assignment_id: moon["assignment_id"] }), assignmentEvents, ctx, ships));
    }
    if (planet.stage !== undefined) {
      const carry = g.db.all("voyages.carryByPlanet", { planet_id: planet["id"] });
      const carryEvents = carry.flatMap((voyage) => g.db.all("events.byVoyage", { voyage_id: voyage["id"] }).map(rowToEvent));
      voyages.push(...voyageRows(carry, carryEvents, ctx, ships, planet.cargo_lore).map((voyage) => ({ ...voyage, owner: null, refuel_for: null })));
      const plan = g.db.all("voyages.planByPlanet", { planet_id: planet["id"] });
      const planEvents = plan.flatMap((voyage) => g.db.all("events.byVoyage", { voyage_id: voyage["id"] }).map(rowToEvent));
      voyages.push(...voyageRows(plan, planEvents, ctx, ships).map((voyage) => ({ ...voyage, cargo: null, direction: null, refuel_for: null })));
    }
  }
  const inFlight = g.db.all("voyages.inFlight");
  const course = courseView(g);
  const course_actions = courseActions(g);
  const courseChoice = effectiveRung(g.config.automation.level) === "highways" && course_actions.includes("plot_course") && course.debrief_due !== null
    ? chooseProvider(g, { role: "course", tier: null, mayRefuel: false })
    : null;
  // The fuel line is true only when the scheduler would plot now (plan.ts): with no decision open on the galaxy, or for
  // a waiting course a return made stale, whose only open decision is the one that asks to set it.
  const pendingGalaxy = g.db.all("decisions.pendingByTarget", { target_id: "" }).filter((decision) => decision["target_kind"] === "galaxy");
  const wouldPlot = pendingGalaxy.length === 0
    || (course.status === "ready" && course.stale !== null && pendingGalaxy.every((decision) => decision["kind"] === "set_course"));
  const course_line = courseChoice?.kind === "held" && wouldPlot ? `waiting on ${courseChoice.provider} fuel` : courseLineOf(g, course);
  return {
    cursor, repo: path.basename(g.repoRoot), rung: g.config.automation.level, ready_to_send: ctx.readyToSend ?? 0,
    stops: standingStops(g), traffic_actions: trafficActions(g, "galaxy", ""),
    limits: { max_concurrent_ships: g.config.scheduler.max_concurrent_ships, per_provider_max: g.config.scheduler.per_provider_max, in_flight: inFlight.length },
    planning: { max_streams: g.config.planning.max_streams, max_prospects: g.config.planning.max_prospects },
    landing: (() => { const settings = landingSettings(g.config); return { via: settings.via, branch: settings.branch, remote: settings.remote }; })(),
    roles: { implement: g.config.roles.implement, review: g.config.roles.review, plan: g.config.roles.plan, map: g.config.roles.map, shakedown: g.config.roles.shakedown, course: g.config.roles.course }, systems, pools: pools(g), weights: [...g.catalogue.weights],
    voyages, fleet, decisions: g.db.all("decisions.pending"),
    specs: specEntries(g, assigned), failures: ctx.failures,
    ...frontierParts(g),
    course, course_actions, course_line,
  };
}

function usualActions(g: Galaxy, taskId: string, ctx: OwnerCtx): Action[] {
  const moon = loadMoon(g, taskId);
  const beforeFirstDelivery = moon.status === "emitted" || (moon.status === "gated" && !dependencyState(g, taskId).visited);
  if (pendingTreeDecision(g, taskId)) return ["answer", ...((beforeFirstDelivery || moon.status === "adrift" || moon.status === "quarantined" || moon.status === "awaiting_pickup") ? ["cancel_delivery" as const] : [])];
  if (moon.status === "emitted" || moon.status === "gated") return ["send", ...(beforeFirstDelivery ? ["cancel_delivery" as const] : [])];
  const voyages = g.db.all("voyages.byAssignment", { assignment_id: moon.assignment_id });
  if (moon.status === "implementing" || moon.status === "reviewing") {
    const flying = voyages.filter((v) => v["status"] === "launched" || v["status"] === "working").pop();
    if (flying) {
      const owner = voyageOwner(g, flying, ctx);
      return owner === "server" ? ["cancel"] : owner === "stale" ? ["park_stale"] : [];
    }
  }
  // Customs came back and its verdict was never recorded (the process died in between): nothing flies, the verdict is recorded.
  if (unrecordedReturn(g, moon)) return ["record_verdict"];
  const verdicts = g.db.all("verdicts.byAssignment", { assignment_id: moon.assignment_id });
  const verdict = verdicts[verdicts.length - 1]?.["verdict"];
  if (moon.status === "audited") {
    const implement = g.db.get<Row>("voyages.latestByAssignmentRole", { assignment_id: moon.assignment_id, role: "implement" });
    if (implement?.["status"] === "holding") return ["inspect"];
    return verdict === "FIX" ? ["send"] : [];
  }
  if (moon.status === "reviewing" && verdict === "APPROVE") {
    const implement = g.db.get<Row>("voyages.latestByAssignmentRole", { assignment_id: moon.assignment_id, role: "implement" });
    if (implement?.["status"] === "cleared" || implement?.["status"] === "en_route" || implement?.["status"] === "docked") return ["dock"];
  }
  if (moon.status === "adrift" || moon.status === "quarantined") {
    return ["reply", "cancel_delivery", ...(repliedSincePark(g, moon.assignment_id) ? ["send" as const] : [])];
  }
  if (moon.status === "awaiting_pickup") return ["send", ...(shipRecalled(g, moon) ? ["reply" as const] : []), "cancel_delivery"];
  return [];
}

export function availableActions(g: Galaxy, taskId: string, ctx: OwnerCtx): Action[] {
  const moon = loadMoon(g, taskId);
  const actions = usualActions(g, taskId, ctx);
  if (!stopCovering(g, { moonId: moon.id })) return actions;
  return actions.filter((action) => action !== "send" && action !== "inspect" && action !== "dock");
}

export function moonDetail(g: Galaxy, taskId: string, ctx: OwnerCtx): MoonDetail {
  const moon = loadMoon(g, taskId);
  const dependencies = dependencyState(g, taskId);
  let spec: string | null;
  try { spec = fs.readFileSync(path.join(g.repoRoot, moon.spec_path), "utf8"); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; spec = null; }
  const events = g.db.all("events.byAssignment", { assignment_id: moon.assignment_id }).map(rowToEvent);
  const fuel = fuelFields(g, taskId, { ...ctx, assignmentEvents: events });
  const ships = new Map(shipViews(g.db.all("ships.all")).map((ship) => [String(ship["id"]), ship]));
  const stopped = stopCovering(g, { moonId: moon.id });
  return {
    moon: { ...moon, waiting_on: dependencies.visited ? [] : dependencies.waitingOn, waiting_on_planets: dependencies.visited ? [] : dependencies.waitingOnPlanets, ...fuel }, spec,
    stopped, traffic_actions: trafficActions(g, "moon", moon.id),
    voyages: voyageRows(g.db.all("voyages.byAssignment", { assignment_id: moon.assignment_id }), events, ctx, ships),
    verdicts: g.db.all("verdicts.byAssignment", { assignment_id: moon.assignment_id }), events,
    decisions: g.db.all("decisions.pendingByTarget", { target_id: taskId }), actions: availableActions(g, taskId, ctx),
  };
}

export function status(g: Galaxy, systemId?: string): { systems: Row[]; moons: Row[]; voyages: Row[]; decisions: Row[]; stops: StopView[]; expedition: ExpeditionView | null; course_line: string } {
  if (systemId && !g.db.get("systems.byId", { id: systemId })) throw new Refusal(`unknown system '${systemId}'`);
  const systems = systemId ? [g.db.get("systems.byId", { id: systemId })].filter((s): s is Row => !!s) : g.db.all("systems.all");
  const moons: Row[] = []; const voyages: Row[] = [];
  const planetIds = new Set<string>(); const moonIds = new Set<string>();
  for (const s of systems) {
    for (const p of g.db.all("planets.bySystem", { system_id: s["id"] })) {
      planetIds.add(String(p["id"]));
      for (const m of g.db.all("moons.byPlanet", { planet_id: p["id"] })) {
        moonIds.add(String(m["id"]));
        if (m["task_id"] === null || m["task_id"] === undefined) continue;
        moons.push(m); voyages.push(...g.db.all("voyages.byAssignment", { assignment_id: m["assignment_id"] }));
      }
    }
  }
  const stops = standingStops(g).filter((stop) => !systemId || stop.target_kind === "galaxy"
    || (stop.target_kind === "system" && stop.target_id === systemId)
    || (stop.target_kind === "planet" && planetIds.has(stop.target_id))
    || (stop.target_kind === "moon" && moonIds.has(stop.target_id)));
  return { systems, moons, voyages, decisions: g.db.all("decisions.pending"), stops, expedition: expeditionView(g), course_line: courseLineOf(g, courseView(g)) };
}

export function events(g: Galaxy, opts: { since?: number; moon?: string }): EventRow[] {
  const rows = opts.moon ? g.db.all("events.byMoon", { moon_id: opts.moon }) : g.db.all("events.since", { id: opts.since ?? 0 });
  const out = rows.map(rowToEvent);
  return opts.moon && opts.since !== undefined ? out.filter((e) => e.id > opts.since!) : out;
}

export function fleet(g: Galaxy): ShipView[] { return shipViews(g.db.all("ships.all")); }
