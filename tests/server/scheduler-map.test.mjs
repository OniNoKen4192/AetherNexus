import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { drawMap, approveMap, discardMap } from "../../dist/server/commands/map.js";
import { parseMap } from "../../dist/validate/map-check.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { setAutomationLevel } from "../../dist/server/commands/config.js";
import { atLeast, effectiveRung, planWithHolds } from "../../dist/server/scheduler/plan.js";
import { createScheduler } from "../../dist/server/scheduler/loop.js";
import { createVoyageRunner } from "../../dist/server/http/runner.js";

const ctx = (rung, extra = {}) => ({ ownPid: process.pid, rung, ...extra });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const actions = (w, rung) => planWithHolds(w.g, ctx(rung)).actions.filter((a) => a.systemId === w.systemId);
const reply = () => mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] });
const DEAD_PID = 2 ** 22 + 34567;
function stable(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); }
async function until(fn, ms = 20_000) { const end = Date.now() + ms; for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error("timed out"); await sleep(10); } }
function stranded(w, ownerPid = DEAD_PID) {
  const voyageId = `hq/${w.systemId}/map/1`;
  append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: voyageId, provider: "fake",
    payload: { role: "map", round: 1, provider: "fake", worktree: "wt", owner_pid: ownerPid } });
  return voyageId;
}
async function pass(w) {
  const runner = createVoyageRunner({ onFailure() {} });
  const scheduler = createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 });
  scheduler.wake(); await scheduler.settled(); return { runner, scheduler };
}
async function close(x) { await x.scheduler.stop(); await x.runner.abortAll(); }

test("1 highways plans and draws a new system map, lower rungs do not", async () => {
  const w = await worldWithStreams([], { map: true }); let running;
  try {
    scriptMap(w, w.systemId, reply());
    for (const rung of ["manual", "verdicts", "roundabout"]) assert.deepEqual(actions(w, rung), []);
    assert.deepEqual(actions(w, "highways"), [{ action: "draw_map", taskId: "", first: false, systemId: w.systemId }]);
    setAutomationLevel(w.g, { level: "highways" }); running = await pass(w);
    await until(() => events(w).some((e) => e.kind === "map.drawn")); await sleep(50); await running.scheduler.settled();
    assert.deepEqual(w.g.db.all("decisions.pendingByTarget", { target_id: w.systemId }).map((d) => d.kind), ["approve_map"]);
    assert.equal(w.g.db.all("planets.bySystem", { system_id: w.systemId }).filter((p) => p.body_status === "assigned").length, 0);
    const acted = events(w).find((e) => e.kind === "scheduler.acted" && e.payload.action === "draw_map");
    assert.deepEqual([acted.system_id, acted.payload.system_id, acted.payload.rung], [w.systemId, w.systemId, "highways"]); stable(w);
  } finally { if (running) await close(running); w.cleanup(); }
});

test("2 highways does not draw maps that are ineligible", async () => {
  const hand = await worldWithStreams([]); try { assert.deepEqual(actions(hand, "highways"), []); stable(hand); } finally { hand.cleanup(); }
  const assigned = await worldWithStreams([], { map: true }); try {
    assignPlanet(assigned.g, { systemId: assigned.systemId, streamId: "a", mission: "a", territory: ["src/a/**"], dependsOn: [], byHand: true });
    assert.deepEqual(actions(assigned, "highways"), []); stable(assigned);
  } finally { assigned.cleanup(); }
  const discarded = await worldWithStreams([], { map: true }); try {
    scriptMap(discarded, discarded.systemId, reply()); await drawMap(discarded.g, { systemId: discarded.systemId }); discardMap(discarded.g, { systemId: discarded.systemId });
    assert.deepEqual(actions(discarded, "highways"), []); stable(discarded);
  } finally { discarded.cleanup(); }
});

test("3 a waiting map is left for its owner", async () => {
  const w = await worldWithStreams([], { map: true }); try { scriptMap(w, w.systemId, reply()); await drawMap(w.g, { systemId: w.systemId }); assert.deepEqual(actions(w, "highways"), []); stable(w); } finally { w.cleanup(); }
});

test("4 exactly one retry follows a check rejection", async () => {
  const w = await worldWithStreams([], { map: true }); try {
    const bad = mapReply({ streams: [mapStream("a", { territory: ["src/x/**"] }), mapStream("b", { territory: ["src/x/**"] })] });
    scriptMap(w, w.systemId, bad); await drawMap(w.g, { systemId: w.systemId }); assert.equal(actions(w, "highways")[0].action, "draw_map");
    await drawMap(w.g, { systemId: w.systemId }); assert.deepEqual(actions(w, "highways"), []); stable(w);
  } finally { w.cleanup(); }
});

test("5 a map waiting at the fuel wall is held once and resumes after reset", async () => {
  const w = await worldWithStreams([], { map: true }); let running; try {
    const untilTime = new Date(w.g.now() + 600_000).toISOString();
    append(w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: untilTime, voyage_id: "map-wall" } });
    const p = planWithHolds(w.g, ctx("highways")); assert.deepEqual(p.actions, []);
    assert.deepEqual(p.holds, [{ taskId: "", role: "map", systemId: w.systemId, provider: "fake", reason: "dry", until: untilTime }]);
    setAutomationLevel(w.g, { level: "highways" }); running = await pass(w); await sleep(100); await running.scheduler.settled(); running.scheduler.wake(); await running.scheduler.settled();
    assert.equal(events(w).filter((e) => e.kind === "limiter.held" && e.system_id === w.systemId).length, 1);
    w.g.now = () => Date.parse(untilTime) + 1; assert.equal(actions(w, "highways")[0].action, "draw_map"); stable(w);
  } finally { if (running) await close(running); w.cleanup(); }
});

