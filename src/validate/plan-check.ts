import type { NexusConfig } from "../config/schema.js";
import { pipelineAllowlist } from "./gate.js";
import { isUnsafeRelPath, matchAny, normalizePath } from "./match.js";
import { parseSpec, specBody } from "./spec.js";

/**
 * What a survey ship brings back is plain text: a status line, an overview for the owner, and one block per task holding
 * a complete task spec. `parseSurvey` reads that text; `planCheck` decides whether the specs may be written down. Both are
 * pure: no database, no disk, no git. One finding rejects the whole survey, and a reply that cannot be read for certain is
 * a finding, never a guess.
 *
 * The markers, each alone on its line:
 *
 *   SURVEY: CHARTED | CONCERNS
 *   === OVERVIEW ===
 *   === SPEC <task-id> ===   ...   === END SPEC ===
 *   === CONCERNS ===
 */

export type SurveySpec = { taskId: string; text: string };
export type ParsedSurvey = {
  status: "CHARTED" | "CONCERNS" | null;
  overview: string; specs: SurveySpec[]; concerns: string;
  /** What the reply's own shape got wrong; any entry makes the reply unusable. */
  findings: string[];
};
export type PlanCheckInput = {
  streamId: string; territory: string[];
  /** The other assigned planets of the same system. */
  others: { streamId: string; territory: string[] }[];
  maxTasks: number;
  /** The tier names of the first implement provider; empty when it declares none. */
  tiers: string[];
  /** True when the task id is already assigned somewhere else in the galaxy. */
  taken: (taskId: string) => boolean;
  routing: Pick<NexusConfig["routing"], "security_routed" | "do_not_touch">;
  pipeline: NexusConfig["pipeline"];
};

const STATUS_LINE = /^SURVEY:[ \t]*(CHARTED|CONCERNS)[ \t]*$/;
const SPEC_HEADER = /^===[ \t]*SPEC[ \t]+(\S+)[ \t]*===$/;
const FENCE = /^```/;
/** The makings of a marker anywhere in a line: `===` right before SPEC, END SPEC, OVERVIEW or CONCERNS. */
const NEAR_MARKER = /===[ \t]*(?:END[ \t]+SPEC|SPEC|OVERVIEW|CONCERNS)\b/;

/** Drop one code fence wrapped round the whole text: a first line that opens a fence and a last line that closes one. */
function unfence(lines: string[]): string[] {
  let a = 0, b = lines.length - 1;
  while (a <= b && lines[a]!.trim() === "") a++;
  while (b >= a && lines[b]!.trim() === "") b--;
  if (b > a && FENCE.test(lines[a]!) && lines[b]!.trim() === "```") return lines.slice(a + 1, b);
  return lines.slice(a, b + 1);
}

