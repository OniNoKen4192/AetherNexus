/**
 * What the orchestrator replies after reading a whole system for its shakedown is plain text: a status line, an overview
 * for the owner, and one block per finding. The same text is what `nexus shakedown show` prints, so there is one parser.
 * `parseShakedown` reads the text; `shakedownCheck` decides whether it can be recorded; `renderShakedown` writes it. All
 * three are pure: no database, no disk, no git. One problem rejects the whole reply, and a text that cannot be read for
 * certain is a problem, never a guess. The suite's result is not in this text and nothing here can change it.
 *
 * The markers, each alone on its line:
 *
 *   SHAKEDOWN: PASSED | PROBLEMS
 *   === OVERVIEW ===
 *   === FINDING <n> ===   ...   === END FINDING ===
 *
 * Inside a finding block seven field heads start a line: `Severity:` (blocking or note), `Title:` (one line), `Where:`
 * (paths, comma-separated), `What:`, `Implications:`, `Ways forward:` (followed by `- <way>` lines) and `Recommended:`.
 * `What`, `Implications` and `Recommended` may run over several lines.
 */

export type Finding = { n: number; severity: "blocking" | "note" | null; title: string; where: string[]; what: string; implications: string; waysForward: string[]; recommended: string };
export type ParsedShakedown = {
  status: "PASSED" | "PROBLEMS" | null;
  overview: string; findings: Finding[];
  /** What the text's own shape got wrong; any entry makes it unusable. */
  problems: string[];
};

const STATUS_LINE = /^SHAKEDOWN:[ \t]*(PASSED|PROBLEMS)[ \t]*$/;
/** A finding's number is a small positive integer: anything else is no header. */
const FINDING_HEADER = /^===[ \t]*FINDING[ \t]+0*([1-9]\d{0,3})[ \t]*===$/;
const FENCE = /^```/;
/** The makings of a marker anywhere in a line: `===` right before FINDING, END FINDING or OVERVIEW. */
const NEAR_MARKER = /===[ \t]*(?:END[ \t]+FINDING|FINDING|OVERVIEW)\b/i;
/** A line that opens a finding in some other dress (`## Finding 2`, `**FINDING 2**`, `--- finding 2 ---`). */
const LOOSE_HEADER = /^[^A-Za-z0-9]*(?:END[ \t]+)?FINDING(?:[ \t]+#?\d+)?[^A-Za-z0-9]*$/i;
/** The words of a status line anywhere in a line that is not one. */
const NEAR_STATUS = /SHAKEDOWN:[^A-Za-z0-9]*(?:PASSED|PROBLEMS)\b/i;
/** A reply's problems are stored and shown: one line of them is kept short, and their number bounded. */
const MAX_PROBLEMS = 50;
const shown = (line: string): string => { const t = line.trim(); return t.length > 160 ? `${t.slice(0, 160)}\u2026` : t; };
const ORDER: Field[] = ["Severity", "Title", "Where", "What", "Implications", "Ways forward", "Recommended"];
/** A way forward that says there is none. */
const NO_WAY = /^(?:none|n\/a|nothing|-)?[.!]?$/i;
const FIELD_HEAD = /^(Severity|Title|Where|What|Implications|Ways forward|Recommended):[ \t]*(.*)$/i;
type Field = "Severity" | "Title" | "Where" | "What" | "Implications" | "Ways forward" | "Recommended";
const FIELDS: Record<string, Field> = { severity: "Severity", title: "Title", where: "Where", what: "What", implications: "Implications", "ways forward": "Ways forward", recommended: "Recommended" };

/** Drop one code fence wrapped round the whole text: a first line that opens a fence and a last line that closes one. */
function unfence(lines: string[]): string[] {
  let a = 0, b = lines.length - 1;
  while (a <= b && lines[a]!.trim() === "") a++;
  while (b >= a && lines[b]!.trim() === "") b--;
  if (b > a && FENCE.test(lines[a]!) && lines[b]!.trim() === "```") return lines.slice(a + 1, b);
  return lines.slice(a, b + 1);
}
/** A path as written in a list: without the backticks a model likes to put round it. */
const bare = (text: string): string => text.trim().replace(/^`(.*)`$/, "$1").trim();

/** One finding block's lines, read into its fields. */
function readFinding(n: number, lines: string[], problems: string[]): Finding {
  const what: string[] = [], implications: string[] = [], recommended: string[] = [], ways: string[] = [], where: string[] = [];
  let severity: Finding["severity"] = null; let title = "";
  const given = new Set<Field>();
  let field: Field | null = null;
  const places = (text: string): void => { for (const place of text.split(",")) { const p = bare(place); if (p !== "") where.push(p); } };
  const way = (text: string): void => { const w = text.trim().replace(/^(?:[-*]|\d+[.)])(?:[ \t]+|$)/, "").trim(); if (!NO_WAY.test(w)) ways.push(w); };
  let last = -1;
  for (const line of lines) {
    const head = FIELD_HEAD.exec(line);
    if (head) {
      field = FIELDS[head[1]!.toLowerCase()]!;
      const rest = head[2]!.trim();
      // A field given twice cannot be read for certain: the second is reported and its text is not mixed into the first.
      const again = given.has(field);
      if (again) problems.push(`finding ${n}: '${field}' is given twice`);
      given.add(field);
      if (again) { field = null; continue; }
      // The fields come in one order. A head out of its place is most likely a line of another field's text, and which
      // it is cannot be told, so the reply is not read for certain.
      const at = ORDER.indexOf(field);
      if (at < last) problems.push(`finding ${n}: '${field}' comes after '${ORDER[last]!}' (the fields are ${ORDER.join(", ")}, in that order)`);
      last = Math.max(last, at);
      if (field === "Severity") { const word = rest.toLowerCase(); severity = word === "blocking" || word === "note" ? word : null; }
      else if (field === "Title") title = rest;
      else if (field === "Where") places(rest);
      else if (field === "What" && rest) what.push(rest);
      else if (field === "Implications" && rest) implications.push(rest);
      else if (field === "Recommended" && rest) recommended.push(rest);
      else if (field === "Ways forward" && rest) way(rest);
      continue;
    }
    if (field === "What") what.push(line);
    else if (field === "Implications") implications.push(line);
    else if (field === "Recommended") recommended.push(line);
    else if (line.trim() === "") continue;
    else if (field === "Ways forward") {
      if (/^\s*(?:[-*]|\d+[.)])(?:[ \t]|$)/.test(line) || ways.length === 0) way(line);
      else ways[ways.length - 1] += ` ${line.trim()}`;   // a way that wraps onto the next line
    } else if (field === "Where") places(line.replace(/^\s*[-*][ \t]+/, ""));
    else if (field === "Severity" || field === "Title") problems.push(`finding ${n}: text after the '${field}' line that belongs to no field: ${shown(line)}`);
    // text before the first field head says nothing about the finding and is left out
  }
  const text = (parts: string[]): string => parts.join("\n").trim();
  return { n, severity, title, where, what: text(what), implications: text(implications), waysForward: ways, recommended: text(recommended) };
}

