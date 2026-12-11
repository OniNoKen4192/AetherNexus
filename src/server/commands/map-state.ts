import { rowToEvent, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import type { MapStream } from "../../validate/map-check.js";
import type { Galaxy } from "../galaxy.js";
import { pidAlive } from "../lock.js";
import type { Via } from "./via.js";

export type MapStatus = "none" | "drawing" | "ready" | "rejected" | "questions" | "failed" | "approved";
export type MapView = {
  status: MapStatus;
  voyage_id: string | null;
  provider: string | null;
  streams: (MapStream & { stage: number })[];
  overview: string | null;
  brief: string | null;
  findings: string[];
  notes: string[];
  note: string | null;
  edited: boolean;
  assigned: number;
  map_from: "orchestrator" | "hand";
  discarded: boolean;
  ended: "out_of_fuel" | "recalled" | null;
  stale: boolean;
  unrecorded: boolean;
  rejectionsInARow: number;
};

type Voyage = { id: string; provider: string | null; status: string; report: string | null; last_event_id: number };
type System = { map_event_id: number | null; map_from: "orchestrator" | "hand" | null };

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function streams(value: unknown): MapStream[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = object(item);
    if (!row || typeof row["id"] !== "string" || typeof row["mission"] !== "string" || typeof row["provides"] !== "string"
      || !Array.isArray(row["territory"]) || !Array.isArray(row["dependsOn"])) return [];
    return [{ id: row["id"], mission: row["mission"], provides: row["provides"], territory: strings(row["territory"]), dependsOn: strings(row["dependsOn"]) }];
  });
}

function staged(input: MapStream[]): (MapStream & { stage: number })[] {
  const byId = new Map(input.map((stream) => [stream.id, stream]));
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const stage = (id: string): number => {
    const known = memo.get(id); if (known !== undefined) return known;
    const stream = byId.get(id); if (!stream || visiting.has(id)) return 1;
    visiting.add(id);
    const dependencies = stream.dependsOn.filter((dependency) => byId.has(dependency));
    const value = dependencies.length === 0 ? 1 : 1 + Math.max(...dependencies.map(stage));
    visiting.delete(id); memo.set(id, value); return value;
  };
  return input.map((stream) => ({ ...stream, stage: stage(stream.id) }));
}

function reportReason(report: string | null): string {
  if (!report) return "unknown";
  try {
    const parsed = object(JSON.parse(report)); const adrift = object(parsed?.["adrift"]);
    return typeof adrift?.["reason"] === "string" ? adrift["reason"] : "unknown";
  } catch { return "unknown"; }
}

function voyageProvider(voyages: Voyage[], voyageId: string | null): string | null {
  return voyageId === null ? null : voyages.find((voyage) => voyage.id === voyageId)?.provider ?? null;
}

function newestMatching<T>(items: T[], predicate: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (predicate(items[i]!)) return items[i];
  return undefined;
}

/** Whether the newest drawing was sent after this event. A discard supersedes a failed drawing in its own transaction,
 *  so that drawing's last event is newer than the discard; only a launch after it means the owner asked again. */
function launchedAfter(g: Galaxy, voyage: { id: string } | undefined, eventId: number): boolean {
  if (!voyage) return false;
  const launch = g.db.all<Row>("events.byVoyage", { voyage_id: voyage.id }).map(rowToEvent).find((event) => event.kind === "voyage.launched");
  return launch !== undefined && launch.id > eventId;
}

function redrawNote(events: ReturnType<typeof rowToEvent>[]): string | null {
  const discardedAt = newestMatching(events, (event) => event.kind === "map.set_aside" && event.payload["outcome"] === "discarded")?.id ?? 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.id <= discardedAt) break;
    if (event.kind === "map.set_aside" && event.payload["outcome"] === "redrawn"
      && typeof event.payload["note"] === "string" && event.payload["note"].length > 0) return event.payload["note"];
  }
  return null;
}

