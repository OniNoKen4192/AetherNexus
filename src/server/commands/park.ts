import { moonStatusWord } from "../../core/words.js";
import fs from "node:fs";
import path from "node:path";
import { append, appendAll, appendSteps, rowToEvent, type NexusEvent } from "../../db/events.js";
import { appendAmendment, hashSpec } from "../../validate/spec.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { requireTreeAnswered } from "./decision.js";
import { dependencyState } from "./deps.js";
import { liftMoonStop, stopCovering } from "./traffic.js";
import { viaOf, type Via } from "./via.js";
import { loadMoon, moonScope, parkVoyage, recordTreeWrite, type MoonRow } from "../dispatch.js";

type VoyageRow = { id: string; ship_id: string; status: string };
type DecisionRow = { id: number };
const SUPERSEDABLE = new Set(["holding", "cleared", "en_route", "adrift", "quarantined", "out_of_fuel", "recalled"]);

/**
 * Supersede every parked, out-of-fuel or recalled voyage of the moon and free the ships they still hold. A voyage that ended
 * out of fuel gave its ship back at the wall, and a recalled one at the recall; that ship may be flying for another moon by
 * now: it is never released here.
 * A moon parked with no voyage (carry-over park) has nothing to do.
 */
export function releaseMoonVoyages(g: Galaxy, moon: MoonRow, outcome: "reply" | "delivery_cancelled" | "resent"): void {
  // one transaction a voyage: a superseded voyage never keeps its ship
  for (const v of supersedable(g, moon)) appendAll(g.db, () => releaseEvents(g, moon, v, outcome));
}

function supersedable(g: Galaxy, moon: MoonRow): VoyageRow[] {
  return g.db.all<VoyageRow>("voyages.byAssignment", { assignment_id: moon.assignment_id }).filter((v) => SUPERSEDABLE.has(v.status));
}

/** The events that supersede one voyage and free the ship it still holds. No write: the caller appends them, and reads the ship inside its own transaction. */
function releaseEvents(g: Galaxy, moon: MoonRow, v: VoyageRow, outcome: "reply" | "delivery_cancelled" | "resent"): NexusEvent[] {
  const vscope = { ...moonScope(g, moon), voyage_id: v.id, ship_id: v.ship_id };
  const ship = g.db.get<{ status: string }>("ships.byId", { id: v.ship_id });
  const free = v.status !== "out_of_fuel" && v.status !== "recalled" && ship && ship.status !== "idle" && ship.status !== "retired";
  return [{ kind: "voyage.superseded", ...vscope, payload: {} }, ...(free ? [{ kind: "ship.released", ...vscope, payload: { voyage_id: v.id, outcome } }] : [])];
}

/** The events that resolve the moon's open decisions. No write. */
function resolveEvents(g: Galaxy, moon: MoonRow, outcome: "reply" | "delivery_cancelled" | "resent", note: string, via: Via): NexusEvent[] {
  const scope = moonScope(g, moon);
  return g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: moon.task_id })
    .map((d) => ({ kind: "decision.resolved", ...scope, payload: { decision_id: d.id, outcome, human_note: note, via } }));
}

function resolveDecisions(g: Galaxy, moon: MoonRow, outcome: "reply" | "delivery_cancelled" | "resent", note: string, via: Via): void {
  for (const ev of resolveEvents(g, moon, outcome, note, via)) append(g.db, ev);
}

function requireParked(moon: MoonRow, verb: string): void {
  if (moon.status !== "adrift" && moon.status !== "quarantined") throw new Refusal(`moon ${moon.task_id} is '${moon.status}' — only an adrift or quarantined moon can be ${verb}`);
}

function requireCancellable(g: Galaxy, moon: MoonRow): void {
  const beforeFirstDelivery = moon.status === "emitted" || (moon.status === "gated" && !dependencyState(g, moon.task_id).visited);
  if (!beforeFirstDelivery && moon.status !== "adrift" && moon.status !== "quarantined" && moon.status !== "awaiting_pickup") {
    throw new Refusal(`moon ${moon.task_id} is '${moon.status}' — a delivery can be cancelled before the first one is sent, or while the moon is adrift, quarantined or its cargo awaits pickup`);
  }
}

