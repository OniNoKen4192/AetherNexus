import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeGalaxy } from "../helpers.mjs";
import { idleShip, worldWithMoon, writeSpecs } from "../fixtures/world.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { assignMoon, assignPlanet } from "../../dist/server/commands/assign.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { dependencyState } from "../../dist/server/commands/deps.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { sendCustoms } from "../../dist/server/commands/customs.js";
import { dockCargo } from "../../dist/server/commands/dock.js";
import { cancelDelivery } from "../../dist/server/commands/park.js";
import { availableActions } from "../../dist/server/commands/query.js";
import { standingStops, stopTraffic } from "../../dist/server/commands/traffic.js";
import { loadMoon, moonScope } from "../../dist/server/dispatch.js";

const message = (status) => `moon T1 is '${status}' — a delivery can be cancelled before the first one is sent, or while the moon is adrift, quarantined or its cargo awaits pickup`;
const maxId = (g) => g.db.get("events.maxId").id;
function stable(w) {
  const before = dumpProjections(w.g.db);
  rebuild(w.g.db);
  assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
}
function gate(w) {
  const moon = loadMoon(w.g, "T1");
  append(w.g.db, { kind: "moon.gated", ...moonScope(w.g, moon), payload: { base_sha: w.g.git.headSha(), state_path: "x", round: 1 } });
}

test("1. an emitted moon can be cancelled without deleting its spec", async () => {
  const w = await worldWithMoon("happy");
  try {
    const moon = loadMoon(w.g, "T1");
    const spec = path.join(w.dir, moon.spec_path);
    const content = fs.readFileSync(spec, "utf8");
    const assignmentId = moon.assignment_id;
    const result = cancelDelivery(w.g, { taskId: "T1" });
    const cleared = w.g.db.get("moons.byId", { id: result.moonId });
    assert.deepEqual([cleared.body_status, cleared.task_id], ["barren", null]);
    const kinds = w.g.db.all("events.byAssignment", { assignment_id: assignmentId }).map(rowToEvent).map((event) => event.kind);
    assert.deepEqual(kinds.slice(-2), ["delivery.cancelled", "moon.cleared"]);
    assert.equal(fs.readFileSync(spec, "utf8"), content);
    stable(w);
  } finally { w.cleanup(); }
});

test("2. an unvisited gated moon can be cancelled and its gate state is removed", async () => {
  const w = await worldWithMoon("happy");
  try {
    const stateFile = path.join(w.g.paths.stateDir, "T1.json");
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, "{}\n");
    gate(w);
    assert.equal(dependencyState(w.g, "T1").visited, false);
    cancelDelivery(w.g, { taskId: "T1" });
    assert.equal(fs.existsSync(stateFile), false);
    stable(w);
  } finally { w.cleanup(); }
});

test("3. implementing, audited, reviewing and merged moons are refused without appending", async () => {
  for (const status of ["implementing", "audited", "reviewing", "merged"]) {
    const w = await worldWithMoon("happy");
    try {
      if (status === "implementing") {
        gate(w);
        const moon = loadMoon(w.g, "T1");
        const ship = idleShip(w.g.db);
        append(w.g.db, { kind: "voyage.launched", ...moonScope(w.g, moon), voyage_id: "in-progress", ship_id: ship.id, provider: "fake", payload: { role: "implement", round: 1, provider: "fake", ship_id: ship.id, owner_pid: process.pid } });
      } else {
        await sendDelivery(w.g, { taskId: "T1" });
        if (status === "reviewing" || status === "merged") await sendCustoms(w.g, { taskId: "T1" });
        if (status === "merged") dockCargo(w.g, { taskId: "T1" });
      }
      assert.equal(loadMoon(w.g, "T1").status, status);
      const before = maxId(w.g);
      assert.throws(() => cancelDelivery(w.g, { taskId: "T1" }), (error) => error.message === message(status));
      assert.equal(maxId(w.g), before);
      stable(w);
    } finally { w.cleanup(); }
  }
});