export function parseSurvey(raw: string): ParsedSurvey {
  const lines = unfence(raw.replace(/\r\n?/g, "\n").split("\n"));
  const findings: string[] = [];
  let status: ParsedSurvey["status"] = null; let disagree = false;

  const overview: string[] = [], concerns: string[] = []; const specs: SurveySpec[] = [];
  let section: "none" | "overview" | "concerns" | "spec" = "none";
  let open: { taskId: string; lines: string[] } | null = null;
  const cutShort = (): void => {
    if (open) findings.push(`spec block ${open.taskId} has no end marker (the reply was cut short)`);
    open = null;
  };
  for (const line of lines) {
    const marker = line.startsWith("===") ? line.trim() : null;
    if (marker === null || !/^===\s/.test(marker)) {
      // A line that is plainly meant as a marker but is not written as one (indented, wrapped in emphasis, run together)
      // must not pass as prose: the block it opens would be dropped and the survey would chart fewer tasks than it holds.
      if (NEAR_MARKER.test(line)) findings.push(`unknown marker line: ${line.trim()}`);
      // The status line is the reply's own: the same words inside a spec are that spec's text and decide nothing. The
      // first one stands, and it is not part of the overview or the concerns it may sit among.
      const said = section === "spec" ? undefined : STATUS_LINE.exec(line)?.[1] as "CHARTED" | "CONCERNS" | undefined;
      if (said) { if (status === null) status = said; else if (status !== said) disagree = true; continue; }
      if (section === "overview") overview.push(line);
      else if (section === "concerns") concerns.push(line);
      else if (section === "spec") open!.lines.push(line);
      continue;
    }
    const header = SPEC_HEADER.exec(marker);
    if (header) {
      if (open) findings.push(`spec block ${header[1]!} starts inside spec block ${open.taskId}`);
      open = { taskId: header[1]!, lines: [] }; section = "spec";
    } else if (/^===[ \t]*END SPEC[ \t]*===$/.test(marker)) {
      if (!open) { findings.push(`unknown marker line: ${marker}`); continue; }
      specs.push({ taskId: open.taskId, text: unfence(open.lines).join("\n").trim() + "\n" });
      open = null; section = "none";
    } else if (/^===[ \t]*OVERVIEW[ \t]*===$/.test(marker)) { cutShort(); section = "overview"; }
    else if (/^===[ \t]*CONCERNS[ \t]*===$/.test(marker)) { cutShort(); section = "concerns"; }
    else findings.push(`unknown marker line: ${marker}`);
  }
  cutShort();
  if (disagree) findings.unshift("the reply has two status lines that disagree");
  if (status === null) findings.unshift("no status line");
  return { status, overview: overview.join("\n").trim(), specs, concerns: concerns.join("\n").trim(), findings };
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasHeading = (body: string, heading: string): boolean => new RegExp(`^${escapeRe(heading)}[ \\t]*$`, "m").test(body);
/** The text of a `## ` section, up to the next `## ` heading that is not inside a code fence. */
function section(body: string, heading: string): string | null {
  const out: string[] = []; let inside = false, fenced = false;
  for (const line of body.split("\n")) {
    if (FENCE.test(line)) fenced = !fenced;
    if (!fenced && /^## /.test(line)) {
      if (inside) break;
      inside = line.trim() === heading;
      continue;
    }
    if (inside) out.push(line);
  }
  return inside || out.length ? out.join("\n") : null;
}
/** An Acceptance section holds a test command when it has a fenced block with something in it. */
function hasTestCommand(body: string): boolean {
  const text = section(body, "## Acceptance");
  if (text === null) return false;
  for (const m of text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)) if (/\S/.test(m[1]!)) return true;
  return false;
}
/** The Model hint line as written: undefined when the spec has no such line, "" when the line is empty. */
function hintOf(body: string): string | undefined {
  return /^\s*-\s+\*\*Model hint\*\*:[ \t]*(\S*)/m.exec(body)?.[1];
}
/** A Touch entry must name one file: no wildcard, no folder, nothing that leaves the repository. */
function plainFile(entry: string, normalised: string): boolean {
  if (normalised === "" || /[*?[\]{}]/.test(entry) || /[/\\]$/.test(entry.trim())) return false;
  // One file, one spelling: `a//b` and `a/./b` name the same file as `a/b` and would slip past every rule that compares paths.
  if (normalised.split("/").some((segment) => segment === "" || segment === ".")) return false;
  return !isUnsafeRelPath(normalised);
}

