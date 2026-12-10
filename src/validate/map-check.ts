import { isUnsafeRelPath, matchAny, normalizePath } from "./match.js";
import { SAFE_ID } from "./spec.js";

/**
 * A map is plain text: a status line, an overview for the owner, one block per stream, and the orchestrator's questions.
 * The same text is what the orchestrator replies, what `nexus map show` prints and what `nexus map approve --file` reads,
 * so there is one parser. `parseMap` reads the text; `mapCheck` decides whether planets may be assigned from it;
 * `renderMap` writes it. All three are pure: no database, no disk, no git. One finding rejects the whole map, and a text
 * that cannot be read for certain is a finding, never a guess.
 *
 * The markers, each alone on its line:
 *
 *   MAP: DRAWN | QUESTIONS
 *   === OVERVIEW ===
 *   === STREAM <stream-id> ===   ...   === END STREAM ===
 *   === QUESTIONS ===
 *
 * Inside a stream block four field heads start a line: `Mission:`, `Territory:` (followed by `- <glob>` lines),
 * `Depends on:` (one line: stream ids separated by commas, or `none`) and `Provides:`.
 */

export type MapStream = { id: string; mission: string; territory: string[]; dependsOn: string[]; provides: string };
export type ParsedMap = {
  status: "DRAWN" | "QUESTIONS" | null;
  overview: string; streams: MapStream[]; questions: string;
  /** What the text's own shape got wrong; any entry makes it unusable. */
  findings: string[];
  /** The ids of the streams whose block has no `Depends on` line: `none` must be said, not left out. */
  noDependsOn: string[];
};
export type MapCheckInput = {
  maxStreams: number;
  /** The stream ids of the planets already assigned in this system. */
  takenStreams: string[];
  /** The files tracked at Fleet HQ, repo-relative with forward slashes. */
  tracked: string[];
  /** Why a survey of a stream with this id would be refused (a task or a spec file `<id>.<digit>…`, or its overview file), or null. */
  unsurveyable: (streamId: string) => string | null;
};

const STATUS_LINE = /^MAP:[ \t]*(DRAWN|QUESTIONS)[ \t]*$/;
const STREAM_HEADER = /^===[ \t]*STREAM[ \t]+(\S+)[ \t]*===$/;
const FENCE = /^```/;
/** A `Provides` that promises nothing: right for a stream nobody depends on, a finding for one somebody does. */
const SAYS_NOTHING = /^(?:nothing|none|n\/a|-)[.!]?$/i;
/** The makings of a marker anywhere in a line: `===` right before STREAM, END STREAM, OVERVIEW or QUESTIONS. */
const NEAR_MARKER = /===[ \t]*(?:END[ \t]+STREAM|STREAM|OVERVIEW|QUESTIONS)\b/;
const FIELD_HEAD = /^(Mission|Territory|Depends on|Provides):[ \t]*(.*)$/i;
type Field = "Mission" | "Territory" | "Depends on" | "Provides";
const FIELDS: Record<string, Field> = { mission: "Mission", territory: "Territory", "depends on": "Depends on", provides: "Provides" };

/** Drop one code fence wrapped round the whole text: a first line that opens a fence and a last line that closes one. */
function unfence(lines: string[]): string[] {
  let a = 0, b = lines.length - 1;
  while (a <= b && lines[a]!.trim() === "") a++;
  while (b >= a && lines[b]!.trim() === "") b--;
  if (b > a && FENCE.test(lines[a]!) && lines[b]!.trim() === "```") return lines.slice(a + 1, b);
  return lines.slice(a, b + 1);
}
/** A glob or a stream id as written in a list: without the backticks a model likes to put round it. */
const bare = (text: string): string => text.trim().replace(/^`(.*)`$/, "$1").trim();

/** One stream block's lines, read into its four fields. */
function readStream(id: string, lines: string[], findings: string[]): { stream: MapStream; saidDependsOn: boolean } {
  const mission: string[] = [], provides: string[] = [], territory: string[] = [];
  let dependsOn: string[] = []; let saidDependsOn = false;
  const given = new Set<Field>();
  let field: Field | null = null;
  for (const line of lines) {
    const head = FIELD_HEAD.exec(line);
    if (head) {
      field = FIELDS[head[1]!.toLowerCase()]!;
      const rest = head[2]!.trim();
      // A field given twice cannot be read for certain: the second is reported and its text is not mixed into the first.
      const again = given.has(field);
      if (again) findings.push(`stream ${id}: '${field}' is given twice`);
      given.add(field);
      if (again) { field = null; continue; }
      if (field === "Mission" && rest) mission.push(rest);
      else if (field === "Provides" && rest) provides.push(rest);
      else if (field === "Territory" && rest) findings.push(`stream ${id}: territory entry '${rest}' is not on a '- <glob>' line of its own`);
      else if (field === "Depends on") {
        saidDependsOn = rest !== "";
        if (rest && !/^none\.?$/i.test(rest)) dependsOn = rest.split(",").map(bare).filter((dep) => dep !== "");
      }
      continue;
    }
    if (field === "Mission") mission.push(line);
    else if (field === "Provides") provides.push(line);
    else if (line.trim() === "") continue;
    else if (field === "Territory") {
      const entry = /^\s*[-*][ \t]+(.+)$/.exec(line);
      if (entry) territory.push(bare(entry[1]!));
      else findings.push(`stream ${id}: territory line '${line.trim()}' is not a '- <glob>' entry`);
    } else if (field === "Depends on") findings.push(`stream ${id}: text after the 'Depends on' line that belongs to no field: ${line.trim()}`);
    // text before the first field head says nothing about the stream and is left out
  }
  return { stream: { id, mission: mission.join("\n").trim(), territory, dependsOn, provides: provides.join("\n").trim() }, saidDependsOn };
}