/** Park a moon that has no live voyage: moon.adrift + an 'adrift' decision. Legal from emitted, gated, audited, reviewing, adrift, quarantined, awaiting_pickup. */
export function parkMoonOnly(g: Galaxy, p: { taskId: string; reason: string; details: string }): void {
  const moon = loadMoon(g, p.taskId);
  const scope = moonScope(g, moon);
  append(g.db, { kind: "moon.adrift", ...scope, payload: { reason: p.reason } });
  append(g.db, { kind: "decision.opened", ...scope, payload: { kind: "adrift", target_kind: "moon", target_id: p.taskId, reasoning: `${p.reason}: ${p.details}` } });
}

/**
 * True when the moon's cargo awaits pickup because its delivery ship was recalled by a ground stop. The owner stopped
 * that ship, so the owner may say something new before the next one is sent (the owner's decision, 2026-12-12).
 * A ship that ran out of fuel was stopped by nobody: its cargo is simply picked up.
 */
export function shipRecalled(g: Galaxy, moon: MoonRow): boolean {
  if (moon.status !== "awaiting_pickup") return false;
  return g.db.get<{ status: string }>("voyages.latestByAssignmentRole", { assignment_id: moon.assignment_id, role: "implement" })?.status === "recalled";
}

/**
 * The check, the spec's new words and every event of a reply are one write transaction: another process
 * (the scheduler, a second terminal) cannot gate the moon for its pickup between the check and the write, so a ship
 * never flies without a note the record says was given. It waits for the reply instead (`busy_timeout`).
 * Inside the first step the order is check, write, events: a file write is not rolled back, so nothing refuses after it.
 * The write to the main tree is put on record first, in a transaction of its own, as every such write is (a voyage
 * ending in another process reads that record without waiting): so the reply is checked once before it, to leave no
 * record for a reply that is refused, and again inside the transaction, where the answer counts.
 */
export function replyMoon(g: Galaxy, input: { taskId: string; note: string; via?: Via }): { round: number } {
  requireTreeAnswered(g, input.taskId);
  const check = (): { moon: MoonRow; recalled: boolean } => {
    const moon = loadMoon(g, input.taskId);
    const recalled = shipRecalled(g, moon);
    if (moon.status === "awaiting_pickup" && !recalled) throw new Refusal(`moon ${moon.task_id}'s cargo awaits pickup and nobody stopped its ship — only an adrift or quarantined moon, or one whose ship was recalled, can be replied to`);
    if (!recalled) requireParked(moon, "replied to");
    if (!fs.existsSync(path.join(g.repoRoot, moon.spec_path))) throw new Refusal(`spec '${moon.spec_path}' does not exist`);
    return { moon, recalled };
  };
  recordTreeWrite(g, [check().moon.spec_path]);
  let reply: { moon: MoonRow; round: number; amended: string } | undefined;
  /** Every voyage's events at once: a ship an earlier voyage of the list frees is not freed a second time. */
  const release = (moon: MoonRow): NexusEvent[] => {
    const freed = new Set<string>();
    return supersedable(g, moon).flatMap((v) => releaseEvents(g, moon, v, "reply").filter((ev) => ev.kind !== "ship.released" || (!freed.has(v.ship_id) && freed.add(v.ship_id) !== undefined)));
  };
  appendSteps(g.db, [
    () => {
      const { moon, recalled } = check();
      const round = moon.round + 1;
      const specAbs = path.join(g.repoRoot, moon.spec_path);
      const amended = appendAmendment(fs.readFileSync(specAbs, "utf8"), { round, date: new Date().toISOString().slice(0, 10), author: "human", note: input.note.replace(/\s+/g, " ").trim() });
      fs.writeFileSync(specAbs, amended);
      const wtSpec = path.join(g.paths.worktrees, moon.task_id, moon.spec_path);
      if (fs.existsSync(path.dirname(wtSpec))) fs.writeFileSync(wtSpec, amended);
      reply = { moon, round, amended };
      // A recalled voyage has ended and holds no ship; it stays as it ended, as it does after a pickup.
      return recalled ? [] : release(moon);
    },
    () => {
      const { moon, round, amended } = reply!;
      const scope = moonScope(g, moon);
      return [
        ...resolveEvents(g, moon, "reply", input.note, viaOf(input)),
        { kind: "moon.amended", ...scope, payload: { appendix_sha: hashSpec(amended).appendixSha } },
        { kind: "human.message", ...scope, payload: { note: input.note, round } },
      ];
    },
  ]);
  return { round: reply!.round };
}