/** Every finding, in rule order (design §4.3); empty means the survey passes. Call it only for a CHARTED reply. */
export function planCheck(parsed: ParsedSurvey, input: PlanCheckInput): string[] {
  const findings = [...parsed.findings];
  const { streamId } = input;

  // 1. how many
  if (parsed.specs.length === 0) findings.push("the survey charted no task");
  else if (parsed.specs.length > input.maxTasks) findings.push(`the survey charted ${parsed.specs.length} tasks; the limit is ${input.maxTasks} (planning.max_tasks)`);

  const idForm = new RegExp(`^${escapeRe(streamId)}\\.\\d{2,}$`);
  const seen = new Set<string>();
  const deps = new Map<string, string[]>();
  /** Every plain Touch path of the reply, by its lower-cased form: how it was first written and which tasks touch it. */
  const touched = new Map<string, { path: string; ids: string[] }>();
  const perSpec: string[][] = [[], [], [], [], [], []];   // rules 2, 3, 4, 5, 6, 7: collected per rule, reported in rule order
  const hints: string[] = [];

  for (const block of parsed.specs) {
    const id = block.taskId; const body = specBody(block.text); const spec = parseSpec(block.text);
    // 2. identity
    if (!spec.taskId) perSpec[0]!.push(`${id}: the spec has no Task ID`);
    else if (spec.taskId !== id) perSpec[0]!.push(`${id}: the spec's Task ID is '${spec.taskId}'`);
    if (!idForm.test(id)) perSpec[0]!.push(`${id}: a task id must be ${streamId}.<nn>`);
    if (seen.has(id)) perSpec[0]!.push(`${id}: charted twice`);
    else if (input.taken(id)) perSpec[0]!.push(`${id}: already assigned elsewhere`);
    const first = !seen.has(id); seen.add(id);
    if (spec.touch.length === 0) perSpec[0]!.push(`${id}: the Touch list is empty`);
    // 3. the sections the template makes mandatory
    if (!hasHeading(body, "## Objective")) perSpec[1]!.push(`${id}: no Objective`);
    if (!hasHeading(body, "## Files") || !hasHeading(body, "### Touch")) perSpec[1]!.push(`${id}: no Files/Touch section`);
    if (!hasTestCommand(body)) perSpec[1]!.push(`${id}: no Acceptance test command`);
    if (!hasHeading(body, "## Report Format")) perSpec[1]!.push(`${id}: no Report Format`);
    // Amendments are the record of what changed after a spec was written; a new spec that brings its own would start
    // life with a history nobody recorded.
    if (/^##[ \t]+Amendments\b/mi.test(block.text)) perSpec[1]!.push(`${id}: a new spec must not have an Amendments section`);

    for (const entry of spec.touch) {
      const p = normalizePath(entry);
      // 4. plain file paths
      if (!plainFile(entry, p)) { perSpec[2]!.push(`${id}: Touch entry '${entry}' is not a plain file path`); continue; }
      const key = p.toLowerCase(); const known = touched.get(key);
      if (!known) touched.set(key, { path: p, ids: [id] }); else if (!known.ids.includes(id)) known.ids.push(id);
      // 5. inside the planet's territory
      if (!matchAny(input.territory, p)) perSpec[3]!.push(`${id}: '${p}' is outside the territory of stream ${streamId}`);
      // 6. in nobody else's
      for (const other of input.others) if (matchAny(other.territory, p)) perSpec[4]!.push(`${id}: '${p}' is in the territory of stream ${other.streamId}`);
      // 7. nothing the gate would refuse at the first delivery
      if (matchAny(pipelineAllowlist(input.pipeline), p)) perSpec[5]!.push(`${id}: '${p}' is a pipeline file`);
      const routed = matchAny(input.routing.security_routed, p);
      if (routed) perSpec[5]!.push(`${id}: '${p}' is security-routed (${routed})`);
      const forbidden = matchAny(input.routing.do_not_touch, p);
      if (forbidden) perSpec[5]!.push(`${id}: '${p}' must not be touched (${forbidden})`);
    }
    if (first) deps.set(id, spec.dependsOn);

    // 10. the tier a delivery will fly
    const hint = hintOf(body);
    if (hint === "") hints.push(`${id}: the Model hint line is empty — leave the line out`);
    else if (hint !== undefined && hint.toLowerCase() === "keep") hints.push(`${id}: Model hint 'keep' cannot be delivered`);
    else if (input.tiers.length === 0) { if (hint !== undefined) hints.push(`${id}: Model hint '${hint}' but the implement provider has no tiers`); }
    else if (hint === undefined) hints.push(`${id}: no Model hint (one of ${input.tiers.join(", ")})`);
    else if (!input.tiers.includes(hint)) hints.push(`${id}: Model hint '${hint}' is not one of ${input.tiers.join(", ")}`);
  }
  findings.push(...perSpec[0]!, ...perSpec[1]!, ...perSpec[2]!);
  // 4, second half: an entry that is a folder of another entry anywhere in the reply
  const keys = [...touched.keys()];
  for (const key of keys) {
    const inside = keys.find((other) => other.startsWith(key + "/"));
    if (inside) { const t = touched.get(key)!; findings.push(`${t.ids[0]!}: Touch entry '${t.path}' is a folder of '${touched.get(inside)!.path}'`); }
  }
  findings.push(...perSpec[3]!, ...perSpec[4]!, ...perSpec[5]!);

  // 8. dependencies stay inside the survey and close no cycle
  for (const [id, list] of deps) for (const dep of list) if (!deps.has(dep)) findings.push(`${id}: depends on '${dep}', which is not in this survey`);
  const cycle = findCycle(deps);
  if (cycle) findings.push(`dependency cycle: ${cycle.join(" → ")}`);

  // 9. two tasks on one file must be ordered, or they collide at the dock
  const reaches = (from: string, to: string, visited = new Set<string>()): boolean => {
    if (visited.has(from)) return false;
    visited.add(from);
    return (deps.get(from) ?? []).some((dep) => dep === to || reaches(dep, to, visited));
  };
  for (const { path: p, ids } of touched.values()) {
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i]!, b = ids[j]!;
      if (!reaches(a, b) && !reaches(b, a)) findings.push(`'${p}' is touched by ${a} and ${b}, which are not ordered`);
    }
  }

  findings.push(...hints);
  return findings;
}

/** One dependency cycle among the survey's own tasks, written from a task round to itself; null when there is none. */
function findCycle(deps: Map<string, string[]>): string[] | null {
  const done = new Set<string>();
  const visit = (id: string, path: string[]): string[] | null => {
    const at = path.indexOf(id);
    if (at >= 0) return [...path.slice(at), id];
    if (done.has(id)) return null;
    for (const dep of deps.get(id) ?? []) {
      if (!deps.has(dep)) continue;
      const found = visit(dep, [...path, id]);
      if (found) return found;
    }
    done.add(id);
    return null;
  };
  for (const id of deps.keys()) { const found = visit(id, []); if (found) return found; }
  return null;
}