test("6 a system decision blocks drawing", async () => {
  const w = await worldWithStreams([], { map: true }); try {
    append(w.g.db, { kind: "decision.opened", system_id: w.systemId, payload: { kind: "main_tree_changed", target_kind: "system", target_id: w.systemId, prompt: "review", reasoning: "review" } });
    assert.deepEqual(actions(w, "highways"), []); stable(w);
  } finally { w.cleanup(); }
});

test("7 a half-assigned approved map is finished from verdicts up, including under a stop", async () => {
  const w = await worldWithStreams([], { map: true }); let running; try {
    scriptMap(w, w.systemId, reply()); const drawn = await drawMap(w.g, { systemId: w.systemId }); const streams = parseMap(reply()).streams;
    append(w.g.db, { kind: "map.approved", system_id: w.systemId, payload: { voyage_id: drawn.voyageId, streams, overview: "overview", edited: false } });
    append(w.g.db, { kind: "decision.resolved", system_id: w.systemId, payload: { decision_id: drawn.decisionId, outcome: "approved" } });
    assignPlanet(w.g, { systemId: w.systemId, streamId: "a", mission: "do a", territory: ["src/a/**"], dependsOn: [], fromMap: true });
    stopTraffic(w.g, { target: "system", id: w.systemId }); assert.deepEqual(actions(w, "manual"), []);
    for (const rung of ["verdicts", "roundabout", "highways"]) assert.equal(actions(w, rung)[0].action, "finish_map");
    setAutomationLevel(w.g, { level: "verdicts" }); running = await pass(w); await sleep(50); await running.scheduler.settled();
    assert.deepEqual(w.g.db.all("planets.bySystem", { system_id: w.systemId }).filter((p) => p.body_status === "assigned").map((p) => p.stream_id).sort(), ["a", "b"]); stable(w);
  } finally { if (running) await close(running); w.cleanup(); }
});

test("8 a dead drawing fails or is recalled according to a ground stop", async () => {
  const w = await worldWithStreams([], { map: true }); let running; try {
    const id = stranded(w); assert.deepEqual(actions(w, "manual"), []); assert.equal(actions(w, "verdicts")[0].action, "fail_stale_map");
    setAutomationLevel(w.g, { level: "verdicts" }); running = await pass(w); await sleep(50); await running.scheduler.settled();
    assert.equal(w.g.db.get("voyages.byId", { id }).status, "adrift"); assert.deepEqual(w.g.db.all("decisions.pendingByTarget", { target_id: w.systemId }).map((d) => d.kind), ["map_failed"]); stable(w);
  } finally { if (running) await close(running); w.cleanup(); }
  const stopped = await worldWithStreams([], { map: true }); let stoppedRun; try {
    const id = stranded(stopped); stopTraffic(stopped.g, { target: "system", id: stopped.systemId }); assert.equal(actions(stopped, "verdicts")[0].action, "recall_stale_map");
    setAutomationLevel(stopped.g, { level: "verdicts" }); stoppedRun = await pass(stopped); await sleep(50); await stoppedRun.scheduler.settled();
    assert.equal(stopped.g.db.get("voyages.byId", { id }).status, "recalled"); assert.equal(stopped.g.db.all("decisions.pendingByTarget", { target_id: stopped.systemId }).length, 0); stable(stopped);
  } finally { if (stoppedRun) await close(stoppedRun); stopped.cleanup(); }
});

test("9 an unrecorded map reply records without another flight or limiter question", async () => {
  const w = await worldWithStreams([], { map: true }); let running; try {
    const id = stranded(w, process.pid); append(w.g.db, { kind: "voyage.returned", system_id: w.systemId, voyage_id: id, payload: { role: "map", report: { status: "DRAWN", raw: reply() } } });
    append(w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: "2099-01-01T00:00:00.000Z", voyage_id: "x" } });
    assert.deepEqual(planWithHolds(w.g, ctx("highways")).holds, []); assert.equal(actions(w, "highways")[0].action, "draw_map");
    setAutomationLevel(w.g, { level: "highways" }); running = await pass(w); await until(() => events(w).some((e) => e.kind === "map.drawn"));
    assert.equal(events(w).filter((e) => e.kind === "voyage.launched" && e.payload.role === "map").length, 1); stable(w);
  } finally { if (running) await close(running); w.cleanup(); }
});

test("10 highways includes roundabout and the four rungs are ordered", async () => {
  const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }, { id: "b", survey: true, moons: [] }]); try {
    assert.deepEqual(planWithHolds(w.g, ctx("highways")), planWithHolds(w.g, ctx("roundabout")));
    assert.equal(effectiveRung("highways"), "highways"); assert.equal(effectiveRung("autopilot"), "highways");
    for (const [higher, lower] of [["verdicts", "manual"], ["roundabout", "verdicts"], ["highways", "roundabout"]]) assert.equal(atLeast(higher, lower), true);
    stable(w);
  } finally { w.cleanup(); }
});
