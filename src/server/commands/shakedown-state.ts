import { landingSettings } from "../../config/schema.js";
import { rowToEvent, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import { reasonWord } from "../../core/words.js";
import type { Finding } from "../../validate/shakedown-check.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { pidAlive } from "../lock.js";
import { planetState } from "./planets.js";
import { stopCovering, stopMessage } from "./traffic.js";
import type { Via } from "./via.js";

export type ShakedownStatus = "none" | "ready" | "taking_in" | "suite" | "reading" | "passed" | "problems" | "suite_failed" | "galaxy_conflict" | "rejected" | "failed";
export type SuiteView = { passed: boolean; exit_code: number | null; duration_ms: number; timed_out: boolean; command: string; tail: string };
export type ShakedownView = {
  status: ShakedownStatus; stale: boolean; round: number; hq_sha: string | null; galaxy_sha: string | null;
  suite: SuiteView | null; overview: string; findings: Finding[]; check_findings: string[]; conflict: { path: string; kind: string }[];
  reason: string | null; provider: string | null; voyage_id: string | null; owner_pid: number | null; started_ts: string | null;
  refusal: string | null;
};
export type LandingView = { status: "none" | "awaiting_merge" | "landed"; via: "merge" | "pull_request" | null; url: string | null; number: number | null; landed_ts: string | null; overruled: Finding[]; note: string | null };

type SystemRow = { id: string; status: string; base_sha: string; integration_branch: string; landed_ts: string | null; landing_event_id: number | null };
type PlanetRow = { id: string; body_status: string; stream_id: string | null; delivered_event_id: number | null };
type VoyageRow = { id: string; provider: string | null; status: string; role?: string; planet_id?: string | null };
type DecisionRow = { id: number; kind: string; target_kind: string; target_id: string };
type Event = ReturnType<typeof rowToEvent>;

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function string(value: unknown): string | null { return typeof value === "string" ? value : null; }
function integer(value: unknown): number | null { return typeof value === "number" && Number.isInteger(value) ? value : null; }
function roundOf(event: Event): number { return integer(event.payload["round"]) ?? 0; }
function strings(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }
function findings(value: unknown): Finding[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = object(item);
    if (!row || typeof row["n"] !== "number" || (row["severity"] !== "blocking" && row["severity"] !== "note" && row["severity"] !== null)
      || typeof row["title"] !== "string" || !Array.isArray(row["where"]) || typeof row["what"] !== "string"
      || typeof row["implications"] !== "string" || !Array.isArray(row["waysForward"]) || typeof row["recommended"] !== "string") return [];
    return [{ n: row["n"], severity: row["severity"], title: row["title"], where: strings(row["where"]), what: row["what"],
      implications: row["implications"], waysForward: strings(row["waysForward"]), recommended: row["recommended"] }];
  });
}
function conflicts(value: unknown): { path: string; kind: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = object(item);
    return row && typeof row["path"] === "string" && typeof row["kind"] === "string" ? [{ path: row["path"], kind: row["kind"] }] : [];
  });
}
function newest<T>(items: T[], predicate: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (predicate(items[i]!)) return items[i];
  return undefined;
}
function systemRow(g: Galaxy, systemId: string): SystemRow {
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId });
  if (!system) throw new Refusal(`system '${systemId}' does not exist`);
  return system;
}

/** The galaxy as git names it. */
export function galaxyRef(g: Galaxy): string {
  const landing = landingSettings(g.config);
  return landing.via === "merge" ? landing.branch : `${landing.remote}/${landing.branch}`;
}

export function landingView(g: Galaxy, systemId: string): LandingView {
  const system = systemRow(g, systemId);
  const events = g.db.all<Row>("events.shakedownBySystem", { system_id: systemId }).map(rowToEvent);
  if (system.status === "landed") {
    const event = newest(events, (item) => item.kind === "system.landed");
    const payload = event?.payload ?? {};
    const via = payload["via"] === "merge" || payload["via"] === "pull_request" ? payload["via"] : null;
    return { status: "landed", via, url: string(payload["url"]), number: null, landed_ts: system.landed_ts,
      overruled: findings(payload["overruled"]), note: string(payload["note"]) };
  }
  if (system.landing_event_id !== null) {
    const event = newest(events, (item) => item.kind === "landing.opened");
    const payload = event?.payload ?? {};
    return { status: "awaiting_merge", via: "pull_request", url: string(payload["url"]), number: integer(payload["number"]), landed_ts: null,
      overruled: findings(payload["overruled"]), note: string(payload["note"]) };
  }
  return { status: "none", via: null, url: null, number: null, landed_ts: null, overruled: [], note: null };
}

