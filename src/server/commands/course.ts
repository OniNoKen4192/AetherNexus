import path from "node:path";
import { landingSettings } from "../../config/schema.js";
import { append, appendAll, appendSteps, rowToEvent, type EventRow, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import type { AgentEvent, CourseReport } from "../../providers/adapter.js";
import { courseCheck, parseCourse, renderCourse, type ParsedCourse } from "../../validate/course-check.js";
import { galaxyFailEvents, promptPath, refuseIfAtCap, refuseIfSkyFull, renderPrompt, runVoyage } from "../dispatch.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { chooseProvider } from "../limiter/limiter.js";
import { pidAlive } from "../lock.js";
import { courseFindings, courseSteps, type CourseChanges } from "./course-apply.js";
import { clearCourseTrouble, courseHistory, courseLine, courseView, pendingGalaxyTree, setCourseAside, type CourseView } from "./course-state.js";
import { expeditionFacts, factsText } from "./expedition-facts.js";
import { settleExpedition } from "./expedition-return.js";
import { expeditionView, frontierView } from "./frontier-state.js";
import { stopCovering, stopMessage } from "./traffic.js";
import { viaOf, type Via } from "./via.js";

export type CourseResult =
  | { outcome: "plotted"; voyageId: string; decisionId: number; counts: CourseView["counts"]; notes: string[]; flew?: boolean }
  | { outcome: "rejected"; voyageId: string; kind: "check" | "questions"; findings: string[]; decisionId: number | null }
  | { outcome: "failed" | "out_of_fuel" | "recalled"; voyageId: string; reason: string }
  | { outcome: "tree_question"; voyageId: string; decisionId: number };
export type PlotInput = { text?: string; note?: string; provider?: string; override?: boolean; via?: Via; askedBy?: "owner" | "return";
  onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; onLaunched?: (voyageId: string) => void; timeoutMs?: number; recallPollMs?: number };

type VoyageRow = { id: string; role: string; status: string; provider: string | null; report: string | null; round: number; last_event_id: number };
type DecisionRow = { id: number; kind: string; target_kind: string; target_id: string; reasoning: string | null; status: string };
const TREE_FINDING = "the main tree changed while the course was plotted";
const lines = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter(Boolean);
const voyages = (g: Galaxy): VoyageRow[] => g.db.all<VoyageRow>("voyages.courseAll");
const events = (g: Galaxy) => g.db.all<Row>("events.courseLog").map(rowToEvent);

export function galaxyWorktree(g: Galaxy): { dir: string; sha: string; from: string } {
  const landing = landingSettings(g.config); const dir = path.join(g.paths.worktrees, "galaxy");
  let sha: string; let from: string;
  if (landing.via === "merge") {
    try { sha = g.git.revParse(`refs/heads/${landing.branch}`); }
    catch { throw new Refusal(`the galaxy's branch '${landing.branch}' does not exist, so no course is plotted: set landing.branch to the branch systems land on`); }
    from = g.git.currentBranch() === landing.branch ? "main tree" : landing.branch;
  } else {
    from = `${landing.remote}/${landing.branch}`;
    try { g.git.fetchRemote(landing.remote); sha = g.git.revParse(`refs/remotes/${landing.remote}/${landing.branch}`); }
    catch (error) { throw new Refusal(`${from} could not be fetched, so no course is plotted: ${String((error as Error).message).split(/\r?\n/)[0]}`); }
  }
  g.git.worktreeAddDetached(dir, sha);
  g.git.resetWorktreeTo(dir, sha);
  return { dir, sha, from };
}

export function courseRefusal(g: Galaxy, opts: { replot?: boolean } = {}): string | null {
  const stop = stopCovering(g, { systemId: null, planetId: null, moonId: null });
  if (stop) return stopMessage(g, stop);
  const view = courseView(g);
  if (view.status === "plotting" && !view.dead) return "a course is being plotted";
  if (!opts.replot && view.status === "ready" && view.stale === null) return "a course is waiting: set it, plot it again with a note, or discard it";
  const history = courseHistory(g);
  if (opts.replot && !history.lastCourse && history.findings.length === 0 && history.questions.length === 0) return "there is no course to plot again — plot one first";
  const tree = pendingGalaxyTree(g);
  if (tree) return treeRefusal(tree);
  return null;
}

function historyText(g: Galaxy, note?: string): string {
  const history = courseHistory(g); const parts: string[] = [];
  if (history.lastCourse) parts.push(`### The last course that came back\n\n${renderCourse({ status: "PLOTTED", ...history.lastCourse, questions: "" }).trim()}`);
  const said = note ?? history.note;
  if (said) parts.push(`### The owner's note\n\n${said}`);
  if (history.findings.length) parts.push(`### Why the last course was turned away\n\n${history.findings.map((x) => `- ${x}`).join("\n")}`);
  if (history.questions.length) parts.push(`### The questions asked last time\n\n${history.questions.map((x) => `- ${x}`).join("\n")}\n\nThe owner's note, when there is one, answers them.`);
  return parts.length ? `## What came before\n\n${parts.join("\n\n")}\n\n` : "";
}

function coursePrompt(g: Galaxy, round: number, text: string | null, debriefId: string | null, note?: string): string {
  const frontier = frontierView(g); const expedition = expeditionView(g);
  const openSectors = frontier.sectors.filter((s) => s.status === "open").map((s) => `${s.id}: ${s.title} — ${s.goal}`).join("\n") || "none";
  const closedSectors = frontier.sectors.filter((s) => s.status === "closed").map((s) => `${s.id}: closed`).join("\n") || "none";
  const waiting = frontier.frontier.map((p) => `${p.id}: ${p.title}\nSector: ${p.sector_id ?? "none"}\nBuilds on: ${p.builds_on.join(", ") || "none"}\nPurpose:\n${p.purpose}`).join("\n\n") || "none";
  const dropped = g.db.all<{ id: string; title: string; status: string }>("prospects.all").filter((p) => p.status === "dropped").map((p) => `${p.id}: ${p.title} — dropped`);
  const elsewhere = [...frontier.elsewhere.map((p) => `${p.id}: ${p.title} — ${p.state.replace("_", " ")}`), ...dropped].join("\n") || "none";
  const out = expedition?.status === "out" ? `${expedition.id}: ${expedition.prospects.filter((p) => p.put_back === null).map((p) => p.id).join(", ")}` : "none";
  const facts = debriefId ? `## Facts to debrief\n\n${factsText(expeditionFacts(g, debriefId))}\n\nExplain what happened and why. Do not merely restate the numbers.\n\n` : "";
  return renderPrompt(promptPath("course.md"), {
    round: String(round), owner_text: text ?? "No text was given. Say what the frontier needs next.", open_sectors: openSectors,
    closed_sectors: closedSectors, frontier: waiting, elsewhere, expedition_out: out, facts, history: historyText(g, note),
    max_prospects: String(g.config.planning.max_prospects),
    debrief_example: debriefId ? "=== DEBRIEF ===\nThe last expedition delivered its useful result, but its delays show that the next work should reduce coupling.\n\n" : "",
    expedition_example: expedition?.status === "out" ? "" : "=== EXPEDITION ===\nfoundation\nnext-step\nWhy: Together they establish the base and then extend it.\n\n",
    debrief_rule: debriefId ? "A debrief is due for this flight. The DEBRIEF block is required and must explain what happened and why." : "No debrief is due for this flight. Leave out the DEBRIEF block.",
    expedition_rule: expedition?.status === "out" ? `Expedition ${expedition.id} is out. Leave out the EXPEDITION block; this course changes the frontier only.` : "No expedition is out. Include an EXPEDITION block only when there is a useful next expedition to set.",
  });
}

function unrecorded(g: Galaxy): VoyageRow | undefined {
  const view = courseView(g); if (!view.unrecorded || view.status === "plotting") return undefined;
  return voyages(g).filter((v) => v.status === "docked").at(-1);
}
function treeRefusal(tree: { id: number }): string { return `the galaxy has an unanswered main-tree question (decision ${tree.id}) — answer it first`; }

async function fly(g: Galaxy, input: PlotInput, replot: boolean): Promise<CourseResult> {
  const before = courseView(g);
  if (before.status === "plotting" && before.dead && !stopCovering(g, {})) failStaleCourse(g);
  const refusal = courseRefusal(g, { replot });
  if (refusal) { const stop = stopCovering(g, {}); throw new Refusal(refusal, stop ? { stop } : undefined); }
  const choice = chooseProvider(g, { role: "course", tier: null, mayRefuel: false,
    ...(input.provider !== undefined ? { requested: input.provider } : {}), override: input.override === true });
  if (choice.kind === "held") {
    const reset = choice.until ? `, resets ${choice.until}` : "";
    throw new Refusal(`the galaxy is waiting on ${choice.provider} fuel (${choice.reason})${reset}`,
      { provider: choice.provider, reason: choice.reason, until: choice.until ?? null, can_refuel: null });
  }
  if (choice.kind === "none") throw new Refusal(choice.message);
  const provider = choice.provider;
  if (!g.adapters[provider]) throw new Refusal(`provider '${provider}' is not configured`);
  refuseIfAtCap(g, provider); refuseIfSkyFull(g);
  const tier = g.config.providers[provider]?.tiers?.[0]; const model = tier ? g.config.providers[provider]?.models?.[tier] : undefined;
  const worktree = galaxyWorktree(g); const history = courseHistory(g);
  const cleanText = input.text?.trim(); const text = cleanText ? cleanText : history.text;
  const note = input.note?.trim() || undefined; const debriefId = courseView(g).debrief_due;
  const round = voyages(g).length + 1; const prompt = coursePrompt(g, round, text, debriefId, note);
  if (choice.reroutedFrom) append(g.db, { kind: "limiter.rerouted", payload: { from: choice.reroutedFrom.provider, to: provider, reason: choice.reroutedFrom.reason } });
  const outcome = await runVoyage(g, { galaxy: true, role: "course", provider, worktree: worktree.dir, touch: [], ...(model ? { model } : {}),
    ...(input.onEvent ? { onEvent: input.onEvent } : {}), ...(input.signal ? { signal: input.signal } : {}), ...(input.onLaunched ? { onLaunched: input.onLaunched } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}), ...(input.recallPollMs !== undefined ? { recallPollMs: input.recallPollMs } : {}),
    job: { role: "course", specPath: "", specText: "", prompt, round }, beforeLaunch: () => {
      const again = courseRefusal(g, { replot }); if (again) throw new Refusal(again);
      const view = courseView(g); const request: NexusEvent = { kind: "course.requested", payload: { round, asked_by: input.askedBy ?? "owner",
        ...(text ? { text } : {}), ...(note ? { note } : {}), ...(debriefId ? { expedition_id: debriefId } : {}) } };
      const rest = view.status === "ready" || note ? setCourseAside(g, "replotted", viaOf(input), note) : clearCourseTrouble(g, "replotted", viaOf(input));
      return [request, ...rest];
    } });
  if (!outcome.done) { const reason = outcome.parkReason ?? "backend_failure";
    return { outcome: reason === "recalled" || reason === "out_of_fuel" ? reason : "failed", voyageId: outcome.voyageId, reason };
  }
  const tree = pendingGalaxyTree(g); if (tree) return { outcome: "tree_question", voyageId: outcome.voyageId, decisionId: tree.id };
  const result = recordCourse(g, outcome.voyageId); return result.outcome === "plotted" ? { ...result, flew: true } : result;
}

