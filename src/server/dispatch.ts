import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { append, appendAll, rowToEvent, type NexusEvent } from "../db/events.js";
import { withGitLog, type GitLog } from "../core/git.js";
import { commissionShip, drawCargo, jobFor, pickIdleShip } from "../core/fleet.js";
import { factionOf, weightFor } from "../core/weight.js";
import type { AgentEvent, Job, Role } from "../providers/adapter.js";
import { Refusal } from "./errors.js";
import { refuseIfStopped, stopCovering, type StopView } from "./commands/traffic.js";
import type { Galaxy } from "./galaxy.js";
import { recordReading } from "./limiter/pool.js";
import { endOutOfFuel } from "./limiter/wall.js";

export type MoonRow = {
  id: string; planet_id: string; task_id: string; assignment_id: number; status: string | null; round: number;
  spec_path: string; spec_sha: string; park_reason: string | null; tier: string | null; touch?: string | null;
};
export type PlanetRow = { id: string; system_id: string; branch: string | null; worktree: string | null };
export type DispatchOutcome = {
  voyageId: string; shipId: string; events: number;
  done?: AgentEvent & { kind: "done" }; error?: AgentEvent & { kind: "error" }; threw?: string;
  /** Set when runVoyage itself ended the voyage without a result: the park reason recorded on the moon, "out_of_fuel" when the ship hit the wall and the cargo awaits pickup (no park), or "recalled" when a ground stop called the ship back (no park, no decision: the cargo awaits pickup, or the moon is audited again). */
  parkReason?: string;
};
/** The outcome of a drawing of a map: the orchestrator draws at Fleet HQ and no ship leaves, so there is none to name. */
export type DrawingOutcome = Omit<DispatchOutcome, "shipId"> & { shipId: null };
/** Whom a voyage flies for: a moon (by its task id) for a delivery or customs, a planet for a survey, a system for a drawing of its map or a shakedown's reading, the galaxy for the plotting of a course. Exactly one. */
export type VoyageTargetInput =
  | { taskId: string; planetId?: undefined; systemId?: undefined; galaxy?: undefined }
  | { planetId: string; taskId?: undefined; systemId?: undefined; galaxy?: undefined }
  | { systemId: string; taskId?: undefined; planetId?: undefined; galaxy?: undefined }
  | { galaxy: true; taskId?: undefined; planetId?: undefined; systemId?: undefined };
export type VoyageInput = VoyageTargetInput & {
  role: Role; provider: string; worktree: string; touch: string[];
  job: Omit<Job, "voyageId">; onEvent?: (e: AgentEvent) => void; timeoutMs?: number;
  /**
   * Called inside the launch transaction, after the ground-stop and limit checks. What it returns is appended ahead of the
   * launch (a parked voyage superseded, a decision resolved by this send); a throw refuses the launch with nothing written.
   */
  beforeLaunch?: () => NexusEvent[];
  /** External abort (the CLI's SIGINT/SIGTERM handler): the voyage parks with reason 'interrupted'. */
  signal?: AbortSignal;
  /** Called once, synchronously, right after the voyage.launched append, with the new voyage id. */
  onLaunched?: (voyageId: string) => void;
  /** Fly this model instead of the provider's default (a refuel). Only an explicit model is handed to the adapter. */
  model?: string;
  /** The provider whose pool this voyage is refuelling for; recorded on voyage.launched. */
  refuelFor?: string;
  /** How often a flying voyage asks whether a ground stop now covers its moon. Default RECALL_POLL_MS; tests pass a small value. */
  recallPollMs?: number;
};

const PROMPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "prompts");
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
/** A ship in flight learns of a ground stop within this long. The question is asked of the shared database, so a stop issued by any process reaches it. */
export const RECALL_POLL_MS = 1000;

export function promptPath(name: string): string { return path.join(PROMPTS_DIR, name); }

/** Replace {{name}} with vars[name] in one pass (substituted text is never re-scanned). Unknown names throw. */
export function renderPrompt(templatePath: string, vars: Record<string, string>): string {
  const text = fs.readFileSync(templatePath, "utf8").replaceAll("\r\n", "\n");
  return text.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, name)) throw new Error(`prompt template ${path.basename(templatePath)}: unknown variable '{{${name}}}'`);
    return vars[name]!;
  });
}

