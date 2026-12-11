import { landingSettings } from "../../config/schema.js";
import { GitRefusal } from "../../core/git.js";
import { reasonWord } from "../../core/words.js";
import { settleExpedition } from "./expedition-return.js";
import { appendAll, rowToEvent, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import type { Finding } from "../../validate/shakedown-check.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { LAND, landingView, openLand, resolveLand, shakedownLine, shakedownView, type ShakedownView } from "./shakedown-state.js";
import { viaOf, type Via } from "./via.js";
import { refuseIfStopped } from "./traffic.js";

/**
 * Landing a system: its work, as it stands at Fleet HQ after a shakedown that passed, becomes part of the galaxy.
 * By merge the galaxy's branch is moved forward to Fleet HQ's head and never any other way. The owner's decision is on
 * record first (`system.landed`), then the branch moves; everything that could refuse the move is asked before the
 * event is written, and a move cut short by a crash is finished by the next landing of the same system.
 */

export type LandResult =
  | { outcome: "landed"; systemId: string; via: "merge" | "pull_request"; branch: string; sha: string; overruled: number; removed: string[]; pull?: string[] }
  | { outcome: "awaiting_merge"; systemId: string; url: string; number: number }
  | { outcome: "closed"; systemId: string; url: string };

type SystemRow = { id: string; title: string | null; status: string; integration_branch: string; landing_event_id: number | null };
type DecisionRow = { id: number; kind: string; target_kind: string; target_id: string };
const nameOf = (system: SystemRow): string => system.title?.trim() || system.id;

/**
 * Git's refusal in the owner's words: a refusal of the command, not a failure of the server. With `anyFailure`, a git
 * command that failed is passed on too, with what git said (after the record, the owner must hear why the move did not
 * follow).
 */
function asRefusal<T>(what: string, fn: () => T, anyFailure = false): T {
  try { return fn(); }
  catch (error) {
    if (error instanceof GitRefusal) throw new Refusal(`${what}: ${error.reason}`);
    if (anyFailure && error instanceof Error && !(error instanceof Refusal)) {
      const said = error.message.replace(/^git [^\n]*? failed:\s*/, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(" ").slice(0, 600);
      throw new Refusal(`${what}: ${said}`);
    }
    throw error;
  }
}

/** The newest `system.landed` of the system, when it landed by merge. */
function landedByMerge(g: Galaxy, systemId: string): { branch: string; before: string; after: string; removed: string[]; overruled: number } | null {
  const event = g.db.all<Row>("events.shakedownBySystem", { system_id: systemId }).map(rowToEvent).filter((e) => e.kind === "system.landed").at(-1);
  if (!event || event.payload["via"] !== "merge") return null;
  const p = event.payload; const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return { branch: String(p["branch"] ?? ""), before: String(p["head_before"] ?? ""), after: String(p["head_after"] ?? ""),
    removed: list(p["removed"]).filter((item): item is string => typeof item === "string"), overruled: list(p["overruled"]).length };
}

/** A landing by merge is on record and the galaxy's branch is still where it was: landing the system again finishes the move. */
export function landingUnfinished(g: Galaxy, systemId: string): boolean {
  const on = landedByMerge(g, systemId);
  if (!on || on.before === on.after) return false;
  try { return g.git.revParse(`refs/heads/${on.branch}`) === on.before; } catch { return false; }
}

/** Move the galaxy's branch for a landing that is on record: the pipeline's own copies out of the way first, then the fast-forward. */
function move(g: Galaxy, system: SystemRow, on: { branch: string; after: string; removed: string[]; overruled: number }): LandResult {
  asRefusal(`the landing of ${nameOf(system)} is on record, but the galaxy's branch could not be moved (land the system again once this is put right)`, () => {
    // Asked again before anything is removed: the folder may have changed since the record.
    g.git.landingCheck(on.branch, on.after);
    // Only what is still an identical untracked copy is removed: a file the owner has since changed stops the move instead.
    const same = new Set(g.git.currentBranch() === on.branch ? g.git.landingBlockers(on.after).same : []);
    const remove = on.removed.filter((file) => same.has(file));
    if (remove.length > 0) g.git.removeLandingFiles(remove);
    g.git.landFastForward(on.branch, on.after);
  }, true);
  try { settleExpedition(g); } catch { /* the landing is on record; the return is repeated later */ }
  return { outcome: "landed", systemId: system.id, via: "merge", branch: on.branch, sha: on.after, overruled: on.overruled, removed: on.removed };
}

/** Why the system cannot be landed as its shakedown stands, in the owner's words; the findings an overrule sets aside otherwise. */
function standingRefusal(g: Galaxy, system: SystemRow, input: { overrule?: boolean; note?: string }): { refusal: string } | { hqSha: string; overruled: Finding[]; note: string | null; view: ShakedownView } {
  const name = nameOf(system);
  const decision = g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: system.id }).find((d) => d.target_kind === "system" && d.target_id === system.id && d.kind !== LAND);
  if (decision) return { refusal: decision.kind === "main_tree_changed" ? `a main-tree question is open on system ${system.id}: answer it first` : `a decision is open on system ${system.id} (${reasonWord(decision.kind)}): answer it first` };
  const view = shakedownView(g, system.id);
  // Work that has not reached Fleet HQ, a ship in flight, a round under way: whatever stops a shakedown stops a landing.
  if (view.refusal) return { refusal: view.refusal };
  if (view.status === "none" || view.status === "ready") return { refusal: `system ${name} has no recorded shakedown: run the shakedown first` };
  if (view.status !== "passed" && view.status !== "problems" && view.status !== "suite_failed") {
    return { refusal: `the newest shakedown of ${name} was not recorded (${shakedownLine(view, landingView(g, system.id)) ?? view.status}): run the shakedown again` };
  }
  if (view.stale || view.hq_sha === null) return { refusal: `the shakedown of ${name} is stale (Fleet HQ or the galaxy has moved since): run the shakedown again` };
  if (view.status === "suite_failed") return { refusal: `the suite failed in the shakedown of ${name}: the suite must be green before a landing, and an overrule does not change that` };
  const blocking = view.findings.filter((finding) => finding.severity === "blocking");
  const note = input.note?.trim() ? input.note.trim() : null;
  if (view.status === "problems") {
    if (input.overrule !== true) return { refusal: `the shakedown of ${name} found ${blocking.length} blocking ${blocking.length === 1 ? "problem" : "problems"}: fix them and run the shakedown again, or land anyway with an overrule and a note` };
    if (note === null) return { refusal: "an overrule needs a note: say why the findings do not stop the landing" };
    return { hqSha: view.hq_sha, overruled: blocking, note, view };
  }
  return { hqSha: view.hq_sha, overruled: [], note, view };
}

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(" ").slice(0, 600);
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * What the pull request says: the shakedown's overview, the suite's result, each finding, and what the owner overruled.
 * All of it sits in one code block: the words are a model's and the owner's, and as plain text of a pull request they
 * could name people (`@someone`) or close issues (`Closes #12`) on the hosting service.
 */
