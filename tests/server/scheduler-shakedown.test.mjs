import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { deliveredWorld, scriptShakedown, shakedownReply, finding, GREEN_SUITE, RED_SUITE } from "../fixtures/shakedown.mjs";
import { addMoon, landMoon, worldWithStreams } from "../fixtures/waterfall.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { planWithHolds } from "../../dist/server/scheduler/plan.js";
import { createScheduler } from "../../dist/server/scheduler/loop.js";
import { createVoyageRunner } from "../../dist/server/http/runner.js";
import { runShakedown } from "../../dist/server/commands/shakedown.js";
import { landSystem } from "../../dist/server/commands/landing.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { createSystem, showSystem } from "../../dist/server/commands/system.js";
import { sendTransfer } from "../../dist/server/commands/transfer.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";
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
async function until(fn) { for (let n = 0; n < 2000; n++) { if (fn()) return; await wait(10); } throw new Error("timed out"); }
async function startScheduler(w, reports = []) {
  const runner = createVoyageRunner({ onFailure() {} });
  const original = runner.report; runner.report = (notice) => { reports.push(notice); original(notice); };
  const scheduler = createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 });
  scheduler.wake(); await scheduler.settled(); return { runner, scheduler };
}
async function close(run) { await run.scheduler.stop(); await run.runner.abortAll(); }
const S = (action, systemId) => ({ action, taskId: "", first: false, systemId });
const openLanding = (w) => ev(w, "landing.opened", { number: 7, url: "https://example.test/pull/7", remote: "origin", branch: "main", head: `system/${w.systemId}/integration`, head_sha: heads(w).hq, overruled: [] });
function openedRoundFor(w, systemId, stage = "started", owner = DEAD_PID) {
  const at = { ...w, systemId }; return openedRound(at, stage, owner);
}
function addDeliveredSystem(w) {
  const { systemId } = createSystem(w.g, { slug: "second", title: "Second", brief: "fixture", seed: 2, byHand: true });
  const { planetId } = assignPlanet(w.g, { systemId, streamId: "c", mission: "c", territory: [], dependsOn: [], byHand: true });
  append(w.g.db, { kind: "planet.delivered", system_id: systemId, planet_id: planetId, payload: { planet_sha: w.g.git.revParse(`system/${systemId}/integration`) } });
  return { systemId, planetId };
}
const actionsFor = (w, systemId, rung = "highways") => planWithHolds(w.g, ctx(rung)).actions.filter((a) => a.systemId === systemId);
const shakedownKind = (w, rung = "highways") => planWithHolds(w.g, ctx(rung)).actions.filter((a) => a.action.includes("shakedown"));
const writeSuiteState = (w) => { fs.mkdirSync(w.g.paths.stateDir, { recursive: true }); fs.writeFileSync(path.join(w.g.paths.stateDir, "suite.json"), JSON.stringify({ pid: process.pid, system_id: "elsewhere", started: new Date().toISOString() })); };
const removeSuiteState = (w) => fs.rmSync(path.join(w.g.paths.stateDir, "suite.json"));
const hosting = (calls, answer) => ({ available: () => null, findPullRequest: () => null, openPullRequest: () => ({ number: 7, url: "https://example.test/pull/7" }), pullRequest: () => { calls.push(1); return answer(); } });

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

test("2b a landed system plans nothing at any rung", async () => {
  const w = await deliveredWorld(); try {
    scriptShakedown(w, w.systemId, shakedownReply()); assert.equal((await runShakedown(w.g, { systemId: w.systemId })).outcome, "passed");
    assert.equal((await landSystem(w.g, { systemId: w.systemId })).outcome, "landed");
    for (const rung of ["verdicts", "roundabout", "highways"]) assert.deepEqual(planWithHolds(w.g, ctx(rung)), { actions: [], holds: [] });
  } finally { w.cleanup(); }
});

