import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { worldWithMoon, idleShip } from "../fixtures/world.mjs";
import { worldWithStreams, landMoon } from "../fixtures/waterfall.mjs";
import { read, writeSpec } from "../helpers.mjs";
import { append } from "../../dist/db/events.js";
import { Refusal } from "../../dist/server/errors.js";
import { loadMoon, moonScope } from "../../dist/server/dispatch.js";
import { assignMoon, assignPlanet } from "../../dist/server/commands/assign.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { recordVerdict, sendCustoms } from "../../dist/server/commands/customs.js";
import { dockCargo } from "../../dist/server/commands/dock.js";
import { cancelDelivery, parkStaleMoon, replyMoon } from "../../dist/server/commands/park.js";
import { sendSupplies, sendTransfer } from "../../dist/server/commands/transfer.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";

const pin = (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; };
const maxId = (g) => g.db.get("events.maxId").id;
const moonTree = (w, taskId = "T1") => path.join(w.g.paths.worktrees, taskId);

async function refused(w, invoke, paths = []) {
  const before = maxId(w.g);
  const existed = paths.map((p) => fs.existsSync(p));
  await assert.rejects(Promise.resolve().then(invoke), (error) => error instanceof Refusal && error.message.startsWith("ground stop on"));
  assert.equal(maxId(w.g), before, "a refusal appends no event");
  assert.deepEqual(paths.map((p) => fs.existsSync(p)), existed, "a refusal creates no worktree");
}

async function approved() {
  const w = await worldWithMoon("happy", pin);
  await sendDelivery(w.g, { taskId: "T1", provider: "fake" });
  await sendCustoms(w.g, { taskId: "T1", provider: "fake" });
  return w;
}

test("delivery.send is refused under a moon, planet, system and galaxy stop", async () => {
  for (const target of ["moon", "planet", "system", "galaxy"]) {
    const w = await worldWithMoon("happy", pin);
    try {
      const id = target === "moon" ? "T1" : target === "planet" ? w.planetId : target === "system" ? w.systemId : undefined;
      stopTraffic(w.g, { target, ...(id ? { id } : {}) });
      await refused(w, () => sendDelivery(w.g, { taskId: "T1", provider: "fake" }), [moonTree(w)]);
    } finally { w.cleanup(); }
  }
});

test("customs.send is refused for a stopped moon", async () => {
  const w = await worldWithMoon("happy", pin);
  try {
    await sendDelivery(w.g, { taskId: "T1", provider: "fake" });
    stopTraffic(w.g, { target: "moon", id: "T1" });
    await refused(w, () => sendCustoms(w.g, { taskId: "T1", provider: "fake" }), [moonTree(w)]);
  } finally { w.cleanup(); }
});

test("cargo.dock is refused for a stopped moon", async () => {
  const w = await approved();
  try {
    stopTraffic(w.g, { target: "moon", id: "T1" });
    await refused(w, () => dockCargo(w.g, { taskId: "T1" }), [moonTree(w)]);
  } finally { w.cleanup(); }
});

test("transfer.send and supplies.send are refused for a stopped planet", async () => {
  const w = await worldWithStreams([
    { id: "A", moons: [{ id: "A1" }] },
    { id: "C", dependsOn: ["A"], moons: [] },
  ]);
  try {
    await landMoon(w, "A1");
    stopTraffic(w.g, { target: "planet", id: w.planetOf("A") });
    await refused(w, () => sendTransfer(w.g, { planetId: w.planetOf("A") }), [path.join(w.g.paths.worktrees, w.systemId, "hq")]);
    resumeTraffic(w.g, { target: "planet", id: w.planetOf("A") });
    sendTransfer(w.g, { planetId: w.planetOf("A") });
    stopTraffic(w.g, { target: "planet", id: w.planetOf("C") });
    await refused(w, () => sendSupplies(w.g, { planetId: w.planetOf("C") }));
  } finally { w.cleanup(); }
});

