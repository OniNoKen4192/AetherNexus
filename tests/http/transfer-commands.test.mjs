import { test } from "node:test";
import assert from "node:assert/strict";
import { worldWithStreams, landMoon } from "../fixtures/waterfall.mjs";
import { runCommand, errorResponse, BadRequest } from "../../dist/server/http/commands.js";
import { snapshot } from "../../dist/server/commands/query.js";
import { showSystem } from "../../dist/server/commands/system.js";
import { waterfallLines } from "../../dist/cli/format.js";

const ctx = { ownPid: process.pid, failures: [] };
const streams = [
  { id: "A", moons: [{ id: "A1" }] },
  { id: "B", moons: [{ id: "B1" }] },
  { id: "C", dependsOn: ["A", "B"], moons: [{ id: "C1" }] },
];

test("1-2: transfer and supplies are synchronous HTTP commands with strict bodies and refusals", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }, { id: "C", dependsOn: ["A"] }]);
  try {
    await landMoon(w, "A1");
    const transfer = await runCommand(w.g, {}, "transfer.send", { planetId: w.planetOf("A") });
    assert.equal(transfer.status, 200);
    assert.equal(transfer.body.result.outcome, "docked");
    assert.equal(typeof transfer.body.result.voyageId, "string");
    assert.equal(typeof transfer.body.result.mergeSha, "string");
    const supplies = await runCommand(w.g, {}, "supplies.send", { planetId: w.planetOf("C") });
    assert.equal(supplies.status, 200);
    assert.equal(supplies.body.result.outcome, "docked");

    await assert.rejects(() => runCommand(w.g, {}, "transfer.send", { planetId: w.planetOf("A"), extra: true }), BadRequest);
    await assert.rejects(() => runCommand(w.g, {}, "transfer.send", {}), BadRequest);
    let refusal;
    try { await runCommand(w.g, {}, "transfer.send", { planetId: w.planetOf("C") }); } catch (error) { refusal = error; }
    assert.ok(refusal);
    const mapped = errorResponse(refusal);
    assert.equal(mapped.status, 409);
    const planetC = showSystem(w.g, w.systemId).planets.find((planet) => planet.id === w.planetOf("C"));
    assert.equal(mapped.body.error, `planet ${planetC.name} holds no cargo`);
  } finally { w.cleanup(); }
});

test("3, 5-6: snapshot and show carry the waterfall, HQ counts, actions and carry voyages", async () => {
  const w = await worldWithStreams(streams);
  try {
    await landMoon(w, "A1");
    const transferred = await runCommand(w.g, {}, "transfer.send", { planetId: w.planetOf("A") });
    const beforeB = snapshot(w.g, ctx);
    const system = beforeB.systems.find((entry) => entry.id === w.systemId);
    const byStream = Object.fromEntries(system.planets.filter((planet) => planet.stream_id).map((planet) => [planet.stream_id, planet]));
    assert.deepEqual([byStream.A.stage, byStream.B.stage, byStream.C.stage], [1, 1, 2]);
    assert.deepEqual([byStream.A.blocked, byStream.B.blocked, byStream.C.blocked], [null, null, null]);
    assert.equal(byStream.A.state.line, "delivered to Fleet HQ");
    assert.deepEqual(byStream.A.actions, []);
    assert.deepEqual(byStream.C.state.waitingOn.map((wait) => wait.stream), ["B"]);
    assert.deepEqual(system.hq, { delivered: 1, streams: 3 });

    await landMoon(w, "B1");
    const snap = snapshot(w.g, ctx);
    const snapSystem = snap.systems.find((entry) => entry.id === w.systemId);
    const snapPlanets = Object.fromEntries(snapSystem.planets.filter((planet) => planet.stream_id).map((planet) => [planet.stream_id, planet]));
    assert.deepEqual(snapPlanets.B.actions, ["transfer"]);
    assert.equal(snapPlanets.B.state.cargoReady, true);
    const carry = snap.voyages.find((voyage) => voyage.id === transferred.body.result.voyageId);
    assert.equal(carry.direction, "hq");
    assert.equal(carry.status, "docked");
    assert.equal(carry.owner, null);
    assert.ok(carry.cargo && typeof carry.cargo.label === "string");
    assert.equal(Object.hasOwn(carry, "cargo_lore"), false);
    assert.ok(snapSystem.planets.every((planet) => !Object.hasOwn(planet, "cargo_lore")));
    assert.equal(carry.ship.faction, "hq");
    assert.ok(snap.voyages.filter((voyage) => voyage.role !== "carry").every((voyage) => voyage.direction === null));
    assert.ok(snap.fleet.some((ship) => ship.fleet === "hq"));
    assert.ok(!snap.pools.some((pool) => pool.provider === "hq"));

    const shown = showSystem(w.g, w.systemId);
    assert.deepEqual(shown.hq, snapSystem.hq);
    for (const planet of shown.planets.filter((entry) => entry.stage !== undefined)) {
      const expected = snapSystem.planets.find((entry) => entry.id === planet.id);
      assert.deepEqual({ stage: planet.stage, blocked: planet.blocked, state: planet.state, actions: planet.actions },
        { stage: expected.stage, blocked: expected.blocked, state: expected.state, actions: expected.actions });
    }
    assert.deepEqual(waterfallLines(shown), [
      `Stage 1  ${snapPlanets.A.name}  A  delivered to Fleet HQ`,
      `Stage 1  ${snapPlanets.B.name}  B  cargo ready for transfer`,
      `Stage 2  ${snapPlanets.C.name}  C  waiting on stream B`,
      "Fleet HQ: 1 of 3 streams delivered",
    ]);
  } finally { w.cleanup(); }
});

test("4, 6: barren planets omit waterfall keys and unknown dependencies are blocked", async () => {
  const w = await worldWithStreams([{ id: "X", dependsOn: ["missing"] }]);
  try {
    const snap = snapshot(w.g, ctx);
    const system = snap.systems.find((entry) => entry.id === w.systemId);
    const barren = system.planets.find((planet) => planet.body_status === "barren");
    for (const key of ["stage", "blocked", "state", "actions"]) assert.equal(Object.hasOwn(barren, key), false);
    const assigned = system.planets.find((planet) => planet.stream_id === "X");
    assert.equal(assigned.stage, null);
    assert.equal(assigned.blocked, "unknown stream 'missing'");
    assert.deepEqual(system.hq, { delivered: 0, streams: 1 });
    assert.deepEqual(waterfallLines(showSystem(w.g, w.systemId)), [
      `Blocked  ${assigned.name}  X  unknown stream 'missing'`,
      "Fleet HQ: 0 of 1 streams delivered",
    ]);
  } finally { w.cleanup(); }
});
