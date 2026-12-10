import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { deliveredWorld, scriptShakedown, shakedownReply, GREEN_SUITE } from "../fixtures/shakedown.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { planWithHolds } from "../../dist/server/scheduler/plan.js";
import { createScheduler } from "../../dist/server/scheduler/loop.js";
import { createVoyageRunner } from "../../dist/server/http/runner.js";
import { runShakedown } from "../../dist/server/commands/shakedown.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { setAutomationLevel } from "../../dist/server/commands/config.js";

const DEAD_PID = 2 ** 22 + 41231;
const ctx = (rung, extra = {}) => ({ ownPid: process.pid, rung, ...extra });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const systemActions = (w, rung = "highways") => planWithHolds(w.g, ctx(rung)).actions.filter((a) => a.systemId === w.systemId);
const shakeActions = (w, rung = "highways") => systemActions(w, rung).filter((a) => a.action.includes("shakedown"));
const ev = (w, kind, payload, extra = {}) => append(w.g.db, { kind, system_id: w.systemId, payload, ...extra });
const heads = (w) => ({ hq: w.g.git.revParse(`system/${w.systemId}/integration`), galaxy: w.g.git.revParse("main") });
const openedRound = (w, stage = "started", owner = DEAD_PID) => {
  const { hq, galaxy } = heads(w); const voyageId = `hq/${w.systemId}/shakedown/1`;
  ev(w, "shakedown.started", { round: 1, hq_sha: hq, owner_pid: owner });
  if (stage === "started") return voyageId;
  ev(w, "galaxy.taken_in", { round: 1, galaxy_ref: "main", galaxy_sha: galaxy, hq_sha: hq, merged: false, commits: 0 });
  if (stage === "suite") ev(w, "suite.ran", { round: 1, command: GREEN_SUITE, exit_code: 0, duration_ms: 1, timed_out: false, passed: true, tail: "ok", hq_sha: hq });
  if (stage === "reading") {
    ev(w, "suite.ran", { round: 1, command: GREEN_SUITE, exit_code: 0, duration_ms: 1, timed_out: false, passed: true, tail: "ok", hq_sha: hq });
    ev(w, "voyage.launched", { role: "shakedown", round: 1, provider: "fake", worktree: "wt", owner_pid: owner }, { voyage_id: voyageId, provider: "fake" });
  }
  if (stage === "returned") {
    ev(w, "suite.ran", { round: 1, command: GREEN_SUITE, exit_code: 0, duration_ms: 1, timed_out: false, passed: true, tail: "ok", hq_sha: hq });
    ev(w, "voyage.launched", { role: "shakedown", round: 1, provider: "fake", worktree: "wt", owner_pid: owner }, { voyage_id: voyageId, provider: "fake" });
    ev(w, "voyage.returned", { role: "shakedown", report: { status: "PASSED", raw: shakedownReply() } }, { voyage_id: voyageId, provider: "fake" });
  }
  return voyageId;
};
async function until(fn) { for (let n = 0; n < 200; n++) { if (fn()) return; await wait(10); } throw new Error("timed out"); }
async function startScheduler(w, reports = []) {
  const runner = createVoyageRunner({ onFailure() {} });
  const original = runner.report; runner.report = (notice) => { reports.push(notice); original(notice); };
  const scheduler = createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 });
  scheduler.wake(); await scheduler.settled(); return { runner, scheduler };
}
async function close(run) { await run.scheduler.stop(); await run.runner.abortAll(); }

test("1 Fleet HQ runs a ready shakedown only at highways", async () => {
  const w = await deliveredWorld(); try {
    for (const rung of ["manual", "verdicts", "roundabout"]) assert.deepEqual(shakeActions(w, rung), []);
    assert.deepEqual(shakeActions(w), [{ action: "shakedown", taskId: "", first: false, systemId: w.systemId }]);
  } finally { w.cleanup(); }
});

test("2 ineligible systems and a system awaiting a merge do not start work", async () => {
  const pending = await deliveredWorld(); try {
    ev(pending, "decision.opened", { kind: "main_tree_changed", target_kind: "system", target_id: pending.systemId, reasoning: "question" });
    assert.deepEqual(shakeActions(pending), []);
  } finally { pending.cleanup(); }
  const stopped = await deliveredWorld(); try { stopTraffic(stopped.g, { target: "system", id: stopped.systemId }); assert.deepEqual(shakeActions(stopped), []); } finally { stopped.cleanup(); }
  const busy = await deliveredWorld(); try {
    assert.deepEqual(planWithHolds(busy.g, ctx("highways", { busy: new Set([busy.systemId]) })).actions.filter((a) => a.action === "shakedown"), []);
  } finally { busy.cleanup(); }
  const merging = await deliveredWorld(); try {
    ev(merging, "landing.opened", { number: 7, url: "https://example.test/pull/7", remote: "origin", branch: "main", head: `system/${merging.systemId}/integration`, head_sha: heads(merging).hq, overruled: [] });
    assert.deepEqual(shakeActions(merging), []); assert.equal(systemActions(merging, "verdicts")[0].action, "check_landing");
  } finally { merging.cleanup(); }
});

test("3 a recorded result runs again only after either branch moves", async () => {
  const w = await deliveredWorld(); try {
    scriptShakedown(w, w.systemId, shakedownReply()); assert.equal((await runShakedown(w.g, { systemId: w.systemId })).outcome, "passed");
    assert.deepEqual(shakeActions(w), []);
    w.write("changed.txt", "changed\n"); w.git("add", "changed.txt"); w.git("commit", "-qm", "move galaxy");
    assert.equal(shakeActions(w)[0].action, "shakedown");
  } finally { w.cleanup(); }
});