test("2c a system awaiting a merge sends no delivery to a newly assigned task", async () => {
  const w = await deliveredWorld(); try {
    addMoon(w, "a", { id: "a.02" }); assert.ok(planWithHolds(w.g, ctx("roundabout")).actions.some((a) => a.action === "send" && a.taskId === "a.02")); openLanding(w);
    for (const rung of ["verdicts", "roundabout", "highways"]) assert.deepEqual(planWithHolds(w.g, ctx(rung)), { actions: [S("check_landing", w.systemId)], holds: [] });
  } finally { w.cleanup(); }
});

test("2d a system awaiting a merge surveys no planet", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [{ id: "a.01" }] }, { id: "c", survey: true, moons: [] }], (c) => { c.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], shakedown: ["fake"] }; }); try {
    await landMoon(w, "a.01"); sendTransfer(w.g, { planetId: w.planetOf("a") }); assert.ok(planWithHolds(w.g, ctx("roundabout")).actions.some((a) => a.action === "survey")); openLanding(w);
    for (const rung of ["verdicts", "roundabout", "highways"]) assert.deepEqual(planWithHolds(w.g, ctx(rung)).actions.map((a) => a.action), ["check_landing"]);
  } finally { w.cleanup(); }
});

test("2e a system awaiting a merge sends no transfer for a planet with cargo", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [{ id: "a.01" }] }, { id: "b", moons: [{ id: "b.01" }] }], (c) => { c.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], shakedown: ["fake"] }; }); try {
    await landMoon(w, "a.01"); await landMoon(w, "b.01"); sendTransfer(w.g, { planetId: w.planetOf("a") }); assert.ok(planWithHolds(w.g, ctx("verdicts")).actions.some((a) => a.action === "transfer")); openLanding(w);
    for (const rung of ["verdicts", "roundabout", "highways"]) assert.deepEqual(planWithHolds(w.g, ctx(rung)).actions.map((a) => a.action), ["check_landing"]);
  } finally { w.cleanup(); }
});

test("3b every recorded result waits until one branch alone moves", async () => {
  const cases = [
    ["problems", (c) => {}, shakedownReply({ status: "PROBLEMS", findings: [finding(1)] }), "hq"],
    ["suite_failed", (c) => { c.shakedown = { suite_command: RED_SUITE }; }, shakedownReply(), "galaxy"],
    ["passed", (c) => {}, shakedownReply(), "hq"],
  ];
  for (const [outcome, patch, reply, moved] of cases) {
    const w = await deliveredWorld(undefined, patch); try {
      scriptShakedown(w, w.systemId, reply); assert.equal((await runShakedown(w.g, { systemId: w.systemId })).outcome, outcome); assert.deepEqual(systemActions(w), []);
      const before = heads(w);
      if (moved === "hq") { const next = w.git("commit-tree", "-m", "hq moves", "-p", before.hq, `${before.hq}^{tree}`); w.git("update-ref", `refs/heads/system/${w.systemId}/integration`, next); assert.equal(heads(w).galaxy, before.galaxy); }
      else { w.write("galaxy-moves.txt", "move\n"); w.git("add", "galaxy-moves.txt"); w.git("commit", "-qm", "galaxy moves"); assert.equal(heads(w).hq, before.hq); }
      assert.deepEqual(systemActions(w), [S("shakedown", w.systemId)]); assert.deepEqual(systemActions(w, "roundabout"), []);
    } finally { w.cleanup(); }
  }
});

test("5b a round recalled by a ground stop runs again after the stop is lifted", async () => {
  const w = await deliveredWorld(); try {
    scriptShakedown(w, w.systemId, shakedownReply()); const r = await runShakedown(w.g, { systemId: w.systemId, onStarted: () => { stopTraffic(w.g, { target: "system", id: w.systemId }); } });
    assert.equal(r.outcome, "recalled"); assert.deepEqual(systemActions(w), []); resumeTraffic(w.g, { target: "system", id: w.systemId }); assert.deepEqual(systemActions(w), [S("shakedown", w.systemId)]);
  } finally { w.cleanup(); }
});

