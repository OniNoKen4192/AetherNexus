import path from "node:path";
import { withGitLog, type GitLog } from "../../core/git.js";
import { commissionShip, drawCargo, pickIdleShip } from "../../core/fleet.js";
import { transferWeight } from "../../core/weight.js";
import { append, appendAll, rowToEvent, type NexusEvent } from "../../db/events.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { pidAlive } from "../lock.js";
import { pendingTreeDecision } from "./decision.js";
import { planetActions, planetState, type PlanetAction, type PlanetState } from "./planets.js";
import { conflictsInARow, ensureReconciliation, finishReconciliation, RECONCILE_CAP } from "./reconcile.js";
import { refuseIfPlanetAwaitingMerge, refuseIfPlanetLanded } from "./landed.js";
import { refuseIfStopped } from "./traffic.js";
import { viaOf, type Via } from "./via.js";

/** Fleet HQ's own fleet and faction: its ships carry between a planet and Fleet HQ, fly no model and burn no fuel. */
export const HQ_FLEET = "hq";

export type TransferDirection = "hq" | "planet";
export type TransferResult =
  | { outcome: "docked"; voyageId: string; mergeSha: string }
  /** Nothing was left to carry: the work was already there, so only the record was written. No ship flew. */
  | { outcome: "already"; voyageId: null }
  | { outcome: "turned_back"; voyageId: string; taskId: string }
  | { outcome: "adrift"; voyageId: string; reason: string };

type PlanetRow = {
  id: string; system_id: string; name: string; stream_id: string | null; branch: string | null; worktree: string | null; depends_on: string | null;
};
type SystemRow = { id: string; integration_branch: string };
type VoyageRow = { id: string; ship_id: string; status: string; direction: TransferDirection | null; round: number };
type MoonRow = { task_id: string | null; status: string | null };
type Scope = { system_id: string; planet_id: string };

/** How often a merge is retried because the branch it carries moved while it was being merged (another process docked). */
const MOVED_RETRIES = 3;

function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function dependsOn(planet: PlanetRow): string[] {
  try { const v: unknown = JSON.parse(planet.depends_on ?? "[]"); return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []; }
  catch { return []; }
}

/** Fleet HQ's checkout of the system's integration branch: created on first use, recreated if it was deleted by hand. */
export function hqWorktree(g: Galaxy, systemId: string): string {
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId });
  if (!system) throw new Refusal(`system '${systemId}' does not exist`);
  const dir = path.join(g.paths.worktrees, systemId, "hq");
  g.git.worktreeAdd(dir, system.integration_branch, g.git.revParse(system.integration_branch));
  return dir;
}

/** Why the action is not on offer, in the owner's words. */
function whyNot(g: Galaxy, planet: PlanetRow, state: PlanetState, action: PlanetAction): string {
  const moons = g.db.all<MoonRow>("moons.byPlanet", { planet_id: planet.id }).filter((m) => m.task_id !== null);
  const asking = moons.find((m) => pendingTreeDecision(g, m.task_id!));
  if (asking) return `planet ${planet.name} has an unanswered main-tree question (moon ${asking.task_id}) — answer it first`;
  if (state.reconciling) return `planet ${planet.name} is reconciling with Fleet HQ (task ${state.reconciling.taskId}) — nothing moves until that task has docked`;
  if (action === "transfer") {
    if (state.adrift) return `planet ${planet.name} has a supply ship adrift — send the supplies again first`;
    if (!state.holdsCargo) return `planet ${planet.name} holds no cargo`;
    const out = moons.find((m) => m.status !== "merged");
    if (out) return `a delivery to moon ${out.task_id} is still out — planet ${planet.name}'s cargo is carried once every moon there is settled`;
    return `planet ${planet.name}'s cargo cannot be carried right now`;
  }
  if (state.adrift) return `planet ${planet.name} has a transfer ship adrift — send the transfer again first`;
  if (dependsOn(planet).length === 0) return `planet ${planet.name} needs no supplies`;
  if (state.waitingOn.length > 0) return `the dependencies of planet ${planet.name} have not arrived: stream ${state.waitingOn.map((w) => w.stream).join(", ")}`;
  return `planet ${planet.name} needs no supplies`;
}