export async function plotCourse(g: Galaxy, input: PlotInput): Promise<CourseResult> {
  const back = unrecorded(g); if (back) { const tree = pendingGalaxyTree(g); if (tree) throw new Refusal(treeRefusal(tree)); return recordCourse(g, back.id); }
  return fly(g, input, false);
}
export async function replotCourse(g: Galaxy, input: PlotInput & { note: string }): Promise<CourseResult> {
  if (!input.note?.trim()) throw new Refusal("plotting again needs a note: say what the next course must do differently");
  const back = unrecorded(g); if (back) { const tree = pendingGalaxyTree(g); if (tree) throw new Refusal(treeRefusal(tree)); recordCourse(g, back.id); }
  return fly(g, input, true);
}

function recordedFor(g: Galaxy, voyageId: string): CourseResult | null {
  const event = events(g).find((e) => (e.kind === "course.plotted" || e.kind === "course.rejected") && e.payload["voyage_id"] === voyageId);
  if (!event) return null;
  if (event.kind === "course.rejected") return { outcome: "rejected", voyageId, kind: event.payload["kind"] as "check" | "questions", findings: event.payload["findings"] as string[], decisionId: null };
  const waiting = g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: "" }).find((d) => d.kind === "set_course" && d.target_kind === "galaxy");
  const prospects = event.payload["prospects"] as ParsedCourse["prospects"];
  const known = new Set(g.db.all<{ id: string }>("prospects.all").map((p) => p.id));
  const counts = { sighted: prospects.filter((p) => !known.has(p.id)).length, changed: prospects.filter((p) => known.has(p.id)).length,
    dropped: (event.payload["drops"] as string[]).length, expedition: ((event.payload["expedition"] as ParsedCourse["expedition"] | null)?.prospects.length ?? 0) };
  return { outcome: "plotted", voyageId, decisionId: waiting?.id ?? 0, counts, notes: (event.payload["notes"] as string[] | undefined) ?? [] };
}
function setAsideAfter(g: Galaxy, voyage: VoyageRow): boolean { return events(g).some((e) => e.kind === "course.set_aside" && e.id > voyage.last_event_id); }
function requested(g: Galaxy, voyage: VoyageRow) { return events(g).find((e) => e.kind === "course.requested" && e.payload["round"] === voyage.round); }

