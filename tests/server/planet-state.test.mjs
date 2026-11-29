import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { worldWithStreams, addMoon, landMoon } from "../fixtures/waterfall.mjs";
import { idleShip } from "../fixtures/world.mjs";
import { append } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { planetState, planetActions, systemStages } from "../../dist/server/commands/planets.js";
import { dependencyState } from "../../dist/server/commands/deps.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { sendCustoms } from "../../dist/server/commands/customs.js";
import { dockCargo } from "../../dist/server/commands/dock.js";
import { parkMoonOnly, cancelDelivery } from "../../dist/server/commands/park.js";

function stable(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); }
function delivered(w, stream, sha = "d".repeat(40)) {
  return append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf(stream),
    payload: { planet_sha: sha, hq_sha: "h".repeat(40), voyage_id: null } });
}
function supplied(w, stream) {
  return append(w.g.db, { kind: "planet.supplied", system_id: w.systemId, planet_id: w.planetOf(stream),
    payload: { hq_sha: "h".repeat(40), voyage_id: null } });
}
function carry(w, stream, to = "hq") {
  const ship = idleShip(w.g.db, "fake", "transfer"); const planetId = w.planetOf(stream);
  const voyageId = `${ship.id}/${stream}/carry/${w.g.db.all("voyages.carryByPlanet", { planet_id: planetId }).length + 1}`;
  append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, planet_id: planetId, voyage_id: voyageId,
    ship_id: ship.id, provider: "fake", payload: { role: "carry", round: 1, provider: "fake", ship_id: ship.id,
      to, cargo: { id: "test", label: "test" }, owner_pid: process.pid } });
  return { voyageId, shipId: ship.id, planetId };
}

test("cargo state tracks one and two moons, delivery, later cargo, and an empty planet", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }, { id: "EMPTY", moons: [] }]);
  try {
    await landMoon(w, "A1");
    let state = planetState(w.g, w.planetOf("A"));
    assert.equal(state.holdsCargo, true); assert.equal(state.cargoReady, true); assert.equal(state.cargoUnits, 1);
    assert.deepEqual(state.moons, { assigned: 1, settled: 1 }); assert.equal(state.delivered, false);
    delivered(w, "A");
    state = planetState(w.g, w.planetOf("A"));
    assert.equal(state.holdsCargo, false); assert.equal(state.cargoUnits, 0); assert.equal(state.delivered, true);
    assert.equal(state.line, "delivered to Fleet HQ");
    addMoon(w, "A", { id: "A2" });
    state = planetState(w.g, w.planetOf("A")); assert.equal(state.cargoReady, false);
    assert.deepEqual(state.moons, { assigned: 2, settled: 1 }); assert.equal(state.line, "1 of 2 moons settled");
    assert.deepEqual(planetActions(w.g, w.planetOf("A")), []);
    await landMoon(w, "A2"); state = planetState(w.g, w.planetOf("A"));
    assert.equal(state.holdsCargo, true); assert.equal(state.cargoUnits, 1); assert.equal(state.cargoReady, true);
    assert.deepEqual(planetActions(w.g, w.planetOf("A")), ["transfer"]); assert.equal(state.line, "cargo ready for transfer");
    assert.equal(planetState(w.g, w.planetOf("EMPTY")).line, "no moons assigned");
    assert.deepEqual(planetActions(w.g, w.planetOf("EMPTY")), []); stable(w);
  } finally { w.cleanup(); }
});

test("a single landed moon has ready transferable cargo", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try { await landMoon(w, "A1"); const state = planetState(w.g, w.planetOf("A"));
    assert.equal(state.holdsCargo, true); assert.equal(state.cargoReady, true); assert.equal(state.cargoUnits, 1);
    assert.equal(state.delivered, false); assert.deepEqual(planetActions(w.g, w.planetOf("A")), ["transfer"]);
    assert.equal(state.line, "cargo ready for transfer"); stable(w);
  } finally { w.cleanup(); }
});