export function parseMap(raw: string): ParsedMap {
  const lines = unfence(raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n"));
  const findings: string[] = [];
  let status: ParsedMap["status"] = null; let disagree = false;

  const overview: string[] = [], questions: string[] = []; const streams: MapStream[] = []; const noDependsOn: string[] = [];
  let section: "none" | "overview" | "questions" | "stream" = "none";
  let open: { id: string; lines: string[] } | null = null;
  const cutShort = (): void => {
    if (open) findings.push(`stream block ${open.id} has no end marker (the text was cut short)`);
    open = null;
  };
  for (const line of lines) {
    const marker = line.startsWith("===") ? line.trim() : null;
    if (marker === null || !/^===\s/.test(marker)) {
      // A line that is plainly meant as a marker but is not written as one (indented, wrapped in emphasis, run together)
      // must not pass as prose: the block it opens would be dropped and the map would hold fewer streams than was drawn.
      if (NEAR_MARKER.test(line)) findings.push(`unknown marker line: ${line.trim()}`);
      // The status line is the text's own: the same words inside a stream block are that stream's text and decide
      // nothing. The first one stands, and it is not part of the overview or the questions it may sit among.
      const said = section === "stream" ? undefined : STATUS_LINE.exec(line)?.[1] as "DRAWN" | "QUESTIONS" | undefined;
      if (said) { if (status === null) status = said; else if (status !== said) disagree = true; continue; }
      if (section === "overview") overview.push(line);
      else if (section === "questions") questions.push(line);
      else if (section === "stream") open!.lines.push(line);
      continue;
    }
    const header = STREAM_HEADER.exec(marker);
    if (header) {
      if (open) findings.push(`stream block ${header[1]!} starts inside stream block ${open.id}`);
      open = { id: header[1]!, lines: [] }; section = "stream";
    } else if (/^===[ \t]*END STREAM[ \t]*===$/.test(marker)) {
      if (!open) { findings.push(`unknown marker line: ${marker}`); continue; }
      const { stream, saidDependsOn } = readStream(open.id, open.lines, findings);
      streams.push(stream);
      if (!saidDependsOn) noDependsOn.push(stream.id);
      open = null; section = "none";
    } else if (/^===[ \t]*OVERVIEW[ \t]*===$/.test(marker)) { cutShort(); section = "overview"; }
    else if (/^===[ \t]*QUESTIONS[ \t]*===$/.test(marker)) { cutShort(); section = "questions"; }
    else findings.push(`unknown marker line: ${marker}`);
  }
  cutShort();
  if (disagree) findings.unshift("the text has two status lines that disagree");
  if (status === null) findings.unshift("no status line");
  return { status, overview: overview.join("\n").trim(), streams, questions: questions.join("\n").trim(), findings, noDependsOn };
}

/** Every finding, in rule order (design §5.2); empty means the map passes. Call it only for status DRAWN. */
export function mapCheck(parsed: ParsedMap, input: MapCheckInput): string[] {
  const findings = [...parsed.findings];
  const { streams } = parsed;

  // 1. how many
  if (streams.length === 0) findings.push("the map has no stream");
  else if (streams.length > input.maxStreams) findings.push(`the map has ${streams.length} streams; the limit is ${input.maxStreams} (planning.max_streams)`);

  // 2. identity, 3. a survey could be sent there, 4. the four fields, 5. globs that stay inside the repository
  const identity: string[] = [], survey: string[] = [], fields: string[] = [], globs: string[] = [];
  const taken = new Set(input.takenStreams.map((id) => id.toLowerCase()));
  const seen = new Set<string>();
  /** The first stream of each id: the ones the overlap and dependency rules reason about. */
  const drawn: MapStream[] = [];
  for (const stream of streams) {
    const { id } = stream; const key = id.toLowerCase();
    const valid = SAFE_ID.test(id);
    if (!valid) identity.push(`'${id}': not a valid stream id`);
    const first = !seen.has(key); seen.add(key);
    if (!first) identity.push(`'${id}': drawn twice`);
    else if (taken.has(key)) identity.push(`'${id}': a planet of this system already holds that stream`);
    if (first) drawn.push(stream);
    if (valid && first) { const reason = input.unsurveyable(id); if (reason !== null) survey.push(`${id}: ${reason}`); }
    if (stream.mission === "") fields.push(`${id}: no mission`);
    if (stream.territory.length === 0) fields.push(`${id}: no territory`);
    if (parsed.noDependsOn.includes(id)) fields.push(`${id}: no Depends on line`);
    if (stream.provides === "") fields.push(`${id}: no Provides section`);
    for (const entry of stream.territory) {
      const p = normalizePath(entry);
      if (p === "" || p === "." || isUnsafeRelPath(p) || p.startsWith("/")) globs.push(`${id}: territory entry '${entry}' is not a glob inside the repository`);
    }
  }
  findings.push(...identity, ...survey, ...fields, ...globs);

  // 6. no two territories overlap: not by glob, and not by the files tracked at Fleet HQ
  const spelled = (glob: string): string => normalizePath(glob).toLowerCase();
  for (let i = 0; i < drawn.length; i++) for (let j = i + 1; j < drawn.length; j++) {
    const a = drawn[i]!, b = drawn[j]!;
    if (a.territory.length === 0 || b.territory.length === 0) continue;
    const theirs = new Set(b.territory.map(spelled));
    const duplicate = a.territory.find((glob) => theirs.has(spelled(glob)));
    if (duplicate !== undefined) { findings.push(`territory '${duplicate}' is given to ${a.id} and ${b.id}`); continue; }
    const both = input.tracked.filter((file) => matchAny(a.territory, file) !== null && matchAny(b.territory, file) !== null);
    if (both.length > 0) {
      const paths = both.slice(0, 5).join(", ") + (both.length > 5 ? " …" : "");
      findings.push(`${both.length} tracked ${both.length === 1 ? "file" : "files"} would belong to both ${a.id} and ${b.id}: ${paths}`);
    }
  }

  // 7. dependencies stay inside the map and close no cycle
  const deps = new Map(drawn.map((stream) => [stream.id, stream.dependsOn]));
  for (const [id, list] of deps) for (const dep of list) {
    if (dep === id) findings.push(`${id}: depends on itself`);
    else if (!deps.has(dep)) findings.push(`${id}: depends on '${dep}', which is not in this map`);
  }
  const cycle = findCycle(deps);
  if (cycle) findings.push(`dependency cycle: ${cycle.join(" → ")}`);

  // 8. a stream others build on says what they may rely on: its survey and theirs agree on the seam only through this text
  for (const stream of drawn) {
    if (!SAYS_NOTHING.test(stream.provides)) continue;
    const users = drawn.filter((other) => other.id !== stream.id && other.dependsOn.includes(stream.id)).map((other) => other.id);
    if (users.length > 0) findings.push(`${stream.id}: provides nothing, but ${users.join(", ")} ${users.length === 1 ? "depends" : "depend"} on it: name the paths and functions they may rely on`);
  }

  return findings;
}

/** One dependency cycle among the map's own streams, written from a stream round to itself; null when there is none. A stream that names itself is reported by its own rule. */
function findCycle(deps: Map<string, string[]>): string[] | null {
  const done = new Set<string>();
  const visit = (id: string, path: string[]): string[] | null => {
    const at = path.indexOf(id);
    if (at >= 0) return [...path.slice(at), id];
    if (done.has(id)) return null;
    for (const dep of deps.get(id) ?? []) {
      if (dep === id || !deps.has(dep)) continue;
      const found = visit(dep, [...path, id]);
      if (found) return found;
    }
    done.add(id);
    return null;
  };
  for (const id of deps.keys()) { const found = visit(id, []); if (found) return found; }
  return null;
}

/** The text form of a map (design §5.1); `parseMap(renderMap(m))` gives the same streams, overview and questions. */
export function renderMap(m: { status: "DRAWN" | "QUESTIONS"; overview: string; streams: MapStream[]; questions: string }): string {
  const out: string[] = [`MAP: ${m.status}`, "", "=== OVERVIEW ===", m.overview.trim(), ""];
  for (const stream of m.streams) {
    out.push(`=== STREAM ${stream.id} ===`, "Mission:", stream.mission.trim(), "", "Territory:", ...stream.territory.map((glob) => `- ${glob}`), "",
      `Depends on: ${stream.dependsOn.length ? stream.dependsOn.join(", ") : "none"}`, "", "Provides:", stream.provides.trim(), "=== END STREAM ===", "");
  }
  out.push("=== QUESTIONS ===", m.questions.trim(), "");
  return out.join("\n");
}
