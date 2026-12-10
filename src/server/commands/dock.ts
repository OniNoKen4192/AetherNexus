import fs from "node:fs";
import path from "node:path";
import { withGitLog, withoutGitLog, type GitLog } from "../../core/git.js";
import { moonStatusWord } from "../../core/words.js";
import { append, appendAll, type NexusEvent } from "../../db/events.js";
import { parseReconciles } from "./reconcile.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { loadMoon, loadPlanet, moonScope, parkVoyage } from "../dispatch.js";
import type { AuditReport } from "../../validate/audit.js";
import { requireTreeAnswered } from "./decision.js";
import { auditTask, BaselineTampered } from "./delivery.js";
import { refuseIfPlanetLanded } from "./landed.js";
import { refuseIfStopped } from "./traffic.js";

type VoyageRow = { id: string; ship_id: string; status: string; provider: string };
type VerdictRow = { verdict: string };

/** The spec's `# TASK:` title line, falling back to the task id. */
function specTitle(text: string, taskId: string): string {
  const m = /^# TASK:\s*(.+)$/m.exec(text);
  return m ? m[1]!.trim() : taskId;
}

export function dockCargo(g: Galaxy, input: { taskId: string }): { mergeSha: string | null; planetBranch: string; moonStatus: "merged" | "adrift" } {
  const { taskId } = input;
  refuseIfPlanetLanded(g, g.db.get<{ planet_id: string }>("moons.byTask", { task_id: taskId })?.planet_id);
  requireTreeAnswered(g, taskId);
  const moon = loadMoon(g, taskId);
  const finishing = moon.status === "merged";   // resuming a dock that crashed after moon.merged
  const voyage = g.db.get<VoyageRow>("voyages.latestByAssignmentRole", { assignment_id: moon.assignment_id, role: "implement" });
  const resuming = voyage?.status === "docked";   // docked already: only the remaining steps are left
  const begun = voyage?.status === "en_route";   // departed: its merge may already be on the planet branch, so it is finished
  if (!finishing && !resuming && !begun) refuseIfStopped(g, { moonId: moon.id });
  if (moon.status !== "reviewing" && !finishing) throw new Refusal(`moon ${taskId} is '${moonStatusWord(moon.status)}' — cargo docks only from a moon in customs with an APPROVE verdict`);
  const verdicts = g.db.all<VerdictRow>("verdicts.byAssignment", { assignment_id: moon.assignment_id });
  if (!finishing && verdicts[verdicts.length - 1]?.verdict !== "APPROVE") throw new Refusal(`moon ${taskId} has no APPROVE verdict to dock on`);
  if (!voyage || (voyage.status !== "cleared" && voyage.status !== "en_route" && !resuming)) throw new Refusal(`moon ${taskId} has no cleared delivery voyage to dock`);
  if (finishing && g.db.get<{ status: string }>("ships.byId", { id: voyage.ship_id })?.status !== "assigned" && !fs.existsSync(path.join(g.paths.worktrees, taskId))) {
    throw new Refusal(`moon ${taskId} is already docked`);
  }

  const scope = moonScope(g, moon);
  const fscope = { ...scope, voyage_id: voyage.id, ship_id: voyage.ship_id };
  const planet = loadPlanet(g, moon);
  if (!planet.branch || !planet.worktree) throw new Refusal(`planet '${planet.id}' has no branch`);
  const planetBranch: string = planet.branch;
  const branch = `nexus/${taskId}`;
  const moonWorktree = path.join(g.paths.worktrees, taskId);
  const planetWorktree = path.resolve(g.repoRoot, planet.worktree);

  // A reconciliation task brought Fleet HQ's work to the planet: when it docks, the planet holds everything Fleet HQ has,
  // which is what a supply run would have recorded. If Fleet HQ has moved on since the task started, nothing is recorded
  // here and an ordinary supply run brings the rest.
  const suppliedByReconciliation = (): NexusEvent[] => {
    if (!parseReconciles((moon as { reconciles?: string | null }).reconciles)) return [];
    const system = g.db.get<{ integration_branch: string }>("systems.byId", { id: planet.system_id });
    if (!system) return [];
    const hqSha = g.git.revParse(system.integration_branch);
    return g.git.isAncestor(hqSha, planetBranch) ? [{ kind: "planet.supplied", system_id: planet.system_id, planet_id: planet.id, payload: { hq_sha: hqSha, voyage_id: null } }] : [];
  };
  // Every git command this dock issues becomes a tool_use event on the voyage.
  const gitLog: GitLog = (entry) => {
    try { append(g.db, { kind: "voyage.event", ...fscope, payload: { event: { kind: "tool_use", ts: new Date().toISOString(), data: { name: "git", input: entry.args } } } }); } catch { /* logging must never break git */ }
  };
  // Idempotent tail of the dock: each step runs only if it has not happened yet.
  const finish = (planetBranch: string, sha?: string): { mergeSha: string | null; planetBranch: string; moonStatus: "merged" } => {
    const mergeSha = sha ?? g.git.revParse(planetBranch);
    if (loadMoon(g, taskId).status === "reviewing") append(g.db, { kind: "moon.merged", ...scope, payload: { merge_sha: mergeSha } });
    if (g.db.get<{ status: string }>("ships.byId", { id: voyage.ship_id })?.status === "assigned") {
      append(g.db, { kind: "ship.released", ...fscope, payload: { voyage_id: voyage.id, outcome: "docked" } });
    }
    withoutGitLog(() => g.git.worktreeRemove(moonWorktree)); // the voyage is docked: it takes no more events
    return { mergeSha, planetBranch, moonStatus: "merged" };
  };
  return withGitLog(gitLog, () => {
    // Recreates the planet worktree if it was deleted by hand.
    g.git.worktreeAdd(planetWorktree, planetBranch, g.git.revParse(planetBranch));
    if (resuming) return finish(planetBranch);
    if (voyage.status === "cleared") {
      const park = (reason: string, details: unknown): { mergeSha: null; planetBranch: string; moonStatus: "adrift" } => {
        parkVoyage(g, { taskId, voyageId: voyage.id, shipId: voyage.ship_id, reason, details: JSON.stringify(details) });
        return { mergeSha: null, planetBranch: planetBranch, moonStatus: "adrift" };
      };
      // Commit only from a registered worktree: from a plain directory git would find (and commit to) the human's repo.
      if (!g.git.worktreeList().includes(g.git.canon(moonWorktree))) return park("worktree_missing", { worktree: moonWorktree });
      // Commit only what was audited: anything written after the review (customs, a human, a stray process) parks the dock.
      let report: AuditReport;
      try { report = auditTask(g, { taskId, worktree: moonWorktree }); } catch (err) {
        if (err instanceof BaselineTampered) return park("baseline_tampered", { message: err.message });
        throw err;
      }
      if (report.verdict === "violations") {
        return park("dock_violations", { out_of_scope: report.out_of_scope, forbidden: report.forbidden, commits_past_base: report.commits_past_base, spec_modified: report.spec_modified, ...(report.error ? { error: report.error } : {}) });
      }
      const specAbs = path.join(g.repoRoot, moon.spec_path);
      const title = specTitle(fs.existsSync(specAbs) ? fs.readFileSync(specAbs, "utf8") : "", taskId);
      g.git.commitAll(moonWorktree, `${taskId}: ${title}`, { name: `implement/${voyage.provider}`, email: "nexus@local" });
      append(g.db, { kind: "voyage.departed", ...fscope, payload: {} });
    }
    // Check-before-act: a crash between the merge and its event must not merge twice.
    let mergeSha: string;
    if (g.git.isAncestor(g.git.revParse(branch), planetBranch)) {
      mergeSha = g.git.revParse(planetBranch);
    } else {
      const merged = g.git.mergeNoFF(planetWorktree, branch, `dock ${taskId} (${voyage.id})`);
      if (!merged.ok) {
        parkVoyage(g, { taskId, voyageId: voyage.id, shipId: voyage.ship_id, reason: "merge_conflict", details: JSON.stringify({ files: merged.files }) });
        return { mergeSha: null, planetBranch: planetBranch, moonStatus: "adrift" };
      }
      mergeSha = merged.sha;
    }
    // One transaction: the voyage docks, the moon is merged and the ship is free. `finish` then only removes the worktree;
    // it still completes a dock that an older build left half-written.
    appendAll(g.db, () => [
      { kind: "voyage.docked", ...fscope, payload: { merge_sha: mergeSha, planet_branch: planetBranch } },
      { kind: "moon.merged", ...scope, payload: { merge_sha: mergeSha } },
      { kind: "ship.released", ...fscope, payload: { voyage_id: voyage.id, outcome: "docked" } },
      ...suppliedByReconciliation(),
    ]);
    return finish(planetBranch, mergeSha);
  });
}