test("dependency waits report every reason in declaration order and clear on delivery", async () => {
  const w = await worldWithStreams([
    { id: "WORK", moons: [{ id: "W1" }] }, { id: "CARGO", moons: [{ id: "C1" }] },
    { id: "DONE", moons: [{ id: "D1" }] }, { id: "DOWN", dependsOn: ["MISSING", "WORK", "CARGO", "DONE"], moons: [{ id: "X1" }] },
  ]);
  try {
    await landMoon(w, "C1"); await landMoon(w, "D1"); delivered(w, "DONE");
    let state = planetState(w.g, w.planetOf("DOWN"));
    assert.deepEqual(state.waitingOn, [
      { stream: "MISSING", reason: "unknown_stream" }, { stream: "WORK", reason: "work_outstanding" },
      { stream: "CARGO", reason: "cargo_waiting" },
    ]);
    assert.equal(state.line, "waiting on stream MISSING");
    await landMoon(w, "W1"); delivered(w, "WORK"); delivered(w, "CARGO");
    state = planetState(w.g, w.planetOf("DOWN"));
    assert.deepEqual(state.waitingOn, [{ stream: "MISSING", reason: "unknown_stream" }]); stable(w);
  } finally { w.cleanup(); }
});

test("empty and cancelled upstream streams have delivered nothing", async () => {
  const w = await worldWithStreams([
    { id: "EMPTY", moons: [] }, { id: "CANCEL", moons: [{ id: "C1" }] },
    { id: "DOWN", dependsOn: ["EMPTY", "CANCEL"], moons: [{ id: "D1" }] },
  ]);
  try {
    parkMoonOnly(w.g, { taskId: "C1", reason: "test", details: "cancel" }); cancelDelivery(w.g, { taskId: "C1" });
    const state = planetState(w.g, w.planetOf("DOWN"));
    assert.deepEqual(state.waitingOn, [{ stream: "EMPTY", reason: "nothing_delivered" }, { stream: "CANCEL", reason: "nothing_delivered" }]);
    assert.equal(state.line, "waiting on stream EMPTY (it has delivered nothing)"); assert.equal(state.supplyDue, false);
    assert.deepEqual(planetActions(w.g, w.planetOf("DOWN")), []); stable(w);
  } finally { w.cleanup(); }
});

test("supply becomes due, is satisfied, and becomes due after a newer upstream delivery", async () => {
  const w = await worldWithStreams([{ id: "UP", moons: [{ id: "U1" }] }, { id: "DOWN", dependsOn: ["UP"], moons: [{ id: "D1" }] }]);
  try {
    await landMoon(w, "U1"); delivered(w, "UP");
    let state = planetState(w.g, w.planetOf("DOWN")); assert.equal(state.supplyDue, true);
    assert.equal(state.line, "waiting for supplies from Fleet HQ"); assert.deepEqual(planetActions(w.g, w.planetOf("DOWN")), ["supply"]);
    supplied(w, "DOWN"); assert.equal(planetState(w.g, w.planetOf("DOWN")).supplyDue, false);
    addMoon(w, "UP", { id: "U2" }); await landMoon(w, "U2"); delivered(w, "UP", "e".repeat(40));
    state = planetState(w.g, w.planetOf("DOWN")); assert.equal(state.supplyDue, true); stable(w);
  } finally { w.cleanup(); }
});

test("open and adrift carry voyages control readiness, supply, line, and recovery actions", async () => {
  const ready = await worldWithStreams([{ id: "UP", moons: [{ id: "U1" }] }, { id: "DOWN", dependsOn: ["UP"], moons: [] }]);
  try {
    await landMoon(ready, "U1"); delivered(ready, "UP"); const run = carry(ready, "DOWN", "planet");
    assert.equal(planetState(ready.g, ready.planetOf("DOWN")).supplyDue, false);
    append(ready.g.db, { kind: "voyage.adrift", system_id: ready.systemId, planet_id: run.planetId, voyage_id: run.voyageId,
      ship_id: run.shipId, payload: { reason: "supply_error", details: "boom" } });
    let state = planetState(ready.g, ready.planetOf("DOWN"));
    assert.deepEqual(state.adrift, { voyageId: run.voyageId, reason: "supply_error", to: "planet" });
    assert.equal(state.line, "transfer adrift: supply_error"); assert.deepEqual(planetActions(ready.g, ready.planetOf("DOWN")), ["supply"]); stable(ready);
  } finally { ready.cleanup(); }
  const cargo = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(cargo, "A1"); const run = carry(cargo, "A", "hq");
    assert.equal(planetState(cargo.g, cargo.planetOf("A")).cargoReady, false);
    append(cargo.g.db, { kind: "voyage.adrift", system_id: cargo.systemId, planet_id: run.planetId, voyage_id: run.voyageId,
      ship_id: run.shipId, payload: { reason: "transfer_error" } });
    const state = planetState(cargo.g, cargo.planetOf("A")); assert.equal(state.adrift.reason, "transfer_error");
    assert.equal(state.adrift.to, "hq"); assert.deepEqual(planetActions(cargo.g, cargo.planetOf("A")), ["transfer"]); stable(cargo);
  } finally { cargo.cleanup(); }
});

