import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { append, appendAll, rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { assignMoon } from "../../dist/server/commands/assign.js";
import { sendCustoms } from "../../dist/server/commands/customs.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { planetActions, planetState } from "../../dist/server/commands/planets.js";
import { hqWorktree, sendSupplies, sendTransfer } from "../../dist/server/commands/transfer.js";
import { plan, planWithHolds } from "../../dist/server/scheduler/plan.js";
import { fuelPatch } from "../fixtures/world.mjs";
import { addMoon, landMoon, startStreams, worldWithStreams } from "../fixtures/waterfall.mjs";
import { writeSpec } from "../helpers.mjs";

const action = (name, planetId) => ({ action: name, taskId: "", first: false, planetId });
const ctx = (rung) => ({ ownPid: process.pid, rung });
const events = (g) => g.db.all("events.all").map(rowToEvent);
const planet = (w, stream) => w.g.db.get("planets.byId", { id: w.planetOf(stream) });
const hqBranch = (w) => w.g.db.get("systems.byId", { id: w.systemId }).integration_branch;
function stable(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); }
async function until(fn, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`); await delay(20); }
}
const post = async (x, name, body) => {
  const response = await x.api(`/api/commands/${name}`, { method: "POST", body });
  assert.ok(response.status === 200 || response.status === 202, `${name}: ${response.status} ${response.text}`);
  return response;
};
const shared = (id, content) => ({ id, writes: [{ path: "src/shared/x.js", content }] });
async function collisionWorld() {
  const w = await worldWithStreams([
    { id: "A", territory: ["src/shared/**"], moons: [shared("A1", "export const x = 'a';\n")] },
    { id: "B", territory: ["src/shared/**"], moons: [shared("B1", "export const x = 'b';\n")] },
  ]);
  await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("A") }); await landMoon(w, "B1");
  return w;
}
async function launchOpenCarry(w, direction, ownerPid) {
  await landMoon(w, "A1");
  const completed = sendTransfer(w.g, { planetId: w.planetOf("A") });
  const old = w.g.db.get("voyages.byId", { id: completed.voyageId });
  const voyageId = `${old.ship_id}/A/carry/99`;
  appendAll(w.g.db, () => [{
    kind: "voyage.launched", system_id: w.systemId, planet_id: w.planetOf("A"), voyage_id: voyageId,
    ship_id: old.ship_id, provider: "hq", payload: { role: "carry", round: 99, provider: "hq", ship_id: old.ship_id,
      to: direction, owner_pid: ownerPid },
  }]);
  return voyageId;
}

test("planet transfers and supplies are planned at automated rungs without limiter holds", async () => {
  const w = await worldWithStreams([
    { id: "A", moons: [{ id: "A1" }] },
    { id: "C", dependsOn: ["A"], moons: [{ id: "C1" }] },
  ]);
  try {
    await landMoon(w, "A1");
    for (const rung of ["verdicts", "roundabout"]) assert.deepEqual(plan(w.g, ctx(rung))[0], action("transfer", w.planetOf("A")));
    assert.deepEqual(plan(w.g, ctx("manual")), []);
    sendTransfer(w.g, { planetId: w.planetOf("A") });
    for (const rung of ["verdicts", "roundabout"]) {
      const supply = plan(w.g, ctx(rung)).find((a) => a.action === "supply" && a.planetId === w.planetOf("C"));
      assert.deepEqual(supply, action("supply", w.planetOf("C")));
    }
    assert.deepEqual(plan(w.g, ctx("manual")), []);
    const planned = planWithHolds(w.g, ctx("roundabout"));
    assert.equal(planned.holds.some((hold) => hold.taskId === w.planetOf("C")), false);
    stable(w);
  } finally { w.cleanup(); }
});

test("every planet action precedes dock, inspect and send moon actions", async () => {
  const w = await worldWithStreams([
    { id: "A", moons: [{ id: "A1" }] },
    { id: "M", moons: [{ id: "DOCK" }, { id: "INSPECT" }, { id: "SEND" }] },
  ]);
  try {
    await landMoon(w, "A1");
    await sendDelivery(w.g, { taskId: "DOCK" }); await sendCustoms(w.g, { taskId: "DOCK" });
    await sendDelivery(w.g, { taskId: "INSPECT" });
    const planned = plan(w.g, ctx("roundabout"));
    const planetIndexes = planned.map((a, i) => a.planetId ? i : -1).filter((i) => i >= 0);
    const moonIndexes = planned.map((a, i) => a.taskId ? i : -1).filter((i) => i >= 0);
    assert.ok(planetIndexes.length > 0);
    assert.ok(Math.max(...planetIndexes) < Math.min(...moonIndexes));
    assert.ok(planned.some((a) => a.action === "dock" && a.taskId === "DOCK"));
    assert.ok(planned.some((a) => a.action === "inspect" && a.taskId === "INSPECT"));
    assert.ok(planned.some((a) => a.action === "send" && a.taskId === "SEND"));
    stable(w);
  } finally { w.cleanup(); }
});

test("a ship adrift is not planned even while the owner's reply remains available", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(w, "A1");
    const merge = w.g.git.mergeNoFF.bind(w.g.git); let once = true;
    w.g.git.mergeNoFF = (...args) => { if (once) { once = false; throw new Error("lost"); } return merge(...args); };
    assert.equal(sendTransfer(w.g, { planetId: w.planetOf("A") }).outcome, "adrift");
    assert.deepEqual(planetActions(w.g, w.planetOf("A")), ["transfer"]);
    for (const rung of ["manual", "verdicts", "roundabout"]) assert.equal(plan(w.g, ctx(rung)).some((a) => a.planetId === w.planetOf("A")), false);
    stable(w);
  } finally { w.cleanup(); }
});

test("a reconciliation moon gets its first delivery while its planet gets no action", async () => {
  const w = await collisionWorld();
  try {
    const result = sendTransfer(w.g, { planetId: w.planetOf("B") });
    assert.equal(result.outcome, "turned_back");
    const planned = plan(w.g, ctx("roundabout"));
    assert.ok(planned.some((a) => a.action === "send" && a.taskId === result.taskId && a.first === true));
    assert.equal(planned.some((a) => a.planetId === w.planetOf("B")), false);
    stable(w);
  } finally { w.cleanup(); }
});

test("a reconciliation moon on a planet that is due supplies still gets its first delivery", async () => {
  const w = await worldWithStreams([
    { id: "A", territory: ["src/shared/**"], moons: [shared("A1", "export const x = 'a1';\n")] },
    { id: "C", dependsOn: ["A"], territory: ["src/shared/**", "src/C/**"], moons: [] },
  ]);
  try {
    await landMoon(w, "A1");
    sendTransfer(w.g, { planetId: w.planetOf("A") });
    sendSupplies(w.g, { planetId: w.planetOf("C") });
    addMoon(w, "C", shared("C1", "export const x = 'c1';\n"));
    await landMoon(w, "C1");
    addMoon(w, "A", shared("A2", "export const x = 'a2';\n"));
    await landMoon(w, "A2");
    sendTransfer(w.g, { planetId: w.planetOf("A") });
    addMoon(w, "C", { id: "C2" });
    const r = sendSupplies(w.g, { planetId: w.planetOf("C") });
    assert.equal(r.outcome, "turned_back");
    assert.equal(planetState(w.g, w.planetOf("C")).supplyDue, true);
    const planned = plan(w.g, ctx("roundabout"));
    assert.ok(planned.some((a) => a.action === "send" && a.taskId === r.taskId && a.first === true));
    assert.equal(planned.some((a) => a.taskId === "C2"), false);
    assert.equal(planned.some((a) => a.planetId === w.planetOf("C")), false);
    stable(w);
  } finally { w.cleanup(); }
});

test("open carry voyages are recovered only when their owner is this process or dead", async () => {
  for (const [direction, ownerPid, expected] of [
    ["hq", 2147483646, "transfer"],
    ["hq", process.ppid, null],
    ["planet", 2147483646, "supply"],
  ]) {
    const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
    try {
      await launchOpenCarry(w, direction, ownerPid);
      const planned = plan(w.g, ctx("verdicts")).filter((a) => a.planetId === w.planetOf("A"));
      assert.deepEqual(planned, expected ? [action(expected, w.planetOf("A"))] : []);
      stable(w);
    } finally { w.cleanup(); }
  }
});

test("roundabout runs a three-stream waterfall without another command", async () => {
  const x = await startStreams([
    { id: "A", moons: [{ id: "A1" }] },
    { id: "B", moons: [{ id: "B1" }] },
    { id: "C", dependsOn: ["A", "B"], moons: [{ id: "C1" }] },
  ], (config) => { config.automation.level = "roundabout"; }, { server: { pollMs: 20, schedulerTickMs: 100 } });
  try {
    await until(() => ["A1", "B1", "C1"].every((id) => x.w.g.db.get("moons.byTask", { task_id: id })?.status === "merged"));
    await until(() => events(x.w.g).filter((e) => e.kind === "planet.delivered").length === 3);
    const log = events(x.w.g);
    assert.ok(["A1", "B1", "C1"].every((id) => x.w.g.db.get("moons.byTask", { task_id: id }).status === "merged"));
    const delivered = log.filter((e) => e.kind === "planet.delivered");
    const supplied = log.find((e) => e.kind === "planet.supplied" && e.planet_id === x.w.planetOf("C"));
    assert.equal(delivered.length, 3);
    assert.ok(supplied.id > Math.max(...delivered.filter((e) => e.planet_id !== x.w.planetOf("C")).map((e) => e.id)));
    const cLaunch = log.find((e) => e.kind === "voyage.launched" && e.task_id === "C1" && e.payload.role === "implement");
    assert.ok(cLaunch.id > supplied.id);
    const acted = log.filter((e) => e.kind === "scheduler.acted" && (e.payload.action === "transfer" || e.payload.action === "supply"));
    assert.deepEqual(acted.map((e) => e.payload.action).sort(), ["supply", "transfer", "transfer", "transfer"]);
    assert.ok(acted.every((e) => e.payload.planet_id && !("task_id" in e.payload)));
    assert.deepEqual(new Set(delivered.map((e) => e.planet_id)), new Set([x.w.planetOf("A"), x.w.planetOf("B"), x.w.planetOf("C")]));
    assert.ok(x.w.git("ls-tree", "-r", "--name-only", hqBranch(x.w)).split(/\r?\n/).includes("src/A/A1.js"));
    assert.ok(x.w.git("ls-tree", "-r", "--name-only", planet(x.w, "C").branch).split(/\r?\n/).includes("src/A/A1.js"));
    await x.srv.close(); stable(x.w);
  } finally { await x.close(); }
});

test("verdicts transfers upstream cargo and supplies the dependent planet without another command", async () => {
  const x = await startStreams([
    { id: "A", moons: [{ id: "A1" }] }, { id: "B", moons: [{ id: "B1" }] },
    { id: "C", dependsOn: ["A", "B"], moons: [{ id: "C1" }] },
  ], (config) => { config.automation.level = "verdicts"; }, { server: { pollMs: 20, schedulerTickMs: 100 } });
  try {
    await post(x, "delivery.send", { taskId: "A1" }); await post(x, "delivery.send", { taskId: "B1" });
    await until(() => events(x.w.g).filter((e) => e.kind === "planet.delivered" && [x.w.planetOf("A"), x.w.planetOf("B")].includes(e.planet_id)).length === 2);
    await until(() => events(x.w.g).some((e) => e.kind === "planet.supplied" && e.planet_id === x.w.planetOf("C")));
    assert.equal(x.w.g.db.get("moons.byTask", { task_id: "C1" }).status, "emitted");
    assert.equal(events(x.w.g).some((e) => e.kind === "voyage.launched" && e.task_id === "C1"), false);
    await post(x, "delivery.send", { taskId: "C1" });
    await until(() => events(x.w.g).some((e) => e.kind === "planet.delivered" && e.planet_id === x.w.planetOf("C")));
    await x.srv.close(); stable(x.w);
  } finally { await x.close(); }
});

test("a refused transfer is reported once until the planet changes, then retried", async () => {
  const x = await startStreams([{ id: "A", moons: [{ id: "A1" }] }],
    (config) => { config.automation.level = "roundabout"; }, { server: { pollMs: 20, schedulerTickMs: 100 } });
  const stray = path.join(hqWorktree(x.w.g, x.w.systemId), "stray.txt");
  try {
    fs.writeFileSync(stray, "stray\n");
    await until(() => events(x.w.g).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "transfer").length === 1);
    await delay(450);
    let acted = events(x.w.g).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "transfer" && e.planet_id === x.w.planetOf("A"));
    assert.equal(acted.length, 1);
    const snapshot = (await x.api("/api/snapshot")).json;
    const failures = snapshot.failures.filter((f) => f.taskId === x.w.planetOf("A") && f.message.startsWith(`the scheduler could not send the transfer for ${x.w.planetOf("A")}: `));
    assert.equal(failures.length, 1);
    assert.equal(events(x.w.g).some((e) => e.kind === "moon.adrift"), false);
    fs.rmSync(stray);
    addMoon(x.w, "A", { id: "A2" });
    await until(() => x.w.g.db.get("moons.byTask", { task_id: "A2" })?.status === "merged");
    await until(() => events(x.w.g).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "transfer" && e.planet_id === x.w.planetOf("A")).length === 2);
    await until(() => events(x.w.g).filter((e) => e.kind === "planet.delivered" && e.planet_id === x.w.planetOf("A")).length === 1);
    acted = events(x.w.g).filter((e) => e.kind === "scheduler.acted" && e.payload.action === "transfer" && e.planet_id === x.w.planetOf("A"));
    assert.equal(acted.length, 2);
    await x.srv.close(); stable(x.w);
  } finally { if (fs.existsSync(stray)) fs.rmSync(stray); await x.close(); }
});

test("new upstream cargo supplies a dependent planet while its delivery remains in flight", async () => {
  const x = await startStreams([
    { id: "A", moons: [{ id: "A1" }] }, { id: "C", dependsOn: ["A"], moons: [{ id: "C1" }] },
  ], (config) => { config.automation.level = "manual"; }, { server: { pollMs: 20, schedulerTickMs: 100 } });
  try {
    fs.writeFileSync(path.join(x.w.scriptsDir, "w-C1.json"), JSON.stringify({ name: "w-C1", role: "implement", steps: [
      { delay_ms: 15000, text: "working" }, { write: { path: "src/C/C1.js", content: "export const v = 'C1';\n" } }, { done: { status: "IMPLEMENTED" } },
    ] }));
    const a2 = writeSpec(x.w.dir, "A2");
    x.w.git("add", "-A");
    x.w.git("commit", "-qm", "spec A2");
    await post(x, "config.automation", { level: "roundabout" });
    await until(() => events(x.w.g).some((e) => e.kind === "voyage.launched" && e.task_id === "C1" && e.payload.role === "implement"));
    assignMoon(x.w.g, { planetId: x.w.planetOf("A"), specPath: a2 });
    await until(() => events(x.w.g).filter((e) => e.kind === "planet.supplied" && e.planet_id === x.w.planetOf("C")).length === 2);
    const secondSupply = events(x.w.g).filter((e) => e.kind === "planet.supplied" && e.planet_id === x.w.planetOf("C"))[1];
    const flying = x.w.g.db.all("voyages.byTask", { task_id: "C1" }).at(-1);
    assert.ok(["launched", "working"].includes(flying.status));
    const deliveredA = events(x.w.g).filter((e) => e.kind === "planet.delivered" && e.planet_id === x.w.planetOf("A"));
    assert.equal(deliveredA.length, 2);
    assert.ok(secondSupply.id > deliveredA[1].id);
    await until(() => x.w.g.db.get("moons.byTask", { task_id: "C1" }).status === "merged");
    await until(() => events(x.w.g).some((e) => e.kind === "planet.delivered" && e.planet_id === x.w.planetOf("C")));
    const cFiles = x.w.git("ls-tree", "-r", "--name-only", planet(x.w, "C").branch).split(/\r?\n/);
    assert.ok(cFiles.includes("src/lib/thing.test.js"));
    assert.ok(cFiles.includes("src/C/C1.js"));
    assert.equal(events(x.w.g).some((e) => e.kind === "decision.opened"), false);
    await x.srv.close(); stable(x.w);
  } finally { await x.close(); }
});

test("a collision is reconciled and delivered unattended without a decision", async () => {
  const x = await startStreams([
    { id: "A", territory: ["src/shared/**"], moons: [shared("A1", "export const x = 'a';\n")] },
    { id: "B", territory: ["src/shared/**"], moons: [shared("B1", "export const x = 'b';\n")] },
  ], (config) => { config.automation.level = "manual"; }, { server: { pollMs: 20, schedulerTickMs: 100 } });
  try {
    fs.writeFileSync(path.join(x.w.scriptsDir, "happy.json"), JSON.stringify({ name: "happy", role: "implement", steps: [
      { write: { path: "src/shared/x.js", content: "export const x = 'resolved';\n" } }, { done: { status: "IMPLEMENTED" } },
    ] }));
    await post(x, "config.automation", { level: "roundabout" });
    await until(() => events(x.w.g).filter((e) => e.kind === "voyage.turned_back").length === 1);
    const reconcile = await until(() => x.w.g.db.all("moons.byPlanet", { planet_id: x.w.planetOf("B") }).find((m) => m.reconciles));
    await until(() => x.w.g.db.get("moons.byTask", { task_id: reconcile.task_id }).status === "merged");
    await until(() => events(x.w.g).some((e) => e.kind === "planet.delivered" && e.planet_id === x.w.planetOf("B")));
    assert.equal(events(x.w.g).filter((e) => e.kind === "voyage.turned_back").length, 1);
    assert.equal(x.w.g.db.all("decisions.pending").length, 0);
    assert.equal(events(x.w.g).some((e) => e.kind === "decision.opened"), false);
    await x.srv.close(); stable(x.w);
  } finally { await x.close(); }
});

test("waiting dependencies, due supplies and dry pools gate only the actions they should", async () => {
  const w = await worldWithStreams([
    { id: "A", moons: [{ id: "A1" }] },
    { id: "C", dependsOn: ["A"], moons: [{ id: "C1" }] },
  ], fuelPatch());
  try {
    assert.equal(plan(w.g, ctx("roundabout")).some((a) => a.taskId === "C1"), false, "waiting on stream A");
    await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("A") });
    assert.equal(plan(w.g, ctx("roundabout")).some((a) => a.taskId === "C1"), false, "supplies are due");
    sendSupplies(w.g, { planetId: w.planetOf("C") });
    assert.ok(plan(w.g, ctx("roundabout")).some((a) => a.taskId === "C1" && a.action === "send"));
    addMoon(w, "A", { id: "A2" }); await landMoon(w, "A2");
    append(w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: "2099-01-01T00:00:00.000Z", voyage_id: "dry" } });
    const dry = planWithHolds(w.g, ctx("roundabout"));
    assert.ok(dry.actions.some((a) => a.action === "transfer" && a.planetId === w.planetOf("A")));
    assert.equal(dry.holds.some((hold) => hold.taskId === w.planetOf("A") || hold.taskId === w.planetOf("C")), false);
    stable(w);
  } finally { w.cleanup(); }
});