test("4 one rejected reading is tried again and two ask the owner", async () => {
  const w = await deliveredWorld(); try {
    scriptShakedown(w, w.systemId, "not a shakedown report");
    assert.equal((await runShakedown(w.g, { systemId: w.systemId })).outcome, "rejected"); assert.equal(shakeActions(w)[0].action, "shakedown");
    assert.equal((await runShakedown(w.g, { systemId: w.systemId })).outcome, "rejected"); assert.deepEqual(shakeActions(w), []);
  } finally { w.cleanup(); }
});

test("5 out of fuel and a recalled round can run again", async () => {
  for (const kind of ["out_of_fuel", "recalled"]) {
    const w = await deliveredWorld(); try {
      openedRound(w); ev(w, "shakedown.stopped", { round: 1, kind, reason: kind });
      assert.equal(shakeActions(w)[0].action, "shakedown");
    } finally { w.cleanup(); }
  }
});

test("6 a live round prevents another shakedown", async () => {
  const w = await deliveredWorld(); try { openedRound(w, "started", process.pid); assert.deepEqual(shakeActions(w), []); } finally { w.cleanup(); }
});

test("7 a shakedown is the last action and respects the shared flight capacity", async () => {
  const w = await deliveredWorld(); try {
    const plan = planWithHolds(w.g, ctx("highways")); assert.equal(plan.actions.at(-1).action, "shakedown");
    w.g.config.scheduler.max_concurrent_ships = 0; assert.deepEqual(shakeActions(w), []);
  } finally { w.cleanup(); }
});

test("8 a dry shakedown pool records one system fuel wait", async () => {
  const w = await deliveredWorld(); let run; try {
    ev(w, "fuel.exhausted", { until: new Date(w.g.now() + 60_000).toISOString(), voyage_id: "dry" }, { provider: "fake" });
    const planned = planWithHolds(w.g, ctx("highways")); assert.equal(planned.actions.length, 0); assert.equal(planned.holds[0].role, "shakedown");
    setAutomationLevel(w.g, { level: "highways" }); run = await startScheduler(w); run.scheduler.wake(); await run.scheduler.settled();
    assert.equal(events(w).filter((e) => e.kind === "limiter.held" && e.payload.role === "shakedown").length, 1);
  } finally { if (run) await close(run); w.cleanup(); }
});

test("9 dead shakedown rounds are finished, recalled or ended from verdicts", async () => {
  for (const [stage, stopped, action] of [["returned", false, "finish_shakedown"], ["started", true, "recall_stale_shakedown"], ["reading", false, "fail_stale_shakedown"], ["suite", false, "finish_shakedown"]]) {
    const w = await deliveredWorld(); try {
      openedRound(w, stage); if (stopped) stopTraffic(w.g, { target: "system", id: w.systemId });
      assert.equal(shakeActions(w, "verdicts")[0].action, action);
    } finally { w.cleanup(); }
  }
});

test("10 the loop runs and records a shakedown", async () => {
  const w = await deliveredWorld(); let run; try {
    scriptShakedown(w, w.systemId, shakedownReply()); setAutomationLevel(w.g, { level: "highways" }); run = await startScheduler(w);
    await until(() => events(w).some((e) => e.kind === "system.reviewed")); await run.scheduler.settled();
    assert.equal(events(w).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "shakedown").length, 1); assert.deepEqual(shakeActions(w), []);
  } finally { if (run) await close(run); w.cleanup(); }
});

test("11 pull requests are asked after on their configured clock", async () => {
  const w = await deliveredWorld(undefined, (config) => { config.landing = { via: "pull_request", poll_minutes: 1 }; }); let run; try {
    ev(w, "landing.opened", { number: 7, url: "https://example.test/pull/7", remote: "origin", branch: "main", head: `system/${w.systemId}/integration`, head_sha: heads(w).hq, overruled: [] });
    const calls = []; w.g.hosting = { available: () => null, findPullRequest: () => null, openPullRequest: () => ({ number: 7, url: "https://example.test/pull/7" }), pullRequest: () => { calls.push(w.g.now()); return { state: "open", mergeCommit: null }; } };
    setAutomationLevel(w.g, { level: "verdicts" }); const now = w.g.now(); run = await startScheduler(w); assert.equal(calls.length, 1);
    run.scheduler.wake(); await run.scheduler.settled(); assert.equal(calls.length, 1);
    w.g.now = () => now + 120_001; run.scheduler.wake(); await run.scheduler.settled(); assert.equal(calls.length, 2);
    assert.equal(events(w).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "check_landing").length, 0);
  } finally { if (run) await close(run); w.cleanup(); }
});

test("12 the scheduler never lands a passed system", async () => {
  const w = await deliveredWorld(); let run; try {
    scriptShakedown(w, w.systemId, shakedownReply()); await runShakedown(w.g, { systemId: w.systemId }); setAutomationLevel(w.g, { level: "highways" }); run = await startScheduler(w);
    for (let n = 0; n < 9; n++) { run.scheduler.wake(); await run.scheduler.settled(); }
    assert.equal(events(w).filter((e) => e.kind === "system.landed" || e.kind === "landing.opened").length, 0);
  } finally { if (run) await close(run); w.cleanup(); }
});