/**
 * True when the server may send the delivery again by itself: the moon is adrift because its delivery ship's backend
 * failed (the provider's process broke or its tools stalled: nothing about the task), and the server has not already
 * sent one again since a person or customs last had a say. One free second try, then it is a person's call.
 */
export function mayResend(g: Galaxy, moon: MoonRow): boolean {
  if (moon.status !== "adrift") return false;
  let park: { reason: unknown; voyageId: string | null } | null = null;
  let resent = false;
  for (const e of g.db.all("events.byAssignment", { assignment_id: moon.assignment_id }).map(rowToEvent)) {
    if (e.kind === "moon.adrift") park = { reason: e.payload["reason"], voyageId: e.voyage_id ?? null };
    else if (e.kind === "delivery.resent") { resent = true; park = null; }
    else if (e.kind === "human.message" || e.kind === "verdict.issued") { resent = false; park = null; }
  }
  if (park === null || resent || park.reason !== "backend_failure" || park.voyageId === null) return false;
  return g.db.get<{ role: string }>("voyages.byId", { id: park.voyageId })?.role === "implement";
}

/**
 * The server's own second try after a backend failure: the adrift voyage stands down, its ship is released, the
 * decision is resolved `resent`, and the moon may be sent a delivery again. Unlike a reply it says nothing to the
 * next ship and leaves the spec alone: nothing was wrong with the task.
 */
export function resendDelivery(g: Galaxy, input: { taskId: string }): void {
  requireTreeAnswered(g, input.taskId);
  const moon = loadMoon(g, input.taskId);
  if (!mayResend(g, moon)) throw new Refusal(`moon ${moon.task_id} is '${moonStatusWord(moon.status)}' — the server sends a delivery again only once, after a backend failure`);
  releaseMoonVoyages(g, moon, "resent");
  resolveDecisions(g, moon, "resent", "", "command");
  append(g.db, { kind: "delivery.resent", ...moonScope(g, moon), payload: { after: "backend_failure" } });
}

export function cancelDelivery(g: Galaxy, input: { taskId: string; via?: Via }): { moonId: string } {
  const moon = loadMoon(g, input.taskId);
  requireCancellable(g, moon);
  const scope = moonScope(g, moon);
  // Remove first: if either removal fails, nothing is recorded and the drop can simply be retried.
  const branch = `nexus/${moon.task_id}`;
  g.git.worktreeRemove(path.join(g.paths.worktrees, moon.task_id), { force: true });
  if (g.git.branchExists(branch) && !g.git.deleteBranch(branch, { force: true }) && g.git.branchExists(branch)) {
    throw new Refusal(`cannot delete branch ${branch} (is it checked out in another worktree?) — nothing was cancelled`);
  }
  // The gate baseline belongs to this assignment: a later assignment of the same task id must not inherit it.
  fs.rmSync(path.join(g.paths.stateDir, `${moon.task_id}.json`), { force: true });
  releaseMoonVoyages(g, moon, "delivery_cancelled");
  resolveDecisions(g, moon, "delivery_cancelled", "", viaOf(input));
  append(g.db, { kind: "delivery.cancelled", ...scope, payload: {} });
  appendAll(g.db, () => [{ kind: "moon.cleared", ...scope, payload: {} }, ...liftMoonStop(g, moon.id, "delivery_cancelled")]);
  return { moonId: moon.id };
}

/**
 * Park a moon whose voyage's process died (crash, kill -9, reboot): the voyage is still 'launched'/'working' in the log
 * but nothing is driving it. Invoked by a human, or by the scheduler (which says so in `details`); appends the standard park
 * sequence with reason `stale:<text>`.
 */
export function parkStaleMoon(g: Galaxy, input: { taskId: string; reason: string; details?: string }): { voyageId: string; reason: string } {
  const moon = loadMoon(g, input.taskId);
  if (moon.status !== "implementing" && moon.status !== "reviewing") throw new Refusal(`moon ${moon.task_id} is '${moonStatusWord(moon.status)}' — only a moon in flight or in customs has a voyage to park`);
  const voyages = g.db.all<VoyageRow>("voyages.byAssignment", { assignment_id: moon.assignment_id });
  const latest = voyages[voyages.length - 1];
  if (!latest || (latest.status !== "launched" && latest.status !== "working")) throw new Refusal(`moon ${moon.task_id} has no voyage in flight${latest ? ` (latest ${latest.id} is '${latest.status}')` : ""}`);
  const note = input.reason.replace(/\s+/g, " ").trim();
  if (!note) throw new Refusal("a reason is required");
  const reason = `stale:${note}`;
  parkVoyage(g, { taskId: moon.task_id, voyageId: latest.id, shipId: latest.ship_id, reason, details: input.details ?? "parked by hand: the voyage's process is gone" });
  return { voyageId: latest.id, reason };
}

