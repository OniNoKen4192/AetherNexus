import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { sentWorld } from "../fixtures/frontier.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { planWithHolds } from "../../dist/server/scheduler/plan.js";
import { createScheduler } from "../../dist/server/scheduler/loop.js";
import { createVoyageRunner } from "../../dist/server/http/runner.js";
import { openProspect } from "../../dist/server/commands/expedition.js";
import { createSystem, systemIdFor } from "../../dist/server/commands/system.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";
import { setAutomationLevel } from "../../dist/server/commands/config.js";

const ctx = (rung, extra = {}) => ({ ownPid: process.pid, rung, ...extra });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const actions = (w, rung) => planWithHolds(w.g, ctx(rung)).actions;
const frontier = (w, rung, action) => actions(w, rung).filter((a) => a.action === action);
const roles = (config) => { config.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["fake"], shakedown: ["fake"] }; };
const landed = (w, systemId) => append(w.g.db, { kind: "system.landed", system_id: systemId,
  payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } });
async function until(fn) { for (let n = 0; n < 2000; n++) { if (fn()) return; await wait(10); } throw new Error("timed out"); }
async function startScheduler(w, reports = []) {
  const runner = createVoyageRunner({ onFailure() {} });
  const original = runner.report; runner.report = (notice) => { reports.push(notice); original(notice); };
  const scheduler = createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 });
  scheduler.wake(); await scheduler.settled(); return { runner, scheduler };
}
async function close(run) { await run.scheduler.stop(); await run.runner.abortAll(); }
async function pass(run) { run.scheduler.wake(); await run.scheduler.settled(); }
function makeDue(w) {
  const first = openProspect(w.g, { id: "p1" }); landed(w, first.systemId);
  const second = openProspect(w.g, { id: "p2" }); landed(w, second.systemId);
}

test("1 only highways plans the next prospect, one at a time in builds-on order", async () => {
  const w = await sentWorld(["p1", "p2"]); try {
    for (const rung of ["manual", "verdicts", "roundabout"]) assert.deepEqual(frontier(w, rung, "open_prospect"), []);
    assert.deepEqual(frontier(w, "highways", "open_prospect"), [{ action: "open_prospect", taskId: "", first: false, prospectId: "p1" }]);
    const { systemId } = openProspect(w.g, { id: "p1" });
    assert.deepEqual(frontier(w, "highways", "open_prospect"), []);
    landed(w, systemId);
    assert.deepEqual(frontier(w, "highways", "open_prospect"), [{ action: "open_prospect", taskId: "", first: false, prospectId: "p2" }]);
  } finally { w.cleanup(); }
});

test("2 frontier actions have the required order", async () => {
  const due = await sentWorld(["p1", "p2"], roles); try {
    makeDue(due);
    createSystem(due.g, { slug: "due-mapping", title: "Due mapping", brief: "Map this", seed: 8 });
    const duePlanned = actions(due, "highways");
    assert.ok(duePlanned.length > 1);
    assert.ok(duePlanned.some((a) => a.action !== "return_expedition"));
    assert.equal(duePlanned[0].action, "return_expedition");
  } finally { due.cleanup(); }
  const opening = await sentWorld(["p1"], roles); try {
    createSystem(opening.g, { slug: "mapping", title: "Mapping", brief: "Map this", seed: 7 });
    const planned = actions(opening, "highways");
    const openIndex = planned.findIndex((a) => a.action === "open_prospect");
    const mapIndex = planned.findIndex((a) => a.action === "draw_map");
    assert.ok(openIndex >= 0);
    assert.ok(mapIndex >= 0);
    assert.ok(openIndex < mapIndex);
  } finally { opening.cleanup(); }
});

test("3 a galaxy ground stop prevents opening but not recording a due return", async () => {
  const stopped = await sentWorld(["p1"]); try {
    stopTraffic(stopped.g, { target: "galaxy" });
    assert.deepEqual(frontier(stopped, "highways", "open_prospect"), []);
  } finally { stopped.cleanup(); }
  const due = await sentWorld(["p1", "p2"]); try {
    makeDue(due); stopTraffic(due.g, { target: "galaxy" });
    assert.deepEqual(frontier(due, "highways", "return_expedition"), [{ action: "return_expedition", taskId: "", first: false, expeditionId: "E-1" }]);
  } finally { due.cleanup(); }
});