function pullRequestBody(view: ShakedownView, hqSha: string, overruled: Finding[], note: string | null): string {
  const text = pullRequestText(view, overruled, note).replace(/`{3,}/g, "'''").replace(/~{3,}/g, "---");
  return `\`\`\`text\n${text}\n\`\`\`\n\nShakedown round ${view.round}, Fleet HQ at ${hqSha.slice(0, 12)}. Opened by AetherNexus.\n`;
}
function pullRequestText(view: ShakedownView, overruled: Finding[], note: string | null): string {
  const lines: string[] = [];
  if (view.overview.trim()) lines.push(view.overview.trim(), "");
  if (view.suite) lines.push(`Suite: ${view.suite.passed ? "passed" : "failed"} in ${Math.max(1, Math.round(view.suite.duration_ms / 1000))} s (\`${oneLine(view.suite.command)}\`)`, "");
  if (view.findings.length === 0) lines.push("Findings: none");
  else {
    lines.push("Findings:");
    for (const f of view.findings) {
      lines.push(`- ${f.n}. [${f.severity ?? "note"}] ${oneLine(f.title)}${f.where.length > 0 ? ` (${f.where.join(", ")})` : ""}`);
      if (f.what.trim()) lines.push(`  ${oneLine(f.what)}`);
    }
  }
  if (overruled.length > 0) lines.push("", `Overruled by the owner: ${overruled.map((f) => `${f.n}. ${oneLine(f.title)}`).join("; ")}`, `Note: ${note ?? ""}`);
  return lines.join("\n");
}
/** A pull request's address as this server stores and shows it: a plain https address, nothing else. */
const plainUrl = (url: string): boolean => /^https:\/\/[\x21-\x7e]+$/.test(url);

type Opened = { id: number; number: number; url: string; remote: string; branch: string; headSha: string; overruled: Finding[]; note: string | null };
/** The system's open pull request, from its `landing.opened`. */
function openedLanding(g: Galaxy, system: SystemRow): Opened | null {
  if (system.status === "landed" || system.landing_event_id === null) return null;
  const row = g.db.get<Row>("events.byId", { id: system.landing_event_id });
  const event = row ? rowToEvent(row) : null;
  if (!event || event.kind !== "landing.opened") return null;
  const p = event.payload; const view = landingView(g, system.id);
  return { id: system.landing_event_id, number: Number(p["number"]), url: String(p["url"] ?? ""), remote: String(p["remote"] ?? ""), branch: String(p["branch"] ?? ""), headSha: String(p["head_sha"] ?? ""),
    overruled: view.overruled, note: view.note };
}

/**
 * Ask the hosting service about the system's open pull request and record what it says: merged is the landing,
 * closed without a merge opens the system again with its shakedown as it was, open changes nothing. Null when no pull
 * request is open. A ground stop does not stop this: it records what already happened elsewhere. The owner's own
 * branch and folder are never touched; `pull` lists the untracked files there that the landed commit tracks.
 */
export function checkLanding(g: Galaxy, systemId: string): LandResult | null {
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId });
  if (!system) throw new Refusal(`system '${systemId}' does not exist`);
  const opened = openedLanding(g, system);
  if (!opened) return null;
  if (!Number.isInteger(opened.number) || opened.number <= 0) throw new Refusal(`the landing of ${nameOf(system)} names no pull request`);
  let got: { state: "open" | "merged" | "closed"; mergeCommit: string | null };
  try { got = g.hosting.pullRequest({ cwd: g.repoRoot, repo: g.git.remoteUrl(opened.remote) ?? "", number: opened.number }); }
  catch (error) { throw new Refusal(`the pull request ${opened.url} could not be read: ${said(error)}`); }
  if (got.state === "open") return { outcome: "awaiting_merge", systemId: system.id, url: opened.url, number: opened.number };
  // Read again under the write lock: another process may have recorded the same answer.
  const still = (): boolean => { const now = g.db.get<SystemRow>("systems.byId", { id: system.id }); return now?.status !== "landed" && now?.landing_event_id === opened.id; };
  if (got.state === "closed") {
    appendAll(g.db, () => {
      if (!still()) return [];
      // The pull request was closed unmerged: if the shakedown that passed still stands, the owner is asked to land again.
      const view = shakedownView(g, system.id);
      return [{ kind: "landing.closed", system_id: system.id, payload: { number: opened.number, url: opened.url } },
        ...(view.status === "passed" && !view.stale ? openLand(g, system.id, view) : [])];
    });
    return { outcome: "closed", systemId: system.id, url: opened.url };
  }
  appendAll(g.db, () => (still() ? [{ kind: "system.landed", system_id: system.id, payload: { via: "pull_request", branch: opened.branch, number: opened.number, url: opened.url,
    merge_commit: got.mergeCommit, hq_sha: opened.headSha, overruled: opened.overruled, ...(opened.note !== null ? { note: opened.note } : {}) } }] : []));
  let pull: string[] = [];
  try { const blockers = g.git.landingBlockers(opened.headSha); pull = [...blockers.same, ...blockers.different].sort(); } catch { pull = []; }
  try { settleExpedition(g); } catch { /* the landing is on record; the return is repeated later */ }
  return { outcome: "landed", systemId: system.id, via: "pull_request", branch: opened.branch, sha: got.mergeCommit ?? opened.headSha, overruled: opened.overruled.length, removed: [], pull };
}