function rejectCourse(g: Galaxy, voyageId: string, kind: "check" | "questions", findings: string[], also: NexusEvent[] = []): CourseResult {
  let decisionId: number | null = null; let written = false;
  appendAll(g.db, () => {
    if (recordedFor(g, voyageId)) return [];
    const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
    if (voyage && setAsideAfter(g, voyage)) throw new Refusal(`the course '${voyageId}' was set aside before it was recorded`);
    written = true; const prior = events(g).filter((e) => e.kind.startsWith("course.") && e.kind !== "course.requested").at(-1);
    const out: NexusEvent[] = [{ kind: "course.rejected", voyage_id: voyageId, payload: { voyage_id: voyageId, kind, findings } }];
    if (kind === "questions" || (prior?.kind === "course.rejected" && prior.payload["kind"] === "check")) {
      const decisionKind = kind === "questions" ? "course_questions" : "course_rejected";
      const reply = kind === "questions" ? "Plotting it again with a note that answers the questions is the reply." : "Plotting it again is the reply.";
      out.push({ kind: "decision.opened", payload: { kind: decisionKind, target_kind: "galaxy", target_id: "",
        reasoning: `the course was turned away: ${findings.join("; ")}. ${reply}` } });
    }
    return [...out, ...also];
  });
  if (!written) return recordedFor(g, voyageId)!;
  if (kind === "questions" || g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: "" }).some((d) => d.kind === "course_rejected" && d.target_kind === "galaxy")) {
    decisionId = g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: "" }).find((d) => (d.kind === "course_questions" || d.kind === "course_rejected") && d.target_kind === "galaxy")?.id ?? null;
  }
  return { outcome: "rejected", voyageId, kind, findings, decisionId };
}

