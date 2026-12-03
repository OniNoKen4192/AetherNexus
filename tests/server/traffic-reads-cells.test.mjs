// The cells of the reads under a ground stop that tests/server/traffic-reads.test.mjs leaves out. Written by the reviewer
// of that task as a probe and kept: mixed action lists, cancel under a stop, traffic_actions per place, status by system.
import test from "node:test";
import assert from "node:assert/strict";
import { worldWithMoon, idleShip } from "../fixtures/world.mjs";
import { append } from "../../dist/db/events.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { createSystem, showSystem } from "../../dist/server/commands/system.js";
import { planetActions, planetState } from "../../dist/server/commands/planets.js";
import { availableActions, moonDetail, snapshot, status } from "../../dist/server/commands/query.js";
import { loadMoon, moonScope } from "../../dist/server/dispatch.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";

const ctx = { ownPid: process.pid, failures: [] };
const pin = (extra) => (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; extra?.(c); };
const snap = (w) => snapshot(w.g, ctx);
const planetOf = (s, id) => s.systems.flatMap((x) => x.planets).find((p) => p.id === id);
const moonOf = (s, taskId = "T1") => s.systems.flatMap((x) => x.planets).flatMap((p) => p.moons).find((m) => m.task_id === taskId);

test("awaiting_pickup under a stop keeps cancel_delivery only (mixed list)", async () => {
  const w = await worldWithMoon("wall", pin());
  try {
    await sendDelivery(w.g, { taskId: "T1" });
    assert.equal(loadMoon(w.g, "T1").status, "awaiting_pickup");
    assert.deepEqual(availableActions(w.g, "T1", ctx), ["send", "cancel_delivery"]);
    stopTraffic(w.g, { target: "system", id: w.systemId });
    assert.deepEqual(availableActions(w.g, "T1", ctx), ["cancel_delivery"]);
    assert.deepEqual(moonDetail(w.g, "T1", ctx).actions, ["cancel_delivery"]);
    resumeTraffic(w.g, { target: "system", id: w.systemId });
    assert.deepEqual(availableActions(w.g, "T1", ctx), ["send", "cancel_delivery"]);
  } finally { w.cleanup(); }
});

test("cancel stays on offer under a stop", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    const loaded = loadMoon(w.g, "T1"), scope = moonScope(w.g, loaded), ship = idleShip(w.g.db);
    append(w.g.db, { kind: "moon.gated", ...scope, payload: { baseline_sha: "x" } });
    append(w.g.db, { kind: "voyage.launched", ...scope, voyage_id: "mine", ship_id: ship.id, provider: "fake", payload: { role: "implement", round: 0, provider: "fake", ship_id: ship.id, worktree: "x", owner_pid: process.pid } });
    assert.deepEqual(availableActions(w.g, "T1", ctx), ["cancel"]);
    stopTraffic(w.g, { target: "moon", id: "T1" });
    assert.deepEqual(availableActions(w.g, "T1", ctx), ["cancel"]);
  } finally { w.cleanup(); }
});

test("snapshot traffic_actions, the cells left out", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    stopTraffic(w.g, { target: "planet", id: w.planetId });
    let s = snap(w);
    assert.deepEqual(planetOf(s, w.planetId).traffic_actions, ["resume_traffic"], "planet carries its own stop");
    assert.deepEqual(moonOf(s).traffic_actions, [], "moon below a planet stop");
    assert.equal(moonOf(s).stopped.target_kind, "planet");
    assert.deepEqual(s.systems[0].traffic_actions, ["stop_traffic"], "system above a planet stop is free");
    assert.equal(s.systems[0].stopped, null);
    resumeTraffic(w.g, { target: "planet", id: w.planetId });
    stopTraffic(w.g, { target: "moon", id: "T1" });
    s = snap(w);
    assert.deepEqual(moonOf(s).traffic_actions, ["resume_traffic"], "moon carries its own stop");
    assert.deepEqual(planetOf(s, w.planetId).traffic_actions, ["stop_traffic"]);
    assert.equal(planetOf(s, w.planetId).state.stopped, null);
    assert.equal(planetOf(s, w.planetId).state.line === "ground stop", false);
    resumeTraffic(w.g, { target: "moon", id: "T1" });
    stopTraffic(w.g, { target: "galaxy" });
    s = snap(w);
    assert.deepEqual(s.systems[0].traffic_actions, [], "system below the galaxy stop");
    assert.equal(s.systems[0].stopped.target_kind, "galaxy");
    assert.deepEqual(planetOf(s, w.planetId).traffic_actions, []);
    assert.deepEqual(moonOf(s).traffic_actions, []);
    assert.equal(planetOf(s, w.planetId).state.line, "ground stop");
    const shown = showSystem(w.g, w.systemId);
    assert.deepEqual(shown.system.traffic_actions, []);
    assert.deepEqual(shown.planets.find((p) => p.id === w.planetId).traffic_actions, []);
    // barren planets and unassigned moons gain nothing
    for (const p of shown.planets) {
      if (p.stage === undefined) assert.equal("traffic_actions" in p, false);
      for (const m of p.moons) if (m.task_id == null) { assert.equal("stopped" in m, false); assert.equal("traffic_actions" in m, false); }
    }
  } finally { w.cleanup(); }
});

test("status(systemId) keeps the galaxy's, the system's, its planets' and its moons' stops", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    const other = createSystem(w.g, { slug: "other", title: "Other", brief: "other", seed: 2 });
    const otherPlanet = assignPlanet(w.g, { systemId: other.systemId, streamId: "OTHER", mission: "other", territory: ["other/**"] }).planetId;
    stopTraffic(w.g, { target: "galaxy" }); stopTraffic(w.g, { target: "system", id: w.systemId });
    stopTraffic(w.g, { target: "planet", id: w.planetId }); stopTraffic(w.g, { target: "moon", id: "T1" });
    stopTraffic(w.g, { target: "planet", id: otherPlanet }); stopTraffic(w.g, { target: "system", id: other.systemId });
    assert.equal(status(w.g).stops.length, 6);
    assert.deepEqual(status(w.g, w.systemId).stops.map((x) => x.target_kind).sort(), ["galaxy", "moon", "planet", "system"]);
    assert.deepEqual(status(w.g, other.systemId).stops.map((x) => x.target_kind).sort(), ["galaxy", "planet", "system"]);
    assert.deepEqual(status(w.g, other.systemId).stops.filter((x) => x.target_kind !== "galaxy").map((x) => x.target_id).sort(), [other.systemId, otherPlanet].sort());
  } finally { w.cleanup(); }
});

test("planetState on a planet whose transfer is adrift still reads ground stop first; existing keys unchanged with no stop", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    const before = planetState(w.g, w.planetId);
    assert.deepEqual(Object.keys(before), ["planetId", "streamId", "moons", "holdsCargo", "cargoUnits", "cargoReady", "delivered", "waitingOn", "supplyDue", "reconciling", "adrift", "stopped", "line", "survey", "tasksFrom", "territory"]);
    assert.equal(before.stopped, null);
    stopTraffic(w.g, { target: "galaxy" });
    const during = planetState(w.g, w.planetId);
    assert.equal(during.line, "ground stop"); assert.equal(during.stopped.target_kind, "galaxy"); assert.deepEqual(planetActions(w.g, w.planetId), []);
    assert.deepEqual({ ...during, stopped: null, line: before.line }, before, "a stop changes only stopped and line");
  } finally { w.cleanup(); }
});
