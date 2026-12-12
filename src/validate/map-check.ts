import { isUnsafeRelPath, matchAny, matchesPattern, normalizePath } from "./match.js";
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
 *   === BRIEF ===                                   (a system opened from a prospect: what it is to build)
 *   === OVERVIEW ===
 *   === STREAM <stream-id> ===   ...   === END STREAM ===
 *   === SPLIT ===                                   (a suggestion: `Keep:` stream ids, `Reason:`)
 *   === PROSPECT <id> ===   ...   === END PROSPECT ===   (a split map: the prospect for the rest)
 *   === QUESTIONS ===
 *
 * Inside a stream block four field heads start a line: `Mission:`, `Territory:` (followed by `- <glob>` lines),
 * `Depends on:` (one line: stream ids separated by commas, or `none`) and `Provides:`. Inside a prospect block three:
 * `Title:`, `Purpose:` and `Builds on:` (`this` or `none`).
 *
 * The check has three modes, chosen by the server and never by the text: `plain` (a system the owner created: a brief
 * and a split suggestion are ignored), `prospect` (a system opened from a prospect: a brief is required, a split may be
 * suggested) and `split` (the owner split the map: only the kept streams, and a prospect block for the rest).
 */

export type MapStream = { id: string; mission: string; territory: string[]; dependsOn: string[]; provides: string };
/** The orchestrator's suggestion: these streams are worth landing alone. */
export type MapSplit = { keep: string[]; reason: string };
/** The prospect a split map names for the work it leaves out. `buildsOnThis`: it needs the kept work landed first. */
export type MapProspect = { id: string; title: string; purpose: string; buildsOnThis: boolean };
export type ParsedMap = {
  status: "DRAWN" | "QUESTIONS" | null;
  overview: string; streams: MapStream[]; questions: string;
  /** The text under `=== BRIEF ===`; empty when there is none. */
  brief: string;
  /** The `=== SPLIT ===` block, when the text has one. */
  split: MapSplit | null;
  /** The first `=== PROSPECT <id> ===` block, when the text has one. */
  prospect: MapProspect | null;
  /** What the text's own shape got wrong; any entry makes it unusable. */
  findings: string[];
  /** What the brief and split blocks' own shape got wrong. They count wherever those blocks do: in every mode but `plain`. */
  blockFindings: string[];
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
  mode: "plain" | "prospect" | "split";
  /** Mode `split`: the streams that stay, and every territory pattern they had in the map that was split. */
  splitFrom?: { kept: string[]; patterns: string[] };
  /** Mode `split`: whether a prospect already holds this id. */
  prospectTaken?: (id: string) => boolean;
  /** The patterns no task may touch (pipeline files, security-routed paths, `do_not_touch`). Absent: not checked. */
  excluded?: string[];
};

