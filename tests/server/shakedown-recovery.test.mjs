// A shakedown round cut short: each test appends the events a process that died left behind (its owner pid is that of
// a child process that has finished) and then runs the shakedown, or lets the scheduler's two commands end the round.
import { test } from "node:test"; import assert from "node:assert/strict";
import { pidAlive } from "../../dist/server/lock.js";
import { deliveredWorld, shakedownReply, GREEN_SUITE } from "../fixtures/shakedown.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { runShakedown, failStaleShakedown, recallStaleShakedown } from "../../dist/server/commands/shakedown.js";
import { shakedownView } from "../../dist/server/commands/shakedown-state.js";
import { hqWorktree } from "../../dist/server/commands/transfer.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { suiteBusy, suiteWorktree } from "../../dist/server/suite.js";

// A pid no process holds. The pid of a process that has just exited is not one: under the full suite the system hands
// it to another process within moments, and the "dead" owner then reads as alive (seen 2026-12-11).
const deadPid = () => { for (let pid = 2_000_000_001; ; pid += 4) if (!pidAlive(pid)) return pid; };
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const NOISE = new Set(["voyage.event", "fuel.reading"]);
const kindsSince = (w, id) => since(w, id).map((e) => e.kind).filter((k) => !NOISE.has(k));
const ofKind = (w, kind) => since(w, 0).filter((e) => e.kind === kind);
const pending = (w) => w.g.db.all("decisions.pending");
const view = (w) => shakedownView(w.g, w.systemId);
const run = (w) => runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20 });
const refused = (re) => (e) => e instanceof Refusal && re.test(e.message);
const hqHead = (w) => w.g.git.revParse(`system/${w.systemId}/integration`);
const readings = (w) => w.g.db.all("voyages.shakedownBySystem", { system_id: w.systemId });
const ev = (w, kind, payload, extra = {}) => append(w.g.db, { kind, system_id: w.systemId, payload, ...extra });
function finish(w) {
  assert.equal(suiteBusy(w.g), null, "no suite lock is left");
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
/** The events of a round as far as `upTo`, left by a process with pid `pid`. Returns the reading's voyage id. */
function leave(w, pid, upTo) {
  const hq = hqHead(w); const galaxy = w.git("rev-parse", "main"); const voyageId = `hq/${w.systemId}/shakedown/1`;
  ev(w, "shakedown.started", { round: 1, hq_sha: hq, owner_pid: pid });
  if (upTo === "started") return voyageId;
  ev(w, "galaxy.taken_in", { round: 1, galaxy_ref: "main", galaxy_sha: galaxy, hq_sha: hq, merged: false, commits: 0 });
  if (upTo === "taken_in") return voyageId;
  ev(w, "suite.ran", { round: 1, command: GREEN_SUITE, exit_code: 0, duration_ms: 1200, timed_out: false, passed: true, tail: "suite: all green", hq_sha: hq });
  if (upTo === "suite") return voyageId;
  ev(w, "voyage.launched", { role: "shakedown", round: 1, provider: "fake", worktree: suiteWorktree(w.g, w.systemId), owner_pid: pid }, { voyage_id: voyageId, provider: "fake" });
  if (upTo === "launched") return voyageId;
  ev(w, "voyage.returned", { role: "shakedown", report: { status: "PASSED", raw: shakedownReply({ overview: "Read before the crash." }) }, session_id: "s-1" }, { voyage_id: voyageId, provider: "fake" });
  return voyageId;
}

test("cut after the start with the merge done: the galaxy is recorded as taken in, with no second merge", async () => {
  const w = await deliveredWorld(); const pid = deadPid();
  w.write("docs/one.md", "one\n"); w.git("add", "-A"); w.git("commit", "-qm", "galaxy: one");
  leave(w, pid, "started");
  w.git("-C", hqWorktree(w.g, w.systemId), "merge", "-q", "--no-ff", "-m", "Take in the galaxy", "main");
  const merged = hqHead(w); const start = maxId(w);
  assert.deepEqual([view(w).status, view(w).refusal, view(w).owner_pid], ["taking_in", null, pid]);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round], ["passed", 2]);
  assert.equal(hqHead(w), merged, "no second merge");
  assert.deepEqual(kindsSince(w, start), ["shakedown.stopped", "shakedown.started", "galaxy.taken_in", "suite.ran", "voyage.launched", "voyage.returned", "system.reviewed", "decision.opened"]);
  assert.deepEqual(ofKind(w, "shakedown.stopped").map((e) => [e.payload.round, e.payload.kind]), [[1, "deferred"]]);
  assert.deepEqual(ofKind(w, "galaxy.taken_in").map((e) => [e.payload.round, e.payload.hq_sha, e.payload.merged]), [[2, merged, false]]);
  assert.deepEqual(pending(w).map((p) => p.kind), ["land"]);
  finish(w);
});

test("cut during the suite: the suite runs again", async () => {
  const w = await deliveredWorld(); leave(w, deadPid(), "taken_in");
  assert.deepEqual([view(w).status, view(w).refusal], ["suite", null]);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, r.suite.passed], ["passed", 2, true]);
  assert.deepEqual(ofKind(w, "suite.ran").map((e) => e.payload.round), [2]);
  finish(w);
});