export function recordCourse(g: Galaxy, voyageId: string): CourseResult {
  const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
  if (!voyage || voyage.role !== "course" || voyage.status !== "docked") throw new Refusal(`voyage '${voyageId}' is not a plotting of a course that came back`);
  const before = recordedFor(g, voyageId); if (before) return before;
  if (setAsideAfter(g, voyage)) throw new Refusal(`the course '${voyageId}' was set aside before it was recorded`);
  let raw = ""; try { raw = String((JSON.parse(voyage.report ?? "null") as CourseReport | null)?.raw ?? ""); } catch { raw = ""; }
  if (!raw.trim()) return rejectCourse(g, voyageId, "check", ["the course came back empty"]);
  const parsed = parseCourse(raw); const request = requested(g, voyage); const expeditionId = typeof request?.payload["expedition_id"] === "string" ? request.payload["expedition_id"] : null;
  const out = g.db.get<{ id: string }>("expeditions.out");
  const changes: CourseChanges = { sectors: parsed.sectors, prospects: parsed.prospects, drops: parsed.drops, order: parsed.order, expedition: out ? null : parsed.expedition };
  const applyFindings = parsed.findings.length || parsed.status === "QUESTIONS" ? [] : courseFindings(g, changes);
  const findings = courseCheck(parsed, { factsGiven: expeditionId !== null, expeditionOut: out?.id ?? null,
    known: { prospects: g.db.all<{ id: string }>("prospects.all").map((x) => x.id), sectors: g.db.all<{ id: string }>("sectors.all").map((x) => x.id) },
    maxProspects: g.config.planning.max_prospects, fromFile: false, applyFindings });
  if (findings.length) return rejectCourse(g, voyageId, "check", findings);
  if (parsed.status === "QUESTIONS") return rejectCourse(g, voyageId, "questions", lines(parsed.questions));
  const notes = lines(parsed.questions); let decisionId = 0;
  // Read before the write lock is taken: a returned expedition's facts no longer change, and reading them is slow.
  const facts = expeditionId ? expeditionFacts(g, expeditionId) : undefined;
  const rows = appendAll(g.db, () => {
    if (recordedFor(g, voyageId)) return [];
    if (setAsideAfter(g, voyage)) throw new Refusal(`the course '${voyageId}' was set aside before it was recorded`);
    if (courseView(g).status === "plotting") throw new Refusal(`the course has moved on: the plotting '${voyageId}' is not recorded`);
    const counts = { sighted: parsed.prospects.filter((p) => !g.db.get("prospects.byId", { id: p.id })).length,
      changed: parsed.prospects.filter((p) => g.db.get("prospects.byId", { id: p.id })).length, dropped: parsed.drops.length, expedition: parsed.expedition?.prospects.length ?? 0 };
    const held = [counts.sighted ? `${counts.sighted} new prospect${counts.sighted === 1 ? "" : "s"}` : "", counts.changed ? `${counts.changed} changed` : "", counts.dropped ? `${counts.dropped} dropped` : "",
      counts.expedition ? `an expedition of ${counts.expedition}` : ""].filter(Boolean).join(", ") || "changes to sectors or the order only";
    return [{ kind: "course.plotted", voyage_id: voyageId, payload: { voyage_id: voyageId, round: voyage.round,
      ...(expeditionId ? { expedition_id: expeditionId, facts } : {}), ...(parsed.debrief ? { debrief: parsed.debrief } : {}), overview: parsed.overview,
      sectors: parsed.sectors, prospects: parsed.prospects, drops: parsed.drops, order: parsed.order, expedition: parsed.expedition, notes } },
    { kind: "decision.opened", payload: { kind: "set_course", target_kind: "galaxy", target_id: "",
      reasoning: `the plotted course holds ${held}. Setting it, plotting it again with a note, or discarding it is the reply.` } }];
  });
  if (!rows.length) return recordedFor(g, voyageId)!;
  decisionId = g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: "" }).find((d) => d.kind === "set_course" && d.target_kind === "galaxy")?.id ?? 0;
  return { outcome: "plotted", voyageId, decisionId, counts: courseView(g).counts, notes };
}

