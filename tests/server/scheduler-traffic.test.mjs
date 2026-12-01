import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { append, appendAll, rowToEvent } from "../../dist/db/events.js";
import { assignMoon, assignPlanet } from "../../dist/server/commands/assign.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { sendTransfer } from "../../dist/server/commands/transfer.js";
import { loadMoon, moonScope } from "../../dist/server/dispatch.js";
import { generateCargoLore, startCargoLore } from "../../dist/server/cargo-lore.js";
import { plan, planWithHolds } from "../../dist/server/scheduler/plan.js";
import { createScheduler } from "../../dist/server/scheduler/loop.js";
import { createVoyageRunner } from "../../dist/server/http/runner.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";
import { recordReading } from "../../dist/server/limiter/pool.js";
import { setAutomationLevel } from "../../dist/server/commands/config.js";
import { fuelPatch, idleShip, worldWithMoon } from "../fixtures/world.mjs";
import { landMoon, worldWithStreams } from "../fixtures/waterfall.mjs";
import { read, writeSpec } from "../helpers.mjs";

const ctx = { ownPid: process.pid, rung: "roundabout" };
const pin = (extra) => (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; extra?.(c); };
const manifest = (id) => JSON.stringify({ cargo: [{ stream_id: id, label: `Cargo ${id}`, description: "Test cargo." }] });
const events = (g) => g.db.all("events.since", { id: 0 }).map(rowToEvent);
async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error("timed out"); await delay(10); }
}

test("plan offers nothing for a stopped system and still plans the other system", async () => {
  const w = await worldWithMoon("happy", pin());
  try {
    const { systemId } = createSystem(w.g, { slug: "other", title: "Other", brief: "Other", seed: 2 });
    const { planetId } = assignPlanet(w.g, { systemId, streamId: "P2", mission: "m", territory: ["other/**"] });
    const spec = writeSpec(w.dir, "T2", read("tests/fixtures/specs/good-basic.md"));
    w.git("add", "-A"); w.git("commit", "-qm", "other spec"); assignMoon(w.g, { planetId, specPath: spec });
    stopTraffic(w.g, { target: "system", id: w.systemId });
    assert.deepEqual(plan(w.g, ctx).filter((a) => a.taskId === "T1"), []);
    assert.equal(plan(w.g, ctx).some((a) => a.taskId === "T2"), true);
  } finally { w.cleanup(); }
});

test("a stopped moon gives no hold when its pool is low", async () => {
  const w = await worldWithMoon("happy", fuelPatch({}, pin()));
  try {
    recordReading(w.g, {}, "fake", { window: "five-hour", used: 0.95 });
    stopTraffic(w.g, { target: "moon", id: "T1" });
    assert.equal(planWithHolds(w.g, ctx).holds.some((h) => h.taskId === "T1"), false);
    resumeTraffic(w.g, { target: "moon", id: "T1" });
    assert.equal(planWithHolds(w.g, ctx).holds.some((h) => h.taskId === "T1"), true);
  } finally { w.cleanup(); }
});

test("a stale voyage and an unrecorded verdict under a stop are not planned, and are planned after the lift", async () => {
  const stale = await worldWithMoon("happy", pin());
  try {
    const moon = loadMoon(stale.g, "T1"), scope = moonScope(stale.g, moon), ship = idleShip(stale.g.db);
    append(stale.g.db, { kind: "moon.gated", ...scope, payload: { baseline_sha: "x" } });
    append(stale.g.db, { kind: "voyage.launched", ...scope, voyage_id: "stale", ship_id: ship.id, provider: "fake", payload: { role: "implement", round: 0, provider: "fake", ship_id: ship.id, worktree: "x", owner_pid: 2147483646 } });
    stopTraffic(stale.g, { target: "moon", id: "T1" });
    assert.equal(plan(stale.g, { ...ctx, tracks: () => false }).some((a) => a.action === "park_stale"), false);
    resumeTraffic(stale.g, { target: "moon", id: "T1" });
    assert.equal(plan(stale.g, { ...ctx, tracks: () => false }).some((a) => a.action === "park_stale"), true);
  } finally { stale.cleanup(); }

  const verdict = await worldWithMoon("happy", pin());
  try {
    await sendDelivery(verdict.g, { taskId: "T1" });
    const moon = loadMoon(verdict.g, "T1"), scope = moonScope(verdict.g, moon), ship = idleShip(verdict.g.db, "fake", "customs"), voyageId = `${ship.id}/T1/review/1`;
    append(verdict.g.db, { kind: "voyage.launched", ...scope, voyage_id: voyageId, ship_id: ship.id, provider: "fake", payload: { role: "review", round: 1, provider: "fake", ship_id: ship.id, worktree: "w", owner_pid: 2147483646 } });
    append(verdict.g.db, { kind: "voyage.returned", ...scope, voyage_id: voyageId, ship_id: ship.id, payload: { role: "review", report: { verdict: "APPROVE", reasoning: "ok" } } });
    append(verdict.g.db, { kind: "ship.released", ...scope, voyage_id: voyageId, ship_id: ship.id, payload: { voyage_id: voyageId, outcome: "docked" } });
    stopTraffic(verdict.g, { target: "moon", id: "T1" }); assert.equal(plan(verdict.g, ctx).some((a) => a.action === "record_verdict"), false);
    resumeTraffic(verdict.g, { target: "moon", id: "T1" }); assert.equal(plan(verdict.g, ctx).some((a) => a.action === "record_verdict"), true);
  } finally { verdict.cleanup(); }
});