/**
 * Under a ground stop, a voyage whose process died is ended the way the stop would have ended it had the process lived:
 * recalled. Its ship is released and the moon knows what it waits for, in one transaction; no park, no decision. Without
 * this the voyage would keep its flight slot until the lift, because nothing else is planned at a stopped place.
 * The scheduler's; a person parks by hand instead (`parkStaleMoon`).
 */
export function recallStaleMoon(g: Galaxy, input: { taskId: string }): { voyageId: string } {
  const scope = moonScope(g, loadMoon(g, input.taskId));
  let voyageId = "";
  appendAll(g.db, () => {
    const moon = loadMoon(g, input.taskId);
    const stop = stopCovering(g, { moonId: moon.id });
    if (!stop) throw new Refusal(`no ground stop covers moon ${moon.task_id}`);
    if (moon.status !== "implementing" && moon.status !== "reviewing") throw new Refusal(`moon ${moon.task_id} is '${moonStatusWord(moon.status)}' — only a moon in flight or in customs has a voyage to recall`);
    const latest = g.db.all<VoyageRow>("voyages.byAssignment", { assignment_id: moon.assignment_id }).at(-1);
    if (!latest || (latest.status !== "launched" && latest.status !== "working")) throw new Refusal(`moon ${moon.task_id} has no voyage in flight`);
    voyageId = latest.id;
    const vscope = { ...scope, voyage_id: latest.id, ship_id: latest.ship_id };
    return [
      { kind: "voyage.recalled", ...vscope, payload: { stop: { target_kind: stop.target_kind, target_id: stop.target_id }, stale: true } },
      { kind: "ship.released", ...vscope, payload: { voyage_id: latest.id, outcome: "recalled" } },
      { kind: moon.status === "implementing" ? "moon.awaiting_pickup" : "moon.review_abandoned", ...scope, payload: {} },
    ];
  });
  return { voyageId };
}

export function retireShip(g: Galaxy, input: { shipId: string; reason: string }): void {
  const ship = g.db.get<{ status: string }>("ships.byId", { id: input.shipId });
  if (!ship) throw new Refusal(`no ship '${input.shipId}'`);
  if (ship.status !== "idle") throw new Refusal(`ship ${input.shipId} is '${ship.status}', not idle — only an idle ship can be retired`);
  append(g.db, { kind: "ship.retired", ship_id: input.shipId, payload: { reason: input.reason } }, () => {
    if (g.db.get<{ status: string }>("ships.byId", { id: input.shipId })?.status !== "idle") throw new Refusal(`ship ${input.shipId} is not idle`);
  });
}

/**
 * Release every ship that is still `assigned` although no voyage of its is open or parked. That state is left by a crash
 * between the event that ended a voyage and the release that followed it (builds before the two were written together), and
 * nothing else would ever notice it: the next launch simply commissions another ship. Each release is logged with outcome
 * `recovered`, so it is visible and does not count as a flown voyage. Safe to run at any time: the check and the release
 * are one transaction per ship.
 */
export function recoverStrandedShips(g: Galaxy): { released: { shipId: string; name: string; voyageId: string | null }[] } {
  const released: { shipId: string; name: string; voyageId: string | null }[] = [];
  for (const candidate of g.db.all<{ id: string }>("ships.stranded")) {
    appendAll(g.db, () => {
      const ship = g.db.all<{ id: string; name: string; fleet: string }>("ships.stranded").find((row) => row.id === candidate.id);
      if (!ship) return [];   // released by someone else since we looked
      const last = g.db.get<VoyageRow & { moon_id: string | null; planet_id: string | null; task_id: string; assignment_id: number }>("voyages.latestByShip", { ship_id: ship.id });
      const voyageId = last?.id ?? null;
      released.push({ shipId: ship.id, name: ship.name, voyageId });
      return [{
        kind: "ship.released", ship_id: ship.id, provider: ship.fleet,
        ...(last ? { voyage_id: last.id, moon_id: last.moon_id, planet_id: last.planet_id, task_id: last.task_id, assignment_id: last.assignment_id } : {}),
        payload: { voyage_id: voyageId, outcome: "recovered" },
      }];
    });
  }
  return { released };
}