test("reconciliation and a main-tree decision suppress actions", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    const free = w.g.db.all("moons.byPlanet", { planet_id: w.planetOf("A") }).find((moon) => moon.body_status === "barren");
    append(w.g.db, { kind: "moon.assigned", system_id: w.systemId, planet_id: w.planetOf("A"), moon_id: free.id, task_id: "A-RECONCILE-1",
      payload: { task_id: "A-RECONCILE-1", spec_path: ".nexus/specs/r.md", spec_sha: "x", touch: ["src/a.js"], depends_on: [], tier: "",
        reconciles: { voyage_id: "v", hq_sha: "h", files: [{ path: "src/a.js", kind: "both_modified" }] } } });
    let state = planetState(w.g, w.planetOf("A")); assert.deepEqual(state.reconciling, { taskId: "A-RECONCILE-1", files: 1 });
    assert.equal(state.line, "reconciling with Fleet HQ (task A-RECONCILE-1, 1 file)"); assert.deepEqual(planetActions(w.g, w.planetOf("A")), []); stable(w);
  } finally { w.cleanup(); }
  const decision = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(decision, "A1"); const moon = decision.g.db.get("moons.byTask", { task_id: "A1" });
    append(decision.g.db, { kind: "decision.opened", system_id: decision.systemId, planet_id: decision.planetOf("A"), moon_id: moon.id,
      task_id: "A1", assignment_id: moon.assignment_id, payload: { kind: "main_tree_changed", target_kind: "moon", target_id: "A1", reasoning: "changed" } });
    assert.equal(planetState(decision.g, decision.planetOf("A")).cargoReady, true);
    assert.deepEqual(planetActions(decision.g, decision.planetOf("A")), []); stable(decision);
  } finally { decision.cleanup(); }
});

test("system stages follow the waterfall and propagate unknown streams and cycles", async () => {
  const w = await worldWithStreams([
    { id: "A", moons: [] }, { id: "B", moons: [] }, { id: "C", dependsOn: ["A", "B"], moons: [] },
    { id: "D", dependsOn: ["C"], moons: [] }, { id: "UNKNOWN", dependsOn: ["billing"], moons: [] },
    { id: "BEHIND", dependsOn: ["UNKNOWN"], moons: [] },
  ]);
  try {
    for (const planet of [
      { name: "CycleOne", orbit_index: 90, stream: "X", depends: ["Y"] },
      { name: "CycleTwo", orbit_index: 91, stream: "Y", depends: ["X"] },
    ]) {
      const planetId = `${w.systemId}/${planet.name}`;
      append(w.g.db, { kind: "planet.discovered", system_id: w.systemId,
        payload: { planet: { name: planet.name, orbit_index: planet.orbit_index, kind: "rocky", moons: [] } } });
      append(w.g.db, { kind: "planet.assigned", system_id: w.systemId, planet_id: planetId,
        payload: { stream_id: planet.stream, mission: "cycle", territory: [], depends_on: planet.depends,
          branch: `system/${w.systemId}/${planet.name}`, worktree: `.nexus/worktrees/${w.systemId}/${planet.name}` } });
    }
    append(w.g.db, { kind: "planet.discovered", system_id: w.systemId,
      payload: { planet: { name: "StillBarren", orbit_index: 92, kind: "rocky", moons: [] } } });
    const stages = systemStages(w.g, w.systemId);
    assert.deepEqual(stages.slice(0, 6).map(({ stage, blocked }) => ({ stage, blocked })), [
      { stage: 1, blocked: null }, { stage: 1, blocked: null }, { stage: 2, blocked: null }, { stage: 3, blocked: null },
      { stage: null, blocked: "unknown stream 'billing'" }, { stage: null, blocked: "unknown stream 'billing'" },
    ]);
    assert.deepEqual(stages.slice(6).map(({ stage, blocked }) => ({ stage, blocked })), [
      { stage: null, blocked: "dependency cycle: X → Y → X" },
      { stage: null, blocked: "dependency cycle: X → Y → X" },
    ]);
    assert.equal(stages.some((row) => row.planetId.endsWith("/StillBarren")), false); stable(w);
  } finally { w.cleanup(); }
});