/** Push Fleet HQ's branch and open the pull request (or adopt the one a crash left open), then put it on record. */
function openLanding(g: Galaxy, system: SystemRow, input: { overrule?: boolean; note?: string; via?: Via }, first: { hqSha: string; overruled: Finding[]; note: string | null; view: ShakedownView }): LandResult {
  const { remote, branch } = landingSettings(g.config); const name = nameOf(system); const head = system.integration_branch;
  const repo = g.git.remoteUrl(remote);
  if (repo === null) throw new Refusal(`this repository has no remote '${remote}': a landing by pull request needs one`);
  const why = g.hosting.available();
  if (why !== null) throw new Refusal(`a pull request cannot be opened from here: ${why}`);
  // What is pushed is the branch as it stands: asked once more that it is still what the shakedown tried.
  if (g.git.revParse(head) !== first.hqSha) throw new Refusal(`the shakedown of ${name} is stale (Fleet HQ or the galaxy has moved since): run the shakedown again`);
  asRefusal(`Fleet HQ's branch could not be pushed to ${remote}`, () => g.git.pushBranch(remote, head), true);
  let pr: { number: number; url: string };
  try {
    const found = g.hosting.findPullRequest({ cwd: g.repoRoot, repo, head });
    if (found && typeof found.base === "string" && found.base !== branch) throw new Error(`an open pull request for ${head} targets ${found.base}, not ${branch} (${found.url}): close it first`);
    pr = found ?? g.hosting.openPullRequest({ cwd: g.repoRoot, repo, base: branch, head, title: oneLine(name).slice(0, 200), body: pullRequestBody(first.view, first.hqSha, first.overruled, first.note) });
    if (!Number.isInteger(pr.number) || pr.number <= 0 || !plainUrl(pr.url)) throw new Error("the hosting service named a pull request this server cannot read");
  } catch (error) { throw new Refusal(`Fleet HQ's branch is on ${remote}, but the pull request could not be opened: ${said(error)} (land the system again once this is put right)`); }
  // On record, read again under the write lock. A refusal here leaves the pull request open on the remote, so it says
  // where it is: the next landing adopts it.
  const record = (build: () => NexusEvent[]): void => {
    try { appendAll(g.db, build); }
    catch (error) {
      if (error instanceof Refusal) throw new Refusal(`a pull request is open (${pr.url}) but the landing is not on record: ${error.message}. Close the pull request, or land the system again once this is put right`, error.details);
      throw error;
    }
  };
  record(() => {
    const now = g.db.get<SystemRow>("systems.byId", { id: system.id });
    if (now?.status === "landed") throw new Refusal(`system ${system.id} has landed`);
    if (now?.landing_event_id != null) return [];
    refuseIfStopped(g, { systemId: system.id });
    const again = standingRefusal(g, system, input);
    if ("refusal" in again) throw new Refusal(again.refusal);
    if (again.hqSha !== first.hqSha || g.git.revParse(head) !== first.hqSha) throw new Refusal(`Fleet HQ moved while the pull request was opened (${pr.url}): close it, run the shakedown again and land the system again`);
    return [{ kind: "landing.opened", system_id: system.id, payload: { number: pr.number, url: pr.url, remote, branch, head, head_sha: first.hqSha,
      overruled: again.overruled, ...(again.note !== null ? { note: again.note } : {}) } },
      ...resolveLand(g, system.id, viaOf(input))];
  });
  return { outcome: "awaiting_merge", systemId: system.id, url: pr.url, number: pr.number };
}

