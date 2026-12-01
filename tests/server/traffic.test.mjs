import test from "node:test";
import assert from "node:assert/strict";
import { worldWithMoon, idleShip } from "../fixtures/world.mjs";
import { read, writeSpec } from "../helpers.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { openGalaxy } from "../../dist/server/galaxy.js";
import { Refusal } from "../../dist/server/errors.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { assignMoon, assignPlanet } from "../../dist/server/commands/assign.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { sendCustoms } from "../../dist/server/commands/customs.js";
import { cancelDelivery } from "../../dist/server/commands/park.js";
import { loadMoon, moonScope } from "../../dist/server/dispatch.js";
import {
  liftMoonStop, refuseIfStopped, resumeTraffic, standingStops, stopCovering, stopMessage, stopTraffic, trafficActions,
} from "../../dist/server/commands/traffic.js";

const pin = (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; };

function finish(w) {
  const before = dumpProjections(w.g.db);
  rebuild(w.g.db);
  assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}

function addSystemMoon(w, taskId = "T2") {
  const { systemId } = createSystem(w.g, { slug: `other-${taskId.toLowerCase()}`, title: "Other", brief: "other", seed: 2 });
  const { planetId } = assignPlanet(w.g, { systemId, streamId: "P2", mission: "other", territory: ["other/**"] });
  const spec = writeSpec(w.dir, taskId, read("tests/fixtures/specs/good-basic.md"));
  w.git("add", "-A"); w.git("commit", "-qm", `spec ${taskId}`);
  const { moonId } = assignMoon(w.g, { planetId, specPath: spec });
  return { systemId, planetId, moonId, taskId };
}

test("a stop on a system covers its planets and moons and nothing else", async () => {
  const w = await worldWithMoon("happy", pin);
  const other = addSystemMoon(w);
  const issued = stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.deepEqual(stopCovering(w.g, { planetId: w.planetId }), issued.stop);
  assert.deepEqual(stopCovering(w.g, { moonId: w.moonId }), issued.stop);
  assert.equal(stopCovering(w.g, { moonId: other.moonId }), null);
  finish(w);
});

test("the nearest stop wins", async () => {
  const w = await worldWithMoon("happy", pin);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  stopTraffic(w.g, { target: "moon", id: "T1" });
  assert.equal(stopCovering(w.g, { moonId: w.moonId }).target_kind, "moon");
  resumeTraffic(w.g, { target: "moon", id: "T1" });
  assert.equal(stopCovering(w.g, { moonId: w.moonId }).target_kind, "system");
  finish(w);
});

test("a galaxy stop covers everything", async () => {
  const w = await worldWithMoon("happy", pin);
  const issued = stopTraffic(w.g, { target: "galaxy" });
  assert.deepEqual(stopCovering(w.g, { systemId: w.systemId }), issued.stop);
  assert.deepEqual(stopCovering(w.g, { planetId: w.planetId }), issued.stop);
  assert.deepEqual(stopCovering(w.g, { moonId: w.moonId }), issued.stop);
  finish(w);
});

test("a second stop on the same target is refused, and two callers cannot both succeed", async () => {
  const w = await worldWithMoon("happy", pin);
  const other = openGalaxy(w.dir);
  try {
    const outcomes = [w.g, other].map((g) => {
      try { return stopTraffic(g, { target: "galaxy" }); } catch (error) { return error; }
    });
    assert.equal(outcomes.filter((outcome) => !(outcome instanceof Error)).length, 1);
    assert.equal(outcomes.filter((outcome) => outcome instanceof Refusal).length, 1);
    assert.equal(standingStops(w.g).length, 1);
  } finally { other.close(); }
  finish(w);
});

test("lifting a stop that is not there is refused", async () => {
  const w = await worldWithMoon("happy", pin);
  assert.throws(() => resumeTraffic(w.g, { target: "system", id: w.systemId }), Refusal);
  finish(w);
});

test("an unknown id, a barren planet and an unknown task are refused and append nothing", async () => {
  const w = await worldWithMoon("happy", pin);
  const barren = w.g.db.all("planets.bySystem", { system_id: w.systemId }).find((planet) => planet.stream_id === null);
  const before = w.g.db.get("events.maxId").id;
  assert.throws(() => stopTraffic(w.g, { target: "system", id: "missing" }), Refusal);
  assert.throws(() => stopTraffic(w.g, { target: "planet", id: "missing/planet" }), Refusal);
  assert.throws(() => stopTraffic(w.g, { target: "planet", id: barren.id }), Refusal);
  assert.throws(() => stopTraffic(w.g, { target: "moon", id: "missing-task" }), Refusal);
  assert.throws(() => stopTraffic(w.g, { target: "system" }), Refusal);
  assert.equal(w.g.db.get("events.maxId").id, before);
  finish(w);
});

test("the note is folded, trimmed and cut at 500 characters", async () => {
  const w = await worldWithMoon("happy", pin);
  assert.equal(stopTraffic(w.g, { target: "system", id: w.systemId, note: "  a\n\nb  " }).stop.note, "a b");
  resumeTraffic(w.g, { target: "system", id: w.systemId });
  assert.equal(stopTraffic(w.g, { target: "system", id: w.systemId, note: "x".repeat(600) }).stop.note.length, 500);
  resumeTraffic(w.g, { target: "system", id: w.systemId });
  assert.equal(stopTraffic(w.g, { target: "system", id: w.systemId }).stop.note, "");
  finish(w);
});