/** The newest `system.landed` of the system, when it landed by merge. */
export function landedByMerge(g: Galaxy, systemId: string): { branch: string; before: string; after: string; removed: string[]; overruled: number } | null {
  const event = g.db.all<Row>("events.shakedownBySystem", { system_id: systemId }).map(rowToEvent).filter((e) => e.kind === "system.landed").at(-1);
  if (!event || event.payload["via"] !== "merge") return null;
  const p = event.payload; const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return { branch: String(p["branch"] ?? ""), before: String(p["head_before"] ?? ""), after: String(p["head_after"] ?? ""),
    removed: list(p["removed"]).filter((item): item is string => typeof item === "string"), overruled: list(p["overruled"]).length };
}

/** A landing by merge is on record and the galaxy's branch is still where it was: landing the system again finishes the move. */
export function landingUnfinished(g: Galaxy, systemId: string): boolean {
  const on = landedByMerge(g, systemId);
  if (!on || on.before === on.after) return false;
  try { return g.git.revParse(`refs/heads/${on.branch}`) === on.before; } catch { return false; }
}

/**
 * A landing by merge that `ref` does not hold: `behind` when the galaxy's branch is still where it was before the landing.
 * Null when `ref` holds it, and when nothing can be said (not landed by merge, or a landing that moved nothing).
 */
export function landingNotIn(g: Galaxy, systemId: string, ref: string): { branch: string; behind: boolean } | null {
  const on = landedByMerge(g, systemId);
  if (!on || on.before === on.after || g.git.isAncestor(on.after, ref)) return null;
  let behind = false;
  try { behind = g.git.revParse(`refs/heads/${on.branch}`) === on.before; } catch { behind = false; }
  return { branch: on.branch, behind };
}

/**
 * The request a passed shakedown leaves on its system: the owner is asked to land it. It is the system's normal
 * waiting state, not trouble: it stops nothing, a new shakedown answers it (`rerun`) and a landing answers it (`landed`).
 */
export const LAND = "land";
export const SHAKEDOWN_DECISIONS: ReadonlySet<string> = new Set(["galaxy_conflict", "shakedown_rejected", "shakedown_failed", "rate_limited", LAND]);

/** The pending request to land the system, if one is open. */
export function pendingLand(g: Galaxy, systemId: string): { id: number } | undefined {
  return g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: systemId })
    .find((item) => item.kind === LAND && item.target_kind === "system" && item.target_id === systemId);
}
/** For the caller's own transaction: the request to land, opened for the shakedown that passed. Nothing when one is open. */
export function openLand(g: Galaxy, systemId: string, on: { round: number; hq_sha: string | null; galaxy_sha: string | null }): NexusEvent[] {
  if (pendingLand(g, systemId)) return [];
  return [{ kind: "decision.opened", system_id: systemId, payload: { kind: LAND, target_kind: "system", target_id: systemId,
    reasoning: JSON.stringify({ round: on.round, hq_sha: on.hq_sha, galaxy_sha: on.galaxy_sha }) } }];
}
/** For the caller's own transaction: the pending request to land, answered by the landing itself. */
export function resolveLand(g: Galaxy, systemId: string, via: Via): NexusEvent[] {
  const d = pendingLand(g, systemId);
  return d ? [{ kind: "decision.resolved", system_id: systemId, payload: { decision_id: d.id, outcome: "landed", via } }] : [];
}

