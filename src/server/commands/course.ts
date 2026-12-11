import path from "node:path";
import { landingSettings } from "../../config/schema.js";
import { append, appendAll, rowToEvent, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import type { AgentEvent, CourseReport } from "../../providers/adapter.js";
import { courseCheck, parseCourse, renderCourse, type ParsedCourse } from "../../validate/course-check.js";
import { galaxyFailEvents, promptPath, refuseIfAtCap, refuseIfSkyFull, renderPrompt, runVoyage } from "../dispatch.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { chooseProvider } from "../limiter/limiter.js";
import { pidAlive } from "../lock.js";
import { courseFindings, type CourseChanges } from "./course-apply.js";
import { clearCourseTrouble, courseHistory, courseLine, courseView, pendingGalaxyTree, setCourseAside, type CourseView } from "./course-state.js";
import { expeditionFacts, factsText } from "./expedition-facts.js";
import { expeditionView, frontierView } from "./frontier-state.js";
import { stopCovering, stopMessage } from "./traffic.js";
import { viaOf, type Via } from "./via.js";

export type CourseResult =
  | { outcome: "plotted"; voyageId: string; decisionId: number; counts: CourseView["counts"]; notes: string[]; flew?: true }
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
  if (view.status === "plotting") return "a course is being plotted";
  if (!opts.replot && view.status === "ready" && view.stale === null) return "a course is waiting: set it, plot it again with a note, or discard it";
  const history = courseHistory(g);
  if (opts.replot && !history.lastCourse && history.findings.length === 0 && history.questions.length === 0) return "there is no course to plot again — plot one first";
  return null;
}

function historyText(g: Galaxy, note?: string): string {
  const history = courseHistory(g); const parts: string[] = [];
  if (history.lastCourse) parts.push(`### The last course that came back\n\n${renderCourse({ status: "PLOTTED", ...history.lastCourse, questions: "" }).trim()}`);
  const said = note ?? history.note;
  if (said) parts.push(`### The owner's note\n\n${said}`);
  if (history.findings.length) parts.push(`### Why the last course was turned away\n\n${history.findings.map((x) => `- ${x}`).join("\n")}`);
  if (history.questions.length) parts.push(`### The questions asked last time\n\n${history.questions.map((x) => `- ${x}`).join("\n")}\n\nThe owner's note, when there is one, answers them.`);
  return parts.length ? `## What came before\n\n${parts.join("\n\n")}` : "";
}

function coursePrompt(g: Galaxy, round: number, text: string | null, debriefId: string | null, note?: string): string {
  const frontier = frontierView(g); const expedition = expeditionView(g);
  const owner = text ? `## The owner's text\n\n${text}` : "## The owner's text\n\nNo text was given. Say what the frontier needs next.";
  const sectors = frontier.sectors.filter((s) => s.status === "open").map((s) => `- ${s.id}: ${s.title} — ${s.goal}`).join("\n") || "- none";
  const waiting = frontier.frontier.map((p) => `- ${p.id}: ${p.title} — ${p.purpose}; sector: ${p.sector_id ?? "none"}; builds on: ${p.builds_on.join(", ") || "none"}`).join("\n") || "- none";
  const elsewhere = frontier.elsewhere.map((p) => `- ${p.id}: ${p.title} — ${p.state.replace("_", " ")}`).join("\n") || "- none";
  const out = expedition?.status === "out" ? `\n\n### Expedition out\n\n${expedition.id}: ${expedition.prospects.map((p) => p.id).join(", ")}` : "";
  const facts = debriefId ? `## Facts to debrief\n\n${factsText(expeditionFacts(g, debriefId))}\n\nExplain what happened and why. Do not merely restate the numbers.` : "";
  const shape = `## Reply format\n\nCOURSE: PLOTTED (or COURSE: QUESTIONS)\n\n=== DEBRIEF ===\nThe account, only when facts were given.\n\n=== OVERVIEW ===\nWhat changes and why.\n\n=== SECTOR <id> ===\nTitle: …\nGoal: …\n=== END SECTOR ===\n\n=== PROSPECT <id> ===\nTitle: …\nPurpose:\n…\nSector: <id> | none\nBuilds on: <id>, <id> | none\n=== END PROSPECT ===\n\n=== DROP ===\nOne prospect id per line.\n\n=== ORDER ===\nProspect ids, one per line.\n\n=== EXPEDITION ===\nProspect ids, one per line.\nWhy: one line\n\n=== QUESTIONS ===`;
  const rules = `## Rules\n\nA debrief appears only when facts were given, and is required then. Do not include an expedition block while an expedition is out. The expedition Why: line is exactly one line. Each plain DEBRIEF, OVERVIEW, DROP, ORDER, EXPEDITION, and QUESTIONS block may appear once. Ids are lowercase words joined by dashes. A sector or prospect block whose id is already on record amends it. At most ${g.config.planning.max_prospects} new prospects may be sighted.`;
  const body = [owner, `## The galaxy as it stands\n\n### Open sectors\n\n${sectors}\n\n### Frontier, in order\n\n${waiting}\n\n### Elsewhere\n\n${elsewhere}${out}`, facts, historyText(g, note), shape, rules].filter(Boolean).join("\n\n");
  return renderPrompt(promptPath("course.md"), { round: String(round), body });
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
  const view = courseView(g); return { outcome: "plotted", voyageId, decisionId: waiting?.id ?? 0, counts: view.counts, notes: (event.payload["notes"] as string[] | undefined) ?? [] };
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
  const rows = appendAll(g.db, () => {
    if (recordedFor(g, voyageId)) return [];
    if (setAsideAfter(g, voyage)) throw new Refusal(`the course '${voyageId}' was set aside before it was recorded`);
    if (courseView(g).status === "plotting") throw new Refusal(`the course has moved on: the plotting '${voyageId}' is not recorded`);
    const facts = expeditionId ? expeditionFacts(g, expeditionId) : undefined;
    const counts = { sighted: parsed.prospects.filter((p) => !g.db.get("prospects.byId", { id: p.id })).length,
      changed: parsed.prospects.filter((p) => g.db.get("prospects.byId", { id: p.id })).length, dropped: parsed.drops.length, expedition: parsed.expedition?.prospects.length ?? 0 };
    const held = [`${counts.sighted} new prospect${counts.sighted === 1 ? "" : "s"}`, `${counts.changed} changed`, `${counts.dropped} dropped`, `an expedition of ${counts.expedition}`].join(", ");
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

export function discardCourse(g: Galaxy, input: { via?: Via }): { discarded: true } {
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