test("a transfer left open by a dead process is finished under a stop; a fresh one is refused", async () => {
  const w = await worldWithStreams([
    { id: "A", moons: [{ id: "A1" }] }, { id: "B", moons: [{ id: "B1" }] },
  ]);
  try {
    await landMoon(w, "A1"); await landMoon(w, "B1");
    const run = w.g.db.run.bind(w.g.db); const failures = new Set(["voyage.docked", "voyage.adrift"]);
    w.g.db.run = (name, params) => {
      if (name === "events.insert" && failures.has(params.kind)) { failures.delete(params.kind); throw new Error("the process died here"); }
      return run(name, params);
    };
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("A") }), /the process died here/);
    w.g.db.run = run;
    const open = w.g.db.all("voyages.carryByPlanet", { planet_id: w.planetOf("A") }).at(-1);
    stopTraffic(w.g, { target: "planet", id: w.planetOf("A") });
    const result = sendTransfer(w.g, { planetId: w.planetOf("A") });
    assert.deepEqual([result.outcome, result.voyageId], ["docked", open.id]);
    stopTraffic(w.g, { target: "planet", id: w.planetOf("B") });
    await refused(w, () => sendTransfer(w.g, { planetId: w.planetOf("B") }));
  } finally { w.cleanup(); }
});

test("a dock that crashed after its merge is finished under a stop", async () => {
  const w = await approved();
  try {
    const planet = w.g.db.get("planets.byId", { id: w.planetId });
    const wt = moonTree(w);
    w.g.git.commitAll(wt, "T1", { name: "implement/fake", email: "nexus@local" });
    const moon = w.g.db.get("moons.byTask", { task_id: "T1" });
    const voyage = w.g.db.get("voyages.latestByAssignmentRole", { assignment_id: moon.assignment_id, role: "implement" });
    append(w.g.db, { kind: "voyage.departed", moon_id: w.moonId, voyage_id: voyage.id, payload: {} });
    const merged = w.g.git.mergeNoFF(path.join(w.dir, planet.worktree), "nexus/T1", "manual merge");
    append(w.g.db, { kind: "voyage.docked", moon_id: w.moonId, voyage_id: voyage.id, payload: { merge_sha: merged.sha, planet_branch: planet.branch } });
    stopTraffic(w.g, { target: "moon", id: "T1" });
    assert.equal(dockCargo(w.g, { taskId: "T1" }).moonStatus, "merged");
  } finally { w.cleanup(); }
});

test("a dock that crashed after its merge and before it was recorded is finished under a stop", async () => {
  // The voyage departed (en_route) and the merge is on the planet branch, but voyage.docked was never written: half a
  // merge is worse than a finished one, so the stop does not refuse it. A dock that has not departed is refused (above).
  const w = await approved();
  try {
    const planet = w.g.db.get("planets.byId", { id: w.planetId });
    w.g.git.commitAll(moonTree(w), "T1", { name: "implement/fake", email: "nexus@local" });
    const moon = w.g.db.get("moons.byTask", { task_id: "T1" });
    const voyage = w.g.db.get("voyages.latestByAssignmentRole", { assignment_id: moon.assignment_id, role: "implement" });
    append(w.g.db, { kind: "voyage.departed", moon_id: w.moonId, voyage_id: voyage.id, payload: {} });
    w.g.git.mergeNoFF(path.join(w.dir, planet.worktree), "nexus/T1", "manual merge");
    stopTraffic(w.g, { target: "moon", id: "T1" });
    assert.equal(dockCargo(w.g, { taskId: "T1" }).moonStatus, "merged");
    assert.equal(w.git("log", "--merges", "--oneline", planet.branch).trim().split(String.fromCharCode(10)).length, 1, "exactly one merge commit");
  } finally { w.cleanup(); }
});

test("the record-only transfer is refused under a stop", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("A") });
    const { planetId } = assignPlanet(w.g, { systemId: w.systemId, streamId: "LATE", mission: "late", territory: ["src/LATE/**"], dependsOn: ["A"] });
    stopTraffic(w.g, { target: "planet", id: planetId });
    const ships = w.g.db.all("ships.all").length;
    await refused(w, () => sendSupplies(w.g, { planetId }));
    assert.equal(w.g.db.all("ships.all").length, ships);
  } finally { w.cleanup(); }
});

test("override and refuel do not get past a stop", async () => {
  for (const option of [{ override: true }, { refuel: true }]) {
    const w = await worldWithMoon("happy", pin);
    try {
      stopTraffic(w.g, { target: "moon", id: "T1" });
      await refused(w, () => sendDelivery(w.g, { taskId: "T1", provider: "fake", ...option }), [moonTree(w)]);
    } finally { w.cleanup(); }
  }
});