const STATUS_LINE = /^MAP:[ \t]*(DRAWN|QUESTIONS)[ \t]*$/;
const STREAM_HEADER = /^===[ \t]*STREAM[ \t]+(\S+)[ \t]*===$/;
const FENCE = /^```/;
/** A `Provides` that promises nothing: right for a stream nobody depends on, a finding for one somebody does. */
const SAYS_NOTHING = /^(?:nothing|none|n\/a|-)[.!]?$/i;
/** The makings of a marker anywhere in a line: `===` right before STREAM, END STREAM, OVERVIEW or QUESTIONS. */
const NEAR_MARKER = /===[ \t]*(?:END[ \t]+STREAM|STREAM|END[ \t]+PROSPECT|PROSPECT|OVERVIEW|QUESTIONS|BRIEF|SPLIT)\b/;
const PROSPECT_HEADER = /^===[ \t]*PROSPECT[ \t]+(\S+)[ \t]*===$/;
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

/** The split block's lines: `Keep:` on one line, `Reason:` running on. What cannot be read for certain is a finding. */
function readSplit(lines: string[], findings: string[]): MapSplit {
  let keep: string[] = []; const reason: string[] = [];
  const given = new Set<string>();
  let field: "keep" | "reason" | null = null;
  for (const line of lines) {
    const head = /^(Keep|Reason):[ \t]*(.*)$/i.exec(line);
    if (head) {
      const name = head[1]!.toLowerCase() as "keep" | "reason";
      if (given.has(name)) { findings.push(`split: '${name === "keep" ? "Keep" : "Reason"}' is given twice`); field = null; continue; }
      given.add(name); field = name;
      const rest = head[2]!.trim();
      if (field === "keep") keep = rest.split(",").map(bare).filter((id) => id !== "");
      else if (rest) reason.push(rest);
      continue;
    }
    if (field === "reason") reason.push(line);
    else if (line.trim() !== "") findings.push(`split: text that belongs to no field: ${line.trim()}`);
  }
  return { keep, reason: reason.join("\n").trim() };
}

/** One prospect block's lines, read into its three fields. What cannot be read for certain is a finding. */
function readProspect(id: string, lines: string[], findings: string[]): MapProspect {
  let title = ""; const purpose: string[] = [];
  let builds: string | null = null;
  const given = new Set<string>();
  let field: "title" | "purpose" | "builds on" | null = null;
  for (const line of lines) {
    const head = /^(Title|Purpose|Builds on):[ \t]*(.*)$/i.exec(line);
    if (head) {
      const name = head[1]!.toLowerCase() as "title" | "purpose" | "builds on";
      if (given.has(name)) { findings.push(`prospect ${id}: '${name === "title" ? "Title" : name === "purpose" ? "Purpose" : "Builds on"}' is given twice`); field = null; continue; }
      given.add(name); field = name;
      const rest = head[2]!.trim();
      if (field === "title") title = rest;
      else if (field === "purpose" && rest) purpose.push(rest);
      else if (field === "builds on") builds = bare(rest).replace(/\.$/, "").toLowerCase();
      continue;
    }
    if (field === "purpose") purpose.push(line);
    else if (line.trim() === "") continue;
    else if (field === "title") findings.push(`prospect ${id}: the title is more than one line`);
    else findings.push(`prospect ${id}: text that belongs to no field: ${line.trim()}`);
  }
  if (builds !== "this" && builds !== "none") findings.push(`prospect ${id}: 'Builds on' must be 'this' or 'none'`);
  return { id, title, purpose: purpose.join("\n").trim(), buildsOnThis: builds === "this" };
}

export function parseMap(raw: string): ParsedMap {
  const lines = unfence(raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n"));
  const findings: string[] = []; const blockFindings: string[] = [];
  let status: ParsedMap["status"] = null; let disagree = false;
  let briefs = 0, splits = 0;

  const overview: string[] = [], questions: string[] = [], brief: string[] = []; const streams: MapStream[] = []; const noDependsOn: string[] = [];
  let splitLines: string[] | null = null;
  let prospect: MapProspect | null = null; let prospects = 0;
  let section: "none" | "overview" | "questions" | "stream" | "brief" | "split" | "prospect" = "none";
  let open: { kind: "stream" | "prospect"; id: string; lines: string[] } | null = null;
  const cutShort = (): void => {
    if (open) findings.push(`${open.kind} block ${open.id} has no end marker (the text was cut short)`);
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
      const said = section === "stream" || section === "prospect" || section === "split" ? undefined : STATUS_LINE.exec(line)?.[1] as "DRAWN" | "QUESTIONS" | undefined;
      if (said) { if (status === null) status = said; else if (status !== said) disagree = true; continue; }
      if (section === "overview") overview.push(line);
      else if (section === "questions") questions.push(line);
      else if (section === "brief") brief.push(line);
      else if (section === "split") splitLines!.push(line);
      else if (section === "stream" || section === "prospect") open!.lines.push(line);
      continue;
    }
    const header = STREAM_HEADER.exec(marker);
    const prospectHeader = header ? null : PROSPECT_HEADER.exec(marker);
    if (header) {
      if (open) findings.push(`stream block ${header[1]!} starts inside ${open.kind} block ${open.id}`);
      open = { kind: "stream", id: header[1]!, lines: [] }; section = "stream";
    } else if (prospectHeader) {
      if (open) findings.push(`prospect block ${prospectHeader[1]!} starts inside ${open.kind} block ${open.id}`);
      open = { kind: "prospect", id: prospectHeader[1]!, lines: [] }; section = "prospect";
    } else if (/^===[ \t]*END PROSPECT[ \t]*===$/.test(marker)) {
      if (!open || open.kind !== "prospect") { findings.push(`unknown marker line: ${marker}`); continue; }
      prospects++;
      // The first block stands; a second cannot be read for certain and is reported, not mixed in.
      const read = readProspect(open.id, open.lines, prospects === 1 ? findings : []);
      if (prospects === 1) prospect = read;
      else if (prospects === 2) findings.push("the text has two prospect blocks");
      open = null; section = "none";
    } else if (/^===[ \t]*BRIEF[ \t]*===$/.test(marker)) {
      cutShort(); section = "brief";
      if (++briefs === 2) blockFindings.push("the text has two brief blocks");
    } else if (/^===[ \t]*SPLIT[ \t]*===$/.test(marker)) {
      cutShort(); splitLines ??= []; section = "split";
      if (++splits === 2) blockFindings.push("the text has two split blocks");
    }
    else if (/^===[ \t]*END STREAM[ \t]*===$/.test(marker)) {
      if (!open || open.kind !== "stream") { findings.push(`unknown marker line: ${marker}`); continue; }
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
  return {
    status, overview: overview.join("\n").trim(), streams, questions: questions.join("\n").trim(),
    brief: brief.join("\n").trim(), split: splitLines === null ? null : readSplit(splitLines, blockFindings), prospect, findings, blockFindings, noDependsOn,
  };
}

/** Every finding, in rule order (design §5.2); empty means the map passes. Call it only for status DRAWN. */
export function mapCheck(parsed: ParsedMap, input: MapCheckInput): string[] {
  if (input.mode === "split" && (!input.splitFrom || !input.prospectTaken)) throw new Error("mapCheck: a split map is checked against what was split and the prospects that exist");
  const findings = [...parsed.findings, ...(input.mode === "plain" ? [] : parsed.blockFindings)];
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
      if (p === "" || p === "." || isUnsafeRelPath(p) || p.startsWith("/")) { globs.push(`${id}: territory entry '${entry}' is not a glob inside the repository`); continue; }
      // A territory that lies wholly inside paths no task may touch can hold no task: a survey of it would be paid for
      // and then refused. A plain path is judged as it stands. A glob is judged by its fixed folder (the part before
      // its first wildcard), and only against an exclusion that closes a whole folder or file (a plain path, or one
      // ending in `/**`): an exclusion with a wildcard of its own may leave room beneath it, so it refuses nothing here.
      // An entry that merely also covers such paths is fine, since each task's files are checked one by one.
      const wild = p.search(/[*?[{]/);
      const folder = wild < 0 ? p : p.slice(0, p.lastIndexOf("/", wild) + 1).replace(/\/$/, "");
      const closed = (input.excluded ?? []).filter((x) => wild < 0 || !/[*?]/.test(normalizePath(x).replace(/\/\*\*$/, "")));
      const inside = folder === "" ? null : closed.find((x) => matchesPattern(wild < 0 ? x : normalizePath(x).replace(/\/\*\*$/, ""), folder)) ?? null;
      if (inside) globs.push(`${id}: territory entry '${entry}' is inside paths no task may touch (${inside})`);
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

  // 9. a system opened from a prospect is told what to build by the map itself
  if (input.mode !== "plain" && parsed.brief === "") findings.push("the map has no brief");

  // 10. a suggested split must be one the owner could take
  if (input.mode === "prospect" && parsed.split !== null) {
    const refusal = parsed.split.keep.length === 0 ? "the split block names no stream to keep" : keepRefusal(drawn, parsed.split.keep);
    if (refusal !== null) findings.push(parsed.split.keep.length === 0 ? refusal : `split: ${refusal}`);
  }

  // 11. a prospect block outside a split map would be dropped without a word
  if (input.mode !== "split" && parsed.prospect !== null) findings.push("a prospect block belongs only to a split map");

  // 12. a split map: only what stays, on the ground it already had, and a prospect for the rest
  if (input.mode === "split") {
    const { prospect } = parsed;
    if (prospect === null) findings.push("a split map names the prospect for the rest: the prospect block is missing");
    else {
      if (!SAFE_ID.test(prospect.id)) findings.push(`prospect '${prospect.id}': not a valid id`);
      else if (input.prospectTaken!(prospect.id)) findings.push(`prospect '${prospect.id}': a prospect already holds that id`);
      if (prospect.title === "") findings.push(`prospect '${prospect.id}': no title`);
      if (prospect.purpose === "") findings.push(`prospect '${prospect.id}': no purpose`);
    }
    const kept = input.splitFrom!.kept;
    const had = new Set(input.splitFrom!.patterns.map(spelled));
    for (const stream of drawn) {
      if (!kept.includes(stream.id)) { findings.push(`'${stream.id}': not one of the kept streams (${kept.join(", ")})`); continue; }
      for (const glob of stream.territory) if (!had.has(spelled(glob))) findings.push(`${stream.id}: territory '${glob}' was not in the kept streams' territory`);
    }
    // A kept stream that is not drawn would be in neither the map nor the prospect: its work would be lost without a word.
    for (const id of kept) if (!drawn.some((stream) => stream.id === id)) findings.push(`'${id}': a kept stream is missing from the split map`);
    if (parsed.split !== null) findings.push("a split map cannot suggest another split");
  }

  return findings;
}

/** Connected groups of streams by `Depends on`, direction ignored; each group in map order, groups in order of their first stream. */
export function streamGroups(streams: MapStream[]): string[][] {
  const ids = streams.map((stream) => stream.id);
  const linked = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  for (const stream of streams) for (const dep of stream.dependsOn) {
    if (dep === stream.id || !linked.has(dep)) continue;
    linked.get(stream.id)!.add(dep); linked.get(dep)!.add(stream.id);
  }
  const seen = new Set<string>(); const groups: string[][] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const group = new Set<string>([id]); const queue = [id];
    while (queue.length > 0) for (const next of linked.get(queue.pop()!)!) if (!group.has(next)) { group.add(next); queue.push(next); }
    for (const member of group) seen.add(member);
    groups.push(ids.filter((member, index) => group.has(member) && ids.indexOf(member) === index));
  }
  return groups;
}