export function mapView(g: Galaxy, systemId: string): MapView {
  const system = g.db.get<System>("systems.byId", { id: systemId });
  const voyages = g.db.all<Voyage>("voyages.mapBySystem", { system_id: systemId });
  const events = g.db.all<Row>("events.mapBySystem", { system_id: systemId }).map(rowToEvent);
  const newestVoyage = voyages.at(-1);
  const newestDocked = voyages.filter((voyage) => voyage.status === "docked").at(-1);
  let rejectionsInARow = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.kind !== "map.rejected" || event.payload["kind"] !== "check") break;
    rejectionsInARow++;
  }
  const newestEvent = events.at(-1);
  const discarded = newestEvent?.kind === "map.set_aside" && newestEvent.payload["outcome"] === "discarded"
    && !launchedAfter(g, voyages.at(-1), newestEvent.id);
  const note = redrawNote(events);
  const hasRecord = newestDocked ? events.some((event) => (event.kind === "map.drawn" || event.kind === "map.rejected") && event.payload["voyage_id"] === newestDocked.id) : false;
  const setAsideAfterDock = newestDocked ? events.some((event) => event.kind === "map.set_aside" && event.id > newestDocked.last_event_id) : false;
  const unrecorded = newestDocked !== undefined && !hasRecord && !setAsideAfterDock;
  const common = {
    provider: null, streams: [] as (MapStream & { stage: number })[], overview: null, brief: null, findings: [] as string[], notes: [] as string[], note,
    edited: false, assigned: 0, map_from: system?.map_from === "orchestrator" ? "orchestrator" as const : "hand" as const,
    discarded, ended: null, stale: false, unrecorded, rejectionsInARow,
  };

  if (system?.map_event_id != null) {
    const row = g.db.get<Row>("events.byId", { id: system.map_event_id });
    const payload = row ? rowToEvent(row).payload : {};
    const voyageId = typeof payload["voyage_id"] === "string" ? payload["voyage_id"] : null;
    const finalStreams = streams(payload["streams"]);
    const assignedIds = new Set(g.db.all<Row>("planets.bySystem", { system_id: systemId })
      .filter((planet) => planet["body_status"] === "assigned" && typeof planet["stream_id"] === "string")
      .map((planet) => planet["stream_id"] as string));
    return { ...common, status: "approved", voyage_id: voyageId, provider: voyageProvider(voyages, voyageId), streams: staged(finalStreams),
      overview: typeof payload["overview"] === "string" ? payload["overview"] : null,
      brief: typeof payload["brief"] === "string" ? payload["brief"] : null, edited: payload["edited"] === true,
      assigned: finalStreams.filter((stream) => assignedIds.has(stream.id)).length, unrecorded: false, ended: null };
  }

  if (newestVoyage && (newestVoyage.status === "launched" || newestVoyage.status === "working")) {
    const launch = g.db.all<Row>("events.byVoyage", { voyage_id: newestVoyage.id }).map(rowToEvent).find((event) => event.kind === "voyage.launched");
    const owner = Number(launch?.payload["owner_pid"]);
    return { ...common, status: "drawing", voyage_id: newestVoyage.id, provider: newestVoyage.provider,
      stale: owner !== process.pid && !pidAlive(owner, launch?.ts), ended: null };
  }

  type Fact = { id: number; kind: "drawn" | "rejected" | "failed" | "aside"; event?: ReturnType<typeof rowToEvent>; voyage?: Voyage };
  const facts: Fact[] = [];
  for (const event of events) {
    if (event.kind === "map.drawn") facts.push({ id: event.id, kind: "drawn", event });
    else if (event.kind === "map.rejected") facts.push({ id: event.id, kind: "rejected", event });
    else if (event.kind === "map.set_aside") facts.push({ id: event.id, kind: "aside", event });
  }
  for (const voyage of voyages) if (voyage.status === "adrift") facts.push({ id: voyage.last_event_id, kind: "failed", voyage });
  const deciding = facts.sort((a, b) => a.id - b.id).at(-1);
  const ended = newestVoyage && (newestVoyage.status === "out_of_fuel" || newestVoyage.status === "recalled")
    && (!deciding || newestVoyage.last_event_id > deciding.id) ? newestVoyage.status : null;
  if (deciding?.kind === "drawn") {
    const payload = deciding.event!.payload; const voyageId = typeof payload["voyage_id"] === "string" ? payload["voyage_id"] : null;
    return { ...common, status: "ready", voyage_id: voyageId, provider: voyageProvider(voyages, voyageId), streams: staged(streams(payload["streams"])),
      overview: typeof payload["overview"] === "string" ? payload["overview"] : null,
      brief: typeof payload["brief"] === "string" ? payload["brief"] : null, notes: strings(payload["notes"]), ended };
  }
  if (deciding?.kind === "rejected") {
    const payload = deciding.event!.payload; const voyageId = typeof payload["voyage_id"] === "string" ? payload["voyage_id"] : null;
    const status = payload["kind"] === "questions" ? "questions" : "rejected";
    return { ...common, status, voyage_id: voyageId, provider: voyageProvider(voyages, voyageId), findings: strings(payload["findings"]), ended };
  }
  if (deciding?.kind === "failed") {
    return { ...common, status: "failed", voyage_id: deciding.voyage!.id, provider: deciding.voyage!.provider,
      findings: [reportReason(deciding.voyage!.report)], ended };
  }
  return { ...common, status: "none", voyage_id: null, ended };
}