test("verdict.record, a reply, a hand park, delivery.cancel, planet assign and moon assign still work under a stop", async () => {
  const verdict = await worldWithMoon("happy", pin);
  try {
    await sendDelivery(verdict.g, { taskId: "T1", provider: "fake" });
    const moon = loadMoon(verdict.g, "T1"); const ship = idleShip(verdict.g.db, "fake", "customs"); const scope = moonScope(verdict.g, moon);
    append(verdict.g.db, { kind: "voyage.launched", ...scope, voyage_id: "review-unrecorded", ship_id: ship.id, provider: "fake", payload: { role: "review", round: 1, provider: "fake", ship_id: ship.id, owner_pid: 2147483646 } });
    append(verdict.g.db, { kind: "voyage.returned", ...scope, voyage_id: "review-unrecorded", ship_id: ship.id, payload: { role: "review", report: { verdict: "APPROVE", reasoning: "ok" } } });
    append(verdict.g.db, { kind: "ship.released", ...scope, voyage_id: "review-unrecorded", ship_id: ship.id, payload: { voyage_id: "review-unrecorded", outcome: "docked" } });
    stopTraffic(verdict.g, { target: "moon", id: "T1" });
    assert.equal(recordVerdict(verdict.g, { taskId: "T1" }).verdict.verdict, "APPROVE");
  } finally { verdict.cleanup(); }

  const reply = await worldWithMoon("scope-violation", pin);
  try {
    await sendDelivery(reply.g, { taskId: "T1", provider: "fake" });
    stopTraffic(reply.g, { target: "moon", id: "T1" });
    assert.equal(replyMoon(reply.g, { taskId: "T1", note: "try again" }).round, 2);
  } finally { reply.cleanup(); }

  const cancel = await worldWithMoon("happy", pin);
  try {
    await sendDelivery(cancel.g, { taskId: "T1", provider: "fake" });
    await sendCustoms(cancel.g, { taskId: "T1", provider: "fake", reviewScript: "review-reject" });
    stopTraffic(cancel.g, { target: "galaxy" });
    assert.equal(cancelDelivery(cancel.g, { taskId: "T1" }).moonId, cancel.moonId);
  } finally { cancel.cleanup(); }

  const park = await worldWithMoon("happy", pin);
  try {
    const moon = loadMoon(park.g, "T1"); const ship = idleShip(park.g.db); const scope = moonScope(park.g, moon);
    append(park.g.db, { kind: "moon.gated", ...scope, payload: { base_sha: park.g.git.headSha(), state_path: "test", round: 1 } });
    append(park.g.db, { kind: "voyage.launched", ...scope, voyage_id: "stale-flight", ship_id: ship.id, provider: "fake", payload: { role: "implement", round: 1, provider: "fake", ship_id: ship.id, owner_pid: 2147483646 } });
    stopTraffic(park.g, { target: "moon", id: "T1" });
    assert.equal(parkStaleMoon(park.g, { taskId: "T1", reason: "machine stopped" }).reason, "stale:machine stopped");
  } finally { park.cleanup(); }

  const assign = await worldWithMoon("happy", pin);
  try {
    stopTraffic(assign.g, { target: "galaxy" });
    const planet = assignPlanet(assign.g, { systemId: assign.systemId, streamId: "NEW", mission: "new", territory: ["src/new/**"] });
    const spec = writeSpec(assign.dir, "T2", read("tests/fixtures/specs/good-basic.md").replace("thing-add-x", "T2").replaceAll("src/lib/thing", "src/new/thing"));
    assign.git("add", "-A"); assign.git("commit", "-qm", "spec T2");
    assert.ok(assignMoon(assign.g, { planetId: planet.planetId, specPath: spec }).moonId);
  } finally { assign.cleanup(); }
});