export function parseShakedown(raw: string): ParsedShakedown {
  const lines = unfence(raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n"));
  const problems: string[] = [];
  let status: ParsedShakedown["status"] = null; let disagree = false;

  const overview: string[] = []; const findings: Finding[] = []; const seen = new Set<number>();
  let section: "none" | "overview" | "finding" = "none"; let overviews = 0; let closed: number | null = null;
  let open: { n: number; lines: string[] } | null = null;
  const cutShort = (): void => {
    if (open) problems.push(`finding ${open.n} has no end marker (the text was cut short)`);
    open = null;
  };
  for (const line of lines) {
    const marker = line.startsWith("===") ? line.trim() : null;
    if (marker === null || !/^===\s/.test(marker)) {
      // A line that is plainly meant as a marker but is not written as one (indented, wrapped in emphasis, quoted, run
      // together) must not pass as prose: it could hide a finding or split one, so the reply is not read for certain.
      const stray = NEAR_MARKER.test(line);
      if (stray) problems.push(`unknown marker line: ${shown(line)}`);
      // The status line is the text's own: the same words inside a finding block are that finding's text and decide
      // nothing. The first one stands, and it is not part of the overview it may sit in.
      const said = section === "finding" ? undefined : STATUS_LINE.exec(line)?.[1] as "PASSED" | "PROBLEMS" | undefined;
      if (said) { if (status === null) status = said; else if (status !== said) disagree = true; continue; }
      if (section === "finding") { open!.lines.push(line); continue; }
      // Outside a finding block nothing may look like a finding or a status: a block written in some other dress would
      // otherwise be read as prose, or not read at all, and what it found would be lost without a word.
      if (!stray && line.trim() !== "") {
        if (NEAR_STATUS.test(line)) problems.push(`a status line that is not alone on its line: ${shown(line)}`);
        else if (LOOSE_HEADER.test(line) || FIELD_HEAD.test(line)) problems.push(`a line of a finding outside a finding block: ${shown(line)}`);
        else if (section === "none" && closed !== null) problems.push(`text after finding ${closed} that belongs to no finding: ${shown(line)}`);
      }
      if (section === "overview") overview.push(line);
      continue;
    }
    const header = FINDING_HEADER.exec(marker);
    if (header) {
      const n = Number(header[1]!);
      // A header inside an open block is never a second finding: the block it would cut is not read at all.
      if (open) { problems.push(`finding ${n} starts inside finding ${open.n}`); continue; }
      open = { n, lines: [] }; section = "finding";
    } else if (/^===[ \t]*END FINDING[ \t]*===$/.test(marker)) {
      if (!open) { problems.push(`unknown marker line: ${shown(marker)}`); continue; }
      if (seen.has(open.n)) problems.push(`finding ${open.n} is given twice`);
      seen.add(open.n);
      findings.push(readFinding(open.n, open.lines, problems));
      closed = open.n; open = null; section = "none";
    } else if (/^===[ \t]*OVERVIEW[ \t]*===$/.test(marker)) {
      if (open) { problems.push(`the overview starts inside finding ${open.n}`); continue; }
      if (++overviews > 1) problems.push("the overview is given twice");
      if (closed !== null) problems.push(`the overview comes after finding ${closed}`);
      section = "overview";
    } else problems.push(`unknown marker line: ${shown(marker)}`);
  }
  cutShort();
  if (disagree) problems.unshift("the text has two status lines that disagree");
  if (status === null) problems.unshift("no status line");
  if (problems.length > MAX_PROBLEMS) { const more = problems.length - MAX_PROBLEMS; problems.length = MAX_PROBLEMS; problems.push(`and ${more} more`); }
  return { status, overview: overview.join("\n").trim(), findings, problems };
}

/** Every problem, the text's own first; empty means the reply can be recorded. */
export function shakedownCheck(parsed: ParsedShakedown): string[] {
  const problems = [...parsed.problems];
  if (parsed.status !== null && parsed.overview === "") problems.push("no overview");
  for (const f of parsed.findings) {
    if (f.severity === null) problems.push(`finding ${f.n}: the severity must be 'blocking' or 'note'`);
    if (f.title === "") problems.push(`finding ${f.n}: no title`);
    if (f.what === "") problems.push(`finding ${f.n}: no What section`);
    if (f.severity === "blocking" && f.waysForward.length === 0) problems.push(`finding ${f.n}: a blocking finding needs at least one way forward`);
  }
  const blocking = parsed.findings.filter((f) => f.severity === "blocking").map((f) => f.n);
  if (parsed.status === "PASSED" && blocking.length > 0) problems.push(`the status is PASSED but ${blocking.length === 1 ? "finding" : "findings"} ${blocking.join(", ")} ${blocking.length === 1 ? "is" : "are"} blocking`);
  if (parsed.status === "PROBLEMS" && blocking.length === 0) problems.push("the status is PROBLEMS but no finding is blocking");
  return problems;
}

/** The text of a shakedown, as the orchestrator would have written it. What `parseShakedown` produced is read back
 *  from it unchanged; a finding built by hand (a path with a comma, a way over two lines) need not be. */
export function renderShakedown(p: { status: "PASSED" | "PROBLEMS"; overview: string; findings: Finding[] }): string {
  const out = [`SHAKEDOWN: ${p.status}`, "", "=== OVERVIEW ===", p.overview, ""];
  for (const f of p.findings) {
    out.push(`=== FINDING ${f.n} ===`, `Severity: ${f.severity ?? ""}`, `Title: ${f.title}`, `Where: ${f.where.join(", ")}`,
      "What:", f.what, "Implications:", f.implications, "Ways forward:", ...f.waysForward.map((way) => `- ${way}`),
      "Recommended:", f.recommended, "=== END FINDING ===", "");
  }
  return out.join("\n");
}