export type SetCourseResult = { edited: boolean; sectors: string[]; sighted: string[]; amended: string[]; dropped: string[]; ordered: boolean;
  expedition?: { id: string; prospects: string[] } };

function normalizedChanges(course: CourseChanges): string {
  return JSON.stringify(JSON.parse(JSON.stringify({ sectors: course.sectors, prospects: course.prospects, drops: course.drops,
    order: course.order, expedition: course.expedition })));
}

function newestPlotted(g: Galaxy): EventRow | undefined {
  return g.db.all<Row>("events.courseLog").map(rowToEvent).filter((event) => event.kind === "course.plotted").at(-1);
}

function setStop(g: Galaxy): never | void {
  const stop = stopCovering(g, {});
  if (stop) throw new Refusal(stopMessage(g, stop), { stop });
}

export function setCourse(g: Galaxy, input: { text?: string; via?: Via }): SetCourseResult {
  try { settleExpedition(g); } catch {}
  const view = courseView(g);
  if (view.status !== "ready") throw new Refusal("no course is waiting to be set");
  if (view.stale !== null) throw new Refusal(`the course cannot be set: ${view.stale} — plot it again`);
  const plotted = newestPlotted(g);
  if (!plotted || !view.course) throw new Refusal("no course is waiting to be set");

  const original: CourseChanges = { sectors: view.course.sectors, prospects: view.course.prospects, drops: view.course.drops,
    order: view.course.order, expedition: view.course.expedition };
  let changes = original; let overview = view.course.overview; let edited = false;
  if (input.text !== undefined) {
    const parsed = parseCourse(input.text);
    const out = g.db.get<{ id: string }>("expeditions.out");
    const findings = courseCheck(parsed, { factsGiven: typeof plotted.payload["debrief"] === "string" && plotted.payload["debrief"].length > 0,
      expeditionOut: out?.id ?? null,
      known: { prospects: g.db.all<{ id: string }>("prospects.all").map((row) => row.id), sectors: g.db.all<{ id: string }>("sectors.all").map((row) => row.id) },
      maxProspects: g.config.planning.max_prospects, fromFile: true, applyFindings: [] });
    if (findings.length) throw new Refusal(`the course no longer passes its check: ${findings.join("; ")}`);
    changes = { sectors: parsed.sectors, prospects: parsed.prospects, drops: parsed.drops, order: parsed.order, expedition: parsed.expedition };
    overview = parsed.overview || view.course.overview;
    edited = normalizedChanges(changes) !== normalizedChanges(original);
  }
  if (changes.expedition !== null) setStop(g);
  const applyFindings = courseFindings(g, changes);
  if (applyFindings.length) throw new Refusal(`the course no longer applies: ${applyFindings.join("; ")}`);

  const via = viaOf(input); const plottedId = plotted.id; const voyageId = String(plotted.payload["voyage_id"]);
  const rest = courseSteps(g, changes, via).map(({ label, step }) => ({ label, step: () => {
    try { return step(); }
    catch (error) { if (error instanceof Refusal) throw new Refusal(`the course no longer applies: ${label}: ${error.message}`, error.details); throw error; }
  } }));
  const rows = appendSteps(g.db, [() => {
    const again = courseView(g); const current = newestPlotted(g);
    if (again.status !== "ready" || again.stale !== null || current?.id !== plottedId) throw new Refusal("no course is waiting to be set");
    if (changes.expedition !== null) setStop(g);
    const payload: Record<string, unknown> = { voyage_id: voyageId, overview, sectors: changes.sectors, prospects: changes.prospects,
      drops: changes.drops, order: changes.order, expedition: changes.expedition, edited };
    for (const key of ["expedition_id", "debrief", "facts"] as const) if (Object.hasOwn(plotted.payload, key)) payload[key] = plotted.payload[key];
    return [{ kind: "course.set", voyage_id: voyageId, payload }, ...clearCourseTrouble(g, "set", via)];
  }, ...rest.map((entry) => entry.step)]);

  const result: SetCourseResult = { edited, sectors: [], sighted: [], amended: [], dropped: [], ordered: false };
  for (const row of rows) {
    const id = row.payload["id"];
    if ((row.kind === "sector.added" || row.kind === "sector.amended") && typeof id === "string") result.sectors.push(id);
    else if (row.kind === "prospect.sighted" && typeof id === "string") result.sighted.push(id);
    else if (row.kind === "prospect.amended" && typeof id === "string") result.amended.push(id);
    else if (row.kind === "prospect.dropped" && typeof id === "string") result.dropped.push(id);
    else if (row.kind === "frontier.ordered") result.ordered = true;
    else if (row.kind === "expedition.set_out" && typeof id === "string") result.expedition = { id, prospects: row.payload["prospects"] as string[] };
  }
  return result;
}