export async function landSystem(g: Galaxy, input: { systemId: string; overrule?: boolean; note?: string; via?: Via }): Promise<LandResult> {
  const system = g.db.get<SystemRow>("systems.byId", { id: input.systemId });
  if (!system) throw new Refusal(`system '${input.systemId}' does not exist`);
  const landing = landingSettings(g.config);

  if (system.status === "landed") {
    // Finishing what had begun: the landing is on record and the branch is still where it was.
    const on = landedByMerge(g, system.id);
    let behind = false; let holds = true;
    if (on && on.before !== on.after) {
      try { behind = g.git.revParse(`refs/heads/${on.branch}`) === on.before; holds = behind || g.git.isAncestor(on.after, `refs/heads/${on.branch}`); }
      catch { behind = false; holds = true; }
    }
    if (on && behind) return move(g, system, on);
    // The record stands, but the branch went another way before the move: only the owner can join the two now.
    if (on && !holds) throw new Refusal(`system ${system.id} is recorded as landed, but ${on.branch} has moved on without it: merge ${system.integration_branch} into ${on.branch} yourself`);
    throw new Refusal(`system ${system.id} has landed`);
  }
  // A pull request is open: landing again asks after it, whatever the config says now and also under a ground stop.
  const asked = checkLanding(g, system.id);
  if (asked) return asked;
  refuseIfStopped(g, { systemId: system.id });
  const first = standingRefusal(g, system, input);
  if ("refusal" in first) throw new Refusal(first.refusal);
  if (landing.via === "pull_request") return openLanding(g, system, input, first);

  // Everything git would refuse is asked now, before the landing is on record.
  const branch = landing.branch;
  const check = asRefusal(`system ${nameOf(system)} cannot be landed`, () => g.git.landingCheck(branch, first.hqSha));
  const same = check.inMainTree ? asRefusal(`system ${nameOf(system)} cannot be landed`, () => g.git.landingBlockers(first.hqSha).same) : [];
  // The copies that will be removed are asked about now as well: a landing is never on record ahead of a move that cannot follow.
  asRefusal(`system ${nameOf(system)} cannot be landed: the landing brings ${same.length === 1 ? "a file" : "files"} your folder already holds untracked, and the server may not remove ${same.length === 1 ? "it" : "them"} (remove ${same.slice(0, 10).join(", ")} yourself)`, () => g.git.checkLandingFiles(same));

  // The owner's decision, on record first. Read again under the write lock: a shakedown, a transfer or a second landing
  // that came in between is seen here.
  let recorded = { overruled: first.overruled.length };
  appendAll(g.db, () => {
    const now = g.db.get<SystemRow>("systems.byId", { id: system.id });
    if (now?.status === "landed") throw new Refusal(`system ${system.id} has landed`);
    refuseIfStopped(g, { systemId: system.id });
    const again = standingRefusal(g, system, input);
    if ("refusal" in again) throw new Refusal(again.refusal);
    if (again.hqSha !== first.hqSha) throw new Refusal(`the shakedown of ${nameOf(system)} was run again meanwhile: land the system again`);
    const events: NexusEvent[] = [];
    if (same.length > 0) events.push({ kind: "tree.written", payload: { paths: same } });
    events.push({ kind: "system.landed", system_id: system.id, payload: { via: "merge", branch, hq_sha: first.hqSha, head_before: check.before, head_after: check.after,
      overruled: again.overruled, ...(again.note !== null ? { note: again.note } : {}), removed: same } });
    events.push(...resolveLand(g, system.id, viaOf(input)));
    recorded = { overruled: again.overruled.length };
    return events;
  });
  return move(g, system, { branch, after: check.after, removed: same, overruled: recorded.overruled });
}