test("a stopped planet's ready transfer is not planned", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(w, "A1");
    assert.equal(plan(w.g, ctx).some((a) => a.planetId === w.planetOf("A") && a.action === "transfer"), true);
    stopTraffic(w.g, { target: "planet", id: w.planetOf("A") });
    assert.equal(plan(w.g, ctx).some((a) => a.planetId === w.planetOf("A")), false);
    resumeTraffic(w.g, { target: "planet", id: w.planetOf("A") });
    assert.equal(plan(w.g, ctx).some((a) => a.planetId === w.planetOf("A") && a.action === "transfer"), true);
  } finally { w.cleanup(); }
});

test("an open carry voyage left by a dead owner is not planned under a stop, and is planned after the lift", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(w, "A1");
    const done = sendTransfer(w.g, { planetId: w.planetOf("A") });
    const old = w.g.db.get("voyages.byId", { id: done.voyageId });
    appendAll(w.g.db, () => [{
      kind: "voyage.launched", system_id: w.systemId, planet_id: w.planetOf("A"), voyage_id: `${old.ship_id}/A/carry/99`, ship_id: old.ship_id, provider: "hq",
      payload: { role: "carry", round: 99, provider: "hq", ship_id: old.ship_id, to: "hq", owner_pid: 2147483646 },
    }]);
    const mine = () => plan(w.g, ctx).filter((a) => a.planetId === w.planetOf("A"));
    assert.deepEqual(mine(), [{ action: "transfer", taskId: "", first: false, planetId: w.planetOf("A") }]);
    stopTraffic(w.g, { target: "planet", id: w.planetOf("A") });
    assert.deepEqual(mine(), []);
    resumeTraffic(w.g, { target: "planet", id: w.planetOf("A") });
    assert.deepEqual(mine(), [{ action: "transfer", taskId: "", first: false, planetId: w.planetOf("A") }]);
  } finally { w.cleanup(); }
});

test("at roundabout the loop sends the pickup after the lift", async () => {
  const w = await worldWithMoon("wall", fuelPatch({}, pin()));
  const runner = createVoyageRunner({ onFailure() {} });
  let scheduler;
  try {
    assert.equal((await sendDelivery(w.g, { taskId: "T1", provider: "fake" })).moonStatus, "awaiting_pickup");
    w.g.now = () => Date.now() + 10 * 60_000;
    stopTraffic(w.g, { target: "moon", id: "T1" });
    setAutomationLevel(w.g, { level: "roundabout" });
    const before = events(w.g).length;
    scheduler = createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 });
    scheduler.wake();
    await scheduler.settled();
    assert.equal(w.g.db.get("moons.byTask", { task_id: "T1" }).status, "awaiting_pickup");
    assert.equal(events(w.g).length, before);
    resumeTraffic(w.g, { target: "moon", id: "T1" });
    scheduler.wake();
    await scheduler.settled();
    assert.notEqual(w.g.db.get("moons.byTask", { task_id: "T1" }).status, "awaiting_pickup");
    assert.equal(events(w.g).some((e) => e.kind === "scheduler.acted" && e.task_id === "T1" && e.payload.action === "send"), true);
  } finally { await scheduler?.stop(); await runner.abortAll(); w.cleanup(); }
});

test("cargo lore is not requested for a stopped system", async () => {
  const w = await worldWithMoon("happy", pin((c) => { c.providers.fake.pool = { kind: "free" }; }));
  try {
    let calls = 0; const complete = async () => { calls++; return manifest("P1"); };
    const options = { provider: "fake", model: "fast", signal: new AbortController().signal };
    stopTraffic(w.g, { target: "system", id: w.systemId }); assert.equal(await generateCargoLore(w.g, w.systemId, complete, options), "held"); assert.equal(calls, 0);
    resumeTraffic(w.g, { target: "system", id: w.systemId }); stopTraffic(w.g, { target: "planet", id: w.planetId }); await generateCargoLore(w.g, w.systemId, complete, options); assert.equal(calls, 1);
    resumeTraffic(w.g, { target: "planet", id: w.planetId });
  } finally { w.cleanup(); }

  const galaxy = await worldWithMoon("happy", pin((c) => { c.providers.fake.pool = { kind: "free" }; }));
  try {
    let calls = 0; const complete = async () => { calls++; return manifest("P1"); };
    const options = { provider: "fake", model: "fast", signal: new AbortController().signal };
    stopTraffic(galaxy.g, { target: "galaxy" });
    assert.equal(await generateCargoLore(galaxy.g, galaxy.systemId, complete, options), "held");
    assert.equal(calls, 0);
    resumeTraffic(galaxy.g, { target: "galaxy" });
    assert.equal(await generateCargoLore(galaxy.g, galaxy.systemId, complete, options), undefined);
    assert.equal(calls, 1);
    assert.equal(events(galaxy.g).some((e) => e.kind === "cargo.lore_recorded"), true);
  } finally { galaxy.cleanup(); }
});