export function loadMoon(g: Galaxy, taskId: string): MoonRow {
  const moon = g.db.get<MoonRow>("moons.byTask", { task_id: taskId });
  if (!moon) throw new Refusal(`no moon is assigned task '${taskId}'`);
  return moon;
}
/** The moon's Touch list (JSON column). Fails closed: an unparseable or empty list is a Refusal. */
export function moonTouch(moon: MoonRow): string[] {
  let list: unknown;
  try { list = JSON.parse(moon.touch ?? "null"); } catch { list = null; }
  if (!Array.isArray(list) || list.length === 0 || !list.every((x) => typeof x === "string")) throw new Refusal(`moon ${moon.task_id} has no Touch list`);
  return list as string[];
}
export function loadPlanet(g: Galaxy, moon: MoonRow): PlanetRow {
  const planet = g.db.get<PlanetRow>("planets.byId", { id: moon.planet_id });
  if (!planet) throw new Refusal(`planet '${moon.planet_id}' does not exist`);
  return planet;
}
/** Event envelope ids for everything that belongs to a moon's current assignment. */
export function moonScope(g: Galaxy, moon: MoonRow): Pick<NexusEvent, "system_id" | "planet_id" | "moon_id" | "task_id" | "assignment_id"> {
  return { system_id: loadPlanet(g, moon).system_id, planet_id: moon.planet_id, moon_id: moon.id, task_id: moon.task_id, assignment_id: moon.assignment_id };
}

type InFlightRow = { provider: string };
/** True when the provider already has as many voyages in flight as scheduler.per_provider_max allows (false when unset). */
export function providerAtCap(g: Galaxy, provider: string): boolean {
  const max = g.config.scheduler.per_provider_max[provider];
  if (max === undefined) return false;
  return g.db.all<InFlightRow>("voyages.inFlight").filter((v) => v.provider === provider).length >= max;
}

/** Advisory early refusal with the same wording as the authoritative check in the voyage.launched transaction. */
export function refuseIfAtCap(g: Galaxy, provider: string): void {
  if (providerAtCap(g, provider)) throw new Refusal(`provider '${provider}' is at its limit of ${g.config.scheduler.per_provider_max[provider]} (scheduler.per_provider_max)`);
}

const skyFull = (inFlight: number, total: number): string => `${inFlight} ${inFlight === 1 ? "voyage" : "voyages"} in flight — the limit is ${total} (scheduler.max_concurrent_ships)`;
/** Advisory early refusal when every flight slot is taken, with the wording of the authoritative check in the launch transaction: a full sky refuses before anything is committed or gated. */
export function refuseIfSkyFull(g: Galaxy): void {
  const inFlight = g.db.all("voyages.inFlight").length, total = g.config.scheduler.max_concurrent_ships;
  if (inFlight >= total) throw new Refusal(skyFull(inFlight, total));
}

/** Park sequence: voyage, ship, moon, then a pending decision. Each is its own transaction, so a crash leaves a visible, finishable park. */
export function parkVoyage(g: Galaxy, p: { taskId: string; voyageId: string; shipId: string; reason: string; details?: string }): void {
  for (const event of parkEvents(g, p)) append(g.db, event);
}

/** The park sequence as events, for a caller that writes it in one transaction with the event that causes the park. */
export function parkEvents(g: Galaxy, p: { taskId: string; voyageId: string; shipId: string; reason: string; details?: string }): NexusEvent[] {
  const moon = loadMoon(g, p.taskId); const scope = moonScope(g, moon);
  return [
    { kind: "voyage.adrift", ...scope, voyage_id: p.voyageId, ship_id: p.shipId, payload: { reason: p.reason, ...(p.details !== undefined ? { details: p.details } : {}) } },
    { kind: "ship.adrift", ...scope, voyage_id: p.voyageId, ship_id: p.shipId, payload: { voyage_id: p.voyageId, outcome: "adrift" } },
    { kind: "moon.adrift", ...scope, voyage_id: p.voyageId, payload: { reason: p.reason } },
    {
      kind: "decision.opened", ...scope,
      payload: { kind: "adrift", target_kind: "moon", target_id: p.taskId, reasoning: `voyage ${p.voyageId} parked: ${p.reason}${p.details ? ` — ${p.details}` : ""}` },
    },
  ];
}

type PlanetTargetRow = { id: string; system_id: string; name: string; body_status: string; stream_id: string | null };
type PlanVoyageRow = { id: string; status: string; provider: string; role: string; report: string | null };

/**
 * A survey ship in trouble: the voyage and the ship go adrift and a decision opens on the planet. The planet's own row is
 * not touched: the place is not adrift, its survey ship is. Write the events in one transaction.
 */
