import { SAFE_ID } from "./spec.js";

/** An id a course adds: it later names a system, a branch and a folder, so it is stricter than an id typed by the owner. */
const NEW_ID = /^[a-z0-9][a-z0-9-]*$/;

/**
 * A course is plain text: a status line, the debrief of the expedition that returned, an overview for the owner, the
 * changes to the frontier (sectors, prospects, drops, the order), the next expedition, and the orchestrator's questions.
 * The same text is what the orchestrator replies, what `nexus course show` prints and what `nexus course set --file`
 * reads, so there is one parser. `parseCourse` reads the text; `courseCheck` checks its shape; `renderCourse` writes it.
 * All three are pure: no database, no disk, no git. A text that cannot be read for certain is a finding, never a guess.
 *
 * The check here is about the text alone. Whether the frontier would take the changes (an unknown sector, a cycle, a
 * prospect that is no longer waiting) is decided by running the frontier's own commands as a dry run; what that refused
 * is handed in as `applyFindings` and passed through.
 *
 * The markers, each alone on its line:
 *
 *   COURSE: PLOTTED | QUESTIONS
 *   === DEBRIEF ===
 *   === OVERVIEW ===
 *   === SECTOR <id> ===     ...   === END SECTOR ===       (`Title:`, `Goal:`)
 *   === PROSPECT <id> ===   ...   === END PROSPECT ===     (`Title:`, `Purpose:`, `Sector:` an id or `none`,
 *                                                           `Builds on:` ids separated by commas, or `none`)
 *   === DROP ===            prospect ids, one per line
 *   === ORDER ===           prospect ids, one per line
 *   === EXPEDITION ===      prospect ids, one per line, then one line `Why: …`
 *   === QUESTIONS ===
 *
 * Each of the six plain blocks may be there once. Text before the first marker is a preamble and says nothing; text
 * after a block's end marker that belongs to no block is a finding. In a list, a line `none` names nothing.
 */

export type CourseSector = { id: string; title: string; goal: string };
/**
 * `sector`: an id, null for `none`, undefined when the block has no Sector line (a prospect on record keeps its sector).
 * `buildsOn`: [] for `none`, undefined when the block has no Builds on line.
 */
export type CourseProspect = { id: string; title: string; purpose: string; sector: string | null | undefined; buildsOn: string[] | undefined };
export type ParsedCourse = {
  status: "PLOTTED" | "QUESTIONS" | null;
  /** The text under `=== DEBRIEF ===`; empty when there is none. */
  debrief: string;
  overview: string;
  sectors: CourseSector[]; prospects: CourseProspect[]; drops: string[]; order: string[];
  /** The `=== EXPEDITION ===` block, when the text has one. */
  expedition: { prospects: string[]; why: string } | null;
  questions: string;
  /** What the text's own shape got wrong; any entry makes it unusable. */
  findings: string[];
};
export type CourseCheckInput = {
  /**
   * The prompt carried the facts of an expedition to debrief. For an edited file (`fromFile`): the course that was
   * plotted carries a debrief, which stands whatever the file says.
   */
  factsGiven: boolean;
  /** The id of the expedition that is out, or null. */
  expeditionOut: string | null;
  /** Every id on record, dropped prospects and closed sectors included. */
  known: { prospects: string[]; sectors: string[] };
  maxProspects: number;
  /** An edited file: it needs no status line and a status line in it decides nothing; the debrief rule is not applied (the account is the orchestrator's). */
  fromFile: boolean;
  /** What the dry run of the frontier's commands refused; passed through after the shape findings. */
  applyFindings: string[];
};