test("5c a round that ran out of fuel runs again after the reset", async () => {
  const w = await deliveredWorld(); try {
    const now = w.g.now(); scriptShakedown(w, w.systemId, shakedownReply());
    const r = await runShakedown(w.g, { systemId: w.systemId, onStarted: () => ev(w, "fuel.exhausted", { until: new Date(now + 60_000).toISOString(), voyage_id: "dry" }, { provider: "fake" }) });
    assert.equal(r.outcome, "out_of_fuel"); const waiting = planWithHolds(w.g, ctx("highways")); assert.deepEqual(waiting.actions, []); assert.equal(waiting.holds.length, 1); assert.deepEqual({ role: waiting.holds[0].role, systemId: waiting.holds[0].systemId, reason: waiting.holds[0].reason }, { role: "shakedown", systemId: w.systemId, reason: "dry" });
    w.g.now = () => now + 3_600_000; assert.deepEqual(planWithHolds(w.g, ctx("highways")), { actions: [S("shakedown", w.systemId)], holds: [] });
  } finally { w.cleanup(); }
});

test("6b two delivered systems get one shakedown at a time", async () => {
  const w = await deliveredWorld(); try {
    addDeliveredSystem(w); const [first, second] = w.g.db.all("systems.all").map((x) => x.id); const shakes = () => planWithHolds(w.g, ctx("highways")).actions.filter((a) => a.action === "shakedown");
    assert.deepEqual(shakes(), [S("shakedown", first)]);
    openedRoundFor(w, second, "started", process.pid); assert.deepEqual(shakes(), []); append(w.g.db, { kind: "shakedown.stopped", system_id: second, payload: { round: 1, kind: "recalled", reason: "x" } }); assert.deepEqual(shakes(), [S("shakedown", first)]);
    openedRoundFor(w, first, "started", process.pid); assert.deepEqual(shakes(), []); append(w.g.db, { kind: "shakedown.stopped", system_id: first, payload: { round: 1, kind: "recalled", reason: "x" } }); assert.deepEqual(shakes(), [S("shakedown", first)]);
    writeSuiteState(w); const busy = planWithHolds(w.g, ctx("highways")); assert.deepEqual(busy.actions.filter((a) => a.action === "shakedown"), []); assert.deepEqual(busy.holds, []); removeSuiteState(w); assert.deepEqual(shakes(), [S("shakedown", first)]);
    scriptShakedown(w, first, shakedownReply()); assert.equal((await runShakedown(w.g, { systemId: first })).outcome, "passed"); assert.deepEqual(shakes(), [S("shakedown", second)]);
  } finally { w.cleanup(); }
});

test("6c a round left in the suite is finished one at a time and a returned reading at once", async () => {
  {
    const w = await deliveredWorld(); try {
      addDeliveredSystem(w); const [first, second] = w.g.db.all("systems.all").map((x) => x.id); openedRoundFor(w, first, "taken");
      for (const rung of ["highways", "verdicts"]) assert.deepEqual(shakedownKind(w, rung), [S("finish_shakedown", first)]);
      openedRoundFor(w, second, "started", process.pid); assert.deepEqual(shakedownKind(w), []); append(w.g.db, { kind: "shakedown.stopped", system_id: second, payload: { round: 1, kind: "recalled", reason: "x" } });
      writeSuiteState(w); assert.deepEqual(shakedownKind(w), []); removeSuiteState(w); w.g.config.scheduler.max_concurrent_ships = 0; assert.deepEqual(shakedownKind(w, "verdicts"), []);
    } finally { w.cleanup(); }
  }
  {
    const w = await deliveredWorld(); try {
      addDeliveredSystem(w); const [first, second] = w.g.db.all("systems.all").map((x) => x.id); openedRoundFor(w, first, "returned"); openedRoundFor(w, second, "started", process.pid);
      assert.deepEqual(shakedownKind(w, "verdicts"), [S("finish_shakedown", first)]); w.g.config.scheduler.max_concurrent_ships = 0; assert.deepEqual(shakedownKind(w, "verdicts"), [S("finish_shakedown", first)]);
    } finally { w.cleanup(); }
  }
});