test("4. a gated moon that was visited is refused", async () => {
  const w = await worldWithMoon("wall");
  try {
    assert.equal((await sendDelivery(w.g, { taskId: "T1" })).moonStatus, "awaiting_pickup");
    gate(w);
    assert.equal(dependencyState(w.g, "T1").visited, true);
    const before = maxId(w.g);
    assert.throws(() => cancelDelivery(w.g, { taskId: "T1" }), (error) => error.message === message("gated"));
    assert.equal(maxId(w.g), before);
    stable(w);
  } finally { w.cleanup(); }
});

test("5. cancelling a dependency leaves its dependent waiting", async () => {
  const w = await makeGalaxy();
  try {
    const { systemId } = createSystem(w.g, { slug: "s", title: "t", brief: "b", seed: 1 });
    const { planetId } = assignPlanet(w.g, { systemId, streamId: "P1", mission: "m", territory: ["src/**"] });
    const [first, second] = writeSpecs(w, [{ id: "T1" }, { id: "T2", deps: ["T1"] }]);
    assignMoon(w.g, { planetId, specPath: first });
    assignMoon(w.g, { planetId, specPath: second });
    cancelDelivery(w.g, { taskId: "T1" });
    assert.deepEqual(dependencyState(w.g, "T2").waitingOn, ["T1"]);
    await assert.rejects(sendDelivery(w.g, { taskId: "T2" }), /waiting on T1/);
    stable(w);
  } finally { w.cleanup(); }
});

test("6. a cancelled task can be assigned again with a new assignment id", async () => {
  const w = await worldWithMoon("happy");
  try {
    const first = loadMoon(w.g, "T1");
    cancelDelivery(w.g, { taskId: "T1" });
    assignMoon(w.g, { planetId: w.planetId, specPath: first.spec_path });
    assert.notEqual(loadMoon(w.g, "T1").assignment_id, first.assignment_id);
    stable(w);
  } finally { w.cleanup(); }
});

test("7. actions distinguish emitted, unvisited gated and visited gated moons", async () => {
  const emitted = await worldWithMoon("happy");
  try {
    assert.deepEqual(availableActions(emitted.g, "T1", { ownPid: process.pid }), ["send", "cancel_delivery"]);
    gate(emitted);
    assert.deepEqual(availableActions(emitted.g, "T1", { ownPid: process.pid }), ["send", "cancel_delivery"]);
    stable(emitted);
  } finally { emitted.cleanup(); }

  const visited = await worldWithMoon("wall");
  try {
    await sendDelivery(visited.g, { taskId: "T1" });
    gate(visited);
    assert.deepEqual(availableActions(visited.g, "T1", { ownPid: process.pid }), ["send"]);
    stable(visited);
  } finally { visited.cleanup(); }
});

test("8. an emitted moon can be cancelled under stops and its own stop is lifted", async () => {
  const planet = await worldWithMoon("happy");
  try {
    stopTraffic(planet.g, { target: "planet", id: planet.planetId });
    assert.deepEqual(availableActions(planet.g, "T1", { ownPid: process.pid }), ["cancel_delivery"]);
    cancelDelivery(planet.g, { taskId: "T1" });
    stable(planet);
  } finally { planet.cleanup(); }

  const moon = await worldWithMoon("happy");
  try {
    stopTraffic(moon.g, { target: "moon", id: "T1" });
    cancelDelivery(moon.g, { taskId: "T1" });
    assert.equal(standingStops(moon.g).some((stop) => stop.target_kind === "moon" && stop.target_id === moon.moonId), false);
    stable(moon);
  } finally { moon.cleanup(); }
});

test("9. cancelling an emitted moon resolves its pending decision with drop", async () => {
  const w = await worldWithMoon("happy");
  try {
    const moon = loadMoon(w.g, "T1");
    append(w.g.db, { kind: "decision.opened", ...moonScope(w.g, moon), payload: { kind: "main_tree_changed", target_kind: "moon", target_id: "T1", reasoning: "changed" } });
    const decision = w.g.db.all("decisions.pendingByTarget", { target_id: "T1" }).at(-1);
    assert.deepEqual(availableActions(w.g, "T1", { ownPid: process.pid }), ["answer", "cancel_delivery"]);
    cancelDelivery(w.g, { taskId: "T1" });
    assert.equal(w.g.db.get("decisions.byId", { id: decision.id }).outcome, "delivery_cancelled");
    stable(w);
  } finally { w.cleanup(); }
});