function carry(g: Galaxy, planetId: string, to: TransferDirection, via: Via): TransferResult {
  const action: PlanetAction = to === "hq" ? "transfer" : "supply";
  planetState(g, planetId);   // refuses an unknown or a barren planet
  refuseIfPlanetLanded(g, planetId);
  if (to === "hq") refuseIfPlanetAwaitingMerge(g, planetId);
  // An open voyage may finish under a stop. Every other carry is refused before recovery can write anything.
  const voyages = g.db.all<VoyageRow>("voyages.carryByPlanet", { planet_id: planetId });
  const open = voyages.filter((v) => v.status === "launched" || v.status === "working").at(-1);
  if (!open || open.direction !== to) refuseIfStopped(g, { planetId });
  // A conflict whose task was never written (the process died after the turn-back) gets its task first.
  finishReconciliation(g, planetId);
  const state = planetState(g, planetId);
  const planet = g.db.get<PlanetRow>("planets.byId", { id: planetId })!;
  const system = g.db.get<SystemRow>("systems.byId", { id: planet.system_id });
  if (!system) throw new Refusal(`system '${planet.system_id}' does not exist`);
  if (!planet.branch || !planet.worktree) throw new Refusal(`planet '${planet.name}' has no branch`);
  const scope: Scope = { system_id: planet.system_id, planet_id: planet.id };
  const stream = state.streamId; const hqBranch = system.integration_branch; const planetBranch = planet.branch;
  const what = to === "hq" ? "transfer" : "supply run";

  // A voyage of this planet that is still open was left by a process that died between the launch and its last events
  // (the commands are synchronous, so a live one belongs to another process): it is finished here, not flown again.
  if (open) {
    if (open.direction !== to) throw new Refusal(`a ${open.direction === "hq" ? "transfer" : "supply run"} for planet ${planet.name} is still out (${open.id})`);
    const launched = g.db.all("events.byVoyage", { voyage_id: open.id }).map(rowToEvent).find((e) => e.kind === "voyage.launched");
    const owner = Number(launched?.payload["owner_pid"]);
    if (owner !== process.pid && pidAlive(owner, launched?.ts)) throw new Refusal(`a ${what} for planet ${planet.name} is under way in another process (${open.id})`);
  } else {
    refuseIfStopped(g, { planetId });
    if (!planetActions(g, planetId).includes(action)) throw new Refusal(whyNot(g, planet, state, action));
  }

  const targetDir = to === "hq" ? hqWorktree(g, system.id) : path.resolve(g.repoRoot, planet.worktree);
  if (to === "planet") g.git.worktreeAdd(targetDir, planetBranch, g.git.revParse(planetBranch));   // recreated if it was deleted by hand
  if (g.git.statusPaths(targetDir).length > 0) throw new Refusal(`the worktree at ${targetDir} has uncommitted changes — nothing was merged`);
  const sourceBranch = to === "hq" ? planetBranch : hqBranch;
  const targetBranch = to === "hq" ? hqBranch : planetBranch;

  /** The record that the work is there. `sourceSha` is the commit of the carried branch that the target now holds. */
  const arrived = (sourceSha: string, voyageId: string | null): NexusEvent => to === "hq"
    ? { kind: "planet.delivered", ...scope, ...(voyageId ? { voyage_id: voyageId } : {}), payload: { planet_sha: sourceSha, hq_sha: g.git.revParse(hqBranch), voyage_id: voyageId } }
    : { kind: "planet.supplied", ...scope, ...(voyageId ? { voyage_id: voyageId } : {}), payload: { hq_sha: sourceSha, voyage_id: voyageId } };
  /** A parked voyage of this planet is answered by sending again: superseded, its ship released, its decision resolved. */
  const supersedeAdrift = (): NexusEvent[] => {
    const cur = planetState(g, planetId).adrift;
    if (!cur) return [];
    const parked = g.db.get<VoyageRow>("voyages.byId", { id: cur.voyageId })!;
    const pscope = { ...scope, voyage_id: parked.id, ship_id: parked.ship_id };
    return [
      { kind: "voyage.superseded", ...pscope, payload: {} },
      { kind: "ship.released", ...pscope, payload: { voyage_id: parked.id, outcome: "superseded" } },
      ...g.db.all<{ id: number }>("decisions.pendingByTarget", { target_id: planetId })
        .map((d) => ({ kind: "decision.resolved", ...scope, payload: { decision_id: d.id, outcome: "resent", via } })),
    ];
  };
  const stillOffered = (): void => {
    if (g.db.all<VoyageRow>("voyages.carryByPlanet", { planet_id: planetId }).some((v) => v.status === "launched" || v.status === "working")) {
      throw new Refusal(`a ${what} for planet ${planet.name} is already under way`);
    }
    refuseIfStopped(g, { planetId });
    if (!planetActions(g, planetId).includes(action)) throw new Refusal(whyNot(g, planet, planetState(g, planetId), action));
  };

  let voyageId: string; let shipId: string;
  if (open) { voyageId = open.id; shipId = open.ship_id; }
  else {
    // Check before act: the target may already hold the work (a planet assigned after its dependencies were delivered,
    // or a merge whose record was lost). Then no ship flies: only the record is written.
    const sourceSha = g.git.revParse(sourceBranch);
    if (g.git.isAncestor(sourceSha, targetBranch)) {
      appendAll(g.db, () => { stillOffered(); return [...supersedeAdrift(), arrived(sourceSha, null)]; });
      return { outcome: "already", voyageId: null };
    }
    // One transaction decides the launch, so two senders cannot both fly: the action is checked again under the write
    // lock, a parked voyage is superseded, and the ship is an idle one of Fleet HQ's fleet and this weight or a new one.
    const seed = g.config.fleet.seed ?? 1;
    const weight = transferWeight(to === "hq" ? state.cargoUnits : dependsOn(planet).length, g.catalogue.weights);
    let launchedId = ""; let launchedShip = "";
    appendAll(g.db, () => {
      stillOffered();
      const events: NexusEvent[] = supersedeAdrift();
      // The parked voyage's ship is not idle until its release above is applied, so it is never the one picked here.
      const idle = pickIdleShip(g.db, "transfer", HQ_FLEET, weight);
      if (idle) launchedShip = idle.id;
      else {
        const record = commissionShip(g.db, { catalogue: g.catalogue, fleet: HQ_FLEET, job: "transfer", faction: HQ_FLEET, weight, theme: g.config.fleet.name_theme, seed });
        events.push({ kind: "ship.commissioned", ship_id: record.id, provider: HQ_FLEET, payload: { ship: record } });
        launchedShip = record.id;
      }
      const round = g.db.all("voyages.carryByPlanet", { planet_id: planetId }).length + 1;
      const base = `${launchedShip}/${stream}/carry/${round}`;
      launchedId = base;
      for (let n = 2; g.db.get("voyages.byId", { id: launchedId }); n++) launchedId = `${base}#${n}`;
      const cargo = drawCargo(g.db, g.catalogue, weight, seed);
      events.push({
        kind: "voyage.launched", ...scope, voyage_id: launchedId, ship_id: launchedShip, provider: HQ_FLEET,
        payload: { role: "carry", round, provider: HQ_FLEET, ship_id: launchedShip, to, planet_sha: g.git.revParse(planetBranch), hq_sha: g.git.revParse(hqBranch), ...(cargo ? { cargo } : {}), owner_pid: process.pid },
      });
      return events;
    });
    voyageId = launchedId; shipId = launchedShip;
  }
  const vscope = { ...scope, voyage_id: voyageId, ship_id: shipId };

  // Every git command this voyage issues becomes a tool_use event on it.
  const gitLog: GitLog = (entry) => {
    try { append(g.db, { kind: "voyage.event", ...vscope, payload: { event: { kind: "tool_use", ts: new Date().toISOString(), data: { name: "git", input: entry.args } } } }); } catch { /* logging must never break git */ }
  };
  try {
    return withGitLog(gitLog, () => {
      for (let attempt = 0; attempt < MOVED_RETRIES; attempt++) {
        const sourceSha = g.git.revParse(sourceBranch);
        // Check before act: a crash between the merge and its events must not merge twice.
        let mergeSha: string;
        if (g.git.isAncestor(sourceSha, targetBranch)) mergeSha = g.git.revParse(targetBranch);
        else {
          const message = to === "hq" ? `transfer ${stream} to Fleet HQ (${voyageId})` : `supplies for ${stream} from Fleet HQ (${voyageId})`;
          const merged = g.git.mergeNoFF(targetDir, sourceBranch, message);
          if (!merged.ok) {
            // Git names the sides from where the merge ran. The task is done at the planet, so the kinds are recorded as
            // the planet sees them: on a transfer the merge ran at Fleet HQ and "us" and "them" change places.
            const swap: Record<string, string> = { deleted_by_us: "deleted_by_them", deleted_by_them: "deleted_by_us" };
            const files = merged.kinds.map((f) => ({ path: f.path, kind: to === "hq" ? swap[f.kind] ?? f.kind : f.kind }));
            return conflict(g, { planet, scope: vscope, to, voyageId, shipId, files, planetSha: g.git.revParse(planetBranch), hqSha: g.git.revParse(hqBranch) });
          }
          mergeSha = merged.sha;
        }
        // One transaction: the voyage docks, the work is recorded as arrived and the ship is free. Under the write lock
        // the carried branch must still be where it was merged from: work that another process docked in the meantime
        // is not on board, and recording an arrival now would hide it.
        const done = appendAll(g.db, () => g.git.revParse(sourceBranch) !== sourceSha ? [] : [
          { kind: "voyage.docked", ...vscope, payload: { merge_sha: mergeSha, to } },
          arrived(sourceSha, voyageId),
          { kind: "ship.released", ...vscope, payload: { voyage_id: voyageId, outcome: "docked" } },
        ]);
        if (done.length > 0) return { outcome: "docked", voyageId, mergeSha } as const;
      }
      throw new Error(`${sourceBranch} kept moving while it was being merged`);
    });
  } catch (error) {
    // Whatever went wrong after the launch, the voyage does not stay open: its ship goes adrift and the owner is asked.
    const cur = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
    if (cur?.status !== "launched" && cur?.status !== "working") throw error;
    return setAdrift(g, { scope: vscope, planet, to, voyageId, shipId, reason: "transfer_error", details: messageOf(error) });
  }
}