test("planet assignment refuses self and closing cycles without appending, but accepts unknown streams", async () => {
  const w = await worldWithStreams([{ id: "A", dependsOn: ["B"], moons: [] }, { id: "B", dependsOn: ["C"], moons: [] }]);
  try {
    const count = () => w.g.db.get("events.maxId").id; let n = count();
    assert.throws(() => assignPlanet(w.g, { systemId: w.systemId, streamId: "SELF", mission: "m", territory: [], dependsOn: ["SELF"] }),
      /stream 'SELF' cannot depend on itself/); assert.equal(count(), n);
    assert.throws(() => assignPlanet(w.g, { systemId: w.systemId, streamId: "C", mission: "m", territory: [], dependsOn: ["A"] }),
      /depends_on would close a cycle: C → A → B → C/); assert.equal(count(), n);
    const two = await worldWithStreams([{ id: "X", dependsOn: ["Y"], moons: [] }]);
    try { const before = two.g.db.get("events.maxId").id;
      assert.throws(() => assignPlanet(two.g, { systemId: two.systemId, streamId: "Y", mission: "m", territory: [], dependsOn: ["X"] }),
        /depends_on would close a cycle: Y → X → Y/); assert.equal(two.g.db.get("events.maxId").id, before); stable(two);
    } finally { two.cleanup(); }
    const accepted = assignPlanet(w.g, { systemId: w.systemId, streamId: "OPEN", mission: "m", territory: [], dependsOn: ["LATER"] });
    assert.ok(accepted.planetId); stable(w);
  } finally { w.cleanup(); }
});

test("moon dependency state uses unmet planet waits and supply status", async () => {
  const w = await worldWithStreams([{ id: "UP", moons: [{ id: "U1" }] }, { id: "DOWN", dependsOn: ["UP"], moons: [{ id: "D1" }] }]);
  try {
    let state = dependencyState(w.g, "D1"); assert.deepEqual(state.waitingOnPlanets, ["UP"]); assert.equal(state.suppliesDue, false);
    await landMoon(w, "U1"); delivered(w, "UP"); state = dependencyState(w.g, "D1");
    assert.deepEqual(state.waitingOnPlanets, []); assert.equal(state.suppliesDue, true);
    supplied(w, "DOWN"); assert.equal(dependencyState(w.g, "D1").suppliesDue, false); stable(w);
  } finally { w.cleanup(); }
});

test("planet state refuses unknown and barren planets", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [] }]);
  try {
    assert.throws(() => planetState(w.g, "missing"), /planet 'missing' does not exist/);
    const barren = w.g.db.all("planets.bySystem", { system_id: w.systemId }).find((p) => p.body_status === "barren");
    assert.throws(() => planetState(w.g, barren.id), new RegExp(`planet '${barren.name}' has no stream assigned`)); stable(w);
  } finally { w.cleanup(); }
});

test("waterfall fixture scripts write only their declared paths and isolate planets", async () => {
  const writesA = [{ path: "src/A/one.js", content: "export const one = 1;\n" }];
  const writesB = [{ path: "src/B/two.js", content: "export const two = 2;\n" }];
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1", writes: writesA }] }, { id: "B", moons: [{ id: "B1", writes: writesB }] }]);
  try {
    await sendDelivery(w.g, { taskId: "A1" }); const a = path.join(w.g.paths.worktrees, "A1");
    assert.equal(fs.readFileSync(path.join(a, writesA[0].path), "utf8"), writesA[0].content);
    assert.equal(fs.existsSync(path.join(a, writesB[0].path)), false);
    await sendDelivery(w.g, { taskId: "B1" }); const b = path.join(w.g.paths.worktrees, "B1");
    assert.equal(fs.readFileSync(path.join(b, writesB[0].path), "utf8"), writesB[0].content);
    assert.equal(fs.existsSync(path.join(b, writesA[0].path)), false); stable(w);
  } finally { w.cleanup(); }
});

test("two moons, one landed, nothing delivered: cargo is held but not ready", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }, { id: "A2" }] }]);
  try {
    await landMoon(w, "A1"); const state = planetState(w.g, w.planetOf("A"));
    assert.equal(state.holdsCargo, true); assert.equal(state.cargoUnits, 1); assert.equal(state.cargoReady, false);
    assert.deepEqual(state.moons, { assigned: 2, settled: 1 }); assert.equal(state.line, "1 of 2 moons settled");
    assert.deepEqual(planetActions(w.g, w.planetOf("A")), []); stable(w);
  } finally { w.cleanup(); }
});