export function planetParkEvents(g: Galaxy, p: { planetId: string; voyageId: string; shipId: string; reason: string; details?: string; decisionKind?: "adrift" | "rate_limited" }): NexusEvent[] {
  const planet = g.db.get<PlanetTargetRow>("planets.byId", { id: p.planetId });
  if (!planet) throw new Refusal(`planet '${p.planetId}' does not exist`);
  const scope = { system_id: planet.system_id, planet_id: planet.id };
  const vscope = { ...scope, voyage_id: p.voyageId, ship_id: p.shipId };
  const kind = p.decisionKind ?? "adrift";
  const provider = g.db.get<PlanVoyageRow>("voyages.byId", { id: p.voyageId })?.provider ?? "its provider";
  const reasoning = kind === "rate_limited"
    ? `the survey ship for planet ${planet.name} hit the ${provider} wall twice in a row (${p.voyageId}). Sending a survey again is the reply.`
    : `the survey ship for planet ${planet.name} is adrift (${p.voyageId}): ${p.reason}${p.details ? ` — ${p.details}` : ""}. Sending a survey again is the reply.`;
  return [
    { kind: "voyage.adrift", ...vscope, payload: { reason: p.reason, ...(p.details !== undefined ? { details: p.details } : {}) } },
    { kind: "ship.adrift", ...vscope, payload: { voyage_id: p.voyageId, outcome: "adrift" } },
    { kind: "decision.opened", ...scope, payload: { kind, target_kind: "planet", target_id: planet.id, reasoning } },
  ];
}

type SystemTargetRow = { id: string; title: string | null };

/**
 * A drawing of a map that failed, or the orchestrator's reading for a shakedown: the voyage ends (its stored status is
 * adrift) and a decision opens on the system. There is no ship to set adrift and the system's own row is not touched.
 * Which of the two it was is read from the voyage's role. Write the events in one transaction.
 */
export function systemFailEvents(g: Galaxy, p: { systemId: string; voyageId: string; reason: string; details?: string; decisionKind?: "map_failed" | "shakedown_failed" | "rate_limited" }): NexusEvent[] {
  const system = g.db.get<SystemTargetRow>("systems.byId", { id: p.systemId });
  if (!system) throw new Refusal(`system '${p.systemId}' does not exist`);
  const scope = { system_id: system.id };
  const voyage = g.db.get<PlanVoyageRow>("voyages.byId", { id: p.voyageId });
  const shakedown = voyage?.role === "shakedown" || p.decisionKind === "shakedown_failed";
  const kind = p.decisionKind ?? (shakedown ? "shakedown_failed" : "map_failed");
  const name = system.title || system.id;
  const provider = voyage?.provider ?? "its provider";
  const [what, reply] = shakedown ? [`the shakedown of ${name}`, "Running it again is the reply."] : [`the drawing of the map of ${name}`, "Drawing it again is the reply."];
  const reasoning = kind === "rate_limited"
    ? `${what} hit the ${provider} wall twice in a row (${p.voyageId}). ${reply}`
    : `${what} failed (${p.voyageId}): ${p.reason}${p.details ? ` — ${p.details}` : ""}. ${reply}`;
  return [
    { kind: "voyage.adrift", ...scope, voyage_id: p.voyageId, payload: { reason: p.reason, ...(p.details !== undefined ? { details: p.details } : {}) } },
    { kind: "decision.opened", ...scope, payload: { kind, target_kind: "system", target_id: system.id, reasoning } },
  ];
}

/**
 * The plotting of a course that failed: the voyage ends (its stored status is adrift) and a decision opens on the galaxy
 * (`target_kind: "galaxy"`, `target_id: ""`, the empty id a stop on all traffic already uses). There is no ship to set
 * adrift and no place whose row could be touched. Write the events in one transaction.
 */
export function galaxyFailEvents(g: Galaxy, p: { voyageId: string; reason: string; details?: string; decisionKind?: "course_failed" | "rate_limited" }): NexusEvent[] {
  const kind = p.decisionKind ?? "course_failed";
  const provider = g.db.get<PlanVoyageRow>("voyages.byId", { id: p.voyageId })?.provider ?? "its provider";
  const reasoning = kind === "rate_limited"
    ? `plotting the course hit the ${provider} wall twice in a row (${p.voyageId}). Plotting it again is the reply.`
    : `plotting the course failed (${p.voyageId}): ${p.reason}${p.details ? ` — ${p.details}` : ""}. Plotting it again is the reply.`;
  return [
    { kind: "voyage.adrift", voyage_id: p.voyageId, payload: { reason: p.reason, ...(p.details !== undefined ? { details: p.details } : {}) } },
    { kind: "decision.opened", payload: { kind, target_kind: "galaxy", target_id: "", reasoning } },
  ];
}