export function discardCourse(g: Galaxy, input: { via?: Via }): { discarded: true } {
  // A plotting whose process is gone is ended first (recalled under a stop on all traffic), so the owner is never left
  // with a course that can only be flown again.
  const before = courseView(g);
  if (before.status === "plotting" && before.dead) { if (stopCovering(g, {})) recallStaleCourse(g); else failStaleCourse(g); }
  appendAll(g.db, () => { if (courseView(g).status === "plotting") throw new Refusal("a course is being plotted — issue a ground stop on all traffic to end the plotting, then discard");
    const out = setCourseAside(g, "discarded", viaOf(input)); if (!out.length) throw new Refusal("there is no course to discard"); return out; });
  return { discarded: true };
}
export function showCourse(g: Galaxy): string {
  const view = courseView(g); if ((view.status !== "ready" && view.status !== "set") || !view.course) throw new Refusal("there is no course to show");
  const line = courseLine(view, { rung: g.config.automation.level }); const parts: string[] = []; if (line) parts.push(line);
  if (view.facts) parts.push(`The expedition, as recorded:\n${factsText(view.facts)}`);
  parts.push(renderCourse({ status: "PLOTTED", ...view.course, questions: view.notes.join("\n") }).trim()); return `${parts.join("\n\n")}\n`;
}

