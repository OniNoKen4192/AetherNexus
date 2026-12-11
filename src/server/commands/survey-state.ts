import { rowToEvent, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import type { Galaxy } from "../galaxy.js";
import { pidAlive } from "../lock.js";
import type { Via } from "./via.js";

export type SurveyStatus = "none" | "in_flight" | "charted" | "rejected" | "adrift";
export type SurveyView = {
  status: SurveyStatus; voyage_id: string | null; tasks: string[]; overview_path: string | null;
  /** rejected: why. charted: what the survey also noted under CONCERNS (it stopped nothing). */
  findings: string[]; kind: "check" | "concerns" | null; reason: string | null; ship: string | null;
  stale: boolean; unrecorded: boolean; rejectionsInARow: number;
};
type Voyage = { id: string; ship_id: string; status: string; report: string | null };
type Rejection = { voyage_id?: unknown; kind?: unknown; findings?: unknown };

function record(value: string | null): Record<string, unknown> | undefined {
  if (!value) return undefined;
  try { const parsed: unknown = JSON.parse(value); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined; }
  catch { return undefined; }
}

export function surveyView(g: Galaxy, planetId: string): SurveyView {
  const planet = g.db.get<{ surveyed_event_id: number | null }>("planets.byId", { id: planetId });
  const voyages = g.db.all<Voyage>("voyages.planByPlanet", { planet_id: planetId });
  const newest = voyages.at(-1); const docked = voyages.filter((v) => v.status === "docked").at(-1);
  const rejectionEvents = g.db.all<Row>("events.kindByPlanet", { kind: "survey.rejected", planet_id: planetId }).map(rowToEvent);
  const rejections = rejectionEvents.map((event) => event.payload as Rejection);
  let rejectionsInARow = 0;
  for (let i = rejections.length - 1; i >= 0 && rejections[i]?.kind === "check"; i--) rejectionsInARow++;
  let rejected: Rejection | undefined; let rejectedAt = 0;
  if (docked) for (let i = rejections.length - 1; i >= 0; i--) {
    if (rejections[i]?.voyage_id === docked.id) { rejected = rejections[i]; rejectedAt = rejectionEvents[i]!.id; break; }
  }
  const unrecorded = docked !== undefined && rejected === undefined;
  const common = { tasks: [] as string[], overview_path: null, findings: [] as string[], kind: null, reason: null, ship: null, stale: false, rejectionsInARow };
  if (planet?.surveyed_event_id != null) {
    const payload = rowToEvent(g.db.get<Row>("events.byId", { id: planet.surveyed_event_id })!).payload;
    return { ...common, status: "charted", voyage_id: typeof payload.voyage_id === "string" ? payload.voyage_id : null,
      tasks: Array.isArray(payload.tasks) ? payload.tasks.filter((x): x is string => typeof x === "string") : [],
      overview_path: typeof payload.overview_path === "string" ? payload.overview_path : null, unrecorded: false,
      findings: Array.isArray(payload.notes) ? payload.notes.filter((x): x is string => typeof x === "string") : [] };
  }
  if (newest && (newest.status === "launched" || newest.status === "working")) {
    const ship = g.db.get<{ name: string }>("ships.byId", { id: newest.ship_id });
    const launch = g.db.all<Row>("events.byVoyage", { voyage_id: newest.id }).map(rowToEvent).find((event) => event.kind === "voyage.launched");
    const owner = Number(launch?.payload.owner_pid);
    return { ...common, status: "in_flight", voyage_id: newest.id, ship: ship?.name ?? null, stale: owner !== process.pid && !pidAlive(owner, launch?.ts), unrecorded };
  }
  if (newest?.status === "adrift") {
    const raw = record(newest.report)?.adrift;
    const reason = raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as { reason?: unknown }).reason === "string" ? (raw as { reason: string }).reason : "unknown";
    return { ...common, status: "adrift", voyage_id: newest.id, reason, unrecorded };
  }
  // A rejection the owner answered by taking the tasks in hand is history, not the planet's state.
  if (docked && rejected && rejectedAt > takenInHandAt(g, planetId)) {
    const kind = rejected.kind === "check" || rejected.kind === "concerns" ? rejected.kind : null;
    const findings = Array.isArray(rejected.findings) ? rejected.findings.filter((x: unknown): x is string => typeof x === "string") : [];
    return { ...common, status: "rejected", voyage_id: docked.id, kind, findings, unrecorded: false };
  }
  return { ...common, status: "none", voyage_id: null, unrecorded };
}

/** The id of the newest `planet.amended` that left the planet's tasks to the owner (0: never). */
function takenInHandAt(g: Galaxy, planetId: string): number {
  const amended = g.db.all<Row>("events.kindByPlanet", { kind: "planet.amended", planet_id: planetId }).map(rowToEvent);
  for (let i = amended.length - 1; i >= 0; i--) if (amended[i]!.payload.tasks_from === "hand") return amended[i]!.id;
  return 0;
}

/** Decisions on a planet that are about its survey and nothing else: a new survey answers them, and so does taking the tasks in hand. */
const SURVEY_DECISIONS = new Set(["survey_rejected", "territory_concern", "rate_limited"]);

/**
 * What sets a planet's last survey aside, for the caller's own transaction: an adrift survey ship is superseded and
 * released, and the survey's decisions are resolved with `outcome` (`resent` for a new survey, `by_hand` for an amend).
 */
export function setSurveyAside(g: Galaxy, planetId: string, scope: { system_id: string; planet_id: string }, outcome: "resent" | "by_hand", via: Via): NexusEvent[] {
  const cur = surveyView(g, planetId); const events: NexusEvent[] = [];
  if (cur.status === "adrift" && cur.voyage_id) {
    const parked = g.db.get<Voyage>("voyages.byId", { id: cur.voyage_id })!;
    const pscope = { ...scope, voyage_id: parked.id, ship_id: parked.ship_id };
    events.push({ kind: "voyage.superseded", ...pscope, payload: {} }, { kind: "ship.released", ...pscope, payload: { voyage_id: parked.id, outcome: "superseded" } });
  }
  for (const d of g.db.all<{ id: number; kind: string }>("decisions.pendingByTarget", { target_id: planetId })) {
    if (SURVEY_DECISIONS.has(d.kind) || (d.kind === "adrift" && cur.status === "adrift")) {
      events.push({ kind: "decision.resolved", ...scope, payload: { decision_id: d.id, outcome, via } });
    }
  }
  return events;
}

/** A pending main_tree_changed decision whose target is the planet itself. */
export function pendingPlanetTree(g: Galaxy, planetId: string): { id: number; reasoning: string } | undefined {
  const rows = g.db.all<{ id: number; kind: string; target_kind: string; target_id: string; reasoning: string | null }>("decisions.pendingByTarget", { target_id: planetId });
  const row = rows.find((item) => item.kind === "main_tree_changed" && item.target_kind === "planet" && item.target_id === planetId);
  return row ? { id: row.id, reasoning: row.reasoning ?? "" } : undefined;
}
