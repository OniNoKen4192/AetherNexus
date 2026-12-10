import { landingSettings } from "../../config/schema.js";
import { GitRefusal } from "../../core/git.js";
import { reasonWord } from "../../core/words.js";
import { appendAll, rowToEvent, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import type { Finding } from "../../validate/shakedown-check.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { landingView, shakedownLine, shakedownView } from "./shakedown-state.js";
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

type SystemRow = { id: string; title: string | null; status: string; integration_branch: string };
type DecisionRow = { id: number; kind: string; target_kind: string; target_id: string };
const nameOf = (system: SystemRow): string => system.title || system.id;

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
  return { outcome: "landed", systemId: system.id, via: "merge", branch: on.branch, sha: on.after, overruled: on.overruled, removed: on.removed };
}

/** Why the system cannot be landed as its shakedown stands, in the owner's words; the findings an overrule sets aside otherwise. */
function standingRefusal(g: Galaxy, system: SystemRow, input: { overrule?: boolean; note?: string }): { refusal: string } | { hqSha: string; overruled: Finding[]; note: string | null } {
  const name = nameOf(system);
  const decision = g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: system.id }).find((d) => d.target_kind === "system" && d.target_id === system.id);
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
    return { hqSha: view.hq_sha, overruled: blocking, note };
  }
  return { hqSha: view.hq_sha, overruled: [], note };
}

export async function landSystem(g: Galaxy, input: { systemId: string; overrule?: boolean; note?: string }): Promise<LandResult> {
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
  refuseIfStopped(g, { systemId: system.id });
  const first = standingRefusal(g, system, input);
  if ("refusal" in first) throw new Refusal(first.refusal);
  if (landing.via === "pull_request") throw new Refusal("landing by pull request is not built yet");

  // Everything git would refuse is asked now, before the landing is on record.
  const branch = landing.branch;
  const check = asRefusal(`system ${nameOf(system)} cannot be landed`, () => g.git.landingCheck(branch, first.hqSha));
  const same = check.inMainTree ? asRefusal(`system ${nameOf(system)} cannot be landed`, () => g.git.landingBlockers(first.hqSha).same) : [];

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
    recorded = { overruled: again.overruled.length };
    return events;
  });
  return move(g, system, { branch, after: check.after, removed: same, overruled: recorded.overruled });
}