type ConflictInput = {
  planet: PlanetRow; scope: Scope & { voyage_id: string; ship_id: string }; to: TransferDirection; voyageId: string; shipId: string;
  files: { path: string; kind: string }[]; planetSha: string; hqSha: string;
};
/**
 * The merge met a conflict (and was aborted). The ship turns back and the conflict becomes a task on the planet; nobody
 * is asked. After RECONCILE_CAP conflicts in a row the server stops writing tasks: the ship goes adrift and the owner is asked.
 */
function conflict(g: Galaxy, c: ConflictInput): TransferResult {
  if (conflictsInARow(g, c.planet.id) >= RECONCILE_CAP) {
    return setAdrift(g, { scope: c.scope, planet: c.planet, to: c.to, voyageId: c.voyageId, shipId: c.shipId, reason: "reconcile_cap",
      details: `${RECONCILE_CAP} reconciliations in a row did not clear the conflict in ${c.files.map((f) => f.path).join(", ")}` });
  }
  // One transaction: a voyage that turned back never keeps its ship.
  appendAll(g.db, () => [
    { kind: "voyage.turned_back", ...c.scope, payload: { to: c.to, planet_sha: c.planetSha, hq_sha: c.hqSha, files: c.files } },
    { kind: "ship.released", ...c.scope, payload: { voyage_id: c.voyageId, outcome: "turned_back" } },
  ]);
  // Written from the turned-back event, so a process that dies here leaves a task the next send still writes.
  const { taskId } = ensureReconciliation(g, c.voyageId);
  return { outcome: "turned_back", voyageId: c.voyageId, taskId };
}