test("7b a delivery takes the one free slot and the shakedown comes last", async () => {
  const w = await deliveredWorld(); try {
    const { planetId } = addDeliveredSystem(w); addMoon({ ...w, planetOf: () => planetId }, "c", { id: "c.01" });
    let p = planWithHolds(w.g, ctx("highways")); assert.ok(p.actions.some((a) => a.action === "send" && a.taskId === "c.01")); assert.ok(p.actions.length >= 2); assert.deepEqual(p.actions.at(-1), S("shakedown", w.systemId));
    w.g.config.scheduler.max_concurrent_ships = 1; p = planWithHolds(w.g, ctx("highways")); assert.deepEqual(p.actions.map((a) => a.action), ["send"]); assert.deepEqual(p.holds, []);
  } finally { w.cleanup(); }
});

test("8b a low shakedown pool gives one fuel wait that names the system", async () => {
  const w = await deliveredWorld(undefined, (c) => { c.providers.fake.pool = { kind: "window", reserve_floor: 0.2 }; }); let run; try {
    ev(w, "fuel.reading", { window: "window", used: 0.95, resets_at: "2099-01-01T00:00:00.000Z", source: "reported" }, { provider: "fake" });
    assert.deepEqual(planWithHolds(w.g, ctx("highways")), { actions: [], holds: [{ taskId: "", role: "shakedown", systemId: w.systemId, provider: "fake", reason: "low", until: "2099-01-01T00:00:00.000Z" }] });
    setAutomationLevel(w.g, { level: "highways" }); run = await startScheduler(w); for (let n = 0; n < 2; n++) { run.scheduler.wake(); await run.scheduler.settled(); }
    const held = events(w).filter((e) => e.kind === "limiter.held"); assert.equal(held.length, 1); assert.equal(held[0].system_id, w.systemId); assert.deepEqual(held[0].payload, { system_id: w.systemId, role: "shakedown", provider: "fake", reason: "low", until: "2099-01-01T00:00:00.000Z" }); assert.equal(events(w).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "shakedown").length, 0);
  } finally { if (run) await close(run); w.cleanup(); }
});

test("9b a dead round plans nothing at manual and a live round plans nothing", async () => {
  for (const stage of ["returned", "reading", "suite"]) { const w = await deliveredWorld(); try { openedRound(w, stage); assert.deepEqual(planWithHolds(w.g, ctx("manual")), { actions: [], holds: [] }); } finally { w.cleanup(); } }
  for (const stage of ["reading", "returned"]) { const w = await deliveredWorld(); try { openedRound(w, stage, process.pid); for (const rung of ["verdicts", "highways"]) assert.deepEqual(systemActions(w, rung), []); } finally { w.cleanup(); } }
});

test("9c a returned reading is finished under a ground stop and not while a main-tree question is open", async () => {
  const stopped = await deliveredWorld(); try { openedRound(stopped, "returned"); stopTraffic(stopped.g, { target: "system", id: stopped.systemId }); assert.deepEqual(systemActions(stopped, "verdicts"), [S("finish_shakedown", stopped.systemId)]); } finally { stopped.cleanup(); }
  const pending = await deliveredWorld(); try { openedRound(pending, "returned"); ev(pending, "decision.opened", { kind: "main_tree_changed", target_kind: "system", target_id: pending.systemId, reasoning: "{}" }); for (const rung of ["verdicts", "highways"]) assert.deepEqual(systemActions(pending, rung), []); } finally { pending.cleanup(); }
  const reading = await deliveredWorld(); try { openedRound(reading, "reading"); stopTraffic(reading.g, { target: "system", id: reading.systemId }); assert.deepEqual(systemActions(reading, "verdicts").map((a) => a.action), ["recall_stale_shakedown"]); } finally { reading.cleanup(); }
});