test("cargo lore asks again after the lift with no other event", async () => {
  const w = await worldWithMoon("happy", pin((c) => {
    c.providers.lore = { adapter: "fake", pool: { kind: "free" } };
    c.cargo_lore = { provider: "lore", model: "test-fast" };
  }));
  let calls = 0;
  w.g.adapters.lore.completeText = async () => { calls++; return manifest("P1"); };
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const lore = startCargoLore(w.g);
  try {
    assert.ok(lore);
    await delay(900);
    assert.equal(calls, 0, "under the stop");
    resumeTraffic(w.g, { target: "system", id: w.systemId });
    await delay(900);
    assert.equal(calls, 0, "the lift alone does nothing until the event is fed");
    lore.onEvents(w.g.db.all("events.since", { id: 0 }).filter((row) => row.kind === "traffic.resumed"));
    await until(() => calls === 1, 5000);
    await until(() => events(w.g).some((e) => e.kind === "cargo.lore_recorded"), 5000);
  } finally { lore?.stop(); w.cleanup(); }
});

test("a stop issued while the model is answering records no cargo lore", async () => {
  const w = await worldWithMoon("happy", pin((c) => { c.providers.fake.pool = { kind: "free" }; }));
  try {
    let calls = 0; let stopNow = true;
    const complete = async () => {
      calls++;
      if (stopNow) stopTraffic(w.g, { target: "system", id: w.systemId });
      return manifest("P1");
    };
    const options = { provider: "fake", model: "fast", signal: new AbortController().signal };
    assert.equal(await generateCargoLore(w.g, w.systemId, complete, options), "held");
    assert.equal(calls, 1);
    assert.equal(events(w.g).some((e) => e.kind === "cargo.lore_recorded"), false);
    stopNow = false;
    resumeTraffic(w.g, { target: "system", id: w.systemId });
    assert.equal(await generateCargoLore(w.g, w.systemId, complete, options), undefined);
    assert.equal(calls, 2);
    assert.equal(events(w.g).filter((e) => e.kind === "cargo.lore_recorded").length, 1);
  } finally { w.cleanup(); }
});

test("a ship whose process died is recalled under a stop and gives its flight slot back", async () => {
  const { rebuild, dumpProjections } = await import("../../dist/db/rebuild.js");
  const { recallStaleMoon } = await import("../../dist/server/commands/park.js");
  const w = await worldWithMoon("happy", pin((c) => { c.automation.level = "verdicts"; }));
  const runner = createVoyageRunner({ onFailure() {} });
  let scheduler;
  try {
    const moon = loadMoon(w.g, "T1"), scope = moonScope(w.g, moon), ship = idleShip(w.g.db);
    append(w.g.db, { kind: "moon.gated", ...scope, payload: { baseline_sha: "x" } });
    append(w.g.db, { kind: "voyage.launched", ...scope, voyage_id: "stale", ship_id: ship.id, provider: "fake", payload: { role: "implement", round: 0, provider: "fake", ship_id: ship.id, worktree: "x", owner_pid: 2147483646 } });
    // No stop: a dead ship is parked for a person, never recalled.
    assert.throws(() => recallStaleMoon(w.g, { taskId: "T1" }), /no ground stop covers/);
    stopTraffic(w.g, { target: "system", id: w.systemId });
    assert.equal(w.g.db.all("voyages.inFlight").length, 1, "the dead ship holds a flight slot");
    assert.deepEqual(plan(w.g, { ownPid: process.pid, rung: "verdicts", tracks: () => false }), [{ action: "recall_stale", taskId: "T1", first: false }]);

    scheduler = createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 });
    scheduler.wake();
    await until(() => w.g.db.get("voyages.byId", { id: "stale" }).status === "recalled");
    await scheduler.settled();
    assert.equal(w.g.db.all("voyages.inFlight").length, 0, "the slot is free again");
    assert.equal(w.g.db.get("ships.byId", { id: ship.id }).status, "idle");
    assert.equal(w.g.db.get("moons.byTask", { task_id: "T1" }).status, "awaiting_pickup");
    assert.equal(w.g.db.all("decisions.pending").length, 0, "no park and no question");
    const all = events(w.g), recalled = all.findIndex((e) => e.kind === "voyage.recalled");
    assert.deepEqual(all.slice(recalled, recalled + 3).map((e) => e.kind), ["voyage.recalled", "ship.released", "moon.awaiting_pickup"]);
    assert.equal(all.some((e) => e.kind === "moon.adrift"), false);
    assert.deepEqual(plan(w.g, { ownPid: process.pid, rung: "verdicts", tracks: () => false }), [], "nothing more is planned under the stop");
    const before = dumpProjections(w.g.db); rebuild(w.g.db);
    assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  } finally { await scheduler?.stop(); await runner.abortAll(); w.cleanup(); }
});
