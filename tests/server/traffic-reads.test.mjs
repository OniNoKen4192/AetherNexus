import test from "node:test";
import assert from "node:assert/strict";
import { worldWithMoon, idleShip } from "../fixtures/world.mjs";
import { append } from "../../dist/db/events.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { sendCustoms } from "../../dist/server/commands/customs.js";
import { dockCargo } from "../../dist/server/commands/dock.js";
import { createSystem, showSystem } from "../../dist/server/commands/system.js";
import { planetActions, planetState } from "../../dist/server/commands/planets.js";
import { availableActions, moonDetail, snapshot, status } from "../../dist/server/commands/query.js";
import { loadMoon, moonScope } from "../../dist/server/dispatch.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";

const ctx = { ownPid: process.pid, failures: [] };
const pin = (extra) => (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; extra?.(c); };
const snap = (w) => snapshot(w.g, ctx);
const assigned = (s) => s.systems.flatMap((system) => system.planets).filter((planet) => planet.stage !== undefined);
const moon = (s, taskId = "T1") => s.systems.flatMap((system) => system.planets).flatMap((planet) => planet.moons).find((entry) => entry.task_id === taskId);

test("a stopped planet's line is 'ground stop' and it offers no transfer or supply", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    await sendDelivery(w.g, { taskId: "T1" }); await sendCustoms(w.g, { taskId: "T1", reviewScript: "review-approve" }); dockCargo(w.g, { taskId: "T1" });
    assert.equal(planetState(w.g, w.planetId).cargoReady, true);
    stopTraffic(w.g, { target: "system", id: w.systemId });
    assert.equal(planetState(w.g, w.planetId).line, "ground stop"); assert.equal(planetState(w.g, w.planetId).stopped.target_kind, "system"); assert.deepEqual(planetActions(w.g, w.planetId), []);
    stopTraffic(w.g, { target: "planet", id: w.planetId });
    assert.equal(planetState(w.g, w.planetId).stopped.target_kind, "planet"); assert.deepEqual(planetActions(w.g, w.planetId), []);
  } finally { w.cleanup(); }
});

test("a stopped moon keeps reply, cancel_delivery, answer, park_stale and record_verdict but not send, inspect or dock", async () => {
  const movement = await worldWithMoon("happy", pin());
  try {
    stopTraffic(movement.g, { target: "moon", id: "T1" }); assert.deepEqual(availableActions(movement.g, "T1", ctx), ["cancel_delivery"]);
    resumeTraffic(movement.g, { target: "moon", id: "T1" }); await sendDelivery(movement.g, { taskId: "T1" });
    stopTraffic(movement.g, { target: "moon", id: "T1" }); assert.deepEqual(availableActions(movement.g, "T1", ctx), []);
    resumeTraffic(movement.g, { target: "moon", id: "T1" }); await sendCustoms(movement.g, { taskId: "T1", reviewScript: "review-approve" });
    stopTraffic(movement.g, { target: "moon", id: "T1" }); assert.deepEqual(availableActions(movement.g, "T1", ctx), []);
  } finally { movement.cleanup(); }

  const reply = await worldWithMoon("happy", pin());
  try {
    await sendDelivery(reply.g, { taskId: "T1" }); await sendCustoms(reply.g, { taskId: "T1", reviewScript: "review-reject" }); stopTraffic(reply.g, { target: "moon", id: "T1" });
    assert.deepEqual(availableActions(reply.g, "T1", ctx), ["reply", "cancel_delivery"]);
  } finally { reply.cleanup(); }

  const decision = await worldWithMoon("happy", pin());
  try {
    const loaded = loadMoon(decision.g, "T1"); append(decision.g.db, { kind: "decision.opened", ...moonScope(decision.g, loaded), payload: { kind: "main_tree_changed", target_kind: "moon", target_id: "T1", reasoning: "changed" } });
    stopTraffic(decision.g, { target: "moon", id: "T1" }); assert.deepEqual(availableActions(decision.g, "T1", ctx), ["answer", "cancel_delivery"]);
  } finally { decision.cleanup(); }

  const stale = await worldWithMoon("happy", pin());
  try {
    const loaded = loadMoon(stale.g, "T1"), scope = moonScope(stale.g, loaded), ship = idleShip(stale.g.db);
    append(stale.g.db, { kind: "moon.gated", ...scope, payload: { baseline_sha: "x" } });
    append(stale.g.db, { kind: "voyage.launched", ...scope, voyage_id: "stale", ship_id: ship.id, provider: "fake", payload: { role: "implement", round: 0, provider: "fake", ship_id: ship.id, worktree: "x", owner_pid: 2147483646 } });
    stopTraffic(stale.g, { target: "moon", id: "T1" }); assert.deepEqual(availableActions(stale.g, "T1", ctx), ["park_stale"]);
  } finally { stale.cleanup(); }

  const verdict = await worldWithMoon("happy", pin());
  try {
    await sendDelivery(verdict.g, { taskId: "T1" }); const loaded = loadMoon(verdict.g, "T1"), scope = moonScope(verdict.g, loaded), ship = idleShip(verdict.g.db, "fake", "customs"), voyageId = `${ship.id}/T1/review/1`;
    append(verdict.g.db, { kind: "voyage.launched", ...scope, voyage_id: voyageId, ship_id: ship.id, provider: "fake", payload: { role: "review", round: 1, provider: "fake", ship_id: ship.id, worktree: "w", owner_pid: 2147483646 } });
    append(verdict.g.db, { kind: "voyage.returned", ...scope, voyage_id: voyageId, ship_id: ship.id, payload: { role: "review", report: { verdict: "APPROVE", reasoning: "ok" } } });
    append(verdict.g.db, { kind: "ship.released", ...scope, voyage_id: voyageId, ship_id: ship.id, payload: { voyage_id: voyageId, outcome: "docked" } });
    stopTraffic(verdict.g, { target: "moon", id: "T1" }); assert.deepEqual(availableActions(verdict.g, "T1", ctx), ["record_verdict"]);
  } finally { verdict.cleanup(); }
});