type VoyageScope = Pick<NexusEvent, "system_id" | "planet_id" | "moon_id" | "task_id" | "assignment_id">;
type WallHit = { voyageId: string; shipId: string | null; role: Role; provider: string; model?: string; resetsAt?: string; modelFamily?: string; details: string };
/** Everything that differs between a voyage for a moon, for a planet, for a system and for the galaxy. */
type VoyageTarget = {
  scope: VoyageScope;
  /** False for a system and for the galaxy: a drawing, a reading and a plotting take, commission, release and set adrift no ship. */
  ship: boolean;
  place: { systemId: string | null; planetId: string | null; moonId: string | null };
  /** The middle of the readable voyage id: the task id, the planet's stream id, or the system id. Null for the galaxy, whose voyage is `galaxy/<role>/<round>`. */
  label: string | null;
  tier: string | null;
  /** Whom a main-tree question is put to. */
  decision: { target_kind: "moon" | "planet" | "system" | "galaxy"; target_id: string };
  /** What a recall writes after the voyage and its ship: the moon learns what it waits for; a planet has nothing to learn. */
  recalled(role: Role): NexusEvent[];
  /** The reason on record when someone else ended the voyage while it flew. */
  endedBy(voyageId: string): string;
  park(p: { voyageId: string; shipId: string | null; reason: string; details: string }): void;
  outOfFuel(p: WallHit): { parked: boolean };
};

function moonTarget(g: Galaxy, taskId: string): VoyageTarget {
  const moon = loadMoon(g, taskId); const scope = moonScope(g, moon);
  return {
    scope, ship: true, label: taskId, tier: moon.tier,
    place: { systemId: scope.system_id ?? null, planetId: scope.planet_id ?? null, moonId: scope.moon_id ?? null },
    decision: { target_kind: "moon", target_id: taskId },
    recalled: (role) => [{ kind: role === "implement" ? "moon.awaiting_pickup" : "moon.review_abandoned", ...scope, payload: {} }],
    endedBy: () => loadMoon(g, taskId).park_reason ?? "parked",
    park: (p) => parkVoyage(g, { taskId, ...p, shipId: p.shipId! }),
    outOfFuel: (p) => endOutOfFuel(g, { taskId, ...p, shipId: p.shipId! }),
  };
}

function planetTarget(g: Galaxy, planetId: string): VoyageTarget {
  const planet = g.db.get<PlanetTargetRow>("planets.byId", { id: planetId });
  if (!planet) throw new Refusal(`planet '${planetId}' does not exist`);
  if (planet.body_status === "barren" || !planet.stream_id) throw new Refusal(`planet '${planet.name}' has no stream assigned`);
  const scope: VoyageScope = { system_id: planet.system_id, planet_id: planet.id };
  return {
    scope, ship: true, label: planet.stream_id, tier: null,
    place: { systemId: planet.system_id, planetId: planet.id, moonId: null },
    decision: { target_kind: "planet", target_id: planet.id },
    recalled: () => [],
    endedBy: (voyageId) => endedReason(g, voyageId),
    // One transaction: a survey voyage that ends adrift is written with its ship and the question to the owner.
    park: (p) => { appendAll(g.db, () => planetParkEvents(g, { planetId, ...p, shipId: p.shipId! })); },
    outOfFuel: (p) => endOutOfFuel(g, { planetId, ...p, shipId: p.shipId! }),
  };
}

/** Why a planet's or a system's voyage is over, read from the voyage itself: the reason it was set adrift for, else its status. */
function endedReason(g: Galaxy, voyageId: string): string {
  const v = g.db.get<PlanVoyageRow>("voyages.byId", { id: voyageId });
  let reason: unknown;
  try { reason = (JSON.parse(v?.report ?? "null") as { adrift?: { reason?: unknown } } | null)?.adrift?.reason; } catch { reason = undefined; }
  return typeof reason === "string" ? reason : v?.status ?? "parked";
}