function staleCourse(g: Galaxy): VoyageRow {
  const voyage = voyages(g).at(-1); if (!voyage || (voyage.status !== "launched" && voyage.status !== "working")) throw new Refusal("no course is being plotted");
  const launch = g.db.all<Row>("events.byVoyage", { voyage_id: voyage.id }).map(rowToEvent).find((e) => e.kind === "voyage.launched"); const owner = Number(launch?.payload["owner_pid"]);
  if (owner === process.pid || pidAlive(owner, launch?.ts)) throw new Refusal(`the course is being plotted in a live process (${voyage.id})`); return voyage;
}
export function failStaleCourse(g: Galaxy): { voyageId: string } { let voyageId = ""; appendAll(g.db, () => { const v = staleCourse(g); voyageId = v.id;
  return galaxyFailEvents(g, { voyageId, reason: "stale", details: "the plotting's process is gone" }); }); return { voyageId }; }
export function recallStaleCourse(g: Galaxy): { voyageId: string } { let voyageId = ""; appendAll(g.db, () => { const v = staleCourse(g); const stop = stopCovering(g, {});
  if (!stop) throw new Refusal("no ground stop covers the galaxy"); voyageId = v.id; return [{ kind: "voyage.recalled", voyage_id: v.id, payload: { stop: { target_kind: stop.target_kind, target_id: stop.target_id }, stale: true } }]; }); return { voyageId }; }

export function answerCourseTree(g: Galaxy, input: { decisionId: number; answer: "mine" | "not_mine"; via?: Via }): CourseResult {
  const d = g.db.get<DecisionRow>("decisions.byId", { id: input.decisionId }); if (!d) throw new Refusal(`no decision ${input.decisionId}`);
  if (d.status !== "pending") throw new Refusal(`decision ${d.id} is '${d.status}' — only a pending decision can be answered`);
  if (d.kind !== "main_tree_changed" || d.target_kind !== "galaxy" || d.target_id !== "") throw new Refusal(`decision ${d.id} is not a main-tree question about a course`);
  let voyageId = ""; try { voyageId = String((JSON.parse(d.reasoning ?? "{}") as { voyage_id?: unknown }).voyage_id ?? ""); } catch { voyageId = ""; }
  const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId }); const resolved: NexusEvent = { kind: "decision.resolved", payload: { decision_id: d.id, outcome: input.answer, via: viaOf(input) } };
  const back = voyage?.status === "docked" && recordedFor(g, voyageId) === null && courseView(g).unrecorded;
  if (!voyage || !back) { append(g.db, resolved); const status = voyage?.status; return { outcome: status === "out_of_fuel" || status === "recalled" ? status : "failed", voyageId, reason: status ?? "unknown" }; }
  if (input.answer === "mine") { append(g.db, resolved); return recordCourse(g, voyageId); }
  return rejectCourse(g, voyageId, "check", [TREE_FINDING], [resolved]);
}