test("cut after the suite, before the reading: the round is carried on with the reading alone", async () => {
  const w = await deliveredWorld(); leave(w, deadPid(), "suite");
  const start = maxId(w);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, r.voyageId, r.suite.duration_ms], ["passed", 1, `hq/${w.systemId}/shakedown/1`, 1200]);
  assert.deepEqual(kindsSince(w, start), ["shakedown.started", "voyage.launched", "voyage.returned", "system.reviewed", "decision.opened"]);
  finish(w);
});

test("cut during the reading: the voyage is ended as failed and flown again, on the same suite result", async () => {
  const w = await deliveredWorld(); const voyageId = leave(w, deadPid(), "launched");
  assert.deepEqual([view(w).status, view(w).voyage_id], ["reading", voyageId]);
  const start = maxId(w);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, r.voyageId], ["passed", 1, `${voyageId}#2`]);
  assert.deepEqual(kindsSince(w, start), ["voyage.adrift", "decision.opened", "shakedown.stopped", "shakedown.started", "voyage.superseded", "decision.resolved", "voyage.launched", "voyage.returned", "system.reviewed", "decision.opened"]);
  assert.deepEqual(readings(w).map((v) => v.status), ["superseded", "docked"]);
  assert.deepEqual(pending(w).map((d) => d.kind), ["land"]); assert.equal(ofKind(w, "suite.ran").length, 1);
  finish(w);
});

test("a reading that returned and was never recorded is recorded with no flight, also under a ground stop", async () => {
  const w = await deliveredWorld(); const voyageId = leave(w, deadPid(), "returned");
  // the reading is not thrown away with the round, whoever asks
  assert.throws(() => failStaleShakedown(w.g, { systemId: w.systemId }), refused(/came back and waits to be recorded: run the shakedown to record it/));
  stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.throws(() => recallStaleShakedown(w.g, { systemId: w.systemId }), refused(/came back and waits to be recorded/));
  const start = maxId(w);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, r.voyageId, r.overview], ["passed", 1, voyageId, "Read before the crash."]);
  assert.deepEqual(kindsSince(w, start), ["system.reviewed", "decision.opened"]);
  assert.equal(readings(w).length, 1);
  finish(w);
});

test("a round whose owner is alive refuses a second run", async () => {
  const w = await deliveredWorld(); leave(w, process.pid, "taken_in");
  const start = maxId(w);
  await assert.rejects(run(w), refused(new RegExp(`a shakedown of system ${w.systemId} is under way`)));
  assert.throws(() => failStaleShakedown(w.g, { systemId: w.systemId }), refused(/is running in a live process/));
  assert.equal(maxId(w), start);
  finish(w);
});

test("failStaleShakedown ends a dead round as failed, with or without a reading in flight", async () => {
  const w = await deliveredWorld();
  assert.throws(() => failStaleShakedown(w.g, { systemId: w.systemId }), refused(/no shakedown of Waterfall is under way/));
  leave(w, deadPid(), "taken_in");
  let start = maxId(w);
  assert.deepEqual(failStaleShakedown(w.g, { systemId: w.systemId }), { round: 1 });
  assert.deepEqual(kindsSince(w, start), ["decision.opened", "shakedown.stopped"]);
  assert.deepEqual([pending(w)[0].kind, view(w).status, view(w).reason, view(w).owner_pid], ["shakedown_failed", "failed", "the process that ran it is gone", null]);
  assert.throws(() => failStaleShakedown(w.g, { systemId: w.systemId }), refused(/no shakedown of Waterfall is under way/));
  finish(w);

  const w2 = await deliveredWorld(); const voyageId = leave(w2, deadPid(), "launched");
  start = maxId(w2);
  assert.deepEqual(failStaleShakedown(w2.g, { systemId: w2.systemId }), { round: 1 });
  assert.deepEqual(kindsSince(w2, start), ["voyage.adrift", "decision.opened", "shakedown.stopped"]);
  assert.deepEqual([readings(w2)[0].status, pending(w2).map((d) => d.kind)], ["adrift", ["shakedown_failed"]]);
  assert.match(pending(w2)[0].reasoning, new RegExp(`the shakedown of Waterfall failed \\(${voyageId.replaceAll("/", "\\/")}\\): stale`));
  assert.deepEqual(w2.g.db.all("voyages.inFlight"), [], "the dead reading keeps no flight slot");
  finish(w2);
});

test("recallStaleShakedown ends a dead round under a ground stop, with no decision", async () => {
  const w = await deliveredWorld(); leave(w, deadPid(), "launched");
  assert.throws(() => recallStaleShakedown(w.g, { systemId: w.systemId }), refused(/no ground stop covers system/));
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const start = maxId(w);
  assert.deepEqual(recallStaleShakedown(w.g, { systemId: w.systemId }), { round: 1 });
  assert.deepEqual(kindsSince(w, start), ["voyage.recalled", "shakedown.stopped"]);
  assert.deepEqual([readings(w)[0].status, ofKind(w, "shakedown.stopped")[0].payload.kind, pending(w)], ["recalled", "recalled", []]);
  assert.equal(view(w).owner_pid, null);
  finish(w);
});