const STATUS_DISAGREE = "the text has two status lines that disagree";
const STATUS_LINE = /^COURSE:[ \t]*(PLOTTED|QUESTIONS)[ \t]*$/;
const FENCE = /^```/;
const SECTOR_HEADER = /^===[ \t]*SECTOR[ \t]+(\S+)[ \t]*===$/;
const PROSPECT_HEADER = /^===[ \t]*PROSPECT[ \t]+(\S+)[ \t]*===$/;
const END_BLOCK = /^===[ \t]*END[ \t]+(SECTOR|PROSPECT)[ \t]*===$/;
const PLAIN_MARKER = /^===[ \t]*(DEBRIEF|OVERVIEW|DROP|ORDER|EXPEDITION|QUESTIONS)[ \t]*===$/;
/** The makings of a marker anywhere in a line: `===` right before one of the marker words. */
const NEAR_MARKER = /===[ \t]*(?:END[ \t]+SECTOR|SECTOR|END[ \t]+PROSPECT|PROSPECT|DEBRIEF|OVERVIEW|DROP|ORDER|EXPEDITION|QUESTIONS)\b/;

type ListKind = "drop" | "order" | "expedition";
type Section = "none" | "debrief" | "overview" | "questions" | ListKind | "block";

/**
 * Drop one code fence wrapped round the course: a last line that closes a fence, and the line that opens it, which is
 * the first line or comes after a preamble (no status line and no marker before it). The preamble goes with it.
 */
function unfence(lines: string[]): string[] {
  let a = 0, b = lines.length - 1;
  while (a <= b && lines[a]!.trim() === "") a++;
  while (b >= a && lines[b]!.trim() === "") b--;
  if (b > a && lines[b]!.trim() === "```") {
    for (let i = a; i < b; i++) {
      if (FENCE.test(lines[i]!)) return lines.slice(i + 1, b);
      if (STATUS_LINE.test(lines[i]!) || lines[i]!.startsWith("===")) break;
    }
  }
  return lines.slice(a, b + 1);
}
/** An id as written in a list: without the backticks a model likes to put round it. */
const bare = (text: string): string => text.trim().replace(/^`+(.*?)`+$/, "$1").trim();
/** A line inside a running field that is plainly meant as a field head but is not written as one (indented, bulleted, in emphasis, misspelt). */
const NEAR_FIELD = /^[ \t]*(?:(?:[-*+>]|#+|\d+[.)])[ \t]+)?[*_`]*(?:Title|Goal|Purpose|Sector|Builds[ \t_-]*on|Depends[ \t_-]*on)[*_`]*[ \t]*:/i;
const isNone = (text: string): boolean => /^none\.?$/i.test(text);

/** One sector block's lines, read into its two fields. What cannot be read for certain is a finding. */
function readSector(id: string, lines: string[], findings: string[]): CourseSector {
  let title = ""; const goal: string[] = [];
  const given = new Set<string>();
  let field: "title" | "goal" | null = null; let dead = false;
  for (const line of lines) {
    const head = /^(Title|Goal):[ \t]*(.*)$/i.exec(line);
    if (head) {
      const name = head[1]!.toLowerCase() as "title" | "goal";
      // A field given twice cannot be read for certain: the second is reported and its text is not mixed into the first.
      if (given.has(name)) { findings.push(`sector ${id}: '${name === "title" ? "Title" : "Goal"}' is given twice`); field = null; dead = true; continue; }
      given.add(name); field = name; dead = false;
      const rest = head[2]!.trim();
      if (field === "title") title = rest;
      else if (rest) goal.push(rest);
      continue;
    }
    if (dead) continue;
    if (NEAR_FIELD.test(line)) findings.push(`sector ${id}: '${line.trim()}' looks like a field and is not written as one`);
    else if (field === "goal") goal.push(line);
    else if (line.trim() === "") continue;
    else if (field === "title") findings.push(`sector ${id}: the title is more than one line`);
    else findings.push(`sector ${id}: text that belongs to no field: ${line.trim()}`);
  }
  return { id, title, goal: goal.join("\n").trim() };
}

const PROSPECT_FIELDS = { title: "Title", purpose: "Purpose", sector: "Sector", "builds on": "Builds on" } as const;
type ProspectField = keyof typeof PROSPECT_FIELDS;

/** One prospect block's lines, read into its four fields. What cannot be read for certain is a finding. */
function readProspect(id: string, lines: string[], findings: string[]): CourseProspect {
  let title = ""; const purpose: string[] = [];
  let sector: string | null | undefined; let buildsOn: string[] | undefined;
  const given = new Set<ProspectField>();
  let field: ProspectField | null = null; let dead = false;
  for (const line of lines) {
    const head = /^(Title|Purpose|Sector|Builds on):[ \t]*(.*)$/i.exec(line);
    if (head) {
      const name = head[1]!.toLowerCase().replace(/\s+/g, " ") as ProspectField;
      if (given.has(name)) { findings.push(`prospect ${id}: '${PROSPECT_FIELDS[name]}' is given twice`); field = null; dead = true; continue; }
      given.add(name); field = name; dead = false;
      const rest = head[2]!.trim();
      if (field === "title") title = rest;
      else if (field === "purpose") { if (rest) purpose.push(rest); }
      else if (field === "sector") {
        const said = bare(rest);
        if (said === "") findings.push(`prospect ${id}: 'Sector' names nothing: say a sector id or 'none'`);
        else if (/[\s,]/.test(said)) findings.push(`prospect ${id}: 'Sector' must be one sector id or 'none'`);
        else sector = isNone(said) ? null : said;
      } else {
        if (rest === "") findings.push(`prospect ${id}: 'Builds on' names nothing: say prospect ids or 'none'`);
        else if (isNone(bare(rest))) buildsOn = [];
        else {
          const ids = rest.split(",").map(bare).filter((dep) => dep !== "");
          const odd = ids.find((dep) => /\s/.test(dep));
          if (ids.length === 0) findings.push(`prospect ${id}: 'Builds on' names nothing: say prospect ids or 'none'`);
          else if (ids.some(isNone)) findings.push(`prospect ${id}: 'Builds on' says 'none' beside prospect ids`);
          else if (odd !== undefined) findings.push(`prospect ${id}: 'Builds on' entry '${odd}' is not one prospect id`);
          else buildsOn = ids;
        }
      }
      continue;
    }
    if (dead) continue;
    if (NEAR_FIELD.test(line)) findings.push(`prospect ${id}: '${line.trim()}' looks like a field and is not written as one`);
    else if (field === "purpose") purpose.push(line);
    else if (line.trim() === "") continue;
    else if (field === "title") findings.push(`prospect ${id}: the title is more than one line`);
    else findings.push(`prospect ${id}: text that belongs to no field: ${line.trim()}`);
  }
  return { id, title, purpose: purpose.join("\n").trim(), sector, buildsOn };
}

const unbullet = (line: string): string => line.replace(/^\s*(?:[-*]|\d+[.)])[ \t]+/, "");
/** The ids on one line of a list block: one id, or several separated by commas, with or without a bullet. `none` names nothing. */
function readIds(kind: ListKind, line: string, into: string[], findings: string[]): void {
  for (const piece of unbullet(line).split(",").map(bare)) {
    if (piece === "" || isNone(piece)) continue;
    if (/\s/.test(piece)) findings.push(`${kind}: '${piece}' is not one prospect id`);
    else into.push(piece);
  }
}

export function parseCourse(raw: string): ParsedCourse {
  const lines = unfence(raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n"));
  const findings: string[] = [];
  let status: ParsedCourse["status"] = null; let disagree = false;

  const debrief: string[] = [], overview: string[] = [], questions: string[] = [];
  const sectors: CourseSector[] = [], prospects: CourseProspect[] = [];
  const lists: Record<ListKind, string[]> = { drop: [], order: [], expedition: [] };
  const blocks = new Map<string, number>(); let why: string | null = null; let whyTwice = false;
  let section: Section = "none"; let marked = false;
  let open: { kind: "sector" | "prospect"; id: string; lines: string[] } | null = null;
  const cutShort = (): void => {
    if (open) findings.push(`${open.kind} block ${open.id} has no end marker (the text was cut short)`);
    open = null;
  };
  for (const line of lines) {
    const marker = line.startsWith("===") ? line.trim() : null;
    if (marker === null || !/^===\s/.test(marker)) {
      // A line that is plainly meant as a marker but is not written as one (indented, wrapped in emphasis, run together)
      // must not pass as prose: the block it opens would be dropped and the course would change less than was plotted.
      const near = NEAR_MARKER.test(line);
      if (near) findings.push(`unknown marker line: ${line.trim()}`);
      // The status line is the text's own: the same words inside a sector or prospect block are that block's text and
      // decide nothing. The first one stands, and it is not part of the section it may sit in.
      const said = section === "block" ? undefined : STATUS_LINE.exec(line)?.[1] as "PLOTTED" | "QUESTIONS" | undefined;
      if (said) { if (status === null) status = said; else if (status !== said) disagree = true; continue; }
      if (section === "debrief") debrief.push(line);
      else if (section === "overview") overview.push(line);
      else if (section === "questions") questions.push(line);
      else if (section === "block") open!.lines.push(line);
      else if (line.trim() === "") continue;
      else if (section === "expedition") {
        const head = /^Why:[ \t]*(.*)$/i.exec(unbullet(line));
        if (head) {
          if (why !== null) { whyTwice = true; continue; }
          why = head[1]!.trim();
        // The reason is one line: what follows it could be more reason, more prospects or a remark, and is not guessed at.
        } else if (why !== null) findings.push(`expedition: text after the Why line: ${line.trim()}`);
        else readIds("expedition", line, lists.expedition, findings);
      } else if (section === "drop" || section === "order") readIds(section, line, lists[section], findings);
      // Text before the first marker is a preamble and says nothing. After a block has ended it belongs to no block:
      // it may be a field or an id that was meant to count.
      // A rule between blocks (`---`) and a stray fence line are layout, not content.
      else if (marked && !near && !/^[ \t]*(?:[-*_]{3,}|```\S*)[ \t]*$/.test(line)) findings.push(`text that belongs to no block: ${line.trim()}`);
      continue;
    }
    marked = true;
    const sectorHeader = SECTOR_HEADER.exec(marker);
    const prospectHeader = sectorHeader ? null : PROSPECT_HEADER.exec(marker);
    const end = END_BLOCK.exec(marker);
    const plain = PLAIN_MARKER.exec(marker);
    if (sectorHeader || prospectHeader) {
      const kind = sectorHeader ? "sector" : "prospect"; const id = (sectorHeader ?? prospectHeader)![1]!;
      if (open) findings.push(`${kind} block ${id} starts inside ${open.kind} block ${open.id}`);
      open = { kind, id, lines: [] }; section = "block";
    } else if (end) {
      const kind = end[1] === "SECTOR" ? "sector" : "prospect";
      if (!open || open.kind !== kind) { findings.push(`unknown marker line: ${marker}`); continue; }
      if (kind === "sector") sectors.push(readSector(open.id, open.lines, findings));
      else prospects.push(readProspect(open.id, open.lines, findings));
      open = null; section = "none";
    } else if (plain) {
      cutShort();
      section = plain[1]!.toLowerCase() as Section;
      // A second block of a kind cannot be read for certain: which one is meant?
      const count = (blocks.get(section) ?? 0) + 1; blocks.set(section, count);
      if (count === 2) findings.push(`the text has two ${section} blocks`);
    } else findings.push(`unknown marker line: ${marker}`);
  }
  cutShort();
  // A fence that closes one opened above the course (after a status line, or before closing remarks) lands in the last
  // free-text section: with an odd number of fence lines there, the last bare one is the wrapper's and not the text's.
  for (const text of [debrief, overview, questions]) {
    if (text.filter((line) => FENCE.test(line)).length % 2 === 0) continue;
    const at = text.map((line) => line.trim()).lastIndexOf("```");
    if (at >= 0) text.splice(at, 1);
  }
  if (whyTwice) findings.push("expedition: 'Why' is given twice");
  if (disagree) findings.unshift(STATUS_DISAGREE);
  return {
    status, debrief: debrief.join("\n").trim(), overview: overview.join("\n").trim(),
    sectors, prospects, drops: lists.drop, order: lists.order,
    expedition: !blocks.has("expedition") ? null : { prospects: lists.expedition, why: why ?? "" },
    questions: questions.join("\n").trim(), findings,
  };
}

/** The ids named more than once, each once, in the order of their second mention. */
function twice(ids: string[]): string[] {
  const seen = new Set<string>(), found = new Set<string>();
  for (const id of ids) { if (seen.has(id)) found.add(id); seen.add(id); }
  return [...found];
}

/**
 * Every finding about the course's shape, in rule order, then `applyFindings`; empty means the course passes.
 * A reply whose status is QUESTIONS changes nothing by design: only its status and its questions are checked, and its
 * caller must apply none of its blocks. In an edited file a status line decides nothing and everything is checked.
 */
export function courseCheck(parsed: ParsedCourse, input: CourseCheckInput): string[] {
  // In an edited file a status line decides nothing, so two that disagree are no finding there.
  const findings = parsed.findings.filter((finding) => !(input.fromFile && finding === STATUS_DISAGREE));

  // 1. the status line (an edited file needs none)
  if (parsed.status === null && !input.fromFile) findings.unshift("no status line");

  // 2. a course that asks must say what
  if (parsed.status === "QUESTIONS" && !input.fromFile) {
    if (parsed.questions === "") findings.push("the course asks questions but says none");
    return findings;
  }

  // 3. the owner is told what changes and why
  if (parsed.overview === "") findings.push("the course has no overview");

  // 4. the blocks and the lists
  const knownSectors = new Set(input.known.sectors), knownProspects = new Set(input.known.prospects);
  for (const id of new Set(parsed.sectors.map((sector) => sector.id))) if (!SAFE_ID.test(id)) findings.push(`sector '${id}': not a valid id`);
  for (const id of new Set(parsed.sectors.map((sector) => sector.id))) if (SAFE_ID.test(id) && !knownSectors.has(id) && !NEW_ID.test(id)) findings.push(`sector '${id}': a new id uses lower-case letters, digits and dashes only`);
  for (const id of twice(parsed.sectors.map((sector) => sector.id))) findings.push(`sector '${id}' has two blocks`);
  for (const sector of parsed.sectors) {
    if (sector.title === "") findings.push(`sector ${sector.id}: no title`);
    if (sector.goal === "" && !knownSectors.has(sector.id)) findings.push(`sector ${sector.id}: no goal`);
  }
  for (const id of new Set(parsed.prospects.map((prospect) => prospect.id))) if (!SAFE_ID.test(id)) findings.push(`prospect '${id}': not a valid id`);
  for (const id of new Set(parsed.prospects.map((prospect) => prospect.id))) if (SAFE_ID.test(id) && !knownProspects.has(id) && !NEW_ID.test(id)) findings.push(`prospect '${id}': a new id uses lower-case letters, digits and dashes only`);
  for (const id of twice(parsed.prospects.map((prospect) => prospect.id))) findings.push(`prospect '${id}' has two blocks`);
  for (const prospect of parsed.prospects) {
    if (prospect.title === "") findings.push(`prospect ${prospect.id}: no title`);
    if (prospect.purpose === "" && !knownProspects.has(prospect.id)) findings.push(`prospect ${prospect.id}: no purpose`);
    if (typeof prospect.sector === "string" && !SAFE_ID.test(prospect.sector)) findings.push(`prospect ${prospect.id}: sector '${prospect.sector}' is not a valid id`);
    for (const dep of prospect.buildsOn ?? []) if (!SAFE_ID.test(dep)) findings.push(`prospect ${prospect.id}: builds on '${dep}', which is not a valid id`);
  }
  const sent = parsed.expedition?.prospects ?? [];
  const lists: [string, string[]][] = [["drop", parsed.drops], ["order", parsed.order], ["expedition", sent]];
  for (const [kind, ids] of lists) {
    for (const id of new Set(ids)) if (!SAFE_ID.test(id)) findings.push(`${kind}: '${id}' is not a valid id`);
    for (const id of twice(ids)) findings.push(`${kind}: '${id}' is named twice`);
  }
  for (const id of new Set(parsed.drops)) {
    if (parsed.prospects.some((prospect) => prospect.id === id)) findings.push(`prospect '${id}' is dropped and also has a block`);
    if (parsed.order.includes(id)) findings.push(`prospect '${id}' is dropped and also ordered`);
    if (sent.includes(id)) findings.push(`prospect '${id}' is dropped and also in the expedition`);
  }

  // 5. how many new prospects
  const sighted = new Set(parsed.prospects.map((prospect) => prospect.id).filter((id) => !knownProspects.has(id))).size;
  if (sighted > input.maxProspects) findings.push(`the course sights ${sighted} new prospects; at most ${input.maxProspects} (planning.max_prospects)`);

  // 6. the expedition
  if (parsed.expedition !== null) {
    if (sent.length === 0) findings.push("the expedition block names no prospect");
    if (parsed.expedition.why === "") findings.push("the expedition block has no Why line");
    if (input.expeditionOut !== null) findings.push(`expedition ${input.expeditionOut} is out: this course may only change the frontier`);
  }

  // 7. a debrief exactly when an expedition returned
  if (!input.fromFile) {
    if (input.factsGiven && parsed.debrief === "") findings.push("an expedition returned: the course has no debrief");
    if (!input.factsGiven && parsed.debrief !== "") findings.push("a debrief with no returned expedition to account for");
  }

  // 8. a course does something. A file's own debrief is not the account: what counts is whether the plotted course has one.
  const debriefs = input.fromFile ? input.factsGiven : parsed.debrief !== "";
  if (parsed.sectors.length === 0 && parsed.prospects.length === 0 && parsed.drops.length === 0 && parsed.order.length === 0
    && parsed.expedition === null && !debriefs) findings.push("the course changes nothing");

  // 9. what the frontier's own commands refused
  findings.push(...input.applyFindings);
  return findings;
}

/**
 * The text form of a course; `parseCourse(renderCourse(c))` gives `c` back for every `c` that `parseCourse` gave.
 * A goal and a purpose start on their head's own line, so a first line that reads like a field head stays text.
 */
export function renderCourse(c: Omit<ParsedCourse, "findings" | "status"> & { status?: "PLOTTED" | "QUESTIONS" }): string {
  const out: string[] = [];
  if (c.status) out.push(`COURSE: ${c.status}`, "");
  if (c.debrief.trim()) out.push("=== DEBRIEF ===", c.debrief.trim(), "");
  out.push("=== OVERVIEW ===", c.overview.trim(), "");
  for (const sector of c.sectors) {
    out.push(`=== SECTOR ${sector.id} ===`, ...(sector.title.trim() ? [`Title: ${sector.title.trim()}`] : []),
      ...(sector.goal.trim() ? [`Goal: ${sector.goal.trim()}`] : []), "=== END SECTOR ===", "");
  }
  for (const prospect of c.prospects) {
    out.push(`=== PROSPECT ${prospect.id} ===`, ...(prospect.title.trim() ? [`Title: ${prospect.title.trim()}`] : []),
      ...(prospect.purpose.trim() ? [`Purpose: ${prospect.purpose.trim()}`, ""] : []),
      ...(prospect.sector !== undefined ? [`Sector: ${prospect.sector ?? "none"}`] : []),
      ...(prospect.buildsOn !== undefined ? [`Builds on: ${prospect.buildsOn.length ? prospect.buildsOn.join(", ") : "none"}`] : []),
      "=== END PROSPECT ===", "");
  }
  if (c.drops.length) out.push("=== DROP ===", ...c.drops, "");
  if (c.order.length) out.push("=== ORDER ===", ...c.order, "");
  if (c.expedition) out.push("=== EXPEDITION ===", ...c.expedition.prospects, ...(c.expedition.why.trim() ? [`Why: ${c.expedition.why.trim()}`] : []), "");
  if (c.questions.trim() !== "") out.push("=== QUESTIONS ===", c.questions.trim(), "");
  return out.join("\n");
}
