import { reasonLine } from "../../core/words.js";
import { rowToEvent, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import type { CourseProspect, CourseSector } from "../../validate/course-check.js";
import type { Galaxy } from "../galaxy.js";
import { pidAlive } from "../lock.js";
import type { Via } from "./via.js";
import type { ExpeditionFacts } from "./expedition-facts.js";

export type CourseStatus = "none" | "plotting" | "ready" | "rejected" | "questions" | "failed" | "set" | "discarded";
export type CourseBody = { debrief: string; overview: string; sectors: CourseSector[]; prospects: CourseProspect[]; drops: string[]; order: string[];
  expedition: { prospects: string[]; why: string } | null };
export type CourseView = {
  status: CourseStatus; voyage_id: string | null; round: number; provider: string | null;
  course: CourseBody | null; facts: ExpeditionFacts | null; notes: string[]; findings: string[];
  unrecorded: boolean; ended: string | null; stale: string | null; dead: boolean; debrief_due: string | null;
  counts: { sighted: number; changed: number; dropped: number; expedition: number };
};

type Voyage = { id: string; round: number; provider: string | null; status: string; report: string | null; last_event_id: number };
type Event = ReturnType<typeof rowToEvent>;

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function strings(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }
function newest<T>(items: T[], predicate: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (predicate(items[i]!)) return items[i];
  return undefined;
}
function reportReason(report: string | null): string {
  if (!report) return "unknown";
  try { return typeof object(object(JSON.parse(report))?.["adrift"])?.["reason"] === "string"
    ? object(object(JSON.parse(report))?.["adrift"])!["reason"] as string : "unknown"; } catch { return "unknown"; }
}
function launchedAfter(g: Galaxy, voyage: Voyage | undefined, eventId: number): boolean {
  if (!voyage) return false;
  const launch = g.db.all<Row>("events.byVoyage", { voyage_id: voyage.id }).map(rowToEvent).find((event) => event.kind === "voyage.launched");
  return launch !== undefined && launch.id > eventId;
}
function body(payload: Record<string, unknown>): CourseBody {
  const sectors = Array.isArray(payload["sectors"]) ? payload["sectors"].flatMap((value) => {
    const row = object(value); return row && typeof row["id"] === "string" && typeof row["title"] === "string" && typeof row["goal"] === "string"
      ? [{ id: row["id"], title: row["title"], goal: row["goal"] }] : [];
  }) : [];
  const prospects = Array.isArray(payload["prospects"]) ? payload["prospects"].flatMap((value) => {
    const row = object(value); if (!row || typeof row["id"] !== "string" || typeof row["title"] !== "string" || typeof row["purpose"] !== "string") return [];
    const sector = typeof row["sector"] === "string" || row["sector"] === null ? row["sector"] : undefined;
    const buildsOn = Array.isArray(row["buildsOn"]) ? strings(row["buildsOn"]) : undefined;
    return [{ id: row["id"], title: row["title"], purpose: row["purpose"], sector, buildsOn }];
  }) : [];
  const expedition = object(payload["expedition"]);
  return { debrief: typeof payload["debrief"] === "string" ? payload["debrief"] : "", overview: typeof payload["overview"] === "string" ? payload["overview"] : "",
    sectors, prospects, drops: strings(payload["drops"]), order: strings(payload["order"]), expedition: expedition
      ? { prospects: strings(expedition["prospects"]), why: typeof expedition["why"] === "string" ? expedition["why"] : "" } : null };
}
function providerOf(voyages: Voyage[], voyageId: unknown): string | null {
  return typeof voyageId === "string" ? voyages.find((voyage) => voyage.id === voyageId)?.provider ?? null : null;
}

export function courseView(g: Galaxy): CourseView {
  const events = g.db.all<Row>("events.courseLog").map(rowToEvent);
  const voyages = g.db.all<Voyage>("voyages.courseAll"); const newestVoyage = voyages.at(-1); const newestDocked = voyages.filter((v) => v.status === "docked").at(-1);
  const hasRecord = newestDocked ? events.some((event) => (event.kind === "course.plotted" || event.kind === "course.rejected") && event.payload["voyage_id"] === newestDocked.id) : false;
  const setAsideAfterDock = newestDocked ? events.some((event) => event.kind === "course.set_aside" && event.id > newestDocked.last_event_id) : false;
  const unrecorded = newestDocked !== undefined && !hasRecord && !setAsideAfterDock;
  const debriefDue = (() => {
    const count = g.db.get<{ n: number }>("expeditions.count")?.n ?? 0; if (count === 0) return null;
    const id = `E-${count}`; const expedition = g.db.get<{ status: string }>("expeditions.byId", { id }); if (expedition?.status !== "returned") return null;
    const returned = newest(events, (event) => event.kind === "expedition.returned" && event.payload["id"] === id); if (!returned) return null;
    return events.some((event) => event.kind === "course.set" && event.id > returned.id && event.payload["expedition_id"] === id) ? null : id;
  })();
  const base = { voyage_id: newestVoyage?.id ?? null, round: newestVoyage?.round ?? 0, provider: null, course: null, facts: null, notes: [] as string[], findings: [] as string[],
    unrecorded, ended: null, stale: null, dead: false, debrief_due: debriefDue, counts: { sighted: 0, changed: 0, dropped: 0, expedition: 0 } };
  if (newestVoyage && (newestVoyage.status === "launched" || newestVoyage.status === "working")) {
    const launch = g.db.all<Row>("events.byVoyage", { voyage_id: newestVoyage.id }).map(rowToEvent).find((event) => event.kind === "voyage.launched");
    const owner = Number(launch?.payload["owner_pid"]);
    return { ...base, status: "plotting", provider: newestVoyage.provider, dead: owner !== process.pid && !pidAlive(owner, launch?.ts) };
  }
  type Fact = { id: number; kind: "plotted" | "rejected" | "set" | "failed" | "aside"; event?: Event; voyage?: Voyage };
  const facts: Fact[] = [];
  for (const event of events) {
    if (event.kind === "course.plotted") facts.push({ id: event.id, kind: "plotted", event });
    else if (event.kind === "course.rejected") facts.push({ id: event.id, kind: "rejected", event });
    else if (event.kind === "course.set") facts.push({ id: event.id, kind: "set", event });
    else if (event.kind === "course.set_aside") facts.push({ id: event.id, kind: "aside", event });
  }
  for (const voyage of voyages) if (voyage.status === "adrift") facts.push({ id: voyage.last_event_id, kind: "failed", voyage });
  const deciding = facts.sort((a, b) => a.id - b.id).at(-1);
  const ended = newestVoyage && (newestVoyage.status === "out_of_fuel" || newestVoyage.status === "recalled") && (!deciding || newestVoyage.last_event_id > deciding.id) ? newestVoyage.status : null;
  let status: CourseStatus = "none", course: CourseBody | null = null, payload: Record<string, unknown> = {}, findings: string[] = [], notes: string[] = [], provider: string | null = null;
  if (deciding?.kind === "plotted" || deciding?.kind === "set") {
    status = deciding.kind === "plotted" ? "ready" : "set"; payload = deciding.event!.payload; course = body(payload); provider = providerOf(voyages, payload["voyage_id"]); notes = status === "ready" ? strings(payload["notes"]) : [];
  } else if (deciding?.kind === "rejected") {
    payload = deciding.event!.payload; status = payload["kind"] === "questions" ? "questions" : "rejected"; findings = strings(payload["findings"]); provider = providerOf(voyages, payload["voyage_id"]);
  } else if (deciding?.kind === "failed") {
    status = "failed"; findings = [reportReason(deciding.voyage!.report)]; provider = deciding.voyage!.provider;
  } else if (deciding?.kind === "aside" && deciding.event!.payload["outcome"] === "discarded" && !launchedAfter(g, newestVoyage, deciding.id)) status = "discarded";
  const storedFacts = (status === "ready" || status === "set") && object(payload["facts"]) ? payload["facts"] as ExpeditionFacts : null;
  let stale: string | null = null;
  if (status === "ready") {
    // Counted from when this plotting was asked for, not from when it came back: what the orchestrator read is as old as
    // the request, so an expedition that returned or set out during the flight is news the course does not hold.
    const asked = newest(events, (event) => event.kind === "course.requested" && event.id < deciding!.id && event.payload["round"] === payload["round"])?.id ?? deciding!.id;
    const returned = newest(events, (event) => event.kind === "expedition.returned" && event.id > asked);
    const setOut = newest(events, (event) => event.kind === "expedition.set_out" && event.id > asked);
    if (returned && typeof returned.payload["id"] === "string") stale = `expedition ${returned.payload["id"]} has returned since this course was plotted`;
    else if (course!.expedition !== null && setOut && typeof setOut.payload["id"] === "string") stale = `expedition ${setOut.payload["id"]} has set out since this course was plotted`;
  }
  const known = course ? course.prospects.map((prospect) => g.db.get<Row>("prospects.byId", { id: prospect.id }) !== undefined) : [];
  const counts = course ? { sighted: known.filter((value) => !value).length, changed: known.filter(Boolean).length, dropped: course.drops.length, expedition: course.expedition?.prospects.length ?? 0 } : base.counts;
  return { ...base, status, provider, course, facts: storedFacts, notes, findings, ended, stale, counts };
}

export function courseLine(view: CourseView, opts: { rung: string }): string {
  if (view.status === "plotting" && view.dead) return "the plotting of the course stopped with its process: plot a course again or discard it";
  if (view.status === "plotting") return `plotting a course (${view.provider})`;
  if (view.status === "ready" && view.stale) return `a course is waiting but ${view.stale}: plot it again or discard it`;
  if (view.status === "ready") {
    const parts = [view.counts.sighted ? `${view.counts.sighted} new prospect${view.counts.sighted === 1 ? "" : "s"}` : "", view.counts.changed ? `${view.counts.changed} changed` : "",
      view.counts.expedition ? `an expedition of ${view.counts.expedition}` : ""].filter(Boolean);
    return parts.length ? `a course is ready for you: ${parts.join(", ")} (nexus course show)` : "a course is ready for you (nexus course show)";
  }
  if (view.status === "rejected") return `course rejected${view.findings[0] ? `: ${view.findings[0]}` : ""}`;
  if (view.status === "questions") return `the orchestrator has questions${view.findings[0] ? `: ${view.findings[0]}` : ""}`;
  if (view.status === "failed") return `plotting the course failed: ${reasonLine(view.findings[0] ?? "unknown")}`;
  if (view.debrief_due !== null && (view.status === "none" || view.status === "set" || view.status === "discarded") && opts.rung !== "highways" && opts.rung !== "autopilot") return `expedition ${view.debrief_due} has returned: plot a course when you like`;
  return "";
}

export function courseHistory(g: Galaxy): { text: string | null; note: string | null; lastCourse: CourseBody | null; findings: string[]; questions: string[]; askedBy: "owner" | "return" | null } {
  const all = g.db.all<Row>("events.courseLog").map(rowToEvent);
  const discardAt = newest(all, (event) => event.kind === "course.set_aside" && event.payload["outcome"] === "discarded")?.id ?? 0;
  const setAt = newest(all, (event) => event.kind === "course.set")?.id ?? 0; const events = all.filter((event) => event.id > Math.max(discardAt, setAt));
  const request = newest(events, (event) => event.kind === "course.requested"); const plotted = newest(events, (event) => event.kind === "course.plotted");
  const check = newest(events, (event) => event.kind === "course.rejected" && event.payload["kind"] === "check");
  const question = newest(events, (event) => event.kind === "course.rejected" && event.payload["kind"] === "questions");
  const replot = newest(events, (event) => event.kind === "course.set_aside" && event.payload["outcome"] === "replotted" && typeof event.payload["note"] === "string" && event.payload["note"].length > 0);
  const textRequest = newest(events, (event) => event.kind === "course.requested" && typeof event.payload["text"] === "string" && event.payload["text"].length > 0);
  return { text: textRequest ? textRequest.payload["text"] as string : null, note: replot ? replot.payload["note"] as string : null, lastCourse: plotted ? body(plotted.payload) : null,
    findings: check && (!plotted || check.id > plotted.id) ? strings(check.payload["findings"]) : [], questions: question && (!plotted || question.id > plotted.id) ? strings(question.payload["findings"]) : [],
    askedBy: request?.payload["asked_by"] === "owner" || request?.payload["asked_by"] === "return" ? request.payload["asked_by"] : null };
}

export const COURSE_DECISIONS: ReadonlySet<string> = new Set(["set_course", "course_rejected", "course_questions", "course_failed", "rate_limited"]);
export function clearCourseTrouble(g: Galaxy, outcome: string, via: Via): NexusEvent[] {
  const events: NexusEvent[] = g.db.all<Voyage>("voyages.courseAll").filter((voyage) => voyage.status === "adrift").map((voyage) => ({ kind: "voyage.superseded", voyage_id: voyage.id, payload: {} }));
  const decisions = g.db.all<{ id: number; kind: string; target_kind: string; target_id: string }>("decisions.pendingByTarget", { target_id: "" });
  for (const decision of decisions) if (decision.target_kind === "galaxy" && decision.target_id === "" && COURSE_DECISIONS.has(decision.kind)) events.push({ kind: "decision.resolved", payload: { decision_id: decision.id, outcome, via } });
  return events;
}
export function setCourseAside(g: Galaxy, outcome: "replotted" | "discarded", via: Via, note?: string): NexusEvent[] {
  const view = courseView(g); const trouble = clearCourseTrouble(g, outcome, via);
  const stands = view.status === "ready" || view.status === "rejected" || view.status === "questions" || view.status === "failed" || view.unrecorded || view.ended !== null || trouble.length > 0 || outcome === "replotted";
  if (!stands) return []; const trimmed = typeof note === "string" ? note.trim() : "";
  return [{ kind: "course.set_aside", payload: { outcome, ...(trimmed ? { note: trimmed } : {}) } }, ...trouble];
}
export function pendingGalaxyTree(g: Galaxy): { id: number; reasoning: string } | undefined {
  const rows = g.db.all<{ id: number; kind: string; target_kind: string; target_id: string; reasoning: string | null }>("decisions.pendingByTarget", { target_id: "" });
  const row = rows.find((item) => item.kind === "main_tree_changed" && item.target_kind === "galaxy" && item.target_id === "");
  return row ? { id: row.id, reasoning: row.reasoning ?? "" } : undefined;
}