test("9d the loop finishes, ends and recalls dead rounds", async () => {
  const returned = await deliveredWorld(); let run; try {
    openedRound(returned, "returned"); setAutomationLevel(returned.g, { level: "verdicts" }); run = await startScheduler(returned); await until(() => events(returned).some((e) => e.kind === "system.reviewed")); await run.scheduler.settled();
    assert.equal(events(returned).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "finish_shakedown").length, 1); run.scheduler.wake(); await run.scheduler.settled(); assert.equal(events(returned).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "finish_shakedown").length, 1); assert.deepEqual(systemActions(returned, "verdicts"), []);
  } finally { if (run) await close(run); returned.cleanup(); }
  const reading = await deliveredWorld(); run = undefined; try {
    openedRound(reading, "reading"); setAutomationLevel(reading.g, { level: "verdicts" }); run = await startScheduler(reading);
    assert.equal(events(reading).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "fail_stale_shakedown").length, 1); assert.ok(events(reading).some((e) => e.kind === "shakedown.stopped" && e.payload.kind === "error")); assert.equal(events(reading).filter((e) => e.kind === "decision.opened" && e.system_id === reading.systemId).length, 1); for (const rung of ["verdicts", "highways"]) assert.deepEqual(systemActions(reading, rung), []);
  } finally { if (run) await close(run); reading.cleanup(); }
  const recalled = await deliveredWorld(); run = undefined; try {
    openedRound(recalled, "taken"); stopTraffic(recalled.g, { target: "system", id: recalled.systemId }); setAutomationLevel(recalled.g, { level: "verdicts" }); run = await startScheduler(recalled);
    assert.equal(events(recalled).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "recall_stale_shakedown").length, 1); run.scheduler.wake(); await run.scheduler.settled(); assert.equal(events(recalled).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "recall_stale_shakedown").length, 1); assert.ok(events(recalled).some((e) => e.kind === "shakedown.stopped" && e.payload.kind === "recalled"));
  } finally { if (run) await close(run); recalled.cleanup(); }
  const suite = await deliveredWorld(); run = undefined; try {
    openedRound(suite, "taken"); scriptShakedown(suite, suite.systemId, shakedownReply()); setAutomationLevel(suite.g, { level: "verdicts" }); run = await startScheduler(suite); await until(() => events(suite).some((e) => e.kind === "system.reviewed")); await run.scheduler.settled();
    assert.equal(events(suite).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "finish_shakedown").length, 1); assert.equal(events(suite).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "shakedown").length, 0);
  } finally { if (run) await close(run); suite.cleanup(); }
});

test("11b a pull request is asked after under a ground stop and never at manual", async () => {
  const w = await deliveredWorld(); try { openLanding(w); stopTraffic(w.g, { target: "system", id: w.systemId }); assert.deepEqual(planWithHolds(w.g, ctx("verdicts")).actions, [S("check_landing", w.systemId)]); assert.deepEqual(planWithHolds(w.g, ctx("manual")), { actions: [], holds: [] }); } finally { w.cleanup(); }
});

test("11c a merged pull request lands the system and a closed one opens it again", async () => {
  for (const [state, mergeCommit] of [["merged", "a".repeat(40)], ["closed", null]]) {
    const w = await deliveredWorld(undefined, (c) => { c.landing = { via: "pull_request", poll_minutes: 1 }; }); let run; try {
      openLanding(w); stopTraffic(w.g, { target: "system", id: w.systemId }); const calls = []; w.g.hosting = hosting(calls, () => ({ state, mergeCommit })); const T = w.g.now(); w.g.now = () => T; setAutomationLevel(w.g, { level: "verdicts" }); run = await startScheduler(w);
      assert.equal(calls.length, 1); const row = w.g.db.get("systems.byId", { id: w.systemId });
      if (state === "merged") { assert.equal(row.status, "landed"); assert.equal(events(w).filter((e) => e.kind === "system.landed").length, 1); }
      else { assert.equal(row.status, "open"); assert.equal(row.landing_event_id, null); assert.equal(events(w).filter((e) => e.kind === "landing.closed").length, 1); }
      assert.equal(events(w).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "check_landing").length, 1); w.g.now = () => T + 600_000; run.scheduler.wake(); await run.scheduler.settled(); assert.equal(calls.length, 1);
    } finally { if (run) await close(run); w.cleanup(); }
  }
});