function refusal(g: Galaxy, system: SystemRow, planets: PlanetRow[], openStart: Event | undefined, landing: LandingView): string | null {
  const id = system.id;
  if (system.status === "landed") return `system ${id} has landed`;
  if (system.status !== "open") return `system ${id} is not open`;
  const assigned = planets.filter((planet) => planet.body_status === "assigned");
  if (assigned.length === 0) return `system ${id} has no planets yet`;
  const delivered = assigned.filter((planet) => planet.delivered_event_id !== null).length;
  if (delivered !== assigned.length) return `${delivered} of ${assigned.length} streams delivered: every stream delivers before the shakedown`;
  for (const planet of assigned) if (planetState(g, planet.id).holdsCargo) return `${planet.stream_id ?? ""} holds cargo that has not reached Fleet HQ`;
  // A task that was assigned and neither docked nor cancelled is work the system still owes.
  for (const planet of assigned) {
    const owed = g.db.all<{ task_id: string | null; body_status: string }>("moons.byPlanet", { planet_id: planet.id }).find((moon) => moon.body_status === "assigned" && moon.task_id !== null);
    if (owed) return `task ${owed.task_id} is not docked or cancelled: every task is settled before the shakedown`;
  }
  for (const planet of assigned) {
    const carrying = g.db.all<VoyageRow>("voyages.carryByPlanet", { planet_id: planet.id }).some((voyage) => voyage.status === "launched" || voyage.status === "working");
    if (carrying) return `a transfer is under way at ${planet.stream_id ?? ""}`;
  }
  const planetIds = new Set(planets.map((planet) => planet.id));
  const flying = g.db.all<VoyageRow>("voyages.inFlight").find((voyage) => (voyage.role === "implement" || voyage.role === "review" || voyage.role === "plan")
    && voyage.planet_id !== null && voyage.planet_id !== undefined && planetIds.has(voyage.planet_id));
  if (flying) return `a ship is in flight in system ${id} (${flying.id})`;
  const decision = g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: id })
    .find((item) => item.target_kind === "system" && item.target_id === id && !SHAKEDOWN_DECISIONS.has(item.kind));
  if (decision) return decision.kind === "main_tree_changed" ? `a main-tree question is open on system ${id}: answer it first`
    : `a decision is open on system ${id} (${reasonWord(decision.kind)}): answer it first`;
  const ref = galaxyRef(g);
  let head: string | null = null;
  try {
    head = g.git.revParse(ref);
  } catch { /* A missing galaxy ref is handled by the shakedown itself. */ }
  if (head !== null) {
    let holds = false;
    try {
      holds = g.git.isAncestor(system.base_sha, head);
    } catch { /* A failed ancestry check refuses below. */ }
    if (!holds) return `system ${id} was cut from a commit the galaxy (${ref}) does not hold: merge that branch into ${ref} first`;
  }
  const stop = stopCovering(g, { systemId: id });
  if (stop) return stopMessage(g, stop);
  if (openStart) {
    const owner = integer(openStart.payload["owner_pid"]);
    if (owner !== null && pidAlive(owner, openStart.ts)) return `a shakedown of system ${id} is under way`;
  }
  if (landing.status === "awaiting_merge") return `system ${id} is awaiting a merge: ${landing.url ?? ""}`;
  return null;
}

function suiteView(events: Event[], round: number): SuiteView | null {
  const event = newest(events, (item) => item.kind === "suite.ran" && roundOf(item) === round);
  if (!event) return null;
  const p = event.payload;
  return { passed: p["passed"] === true, exit_code: integer(p["exit_code"]), duration_ms: integer(p["duration_ms"]) ?? 0,
    timed_out: p["timed_out"] === true, command: string(p["command"]) ?? "", tail: string(p["tail"]) ?? "" };
}