test("a reconciling moon suppresses a due supply", async () => {
  const w = await worldWithStreams([{ id: "UP", moons: [{ id: "U1" }] }, { id: "DOWN", dependsOn: ["UP"], moons: [] }]);
  try {
    await landMoon(w, "U1"); delivered(w, "UP"); const planetId = w.planetOf("DOWN");
    assert.deepEqual(planetActions(w.g, planetId), ["supply"]);
    const free = w.g.db.all("moons.byPlanet", { planet_id: planetId }).find((moon) => moon.body_status === "barren");
    append(w.g.db, { kind: "moon.assigned", system_id: w.systemId, planet_id: planetId, moon_id: free.id, task_id: "DOWN-RECONCILE-1",
      payload: { task_id: "DOWN-RECONCILE-1", spec_path: ".nexus/specs/down-r.md", spec_sha: "x", touch: ["src/a.js", "src/b.js"], depends_on: [], tier: "",
        reconciles: { voyage_id: "v", hq_sha: "h", files: [{ path: "src/a.js", kind: "both_modified" }, { path: "src/b.js", kind: "both_modified" }] } } });
    const state = planetState(w.g, planetId); assert.equal(state.supplyDue, true);
    assert.deepEqual(state.reconciling, { taskId: "DOWN-RECONCILE-1", files: 2 });
    assert.equal(state.line, "reconciling with Fleet HQ (task DOWN-RECONCILE-1, 2 files)");
    assert.deepEqual(planetActions(w.g, planetId), []); stable(w);
  } finally { w.cleanup(); }
});

test("two moons on different planets land with only their own files", async () => {
  const writesA = [{ path: "src/A/A1.js", content: "export const v = 'A1';\n" }];
  const writesB = [{ path: "src/B/B1.js", content: "export const v = 'B1';\n" }];
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1", writes: writesA }] }, { id: "B", moons: [{ id: "B1", writes: writesB }] }]);
  try {
    await sendDelivery(w.g, { taskId: "A1" }); const a = path.join(w.g.paths.worktrees, "A1");
    const changed = [
      ...w.git("-C", a, "ls-files", "--others", "--exclude-standard").split(/\r?\n/),
      ...w.git("-C", a, "diff", "--name-only", w.g.db.get("planets.byId", { id: w.planetOf("A") }).branch).split(/\r?\n/),
    ].filter((file) => file.startsWith("src/")).sort();
    assert.deepEqual(changed, writesA.map((write) => write.path));
    await sendCustoms(w.g, { taskId: "A1" }); dockCargo(w.g, { taskId: "A1" }); await landMoon(w, "B1");
    for (const [stream, own] of [["A", writesA[0].path], ["B", writesB[0].path]]) {
      const branch = w.g.db.get("planets.byId", { id: w.planetOf(stream) }).branch;
      const files = w.git("ls-tree", "-r", "--name-only", branch).split(/\r?\n/)
        .filter((file) => file.startsWith("src/A/") || file.startsWith("src/B/"));
      assert.deepEqual(files, [own]);
    }
    stable(w);
  } finally { w.cleanup(); }
});

test("a Touch row is modify when the fixture repo has the file", async () => {
  const stream = "TOUCH"; const taskId = "T1";
  const w = await worldWithStreams([{ id: stream, moons: [{ id: taskId, writes: [
    { path: "src/lib/thing.js", content: "changed\n" }, { path: `src/${stream}/new.js`, content: "new\n" },
  ] }] }]);
  try {
    const spec = fs.readFileSync(path.join(w.dir, ".nexus", "specs", `${taskId}.md`), "utf8");
    assert.equal(spec.includes("| `src/lib/thing.js` | modify | fixture |"), true);
    assert.equal(spec.includes(`| \`src/${stream}/new.js\` | create | fixture |`), true); stable(w);
  } finally { w.cleanup(); }
});

test("an adrift carry voyage with no direction is not reported", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(w, "A1"); const run = carry(w, "A", null);
    append(w.g.db, { kind: "voyage.adrift", system_id: w.systemId, planet_id: run.planetId, voyage_id: run.voyageId,
      ship_id: run.shipId, payload: { reason: "transfer_error" } });
    assert.equal(planetState(w.g, w.planetOf("A")).adrift, null); stable(w);
  } finally { w.cleanup(); }
});