function systemTarget(g: Galaxy, systemId: string): VoyageTarget {
  const system = g.db.get<SystemTargetRow>("systems.byId", { id: systemId });
  if (!system) throw new Refusal(`system '${systemId}' does not exist`);
  const scope: VoyageScope = { system_id: system.id };
  return {
    scope, ship: false, label: system.id, tier: null,
    place: { systemId: system.id, planetId: null, moonId: null },
    decision: { target_kind: "system", target_id: system.id },
    recalled: () => [],
    endedBy: (voyageId) => endedReason(g, voyageId),
    // One transaction: a drawing that failed is written with the question to the owner.
    park: (p) => { appendAll(g.db, () => systemFailEvents(g, { systemId, voyageId: p.voyageId, reason: p.reason, details: p.details })); },
    outOfFuel: (p) => endOutOfFuel(g, { systemId, voyageId: p.voyageId, role: p.role, provider: p.provider, ...(p.model !== undefined ? { model: p.model } : {}), ...(p.resetsAt !== undefined ? { resetsAt: p.resetsAt } : {}), ...(p.modelFamily !== undefined ? { modelFamily: p.modelFamily } : {}), details: p.details }),
  };
}

/** The galaxy itself: the plotting of a course. No system, planet or moon is on its events, so only a stop on all traffic covers it. */
function galaxyTarget(g: Galaxy): VoyageTarget {
  return {
    scope: {}, ship: false, label: null, tier: null,
    place: { systemId: null, planetId: null, moonId: null },
    decision: { target_kind: "galaxy", target_id: "" },
    recalled: () => [],
    endedBy: (voyageId) => endedReason(g, voyageId),
    // One transaction: a plotting that failed is written with the question to the owner.
    park: (p) => { appendAll(g.db, () => galaxyFailEvents(g, { voyageId: p.voyageId, reason: p.reason, details: p.details })); },
    outOfFuel: (p) => endOutOfFuel(g, { galaxy: true, voyageId: p.voyageId, role: p.role, provider: p.provider, ...(p.model !== undefined ? { model: p.model } : {}), ...(p.resetsAt !== undefined ? { resetsAt: p.resetsAt } : {}), ...(p.modelFamily !== undefined ? { modelFamily: p.modelFamily } : {}), details: p.details }),
  };
}

/** Record, before the write, that the system is about to write these repo-relative paths into the main tree, so no voyage mistakes them for a foreign change. */
export function recordTreeWrite(g: Galaxy, paths: string[]): void {
  append(g.db, { kind: "tree.written", payload: { paths: paths.map((p) => p.replaceAll("\\", "/")) } });
}

/** The human's tree as git sees it: HEAD plus every status path. A voyage must leave it exactly as it found it. */
function mainTreeSnapshot(g: Galaxy): { head: string; status: string[] } {
  return { head: g.git.headSha(g.repoRoot), status: g.git.statusPaths(g.repoRoot).sort() };
}