/** Why `keep` cannot be the kept side of a split of `streams`; null when it can. */
export function keepRefusal(streams: MapStream[], keep: string[]): string | null {
  if (keep.length === 0) return "a split keeps at least one stream";
  const kept = new Set<string>();
  for (const id of keep) { if (kept.has(id)) return `stream '${id}' is named more than once`; kept.add(id); }
  const byId = new Map(streams.map((stream) => [stream.id, stream]));
  for (const id of keep) if (!byId.has(id)) return `'${id}' is not a stream of this map`;
  if (kept.size === byId.size) return "a split that keeps every stream is no split";
  for (const id of keep) for (const dep of byId.get(id)!.dependsOn) {
    if (byId.has(dep) && !kept.has(dep)) return `${id} depends on ${dep}, which is not kept`;
  }
  return null;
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
export function renderMap(m: { status: "DRAWN" | "QUESTIONS"; overview: string; streams: MapStream[]; questions: string; brief?: string; split?: MapSplit | null; prospect?: MapProspect | null }): string {
  const out: string[] = [`MAP: ${m.status}`, ""];
  if (m.brief?.trim()) out.push("=== BRIEF ===", m.brief.trim(), "");
  out.push("=== OVERVIEW ===", m.overview.trim(), "");
  for (const stream of m.streams) {
    out.push(`=== STREAM ${stream.id} ===`, "Mission:", stream.mission.trim(), "", "Territory:", ...stream.territory.map((glob) => `- ${glob}`), "",
      `Depends on: ${stream.dependsOn.length ? stream.dependsOn.join(", ") : "none"}`, "", "Provides:", stream.provides.trim(), "=== END STREAM ===", "");
  }
  if (m.split) out.push("=== SPLIT ===", `Keep: ${m.split.keep.join(", ")}`, `Reason: ${m.split.reason.trim()}`, "");
  if (m.prospect) out.push(`=== PROSPECT ${m.prospect.id} ===`, `Title: ${m.prospect.title.trim()}`, "Purpose:", m.prospect.purpose.trim(), "", `Builds on: ${m.prospect.buildsOnThis ? "this" : "none"}`, "=== END PROSPECT ===", "");
  out.push("=== QUESTIONS ===", m.questions.trim(), "");
  return out.join("\n");
}