test("the same commands work again after the lift", async () => {
  const delivery = await worldWithMoon("happy", pin);
  try {
    stopTraffic(delivery.g, { target: "moon", id: "T1" }); resumeTraffic(delivery.g, { target: "moon", id: "T1" });
    assert.equal((await sendDelivery(delivery.g, { taskId: "T1", provider: "fake" })).moonStatus, "audited");
    stopTraffic(delivery.g, { target: "moon", id: "T1" }); resumeTraffic(delivery.g, { target: "moon", id: "T1" });
    assert.equal((await sendCustoms(delivery.g, { taskId: "T1", provider: "fake" })).moonStatus, "reviewing");
    stopTraffic(delivery.g, { target: "moon", id: "T1" }); resumeTraffic(delivery.g, { target: "moon", id: "T1" });
    assert.equal(dockCargo(delivery.g, { taskId: "T1" }).moonStatus, "merged");
  } finally { delivery.cleanup(); }

  const transfer = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(transfer, "A1");
    stopTraffic(transfer.g, { target: "planet", id: transfer.planetOf("A") }); resumeTraffic(transfer.g, { target: "planet", id: transfer.planetOf("A") });
    assert.equal(sendTransfer(transfer.g, { planetId: transfer.planetOf("A") }).outcome, "docked");
  } finally { transfer.cleanup(); }
});

// A pickup refused by a stop that another process issued while the pickup was getting ready. `when` says where the stop lands:
// during the carry-over audit (nothing is gated) or during the gate (the moon is gated, then put back).
for (const when of ["audit", "gate"]) {
  test(`a stop that lands during a pickup's ${when} leaves the cargo awaiting pickup`, async () => {
    const { audit } = await import("../../dist/validate/audit.js");
    const { availableActions } = await import("../../dist/server/commands/query.js");
    const { rebuild, dumpProjections } = await import("../../dist/db/rebuild.js");
    const { rowToEvent } = await import("../../dist/db/events.js");
    const w = await worldWithMoon("happy", pin);
    const moon = () => w.g.db.get("moons.byTask", { task_id: "T1" });
    const kinds = () => w.g.db.all("events.since", { id: 0 }).map(rowToEvent).map((e) => e.kind);
    // First trip: recalled in flight, so the cargo awaits pickup.
    const real = w.g.adapters.fake; let flights = 0;
    const aborted = (signal) => new Promise((done) => (signal.aborted ? done() : signal.addEventListener("abort", done, { once: true })));
    w.g.adapters.fake = { ...real, dispatch: (job, c) => (job.role === "implement" && ++flights === 1 ? (async function* () { await aborted(c.signal); })() : real.dispatch(job, c)) };
    const first = sendDelivery(w.g, { taskId: "T1" });
    await new Promise((r) => setTimeout(r, 100));
    stopTraffic(w.g, { target: "system", id: w.systemId });
    assert.equal((await first).moonStatus, "awaiting_pickup");
    resumeTraffic(w.g, { target: "system", id: w.systemId });

    let issued = false, armed = false;
    const issue = () => { if (!issued) { issued = true; stopTraffic(w.g, { target: "system", id: w.systemId }); } };
    const git = w.g.git;
    if (when === "gate") {
      // The gate's first git command is where the stop arrives: after the last check, before the launch.
      w.g.git = new Proxy(git, { get: (target, name) => {
        const value = target[name];
        if (typeof value !== "function") return value;
        return (...args) => { if (armed) issue(); const result = value.apply(target, args); if (name === "commitAll") armed = true; return result; };
      } });
    }
    const gatedBefore = kinds().filter((k) => k === "moon.gated").length;
    await assert.rejects(
      sendDelivery(w.g, { taskId: "T1" }, { audit: (...a) => { if (when === "audit") issue(); return audit(...a); } }),
      (error) => error instanceof Refusal && error.message.startsWith("ground stop on"));
    w.g.git = git;
    assert.equal(issued, true, "the stop was issued where the test meant it to be");
    assert.equal(kinds().filter((k) => k === "moon.gated").length, gatedBefore + (when === "gate" ? 1 : 0));
    assert.equal(moon().status, "awaiting_pickup");
    assert.deepEqual(availableActions(w.g, "T1", { ownPid: process.pid }), ["reply", "cancel_delivery"]);   // the ship was recalled, so the owner may say something new before the next one
    assert.equal(w.g.db.all("decisions.pending").length, 0);
    assert.equal(w.g.db.all("voyages.inFlight").length, 0);

    resumeTraffic(w.g, { target: "system", id: w.systemId });
    assert.deepEqual(availableActions(w.g, "T1", { ownPid: process.pid }).includes("send"), true);
    const again = await sendDelivery(w.g, { taskId: "T1" });
    assert.equal(again.moonStatus, "audited"); assert.equal(again.audit.verdict, "clean");
    const before = dumpProjections(w.g.db); rebuild(w.g.db);
    assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
    w.cleanup();
  });
}
