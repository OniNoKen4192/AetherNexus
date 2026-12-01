// The ground stop end to end: the owner stops an effort, ships in flight come back, nothing is sent there, the rest of
// the galaxy carries on, and after the lift the stopped effort carries on by itself (or waits for the owner at `manual`).
// The rules themselves are tested where they live (tests/server/traffic*.test.mjs, recall.test.mjs,
// scheduler-traffic.test.mjs); these tests are about the whole thing holding together through the HTTP surface.
// Fake provider only (tests/fixtures/waterfall.mjs pins the roles). A flying ship learns of a stop from the database
// within RECALL_POLL_MS (1 s; the server and the CLI use the default), so the slow scripts here wait longer than that.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { appendAll, rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { availableActions } from "../../dist/server/commands/query.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { sendTransfer } from "../../dist/server/commands/transfer.js";
import { addMoon, landMoon, startStreams } from "../fixtures/waterfall.mjs";
import { worldWithMoon } from "../fixtures/world.mjs";
import { repoRoot } from "../helpers.mjs";

const FAST = { server: { pollMs: 20, schedulerTickMs: 200 } };
const at = (level) => (c) => { c.automation.level = level; };
async function until(fn, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`); await delay(20); }
}
const events = (g) => g.db.all("events.all").map(rowToEvent);
const post = (x, name, body) => x.api(`/api/commands/${name}`, { method: "POST", body });
async function ok(x, name, body) {
  const response = await post(x, name, body);
  assert.ok(response.status === 200 || response.status === 202, `${name}: ${response.status} ${response.text}`);
  return response;
}
const moon = (g, taskId) => g.db.get("moons.byTask", { task_id: taskId });
const inFlight = (g) => g.db.all("voyages.inFlight");
const delivered = (g, planetId) => events(g).some((e) => e.kind === "planet.delivered" && e.planet_id === planetId);
/** Makes a waterfall moon's delivery take `ms` (0: at once). Its script is read when the ship flies. */
function pace(w, taskId, ms) {
  const file = path.join(w.scriptsDir, `w-${taskId}.json`);
  const script = JSON.parse(fs.readFileSync(file, "utf8"));
  if (ms > 0) script.steps[0].delay_ms = ms; else delete script.steps[0].delay_ms;
  fs.writeFileSync(file, JSON.stringify(script));
}
async function finish(x) {
  await x.srv.close();
  const before = dumpProjections(x.w.g.db); rebuild(x.w.g.db);
  assert.equal(dumpProjections(x.w.g.db), before, "rebuild byte-equal");
}

test("done-when: a stop on one of two systems in flight", async () => {
  const x = await startStreams([{ id: "A", moons: [{ id: "A1" }] }], at("manual"), FAST);
  try {
    const g = x.w.g;
    // a second system with its own stream, set up before anything flies (addMoon commits a spec to the main tree)
    const { systemId: other } = createSystem(g, { slug: "other", title: "Other", brief: "fixture", seed: 2 });
    const { planetId: otherPlanet } = assignPlanet(g, { systemId: other, streamId: "Z", mission: "Z", territory: ["src/Z/**"], dependsOn: [] });
    addMoon({ ...x.w, planetOf: () => otherPlanet }, "Z", { id: "Z1" });
    pace(x.w, "A1", 6000); pace(x.w, "Z1", 1500);

    await ok(x, "config.automation", { level: "roundabout" });
    await until(() => inFlight(g).length === 2, 15000);
    const stopped = await ok(x, "traffic.stop", { target: "system", id: x.w.systemId, note: "wrong auth model" });
    assert.equal(stopped.json.result.inFlight, 1, "one ship is flying for the stopped system");
    const stopEvent = events(g).find((e) => e.kind === "traffic.stopped");

    // the ship comes back within the recall poll (1 s) plus the time its adapter needs to stop
    await until(() => moon(g, "A1").status === "awaiting_pickup", 5000);
    const [flight] = g.db.all("voyages.byTask", { task_id: "A1" });
    assert.equal(flight.status, "recalled");
    assert.equal(g.db.get("ships.byId", { id: flight.ship_id }).status, "idle");
    pace(x.w, "A1", 0);

    // the other system runs to its Fleet HQ while the stop stands, and nothing is sent to the stopped one
    await until(() => delivered(g, otherPlanet), 60000);
    assert.equal(moon(g, "Z1").status, "merged");
    await delay(600);   // three scheduler ticks
    assert.equal(moon(g, "A1").status, "awaiting_pickup");
    assert.deepEqual(events(g).filter((e) => e.kind === "voyage.launched" && e.system_id === x.w.systemId && e.id > stopEvent.id), []);
    assert.deepEqual(g.db.all("decisions.pending"), []);

    // lifted: the stopped system carries on by itself, to Fleet HQ, with no further command
    await ok(x, "traffic.resume", { target: "system", id: x.w.systemId });
    await until(() => delivered(g, x.w.planetOf("A")), 60000);
    assert.equal(moon(g, "A1").status, "merged");
    const log = events(g);
    assert.deepEqual(log.filter((e) => e.kind === "decision.opened"), [], "nobody was asked anything, throughout");
    assert.deepEqual(log.filter((e) => e.kind.startsWith("traffic.")).map((e) => e.kind), ["traffic.stopped", "traffic.resumed"]);
    assert.equal(log.filter((e) => e.kind === "voyage.recalled").length, 1);
    assert.equal(g.db.all("stops.standing").length, 0);
    await finish(x);
  } finally { await x.close(); }
});

test("a ship flown by another process is recalled", async () => {
  // The child is a separate `nexus delivery send`; the stop is issued from this process. They share only the database.
  const w = await worldWithMoon("slow");
  const scriptsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-ground-stop-"));
  try {
    const slow = JSON.parse(fs.readFileSync(path.join(repoRoot, "tests", "fixtures", "scripts", "slow.json"), "utf8"));
    slow.steps[2].delay_ms = 8000;
    fs.writeFileSync(path.join(scriptsDir, "slow.json"), JSON.stringify(slow));
    const child = spawn(process.execPath, [path.join(repoRoot, "dist", "cli", "main.js"), "delivery", "send", "T1", "--provider", "fake", "--quiet"],
      { cwd: w.dir, env: { ...process.env, NEXUS_FAKE_SCRIPTS: scriptsDir }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", (text) => { out += text; }); child.stderr.on("data", (text) => { err += text; });
    const closed = new Promise((resolve) => child.on("close", resolve));
    await until(() => inFlight(w.g).length === 1, 15000);
    assert.equal(stopTraffic(w.g, { target: "moon", id: "T1", note: "spec is wrong" }).inFlight, 1);
    const code = await closed;
    assert.equal(code, 2, err);
    assert.match(out, /^recalled: ground stop on moon T1/);
    assert.equal(moon(w.g, "T1").status, "awaiting_pickup");
    const [flight] = w.g.db.all("voyages.byTask", { task_id: "T1" });
    assert.equal(flight.status, "recalled");
    assert.equal(w.g.db.get("ships.byId", { id: flight.ship_id }).status, "idle");
    assert.deepEqual(w.g.db.all("decisions.pending"), []);
    const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild byte-equal");
  } finally { fs.rmSync(scriptsDir, { recursive: true, force: true }); w.cleanup(); }
});

test("a transfer in progress when the stop arrives finishes; the next is refused", async () => {
  const x = await startStreams([{ id: "A", moons: [{ id: "A1" }] }, { id: "B", moons: [{ id: "B1" }] }], at("manual"), FAST);
  try {
    const g = x.w.g;
    await landMoon(x.w, "A1"); await landMoon(x.w, "B1");
    // A's transfer was begun by a process that died: its voyage is still open (the set-up of tests/server/scheduler-transfers.test.mjs)
    const first = sendTransfer(g, { planetId: x.w.planetOf("A") });
    const ship = g.db.get("voyages.byId", { id: first.voyageId }).ship_id;
    const open = `${ship}/A/carry/99`;
    appendAll(g.db, () => [{ kind: "voyage.launched", system_id: x.w.systemId, planet_id: x.w.planetOf("A"), voyage_id: open, ship_id: ship, provider: "hq",
      payload: { role: "carry", round: 99, provider: "hq", ship_id: ship, to: "hq", owner_pid: 2147483646 } }]);

    await ok(x, "traffic.stop", { target: "system", id: x.w.systemId });
    assert.equal((await post(x, "transfer.send", { planetId: x.w.planetOf("A") })).status, 200, "the open transfer is finished under the stop");
    assert.notEqual(g.db.get("voyages.byId", { id: open }).status, "launched");
    const before = g.db.get("events.maxId").id;
    const refused = await post(x, "transfer.send", { planetId: x.w.planetOf("B") });
    assert.equal(refused.status, 409); assert.match(refused.text, /ground stop on system/);
    assert.equal(g.db.get("events.maxId").id, before, "a refused transfer writes nothing");

    await ok(x, "traffic.resume", { target: "system", id: x.w.systemId });
    assert.equal((await ok(x, "transfer.send", { planetId: x.w.planetOf("B") })).json.result.outcome, "docked");
    assert.ok(delivered(g, x.w.planetOf("B")));
    await finish(x);
  } finally { await x.close(); }
});

test("at manual nothing moves after the lift", async () => {
  const x = await startStreams([{ id: "A", moons: [{ id: "A1" }] }], at("manual"), FAST);
  try {
    const g = x.w.g;
    pace(x.w, "A1", 6000);
    assert.equal((await ok(x, "delivery.send", { taskId: "A1" })).status, 202);
    await until(() => inFlight(g).length === 1, 15000);
    await ok(x, "traffic.stop", { target: "moon", id: "A1" });
    await until(() => moon(g, "A1").status === "awaiting_pickup", 5000);
    assert.deepEqual(availableActions(g, "A1", { ownPid: process.pid }).filter((a) => a === "send"), [], "no pickup is offered under the stop");

    await ok(x, "traffic.resume", { target: "moon", id: "A1" });
    await delay(600);   // three scheduler ticks: at manual the server sends nothing
    assert.equal(moon(g, "A1").status, "awaiting_pickup");
    assert.equal(g.db.all("voyages.byTask", { task_id: "A1" }).length, 1);
    assert.ok(availableActions(g, "A1", { ownPid: process.pid }).includes("send"), "the pickup is the owner's to send");
    assert.deepEqual(g.db.all("decisions.pending"), []);
    await finish(x);
  } finally { await x.close(); }
});

test("rebuild is byte-equal after the whole scenario", async () => {
  // Stops on two levels at once, a recall, a cancel that lifts the moon's own stop, a lift, and work resumed afterwards.
  const x = await startStreams([{ id: "A", moons: [{ id: "A1" }, { id: "A2" }] }], at("manual"), FAST);
  try {
    const g = x.w.g;
    pace(x.w, "A1", 6000);
    await ok(x, "delivery.send", { taskId: "A1" });
    await until(() => inFlight(g).length === 1, 15000);
    await ok(x, "traffic.stop", { target: "moon", id: "A1", note: "first" });
    await ok(x, "traffic.stop", { target: "galaxy", note: "second" });
    await until(() => moon(g, "A1").status === "awaiting_pickup", 5000);
    assert.equal((await x.api("/api/snapshot")).json.stops.length, 2);

    await ok(x, "delivery.cancel", { taskId: "A1" });   // lifts A1's own stop; all traffic stays stopped
    const standing = (await x.api("/api/snapshot")).json.stops;
    assert.deepEqual(standing.map((s) => s.target_kind), ["galaxy"]);
    const refused = await post(x, "delivery.send", { taskId: "A2" });
    assert.equal(refused.status, 409); assert.match(refused.text, /ground stop on all traffic/);

    await ok(x, "traffic.resume", { target: "galaxy" });
    await ok(x, "delivery.send", { taskId: "A2" });
    await until(() => moon(g, "A2").status === "audited", 30000);
    const kinds = events(g).filter((e) => e.kind.startsWith("traffic.") || e.kind === "voyage.recalled").map((e) => e.kind);
    assert.deepEqual(kinds.filter((k) => k === "traffic.stopped").length, 2);
    assert.deepEqual(kinds.filter((k) => k === "traffic.resumed").length, 2);
    assert.equal(kinds.filter((k) => k === "voyage.recalled").length, 1);
    await finish(x);
  } finally { await x.close(); }
});