test("snapshot lists standing stops and marks each system, planet and moon with the nearest one", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    stopTraffic(w.g, { target: "system", id: w.systemId }); stopTraffic(w.g, { target: "planet", id: w.planetId }); stopTraffic(w.g, { target: "moon", id: "T1" });
    const s = snap(w), p = assigned(s).find((entry) => entry.id === w.planetId), m = moon(s);
    assert.equal(s.stops.length, 3); assert.equal(s.systems.find((entry) => entry.id === w.systemId).stopped.target_kind, "system");
    assert.equal(p.state.stopped.target_kind, "planet"); assert.equal(m.stopped.target_kind, "moon");
  } finally { w.cleanup(); }
});

test("traffic_actions: stop on a free place, resume on the carrier, nothing below a stop from above", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    let s = snap(w), system = s.systems.find((entry) => entry.id === w.systemId), p = assigned(s).find((entry) => entry.id === w.planetId), m = moon(s);
    assert.deepEqual([s.traffic_actions, system.traffic_actions, p.traffic_actions, m.traffic_actions], [["stop_traffic"], ["stop_traffic"], ["stop_traffic"], ["stop_traffic"]]);
    stopTraffic(w.g, { target: "system", id: w.systemId }); s = snap(w); system = s.systems.find((entry) => entry.id === w.systemId); p = assigned(s).find((entry) => entry.id === w.planetId); m = moon(s);
    assert.deepEqual(system.traffic_actions, ["resume_traffic"]); assert.deepEqual(p.traffic_actions, []); assert.deepEqual(m.traffic_actions, []); assert.deepEqual(s.traffic_actions, ["stop_traffic"]);
    stopTraffic(w.g, { target: "galaxy" }); assert.deepEqual(snap(w).traffic_actions, ["resume_traffic"]);
  } finally { w.cleanup(); }
});

test("moonDetail carries stopped and traffic_actions", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    assert.equal(moonDetail(w.g, "T1", ctx).stopped, null); assert.deepEqual(moonDetail(w.g, "T1", ctx).traffic_actions, ["stop_traffic"]);
    stopTraffic(w.g, { target: "moon", id: "T1" }); const detail = moonDetail(w.g, "T1", ctx);
    assert.equal(detail.stopped.target_kind, "moon"); assert.deepEqual(detail.traffic_actions, ["resume_traffic"]);
  } finally { w.cleanup(); }
});

test("showSystem and status carry the stops", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    const other = createSystem(w.g, { slug: "other", title: "Other", brief: "other", seed: 2 });
    const otherPlanet = assignPlanet(w.g, { systemId: other.systemId, streamId: "OTHER", mission: "other", territory: ["other/**"] }).planetId;
    stopTraffic(w.g, { target: "system", id: w.systemId }); stopTraffic(w.g, { target: "planet", id: otherPlanet });
    const shown = showSystem(w.g, w.systemId), p = shown.planets.find((entry) => entry.id === w.planetId), m = p.moons.find((entry) => entry.task_id === "T1");
    assert.equal(shown.system.stopped.target_kind, "system"); assert.equal(p.state.stopped.target_kind, "system"); assert.equal(m.stopped.target_kind, "system");
    assert.equal(status(w.g).stops.length, 2); assert.deepEqual(status(w.g, w.systemId).stops.map((stop) => stop.target_id), [w.systemId]);
  } finally { w.cleanup(); }
});

test("a stopped moon shows no fuel wait", async () => {
  const w = await worldWithMoon("happy", pin((c) => { c.providers.fake.pool = { kind: "window", reserve_floor: 0.1 }; }));
  try {
    const until = new Date(Date.now() + 3_600_000).toISOString(); append(w.g.db, { kind: "fuel.reading", provider: "fake", payload: { window: "5h", used: 0.95, resets_at: until, source: "reported" } });
    assert.equal(moon(snap(w)).waiting_on_fuel.reason, "low"); stopTraffic(w.g, { target: "moon", id: "T1" });
    assert.equal(moon(snap(w)).waiting_on_fuel, null); assert.equal(moon(snap(w)).can_refuel, null); assert.equal(moonDetail(w.g, "T1", ctx).moon.waiting_on_fuel, null);
  } finally { w.cleanup(); }
});

test("after the lift every read is as before the stop", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    const before = snap(w); stopTraffic(w.g, { target: "system", id: w.systemId }); resumeTraffic(w.g, { target: "system", id: w.systemId }); const after = snap(w);
    after.cursor = before.cursor; assert.deepEqual(after, before); assert.deepEqual(moonDetail(w.g, "T1", ctx).stopped, null); assert.equal(showSystem(w.g, w.systemId).system.stopped, null); assert.deepEqual(status(w.g).stops, []);
  } finally { w.cleanup(); }
});

test("with no stop standing the new fields are empty", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    const s = snap(w); assert.deepEqual(s.stops, []); assert.deepEqual(s.traffic_actions, ["stop_traffic"]);
    for (const system of s.systems) { assert.equal(system.stopped, null); assert.deepEqual(system.traffic_actions, ["stop_traffic"]); }
    for (const planet of assigned(s)) { assert.equal(planet.state.stopped, null); assert.deepEqual(planet.traffic_actions, ["stop_traffic"]); for (const entry of planet.moons.filter((m) => m.task_id)) { assert.equal(entry.stopped, null); assert.deepEqual(entry.traffic_actions, ["stop_traffic"]); } }
  } finally { w.cleanup(); }
});