test("11d a pull request that cannot be read is reported once and asked after again at the next poll", async () => {
  const w = await deliveredWorld(undefined, (c) => { c.landing = { via: "pull_request", poll_minutes: 1 }; }); let run; try {
    openLanding(w); const calls = []; let fails = true; w.g.hosting = hosting(calls, () => { if (fails) throw new Error("gh: not logged in"); return { state: "open", mergeCommit: null }; }); const T = w.g.now(); w.g.now = () => T; const reports = []; setAutomationLevel(w.g, { level: "verdicts" }); run = await startScheduler(w, reports);
    assert.equal(calls.length, 1); assert.equal(reports.length, 1); assert.equal(reports[0].taskId, w.systemId); assert.ok(reports[0].message.startsWith(`the scheduler could not ask after the pull request of ${w.systemId}: `));
    run.scheduler.wake(); await run.scheduler.settled(); assert.deepEqual([calls.length, reports.length], [1, 1]); w.g.now = () => T + 59_999; run.scheduler.wake(); await run.scheduler.settled(); assert.equal(calls.length, 1);
    w.g.now = () => T + 60_000; run.scheduler.wake(); await run.scheduler.settled(); assert.deepEqual([calls.length, reports.length], [2, 1]); fails = false; w.g.now = () => T + 120_000; run.scheduler.wake(); await run.scheduler.settled(); assert.deepEqual([calls.length, reports.length], [3, 1]);
    fails = true; w.g.now = () => T + 180_000; run.scheduler.wake(); await run.scheduler.settled(); assert.deepEqual([calls.length, reports.length], [4, 2]); assert.equal(events(w).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "check_landing").length, 0); assert.equal(w.g.db.get("systems.byId", { id: w.systemId }).status, "open");
  } finally { if (run) await close(run); w.cleanup(); }
});

test("11e a landing on record whose branch has not moved is the owner's to finish, at every rung", async () => {
  const w = await deliveredWorld(); let run; try {
    scriptShakedown(w, w.systemId, shakedownReply()); assert.equal((await runShakedown(w.g, { systemId: w.systemId })).outcome, "passed"); const hq = heads(w).hq; const main = heads(w).galaxy; assert.notEqual(hq, main);
    ev(w, "system.landed", { via: "merge", branch: "main", hq_sha: hq, head_before: main, head_after: hq, overruled: [], removed: [] }); for (const rung of ["manual", "verdicts", "roundabout", "highways"]) assert.deepEqual(planWithHolds(w.g, ctx(rung)), { actions: [], holds: [] }, rung);
    setAutomationLevel(w.g, { level: "highways" }); run = await startScheduler(w); run.scheduler.wake(); await run.scheduler.settled(); assert.equal(w.g.git.revParse("main"), main, "the scheduler leaves the owner's branch alone");
    const shown = showSystem(w.g, w.systemId); assert.deepEqual([shown.hq_line, shown.system_actions], ["landing on record, the branch has not moved: land again", ["land"]]);
    assert.equal((await landSystem(w.g, { systemId: w.systemId })).outcome, "landed"); assert.equal(w.g.git.revParse("main"), hq); assert.deepEqual(showSystem(w.g, w.systemId).system_actions, []); assert.equal(events(w).filter((e) => e.kind === "system.landed").length, 1);
  } finally { if (run) await close(run); w.cleanup(); }
});