export function runVoyage(g: Galaxy, input: VoyageInput & { systemId: string }): Promise<DrawingOutcome>;
export function runVoyage(g: Galaxy, input: VoyageInput & { galaxy: true }): Promise<DrawingOutcome>;
export function runVoyage(g: Galaxy, input: VoyageInput & { systemId?: undefined; galaxy?: undefined }): Promise<DispatchOutcome>;
export async function runVoyage(g: Galaxy, input: VoyageInput): Promise<DispatchOutcome | DrawingOutcome> {
  // A survey flies for a planet, a drawing of a map and a shakedown's reading for a system, a delivery and customs for
  // a moon, the plotting of a course for the galaxy: the role and the target must agree, and a voyage has exactly one target.
  const given = [input.taskId !== undefined ? "moon" : null, input.planetId !== undefined ? "planet" : null, input.systemId !== undefined ? "system" : null, input.galaxy !== undefined ? "galaxy" : null].filter((kind) => kind !== null);
  const wanted = input.role === "plan" ? "planet" : input.role === "map" || input.role === "shakedown" ? "system" : input.role === "course" ? "galaxy" : "moon";
  if (given.length !== 1 || given[0] !== wanted || (input.galaxy !== undefined && input.galaxy !== true)) throw new Error(`${/^[aeiou]/.test(input.role) ? "an" : "a"} '${input.role}' voyage cannot fly for ${given.length === 1 ? (given[0] === "galaxy" ? "the galaxy" : `a ${given[0]}`) : given.length === 0 ? "nothing" : `a ${given.join(" and a ")}`}`);
  const target = input.galaxy === true ? galaxyTarget(g) : input.systemId !== undefined ? systemTarget(g, input.systemId) : input.planetId !== undefined ? planetTarget(g, input.planetId) : moonTarget(g, input.taskId!);
  const scope = target.scope;
  const adapter = g.adapters[input.provider];
  if (!adapter) throw new Refusal(`provider '${input.provider}' is not configured`);
  refuseIfAtCap(g, input.provider);
  const model = input.model ?? (input.role === "implement" && target.tier ? g.config.providers[input.provider]?.models?.[target.tier] : undefined);
  // What kind of ship flies, and how heavy. The weight of the trip is read from what the adapter is told to fly, never
  // from what it reports back. A drawing of a map needs neither: no ship leaves for it.
  const flown = target.ship
    ? { job: jobFor(input.role), weight: weightFor(g.config, input.provider, { role: input.role, ...(model ? { model } : {}), tier: target.tier }) }
    : null;
  const seed = g.config.fleet.seed ?? 1;

  const before = mainTreeSnapshot(g); // before launch: if git fails here, nothing has been taken yet

  // One transaction decides everything about the launch, so it holds across processes sharing the file: the limits, which
  // ship flies (an idle one of this fleet, job and weight, or a new one commissioned here), the voyage id and the cargo.
  // A refused launch appends nothing: no ship is commissioned for a voyage that does not fly.
  const ship: { id: string | null } = { id: null }; let voyageId = "";
  const place = target.place;
  /** The ship on an event's envelope: absent for a voyage without one. */
  const aboard = (): { ship_id?: string } => (ship.id !== null ? { ship_id: ship.id } : {});
  const rows = appendAll(g.db, () => {
    // A ground stop first: nothing is sent to a stopped place, whoever asks. Inside the transaction, so a stop and a launch cannot cross.
    refuseIfStopped(g, place);
    // Then the scheduler limits. They are the only limits on how many ships fly: the fleet grows to whatever the work needs.
    const inFlight = g.db.all<InFlightRow>("voyages.inFlight");
    const total = g.config.scheduler.max_concurrent_ships;
    if (inFlight.length >= total) throw new Refusal(skyFull(inFlight.length, total));
    const perProvider = g.config.scheduler.per_provider_max[input.provider];
    if (perProvider !== undefined && inFlight.filter((v) => v.provider === input.provider).length >= perProvider) {
      throw new Refusal(`provider '${input.provider}' is at its limit of ${perProvider} (scheduler.per_provider_max)`);
    }
    // What the sender wants written with the launch. A ship those events free is not idle until they are applied, so it is
    // never the one picked below.
    const events: NexusEvent[] = input.beforeLaunch ? [...input.beforeLaunch()] : [];
    if (flown) {
      // Ships are fungible within a fleet, job and weight; a ship of another weight is never taken (no nearest-weight fallback).
      const idle = pickIdleShip(g.db, flown.job, input.provider, flown.weight);
      if (idle) ship.id = idle.id;
      else {
        const record = commissionShip(g.db, { catalogue: g.catalogue, fleet: input.provider, job: flown.job, faction: factionOf(g.config, input.provider), weight: flown.weight, theme: g.config.fleet.name_theme, seed });
        events.push({ kind: "ship.commissioned", ship_id: record.id, provider: input.provider, payload: { ship: record } });
        ship.id = record.id;
      }
    }
    // A cancelled-and-reassigned task restarts its rounds, so the readable id can repeat: suffix #2, #3, ...
    // A voyage without a ship is named after where it happens: Fleet HQ, or the galaxy itself.
    const baseId = target.label === null ? `galaxy/${input.role}/${input.job.round}` : `${ship.id ?? "hq"}/${target.label}/${input.role}/${input.job.round}`;
    voyageId = baseId;
    for (let n = 2; g.db.get("voyages.byId", { id: voyageId }); n++) voyageId = `${baseId}#${n}`;
    // Cargo is per trip and only a delivery carries any; a missing catalogue entry never stops the launch.
    const cargo = flown && input.role === "implement" ? drawCargo(g.db, g.catalogue, flown.weight, seed) : null;
    events.push({
      kind: "voyage.launched", ...scope, voyage_id: voyageId, ...aboard(), provider: input.provider,
      payload: { role: input.role, round: input.job.round, provider: input.provider, ...(model ? { model } : {}), ...(input.refuelFor ? { refuel_for: input.refuelFor } : {}), ...aboard(), ...(cargo ? { cargo } : {}), worktree: input.worktree, owner_pid: process.pid },
    });
    return events;
  });
  const launchedRow = rows.at(-1)!;
  // A throwing callback must not strand a launched voyage: report it and run on.
  try { input.onLaunched?.(voyageId); } catch (err) { process.stderr.write(`onLaunched callback threw for voyage ${voyageId}: ${err instanceof Error ? err.message : String(err)}
`); }

  // The overloads above say which of the two a caller gets: a ship's id for a moon or a planet, null for a system or the galaxy.
  const out = { voyageId, shipId: ship.id, events: 0 } as DispatchOutcome | DrawingOutcome;
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let cost: number | undefined;
  const ac = new AbortController();
  let abortCause: "timeout" | "interrupted" | "recalled" | undefined;
  const abortFor = (cause: "timeout" | "interrupted" | "recalled"): void => { if (!ac.signal.aborted) { abortCause = cause; ac.abort(); } };
  const timer = setTimeout(() => abortFor("timeout"), timeoutMs);
  // A ground stop issued after the launch recalls the ship: the stop is remembered and the adapter is aborted.
  let recalledBy: StopView | undefined;
  const recallPoll = setInterval(() => {
    if (ac.signal.aborted) return;
    try {
      const stop = stopCovering(g, place);
      if (stop) { recalledBy = stop; abortFor("recalled"); }
    } catch { /* a failed check must never break a voyage */ }
  }, input.recallPollMs ?? RECALL_POLL_MS);
  const onExternalAbort = (): void => abortFor("interrupted");
  if (input.signal?.aborted) onExternalAbort(); else input.signal?.addEventListener("abort", onExternalAbort, { once: true });
  const logEvent = (e: AgentEvent): void => { append(g.db, { kind: "voyage.event", ...scope, voyage_id: voyageId, ...aboard(), payload: { event: e } }); };
  // Every git command issued while the voyage is in flight becomes a tool_use event on it.
  const gitLog: GitLog = (entry) => {
    try { logEvent({ kind: "tool_use", ts: new Date().toISOString(), data: { name: "git", input: entry.args } }); } catch { /* logging must never break git */ }
  };
  try {
    await withGitLog(gitLog, async () => {
      for await (const e of adapter.dispatch({ ...input.job, voyageId, ...(input.model ? { model: input.model } : {}) }, { cwd: input.worktree, touch: input.touch, timeoutMs, signal: ac.signal })) {
        out.events++; logEvent(e); input.onEvent?.(e);
        if (e.kind === "usage" && e.data.cost_usd !== undefined) cost = (cost ?? 0) + e.data.cost_usd;
        if (e.kind === "fuel" && typeof e.data.window === "string" && typeof e.data.used === "number" && e.data.used >= 0 && e.data.used <= 1) {
          try { recordReading(g, { ...scope, voyage_id: voyageId, ...aboard() }, input.provider, e.data); } catch { /* a reading must never break a voyage */ }
        }
        if (e.kind === "done") out.done = e;
        if (e.kind === "error") out.error = e;
      }
    });
  } catch (err) {
    out.threw = err instanceof Error ? err.message : String(err);
    const c = adapter.classify(err);
    out.parkReason = c === "unknown" ? "backend_failure" : c;
  } finally {
    clearTimeout(timer); clearInterval(recallPoll); input.signal?.removeEventListener("abort", onExternalAbort);
  }

  // Someone else already parked this voyage (nexus moon park, for a process presumed dead): leave it as it is.
  const cur = g.db.get<{ status: string }>("voyages.byId", { id: voyageId });
  if (cur?.status !== "launched" && cur?.status !== "working") {
    delete out.done; out.parkReason = target.endedBy(voyageId);
    return out;
  }

  // The Bash gap: a delegate's shell can reach outside its worktree. Anything but the system's own recorded writes
  // opens a question for the human; the voyage carries on as if the tree were unchanged.
  const after = mainTreeSnapshot(g);
  const was = new Set(before.status), now = new Set(after.status);
  const own = new Set<string>();
  for (const row of g.db.all("events.kindSince", { kind: "tree.written", id: launchedRow.id })) {
    for (const p of (rowToEvent(row).payload["paths"] as string[] | undefined) ?? []) own.add(p);
  }
  // A landing by merge is the system's own move of HEAD, on the owner's word. Only that move is excused: HEAD must have
  // gone from where this voyage found it to where it stands now through recorded landings, each starting where the one
  // before ended. A return to an older landing's commit, a move past one, and a pull of a landing made on the hosting
  // service all still ask. Of a landing's files only the untracked copies it took out of the way are its own, and only
  // as gone: a landed file that shows in the status was written by someone else.
  const tookAway = new Set<string>();
  let headMoved = after.head !== before.head;
  {
    const landings = g.db.all("events.kindSince", { kind: "system.landed", id: 0 }).map((row) => rowToEvent(row).payload)
      .filter((landed) => landed["via"] === "merge" && typeof landed["head_before"] === "string" && typeof landed["head_after"] === "string" && landed["head_before"] !== landed["head_after"]);
    let at = before.head;
    for (let step = 0; step <= landings.length; step++) {
      const next = landings.filter((landed) => landed["head_before"] === at).at(-1);
      if (next === undefined) break;
      // A landing that starts here has been recorded: its copies may go whether or not the branch has moved yet.
      for (const p of (next["removed"] as string[] | undefined) ?? []) tookAway.add(p);
      if (at === after.head) break;
      at = next["head_after"] as string;
      if (at === after.head) { headMoved = false; break; }
    }
  }
  const appeared = after.status.filter((p) => !was.has(p) && !own.has(p)), vanished = before.status.filter((p) => !now.has(p) && !own.has(p) && !tookAway.has(p));
  if (headMoved || appeared.length > 0 || vanished.length > 0) {
    append(g.db, {
      kind: "decision.opened", ...scope,
      payload: { kind: "main_tree_changed", ...target.decision, reasoning: JSON.stringify({ voyage_id: voyageId, head_before: before.head, head_after: after.head, appeared, vanished }) },
    });
  }

  if (out.done) {
    const d = out.done.data;
    const returned: NexusEvent = {
      kind: "voyage.returned", ...scope, voyage_id: voyageId, ...aboard(),
      payload: { role: input.role, report: d.report, ...(d.session_id ? { session_id: d.session_id } : {}), ...(cost !== undefined ? { cost } : {}) },
    };
    // A customs ship has finished when it returns, whatever the verdict, and so has a survey ship, whatever it charted: its
    // release is written with the return, so a crash cannot leave the ship assigned to a voyage that is over. A delivery
    // ship holds its cargo until it docks. A drawing of a map has no ship to release: its return stands alone.
    appendAll(g.db, () => ship.id !== null && (input.role === "review" || input.role === "plan")
      ? [returned, { kind: "ship.released", ...scope, voyage_id: voyageId, ship_id: ship.id, payload: { voyage_id: voyageId, outcome: "docked" } }]
      : [returned]);
    delete out.parkReason;
    return out;
  }
  // Recalled by a ground stop: the voyage ends, its ship is free and the moon knows what it waits for, in one transaction.
  // Nobody has to look: no park, no decision, and nothing is said to the limiter (a recall is not a wall hit). Whatever the
  // adapter reported on its way down is beside the point. A ship that had already reported `done` returned above instead.
  if (abortCause === "recalled") {
    appendAll(g.db, () => [
      { kind: "voyage.recalled", ...scope, voyage_id: voyageId, ...aboard(), payload: { stop: { target_kind: recalledBy!.target_kind, target_id: recalledBy!.target_id } } },
      ...(ship.id !== null ? [{ kind: "ship.released", ...scope, voyage_id: voyageId, ship_id: ship.id, payload: { voyage_id: voyageId, outcome: "recalled" } }] : []),
      ...target.recalled(input.role),
    ]);
    out.parkReason = "recalled";
    return out;
  }
  const reason = abortCause ?? out.parkReason ?? (out.error ? (out.error.data.classification === "unknown" ? "backend_failure" : out.error.data.classification) : "backend_failure");
  const details = abortCause === "timeout" ? `no result within ${timeoutMs} ms`
    : abortCause === "interrupted" ? "the dispatching process was interrupted"
    : out.threw ?? out.error?.data.message ?? "the stream ended without a result";
  // The provider's allowance ran out: nobody needs to look, the cargo waits for the pool to refill. An abort is not a wall hit.
  if (!abortCause && reason === "rate_limited") {
    const r = target.outOfFuel({
      voyageId, shipId: ship.id, role: input.role, provider: input.provider, ...(model ? { model } : {}),
      ...(out.error?.data.resets_at ? { resetsAt: out.error.data.resets_at } : {}), ...(out.error?.data.model_family ? { modelFamily: out.error.data.model_family } : {}), details,
    });
    out.parkReason = r.parked ? "rate_limited" : "out_of_fuel";
    return out;
  }
  out.parkReason = reason;
  target.park({ voyageId, shipId: ship.id, reason, details });
  return out;
}