test("4 verdicts records a crash-left expedition return exactly once", async () => {
  const w = await sentWorld(["p1", "p2"], roles); let run; try {
    makeDue(w);
    assert.deepEqual(frontier(w, "manual", "return_expedition"), []);
    assert.deepEqual(frontier(w, "verdicts", "return_expedition"), [{ action: "return_expedition", taskId: "", first: false, expeditionId: "E-1" }]);
    run = await startScheduler(w); setAutomationLevel(w.g, { level: "verdicts" }); await pass(run); await pass(run);
    assert.equal(events(w).filter((e) => e.kind === "expedition.returned").length, 1);
    assert.deepEqual(events(w).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "return_expedition").map((e) => e.payload),
      [{ action: "return_expedition", expedition_id: "E-1", rung: "verdicts" }]);
  } finally { if (run) await close(run); w.cleanup(); }
});

test("5 highways opens one prospect and a later pass starts drawing its map", async () => {
  const w = await sentWorld(["p1", "p2"], roles); let run; try {
    run = await startScheduler(w); setAutomationLevel(w.g, { level: "highways" }); await pass(run);
    const systemId = systemIdFor("p1");
    await until(() => events(w).some((e) => (e.kind === "voyage.launched" && e.system_id === systemId && e.payload.role === "map") || (e.kind === "map.drawn" && e.system_id === systemId)));
    assert.equal(events(w).filter((e) => e.kind === "system.created" && e.system_id === systemId).length, 1);
    assert.equal(events(w).filter((e) => e.kind === "prospect.opened" && e.payload.id === "p1").length, 1);
    assert.deepEqual(events(w).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "open_prospect").map((e) => e.payload),
      [{ action: "open_prospect", prospect_id: "p1", system_id: systemId, rung: "highways" }]);
    assert.equal(events(w).filter((e) => e.kind === "prospect.opened" && e.payload.id === "p2").length, 0);
  } finally { if (run) await close(run); w.cleanup(); }
});

test("6 a failed opening is tried twice per unchanged expedition state", async () => {
  const reports = [];
  const w = await sentWorld(["p1"], (config) => { roles(config); config.landing = { via: "pull_request" }; }); let run; try {
    run = await startScheduler(w, reports); setAutomationLevel(w.g, { level: "highways" });
    for (let n = 0; n < 4; n++) await pass(run);
    const failures = () => reports.filter((r) => r.message.startsWith("the scheduler could not open p1: "));
    assert.equal(failures().length, 2);
    assert.equal(reports.filter((r) => r.taskId === "frontier" && r.message.startsWith("the scheduler could not open p1: ")).length, reports.length);
    assert.equal(events(w).filter((e) => e.kind === "system.created" && e.system_id === systemIdFor("p1")).length, 0);
    assert.equal(events(w).filter((e) => e.kind === "moon.adrift").length, 0);
    assert.equal(w.g.db.all("decisions.pending").length, 0);
    stopTraffic(w.g, { target: "galaxy" }); await pass(run); resumeTraffic(w.g, { target: "galaxy" });
    for (let n = 0; n < 4; n++) await pass(run);
    assert.equal(failures().length, 4);
    assert.equal(reports.filter((r) => r.taskId === "frontier" && r.message.startsWith("the scheduler could not open p1: ")).length, reports.length);
    assert.equal(events(w).filter((e) => e.kind === "moon.adrift").length, 0);
    assert.equal(w.g.db.all("decisions.pending").length, 0);
  } finally { if (run) await close(run); w.cleanup(); }
});

test("7 roundabout never opens a prospect", async () => {
  const w = await sentWorld(["p1"], roles); let run; try {
    run = await startScheduler(w); setAutomationLevel(w.g, { level: "roundabout" }); await pass(run); await pass(run);
    assert.equal(events(w).filter((e) => e.kind === "system.created" && e.system_id === systemIdFor("p1")).length, 0);
  } finally { if (run) await close(run); w.cleanup(); }
});

test("8 the scheduler starts nothing new in a system whose prospect was put back", async () => {
  const { putBackProspect } = await import("../../dist/server/commands/expedition.js");
  const { putBackSystem } = await import("../../dist/server/commands/frontier-state.js");
  const w = await sentWorld(["p1", "p2"], roles);
  try {
    const { systemId } = openProspect(w.g, { id: "p1" });
    const drawings = () => actions(w, "highways").filter((a) => a.action === "draw_map" && a.systemId === systemId);
    assert.equal(drawings().length, 1, "an open prospect's map is drawn");
    assert.equal(putBackSystem(w.g, systemId), false);
    putBackProspect(w.g, { id: "p1", note: "not now" });
    assert.equal(putBackSystem(w.g, systemId), true);
    assert.deepEqual(drawings(), []);
    assert.deepEqual(actions(w, "highways").filter((a) => a.systemId === systemId), [], "nothing at all is planned there");
    const hand = w.g.db.all("systems.all").find((s) => s.prospect_id === null);
    assert.equal(putBackSystem(w.g, hand.id), false, "a system made by hand belongs to no prospect");
  } finally { w.cleanup(); }
});