export function shakedownView(g: Galaxy, systemId: string): ShakedownView {
  const system = systemRow(g, systemId);
  const events = g.db.all<Row>("events.shakedownBySystem", { system_id: systemId }).map(rowToEvent);
  const planets = g.db.all<PlanetRow>("planets.bySystem", { system_id: systemId });
  const landing = landingView(g, systemId);
  const start = newest(events, (event) => event.kind === "shakedown.started");
  const startRound = start ? roundOf(start) : 0;
  const closed = start && events.some((event) => event.id > start.id && roundOf(event) === startRound
    && (event.kind === "system.reviewed" || event.kind === "shakedown.stopped" || event.kind === "shakedown.rejected"));
  const openStart = start && !closed ? start : undefined;
  const refusalText = refusal(g, system, planets, openStart, landing);
  const base = { stale: false, hq_sha: null, galaxy_sha: null, suite: null, overview: "", findings: [] as Finding[], check_findings: [] as string[],
    conflict: [] as { path: string; kind: string }[], reason: null, provider: null, voyage_id: null, owner_pid: null, started_ts: null, refusal: refusalText };

  if (openStart) {
    const round = roundOf(openStart);
    // The whole round counts, not only what follows its newest start: a run that carries a round on (its suite result
    // still stands) writes a second start, and the round is then at its reading, not at its beginning.
    const roundEvents = events.filter((event) => roundOf(event) === round);
    const stage = newest(roundEvents, (event) => event.kind === "galaxy.taken_in" || event.kind === "suite.ran") ?? openStart;
    let hqSha = string(openStart.payload["hq_sha"]); let galaxySha: string | null = null;
    const takenIn = newest(roundEvents, (event) => event.kind === "galaxy.taken_in");
    if (takenIn) { hqSha = string(takenIn.payload["hq_sha"]); galaxySha = string(takenIn.payload["galaxy_sha"]); }
    const status: ShakedownStatus = stage.kind === "suite.ran" ? "reading" : stage.kind === "galaxy.taken_in" ? "suite" : "taking_in";
    let provider: string | null = null; let voyageId: string | null = null;
    if (status === "reading") {
      const voyage = newest(g.db.all<VoyageRow>("voyages.shakedownBySystem", { system_id: systemId }), (item) => item.status === "launched" || item.status === "working");
      provider = voyage?.provider ?? null; voyageId = voyage?.id ?? null;
    }
    return { ...base, status, round, hq_sha: hqSha, galaxy_sha: galaxySha, suite: suiteView(events, round), provider, voyage_id: voyageId,
      owner_pid: integer(openStart.payload["owner_pid"]), started_ts: openStart.ts };
  }

  const closing = newest(events, (event) => event.kind === "system.reviewed" || event.kind === "shakedown.rejected"
    || (event.kind === "shakedown.stopped" && event.payload["kind"] !== "recalled" && event.payload["kind"] !== "deferred"));
  if (!closing) return { ...base, status: refusalText === null ? "ready" : "none", round: 0 };
  const round = roundOf(closing); const p = closing.payload; let view: ShakedownView;
  if (closing.kind === "system.reviewed") {
    const result = p["result"] === "passed" || p["result"] === "problems" || p["result"] === "suite_failed" ? p["result"] : "suite_failed";
    view = { ...base, status: result, round, hq_sha: string(p["hq_sha"]), galaxy_sha: string(p["galaxy_sha"]), suite: suiteView(events, round),
      overview: string(p["overview"]) ?? "", findings: findings(p["findings"]), voyage_id: string(p["voyage_id"]) };
  } else if (closing.kind === "shakedown.rejected") {
    view = { ...base, status: "rejected", round, suite: suiteView(events, round), check_findings: strings(p["findings"]), voyage_id: string(p["voyage_id"]) };
  } else if (p["kind"] === "galaxy_conflict") {
    view = { ...base, status: "galaxy_conflict", round, suite: suiteView(events, round), conflict: conflicts(p["files"]) };
  } else {
    view = { ...base, status: "failed", round, suite: suiteView(events, round), reason: string(p["reason"]) };
  }
  if ((view.status === "passed" || view.status === "problems" || view.status === "suite_failed") && system.status === "open") {
    // A suite that ran after the record (a later round that was not recorded) is news the record does not hold.
    if (events.some((event) => event.kind === "suite.ran" && event.id > closing.id)) view.stale = true;
    try { if (g.git.revParse(system.integration_branch) !== view.hq_sha || g.git.revParse(galaxyRef(g)) !== view.galaxy_sha) view.stale = true; }
    catch { view.stale = true; }
  }
  return view;
}

export function shakedownLine(view: ShakedownView, landing: LandingView): string | null {
  if (landing.status === "landed") return `landed ${(landing.landed_ts ?? "").slice(0, 10)}`;
  if (landing.status === "awaiting_merge") return `awaiting merge: ${landing.url ?? ""}`;
  if (view.status === "taking_in") return "shakedown: taking in the galaxy";
  if (view.status === "suite") return "shakedown: running the suite";
  if (view.status === "reading") return `shakedown: the orchestrator is reading${view.provider === null ? "" : ` (${view.provider})`}`;
  const stale = view.stale ? " (stale: run the shakedown again)" : "";
  if (view.status === "passed") return `shakedown passed: ready to land${stale}`;
  if (view.status === "problems") { const n = view.findings.filter((finding) => finding.severity === "blocking").length; return `shakedown found ${n} blocking ${n === 1 ? "problem" : "problems"}${stale}`; }
  if (view.status === "suite_failed") return `shakedown: the suite failed${stale}`;
  if (view.status === "galaxy_conflict") { const n = view.conflict.length; return `the galaxy conflicts with Fleet HQ: ${n} ${n === 1 ? "file" : "files"}`; }
  if (view.status === "rejected") return view.check_findings[0] ? `shakedown rejected: ${view.check_findings[0]}` : "shakedown rejected";
  if (view.status === "failed") return `the shakedown failed: ${view.reason ?? "unknown"}`;
  if (view.status === "ready") return "ready for shakedown";
  return null;
}

export function clearShakedownTrouble(g: Galaxy, systemId: string, outcome: string, via: Via): NexusEvent[] {
  const events: NexusEvent[] = g.db.all<VoyageRow>("voyages.shakedownBySystem", { system_id: systemId })
    .filter((voyage) => voyage.status === "adrift")
    .map((voyage) => ({ kind: "voyage.superseded", system_id: systemId, voyage_id: voyage.id, payload: {} }));
  const decisions = g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: systemId });
  for (const decision of decisions) if (decision.target_kind === "system" && decision.target_id === systemId && SHAKEDOWN_DECISIONS.has(decision.kind)) {
    events.push({ kind: "decision.resolved", system_id: systemId, payload: { decision_id: decision.id, outcome, via } });
  }
  return events;
}