/** The ship is adrift and a decision is open on the planet. The planet's own row is not touched: the place is not adrift. */
function setAdrift(g: Galaxy, p: { scope: Scope & { voyage_id: string; ship_id: string }; planet: PlanetRow; to: TransferDirection; voyageId: string; shipId: string; reason: string; details: string }): TransferResult {
  const what = p.to === "hq" ? `the transfer of stream ${p.planet.stream_id} to Fleet HQ` : `the supply run to planet ${p.planet.name}`;
  appendAll(g.db, () => [
    { kind: "voyage.adrift", ...p.scope, payload: { reason: p.reason, details: p.details } },
    { kind: "ship.adrift", ...p.scope, payload: { voyage_id: p.voyageId, outcome: "adrift" } },
    {
      kind: "decision.opened", system_id: p.scope.system_id, planet_id: p.scope.planet_id,
      payload: { kind: "adrift", target_kind: "planet", target_id: p.planet.id, reasoning: `${what} is adrift (${p.voyageId}): ${p.reason} — ${p.details}. Sending it again is the reply.` },
    },
  ]);
  return { outcome: "adrift", voyageId: p.voyageId, reason: p.reason };
}

/** Carry a planet's cargo to Fleet HQ: its branch is merged into the system's integration branch. */
export function sendTransfer(g: Galaxy, input: { planetId: string; via?: Via }): TransferResult { return carry(g, input.planetId, "hq", viaOf(input)); }
/** Carry supplies from Fleet HQ to a planet that depends on other streams: the integration branch is merged into its branch. */
export function sendSupplies(g: Galaxy, input: { planetId: string; via?: Via }): TransferResult { return carry(g, input.planetId, "planet", viaOf(input)); }