export function mapHistory(g: Galaxy, systemId: string): { lastMap: { overview: string; streams: MapStream[]; brief: string | null } | null; note: string | null; findings: string[]; questions: string[] } {
  const all = g.db.all<Row>("events.mapBySystem", { system_id: systemId }).map(rowToEvent);
  const discardAt = newestMatching(all, (event) => event.kind === "map.set_aside" && event.payload["outcome"] === "discarded")?.id ?? 0;
  const events = all.filter((event) => event.id > discardAt);
  const drawn = newestMatching(events, (event) => event.kind === "map.drawn");
  const check = newestMatching(events, (event) => event.kind === "map.rejected" && event.payload["kind"] === "check");
  const question = newestMatching(events, (event) => event.kind === "map.rejected" && event.payload["kind"] === "questions");
  const lastMap = drawn ? { overview: typeof drawn.payload["overview"] === "string" ? drawn.payload["overview"] : "", streams: streams(drawn.payload["streams"]), brief: null as string | null } : null;
  if (lastMap) Object.defineProperty(lastMap, "brief", { value: typeof drawn!.payload["brief"] === "string" ? drawn!.payload["brief"] : null, enumerable: false });
  return {
    lastMap,
    note: redrawNote(all),
    findings: check && (!drawn || check.id > drawn.id) ? strings(check.payload["findings"]) : [],
    questions: question && (!drawn || question.id > drawn.id) ? strings(question.payload["findings"]) : [],
  };
}

export const MAP_DECISIONS: ReadonlySet<string> = new Set(["approve_map", "map_rejected", "map_questions", "map_failed", "rate_limited"]);

export function clearMapTrouble(g: Galaxy, systemId: string, outcome: string, via: Via): NexusEvent[] {
  const events: NexusEvent[] = g.db.all<Voyage>("voyages.mapBySystem", { system_id: systemId })
    .filter((voyage) => voyage.status === "adrift")
    .map((voyage) => ({ kind: "voyage.superseded", system_id: systemId, voyage_id: voyage.id, payload: {} }));
  const decisions = g.db.all<{ id: number; kind: string; target_kind: string; target_id: string }>("decisions.pendingByTarget", { target_id: systemId });
  for (const decision of decisions) if (decision.target_kind === "system" && decision.target_id === systemId && MAP_DECISIONS.has(decision.kind)) {
    events.push({ kind: "decision.resolved", system_id: systemId, payload: { decision_id: decision.id, outcome, via } });
  }
  return events;
}

export function setMapAside(g: Galaxy, systemId: string, outcome: "redrawn" | "discarded" | "by_hand", via: Via, note?: string): NexusEvent[] {
  const view = mapView(g, systemId); const trouble = clearMapTrouble(g, systemId, outcome, via);
  const stands = view.status === "ready" || view.status === "rejected" || view.status === "questions" || view.status === "failed"
    || view.unrecorded || view.ended !== null || trouble.length > 0 || outcome === "redrawn";
  if (!stands) return [];
  const trimmed = typeof note === "string" ? note.trim() : "";
  return [{ kind: "map.set_aside", system_id: systemId, payload: { outcome, ...(trimmed ? { note: trimmed } : {}) } }, ...trouble];
}

export function pendingSystemTree(g: Galaxy, systemId: string): { id: number; reasoning: string } | undefined {
  const rows = g.db.all<{ id: number; kind: string; target_kind: string; target_id: string; reasoning: string | null }>("decisions.pendingByTarget", { target_id: systemId });
  const row = rows.find((item) => item.kind === "main_tree_changed" && item.target_kind === "system" && item.target_id === systemId);
  return row ? { id: row.id, reasoning: row.reasoning ?? "" } : undefined;
}

export function mapLine(view: MapView): string {
  if (view.status === "approved") return view.assigned === view.streams.length ? "map approved" : `map approved, ${view.assigned} of ${view.streams.length} planets assigned`;
  if (view.status === "drawing") return `drawing the map (${view.provider})`;
  if (view.status === "ready") return "map ready for approval";
  if (view.status === "rejected") return view.findings[0] ? `map rejected: ${view.findings[0]}` : "map rejected";
  if (view.status === "questions") return view.findings[0] ? `the orchestrator has questions: ${view.findings[0]}` : "the orchestrator has questions";
  if (view.status === "failed") return `the drawing failed: ${view.findings[0] ?? "unknown"}`;
  return "no map yet";
}