test("the message has no dangling colon without a note", async () => {
  const w = await worldWithMoon("happy", pin);
  let stop = stopTraffic(w.g, { target: "system", id: w.systemId }).stop;
  assert.equal(stopMessage(w.g, stop), `ground stop on system '${w.systemId}' since ${stop.since}`);
  resumeTraffic(w.g, { target: "system", id: w.systemId });
  stop = stopTraffic(w.g, { target: "system", id: w.systemId, note: "x" }).stop;
  assert.ok(stopMessage(w.g, stop).endsWith(": x"));
  const moon = stopTraffic(w.g, { target: "moon", id: "T1" }).stop;
  assert.match(stopMessage(w.g, moon), /^ground stop on moon T1 since /);
  const galaxy = stopTraffic(w.g, { target: "galaxy" }).stop;
  assert.match(stopMessage(w.g, galaxy), /^ground stop on all traffic since /);
  finish(w);
});

test("refuseIfStopped throws with the stop in its details", async () => {
  const w = await worldWithMoon("happy", pin);
  refuseIfStopped(w.g, { systemId: "elsewhere" });
  stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.throws(() => refuseIfStopped(w.g, { moonId: w.moonId }), (error) => {
    assert.ok(error instanceof Refusal); assert.equal(error.details.stop.target_kind, "system"); return true;
  });
  finish(w);
});

test("trafficActions: stop when free, resume on the carrier, nothing under a stop from above", async () => {
  const w = await worldWithMoon("happy", pin);
  assert.deepEqual(trafficActions(w.g, "system", w.systemId), ["stop_traffic"]);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.deepEqual(trafficActions(w.g, "system", w.systemId), ["resume_traffic"]);
  assert.deepEqual(trafficActions(w.g, "planet", w.planetId), []);
  assert.deepEqual(trafficActions(w.g, "moon", w.moonId), []);
  finish(w);
});

test("inFlight counts only the ships the stop covers", async () => {
  const w = await worldWithMoon("happy", pin);
  const other = addSystemMoon(w);
  for (const [index, taskId] of ["T1", other.taskId].entries()) {
    const moon = loadMoon(w.g, taskId); const ship = idleShip(w.g.db);
    append(w.g.db, { kind: "moon.gated", ...moonScope(w.g, moon), payload: { base_sha: w.g.git.headSha(), state_path: "test", round: 1 } });
    append(w.g.db, { kind: "voyage.launched", ...moonScope(w.g, moon), voyage_id: `flight-${index}`, ship_id: ship.id, provider: "fake",
      payload: { role: "implement", round: 1, provider: "fake", ship_id: ship.id } });
  }
  assert.equal(stopTraffic(w.g, { target: "system", id: w.systemId }).inFlight, 1);
  assert.equal(w.g.db.get("voyages.byId", { id: "flight-0" }).status, "launched");
  finish(w);
});

test("cancelling a delivery lifts that moon's own stop and leaves a planet stop standing", async () => {
  const w = await worldWithMoon("happy", pin);
  await sendDelivery(w.g, { taskId: "T1" });
  await sendCustoms(w.g, { taskId: "T1", reviewScript: "review-reject" });
  stopTraffic(w.g, { target: "planet", id: w.planetId });
  stopTraffic(w.g, { target: "moon", id: "T1" });
  cancelDelivery(w.g, { taskId: "T1" });
  assert.equal(standingStops(w.g).some((stop) => stop.target_kind === "moon"), false);
  assert.equal(standingStops(w.g).some((stop) => stop.target_kind === "planet" && stop.target_id === w.planetId), true);
  const events = w.g.db.all("events.all").map(rowToEvent); const cleared = events.findLast((event) => event.kind === "moon.cleared");
  const resumed = events.findLast((event) => event.kind === "traffic.resumed");
  assert.equal(resumed.id, cleared.id + 1); assert.equal(resumed.payload.because, "delivery_cancelled");
  finish(w);

  const without = await worldWithMoon("happy", pin);
  await sendDelivery(without.g, { taskId: "T1" });
  await sendCustoms(without.g, { taskId: "T1", reviewScript: "review-reject" });
  cancelDelivery(without.g, { taskId: "T1" });
  assert.equal(without.g.db.all("events.all").map(rowToEvent).some((event) => event.kind === "traffic.resumed"), false);
  assert.deepEqual(liftMoonStop(without.g, without.moonId, "delivery_cancelled"), []);
  finish(without);
});

test("a moon stop written after its delivery was cancelled can still be lifted", async () => {
  // The race: another process cancels the delivery between `traffic stop` finding the moon and writing the stop.
  for (const liftBy of ["task", "moon"]) {
    const w = await worldWithMoon("happy", pin);
    await sendDelivery(w.g, { taskId: "T1" });
    await sendCustoms(w.g, { taskId: "T1", reviewScript: "review-reject" });
    cancelDelivery(w.g, { taskId: "T1" });
    assert.equal(w.g.db.get("moons.byTask", { task_id: "T1" }), undefined, "the moon no longer answers to its task id");
    append(w.g.db, {
      kind: "traffic.stopped", system_id: w.systemId, planet_id: w.planetId, moon_id: w.moonId, task_id: "T1",
      payload: { target_kind: "moon", target_id: w.moonId, task_id: "T1", note: "" },
    });
    assert.equal(standingStops(w.g).length, 1);
    const { lifted } = resumeTraffic(w.g, { target: "moon", id: liftBy === "task" ? "T1" : w.moonId });
    assert.equal(lifted.target_id, w.moonId);
    assert.deepEqual(standingStops(w.g), []);
    const resumed = w.g.db.all("events.all").map(rowToEvent).findLast((event) => event.kind === "traffic.resumed");
    assert.equal(resumed.moon_id, w.moonId); assert.equal(resumed.planet_id, w.planetId); assert.equal(resumed.system_id, w.systemId);
    assert.throws(() => resumeTraffic(w.g, { target: "moon", id: "T1" }), Refusal);
    finish(w);
  }
});
