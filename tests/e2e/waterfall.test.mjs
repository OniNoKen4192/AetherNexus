// The waterfall end to end, through the server's HTTP surface: what the owner does by hand at `manual`, and what the
// owner sees when the server runs it at `roundabout`. The scheduler's own rules are tested in
// tests/server/scheduler-transfers.test.mjs; these two tests are about the whole thing holding together.
// Fake provider only (tests/fixtures/waterfall.mjs pins the roles).
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { availableActions } from "../../dist/server/commands/query.js";
import { startStreams } from "../fixtures/waterfall.mjs";

const FAST = { server: { pollMs: 20, schedulerTickMs: 200 } };
const STREAMS = [
  { id: "A", moons: [{ id: "A1" }] },
  { id: "B", moons: [{ id: "B1" }] },
  { id: "C", dependsOn: ["A", "B"], moons: [{ id: "C1" }] },
];
const at = (level) => (c) => { c.automation.level = level; };
async function until(fn, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`); await delay(20); }
}
const events = (x) => x.w.g.db.all("events.all").map(rowToEvent);
const post = (x, name, body) => x.api(`/api/commands/${name}`, { method: "POST", body });
async function ok(x, name, body) {
  const response = await post(x, name, body);
  assert.ok(response.status === 200 || response.status === 202, `${name}: ${response.status} ${response.text}`);
  return response;
}
async function snapshot(x) { const response = await x.api("/api/snapshot"); assert.equal(response.status, 200); return response.json; }
/** The system's planets from a snapshot, by stream id. */
async function planets(x) {
  const system = (await snapshot(x)).systems.find((s) => s.id === x.w.systemId);
  return { hq: system.hq, byStream: Object.fromEntries(system.planets.filter((p) => typeof p.stream_id === "string").map((p) => [p.stream_id, p])) };
}
const moonStatus = (x, taskId) => x.w.g.db.get("moons.byTask", { task_id: taskId }).status;
/** Delivery, customs and dock for one task, each asked for over HTTP as the owner's buttons do. */
async function landByHand(x, taskId) {
  assert.equal((await ok(x, "delivery.send", { taskId })).status, 202);
  await until(() => moonStatus(x, taskId) === "audited");
  assert.equal((await ok(x, "customs.send", { taskId })).status, 202);
  await until(() => availableActions(x.w.g, taskId, { ownPid: process.pid }).includes("dock"));
  assert.equal((await ok(x, "cargo.dock", { taskId })).status, 200);
  assert.equal(moonStatus(x, taskId), "merged");
}
async function finish(x) {
  await x.srv.close();
  const before = dumpProjections(x.w.g.db); rebuild(x.w.g.db);
  assert.equal(dumpProjections(x.w.g.db), before, "rebuild byte-equal");
}

test("manual: the owner walks a three-stream waterfall by hand, and the server moves nothing by itself", async () => {
  const x = await startStreams(STREAMS, at("manual"), FAST);
  try {
    let p = await planets(x);
    assert.deepEqual([p.byStream.A.stage, p.byStream.B.stage, p.byStream.C.stage], [1, 1, 2]);
    assert.deepEqual(p.hq, { delivered: 0, streams: 3 });
    assert.equal(p.byStream.C.state.line, "waiting on stream A");
    assert.deepEqual(p.byStream.C.moons.find((m) => m.task_id === "C1").waiting_on_planets, ["A", "B"]);
    // the dependent planet's delivery is refused by hand too
    const early = await post(x, "delivery.send", { taskId: "C1" });
    assert.equal(early.status, 409); assert.match(early.text, /moon C1 is waiting on stream A, B/);

    await landByHand(x, "A1"); await landByHand(x, "B1");
    await delay(600);   // three scheduler ticks: at manual nothing is carried
    p = await planets(x);
    assert.deepEqual([p.byStream.A.actions, p.byStream.B.actions, p.byStream.C.actions], [["transfer"], ["transfer"], []]);
    assert.equal(p.byStream.A.state.line, "cargo ready for transfer");
    assert.deepEqual(p.hq, { delivered: 0, streams: 3 });

    for (const stream of ["A", "B"]) {
      const sent = await ok(x, "transfer.send", { planetId: x.w.planetOf(stream) });
      assert.equal(sent.status, 200); assert.equal(sent.json.result.outcome, "docked");
    }
    const again = await post(x, "transfer.send", { planetId: x.w.planetOf("A") });
    assert.equal(again.status, 409); assert.match(again.text, /holds no cargo/);

    p = await planets(x);
    assert.deepEqual(p.hq, { delivered: 2, streams: 3 });
    assert.equal(p.byStream.A.state.line, "delivered to Fleet HQ");
    assert.deepEqual(p.byStream.C.actions, ["supply"]);
    assert.equal(p.byStream.C.state.line, "waiting for supplies from Fleet HQ");
    const unsupplied = await post(x, "delivery.send", { taskId: "C1" });
    assert.equal(unsupplied.status, 409); assert.match(unsupplied.text, /moon C1 is waiting for supplies from Fleet HQ/);

    const supplied = await ok(x, "supplies.send", { planetId: x.w.planetOf("C") });
    assert.equal(supplied.json.result.outcome, "docked");
    p = await planets(x);
    assert.deepEqual(p.byStream.C.actions, []);
    assert.deepEqual(p.byStream.C.moons.find((m) => m.task_id === "C1").waiting_on_planets, []);

    await landByHand(x, "C1");
    assert.equal((await ok(x, "transfer.send", { planetId: x.w.planetOf("C") })).json.result.outcome, "docked");

    const end = await snapshot(x);
    const system = end.systems.find((s) => s.id === x.w.systemId);
    assert.deepEqual(system.hq, { delivered: 3, streams: 3 });
    for (const planet of system.planets.filter((q) => q.state)) assert.equal(planet.state.line, "delivered to Fleet HQ", planet.stream_id);
    assert.deepEqual(end.decisions, []); assert.deepEqual(end.failures, []);
    const carried = end.voyages.filter((v) => v.role === "carry");
    assert.deepEqual(carried.map((v) => v.direction).sort(), ["hq", "hq", "hq", "planet"]);
    assert.ok(carried.every((v) => v.status === "docked" && v.ship?.faction === "hq"));
    assert.ok(end.fleet.some((s) => s.fleet === "hq" && s.job === "transfer"));
    assert.equal(end.pools.some((pool) => pool.provider === "hq"), false);
    assert.deepEqual(events(x).filter((e) => e.kind === "scheduler.acted"), [], "at manual the scheduler did nothing");
    // everything C's moon built on is at Fleet HQ
    const hq = x.w.g.db.get("systems.byId", { id: x.w.systemId }).integration_branch;
    const files = x.w.git("ls-tree", "-r", "--name-only", hq).split(/\r?\n/);
    for (const file of ["src/A/A1.js", "src/B/B1.js", "src/C/C1.js"]) assert.ok(files.includes(file), file);
    await finish(x);
  } finally { await x.close(); }
});

test("roundabout: the owner assigns the work, switches the rung, and reads the finished waterfall off the snapshot", async () => {
  const x = await startStreams(STREAMS, at("manual"), FAST);
  try {
    await ok(x, "config.automation", { level: "roundabout" });   // the only command
    const end = await until(async () => {
      const s = await snapshot(x);
      return s.systems.find((sys) => sys.id === x.w.systemId).hq.delivered === 3 ? s : null;
    });
    const system = end.systems.find((s) => s.id === x.w.systemId);
    assert.deepEqual(system.hq, { delivered: 3, streams: 3 });
    const staged = system.planets.filter((p) => p.state);
    assert.deepEqual(staged.map((p) => [p.stream_id, p.stage, p.state.line, p.actions]),
      [["A", 1, "delivered to Fleet HQ", []], ["B", 1, "delivered to Fleet HQ", []], ["C", 2, "delivered to Fleet HQ", []]]);
    for (const planet of staged) for (const moon of planet.moons.filter((m) => m.task_id)) assert.equal(moon.status, "merged", moon.task_id);
    assert.deepEqual(end.decisions, []); assert.deepEqual(end.failures, []);
    const log = events(x);
    assert.equal(log.some((e) => e.kind === "decision.opened"), false, "nobody was asked anything");
    const acted = log.filter((e) => e.kind === "scheduler.acted").map((e) => e.payload.action);
    assert.deepEqual(acted.filter((a) => a === "transfer" || a === "supply").sort(), ["supply", "transfer", "transfer", "transfer"]);
    // the order that makes it a waterfall: C is supplied after A and B arrive, and C's delivery flies after its supplies
    const idOf = (kind, planetId) => log.find((e) => e.kind === kind && e.planet_id === planetId)?.id;
    const supplied = idOf("planet.supplied", x.w.planetOf("C"));
    assert.ok(supplied > idOf("planet.delivered", x.w.planetOf("A")) && supplied > idOf("planet.delivered", x.w.planetOf("B")));
    const c1 = log.find((e) => e.kind === "voyage.launched" && e.task_id === "C1" && e.payload.role === "implement");
    assert.ok(c1.id > supplied, "C's delivery was sent after its supplies arrived");
    await finish(x);
  } finally { await x.close(); }
});
