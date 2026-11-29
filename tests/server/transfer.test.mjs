// A transfer carries a planet's cargo to Fleet HQ (the system's integration branch); a supply run carries what a
// dependent planet needs from Fleet HQ back out. Both are ships of Fleet HQ's own fleet, fly no model, and are over in
// one step. Every galaxy here runs on the fake provider only (tests/fixtures/waterfall.mjs pins the roles).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams, addMoon, landMoon } from "../fixtures/waterfall.mjs";
import { appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { openGalaxy } from "../../dist/server/galaxy.js";
import { Refusal } from "../../dist/server/errors.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { recoverStrandedShips } from "../../dist/server/commands/park.js";
import { planetActions, planetState } from "../../dist/server/commands/planets.js";
import { hqWorktree, sendSupplies, sendTransfer } from "../../dist/server/commands/transfer.js";

const log = (g) => g.db.raw.prepare("SELECT * FROM events ORDER BY id").all().map(rowToEvent);
const kinds = (g, from = 0) => log(g).filter((e) => e.id > from && e.kind !== "voyage.event").map((e) => e.kind);
const lastId = (g) => g.db.get("events.maxId").id;
const voyage = (g, id) => g.db.get("voyages.byId", { id });
const ship = (g, id) => g.db.get("ships.byId", { id });
const planet = (w, stream) => w.g.db.get("planets.byId", { id: w.planetOf(stream) });
const hqBranch = (w) => w.g.db.get("systems.byId", { id: w.systemId }).integration_branch;
const has = (w, branch, file) => w.git("ls-tree", "-r", "--name-only", branch).split(/\r?\n/).includes(file);
const merges = (w, branch) => w.git("log", "--merges", "--first-parent", "--format=%s", branch).split(/\r?\n/).filter(Boolean);
function stable(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); }
/** The next insert of each of these event kinds throws, once each: the process "dies" there. Returns the undo. */
function dieAt(w, ...eventKinds) {
  const run = w.g.db.run.bind(w.g.db); const left = new Set(eventKinds);
  w.g.db.run = (name, params) => {
    if (name === "events.insert" && left.has(params.kind)) { left.delete(params.kind); throw new Error("the process died here"); }
    return run(name, params);
  };
  return () => { w.g.db.run = run; };
}
const oneStream = () => worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
const waterfall = () => worldWithStreams([
  { id: "A", moons: [{ id: "A1" }] }, { id: "B", moons: [{ id: "B1" }] }, { id: "C", dependsOn: ["A", "B"], moons: [{ id: "C1" }] },
]);

test("a transfer carries a planet's cargo to Fleet HQ", async () => {
  const w = await oneStream();
  try {
    await landMoon(w, "A1");
    const from = lastId(w.g); const tip = w.g.git.revParse(planet(w, "A").branch);
    const r = sendTransfer(w.g, { planetId: w.planetOf("A") });
    assert.equal(r.outcome, "docked");
    assert.deepEqual(kinds(w.g, from), ["ship.commissioned", "voyage.launched", "voyage.docked", "planet.delivered", "ship.released"]);
    const tail = log(w.g).filter((e) => e.kind !== "voyage.event").slice(-3);
    assert.deepEqual(tail.map((e) => e.id), [tail[0].id, tail[0].id + 1, tail[0].id + 2], "the dock, the arrival and the release are one step");
    const v = voyage(w.g, r.voyageId);
    assert.deepEqual([v.role, v.direction, v.status, v.provider, v.moon_id, v.task_id], ["carry", "hq", "docked", "hq", null, null]);
    assert.match(r.voyageId, /\/A\/carry\/1$/);
    const s = ship(w.g, v.ship_id);
    assert.deepEqual([s.fleet, s.faction, s.job, s.status, s.voyage_count], ["hq", "hq", "transfer", "idle", 1]);
    assert.notEqual(JSON.parse(s.formation).id, "plain", "the catalogue dresses a transfer ship");
    assert.equal(w.g.git.isAncestor(tip, hqBranch(w)), true, "the planet's work is on the integration branch");
    assert.equal(has(w, hqBranch(w), "src/A/A1.js"), true);
    assert.equal(w.g.git.revParse(hqBranch(w)), r.mergeSha);
    const p = planet(w, "A");
    assert.equal(p.delivered_sha, tip); assert.equal(p.status, "open");
    const launched = log(w.g).find((e) => e.kind === "voyage.launched" && e.voyage_id === r.voyageId);
    assert.deepEqual([launched.payload.to, launched.payload.owner_pid, launched.payload.planet_sha], ["hq", process.pid, tip]);
    assert.ok(log(w.g).some((e) => e.kind === "voyage.event" && e.voyage_id === r.voyageId && e.payload.event.data.name === "git"), "its git commands are on the voyage");
    assert.equal(planetState(w.g, w.planetOf("A")).line, "delivered to Fleet HQ");
    assert.deepEqual(planetActions(w.g, w.planetOf("A")), []);
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("A") }), (e) => e instanceof Refusal && /holds no cargo/.test(e.message));
    assert.deepEqual(w.g.git.statusPaths(w.dir), [], "the owner's tree is untouched");
    stable(w);
  } finally { w.cleanup(); }
});

test("a transfer refuses while a delivery is still out, and for a planet that is not there", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }, { id: "A2" }] }, { id: "B", moons: [] }]);
  try {
    await landMoon(w, "A1");
    const n = lastId(w.g);
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("A") }), (e) => e instanceof Refusal && /a delivery to moon A2 is still out/.test(e.message));
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("B") }), /holds no cargo/);
    assert.throws(() => sendSupplies(w.g, { planetId: w.planetOf("B") }), /needs no supplies/);
    assert.throws(() => sendTransfer(w.g, { planetId: `${w.systemId}/Nowhere` }), /does not exist/);
    assert.equal(lastId(w.g), n, "a refusal appends nothing");
    stable(w);
  } finally { w.cleanup(); }
});

test("a second moon after a transfer is new cargo; the idle ship of the same weight flies again", async () => {
  const w = await oneStream();
  try {
    await landMoon(w, "A1");
    const first = sendTransfer(w.g, { planetId: w.planetOf("A") });
    addMoon(w, "A", { id: "A2" });
    assert.deepEqual(planetActions(w.g, w.planetOf("A")), []);
    await landMoon(w, "A2");
    assert.deepEqual(planetActions(w.g, w.planetOf("A")), ["transfer"]);
    const from = lastId(w.g);
    const second = sendTransfer(w.g, { planetId: w.planetOf("A") });
    assert.equal(second.outcome, "docked");
    assert.match(second.voyageId, /\/A\/carry\/2$/);
    assert.deepEqual(kinds(w.g, from), ["voyage.launched", "voyage.docked", "planet.delivered", "ship.released"], "no new ship");
    assert.equal(voyage(w.g, second.voyageId).ship_id, voyage(w.g, first.voyageId).ship_id);
    assert.equal(ship(w.g, voyage(w.g, second.voyageId).ship_id).voyage_count, 2);
    assert.equal(has(w, hqBranch(w), "src/A/A2.js"), true);
    stable(w);
  } finally { w.cleanup(); }
});

test("a supply run brings the dependencies to a waiting planet", async () => {
  const w = await waterfall();
  try {
    await landMoon(w, "A1"); await landMoon(w, "B1");
    assert.throws(() => sendSupplies(w.g, { planetId: w.planetOf("C") }), (e) => e instanceof Refusal && /the dependencies of planet \S+ have not arrived: stream A, B/.test(e.message));
    sendTransfer(w.g, { planetId: w.planetOf("A") });
    assert.throws(() => sendSupplies(w.g, { planetId: w.planetOf("C") }), /have not arrived: stream B$/);
    sendTransfer(w.g, { planetId: w.planetOf("B") });
    assert.deepEqual(planetActions(w.g, w.planetOf("C")), ["supply"]);
    const hqTip = w.g.git.revParse(hqBranch(w)); const from = lastId(w.g);
    const r = sendSupplies(w.g, { planetId: w.planetOf("C") });
    assert.equal(r.outcome, "docked");
    assert.deepEqual(kinds(w.g, from).slice(-4), ["voyage.launched", "voyage.docked", "planet.supplied", "ship.released"]);
    const v = voyage(w.g, r.voyageId);
    assert.deepEqual([v.role, v.direction, v.status], ["carry", "planet", "docked"]);
    const c = planet(w, "C");
    assert.equal(c.supplied_hq_sha, hqTip);
    assert.equal(w.g.git.isAncestor(hqTip, c.branch), true);
    for (const file of ["src/A/A1.js", "src/B/B1.js"]) {
      assert.equal(has(w, c.branch, file), true, file);
      assert.equal(fs.existsSync(path.join(w.dir, c.worktree, file)), true, `${file} is in the planet's worktree`);
    }
    assert.equal(w.g.git.revParse(hqBranch(w)), hqTip, "Fleet HQ itself did not move");
    const s = planetState(w.g, w.planetOf("C"));
    assert.deepEqual([s.supplyDue, s.waitingOn.length], [false, 0]);
    assert.throws(() => sendSupplies(w.g, { planetId: w.planetOf("C") }), /needs no supplies/);
    // the dependent's own moon builds on what arrived
    await sendDelivery(w.g, { taskId: "C1" });
    assert.equal(fs.existsSync(path.join(w.g.paths.worktrees, "C1", "src", "A", "A1.js")), true, "A's file is in C's moon worktree");
    stable(w);
  } finally { w.cleanup(); }
});

test("a planet that already holds Fleet HQ's work is recorded as supplied without a ship", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("A") });
    // assigned after its dependency was delivered: its branch is cut from an integration branch that has the work
    const { planetId } = assignPlanet(w.g, { systemId: w.systemId, streamId: "LATE", mission: "late", territory: ["src/LATE/**"], dependsOn: ["A"] });
    assert.deepEqual(planetActions(w.g, planetId), ["supply"]);
    const from = lastId(w.g); const ships = w.g.db.all("ships.all").length;
    assert.deepEqual(sendSupplies(w.g, { planetId }), { outcome: "already", voyageId: null });
    assert.deepEqual(kinds(w.g, from), ["planet.supplied"]);
    assert.equal(w.g.db.all("ships.all").length, ships);
    assert.equal(w.g.db.all("voyages.carryByPlanet", { planet_id: planetId }).length, 0);
    assert.deepEqual(planetActions(w.g, planetId), []);
    stable(w);
  } finally { w.cleanup(); }
});

test("a transfer weighs what it carries", async () => {
  const w = await worldWithStreams([
    { id: "A", moons: [{ id: "A1" }] },
    { id: "B", moons: [1, 2, 3, 4, 5].map((n) => ({ id: `B${n}` })) },
  ]);
  try {
    await landMoon(w, "A1");
    for (const n of [1, 2, 3, 4, 5]) await landMoon(w, `B${n}`);
    const light = sendTransfer(w.g, { planetId: w.planetOf("A") });
    const heavy = sendTransfer(w.g, { planetId: w.planetOf("B") });
    assert.equal(ship(w.g, voyage(w.g, light.voyageId).ship_id).weight, "light");
    assert.equal(ship(w.g, voyage(w.g, heavy.voyageId).ship_id).weight, "heavy");
    assert.notEqual(voyage(w.g, light.voyageId).ship_id, voyage(w.g, heavy.voyageId).ship_id);
    assert.ok(voyage(w.g, heavy.voyageId).cargo, "the trip carries a cargo label");
    stable(w);
  } finally { w.cleanup(); }
});

test("a transfer takes no flight slot and asks no limiter", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }, { id: "B", moons: [{ id: "B1" }] }], (c) => { c.scheduler.max_concurrent_ships = 1; });
  try {
    await landMoon(w, "A1");
    // B1's delivery takes the only slot and stays in flight
    fs.writeFileSync(path.join(w.scriptsDir, "w-B1.json"), JSON.stringify({ name: "w-B1", role: "implement", steps: [
      { delay_ms: 3000, text: "working" }, { write: { path: "src/B/B1.js", content: "export const v = 1;\n" } }, { done: { status: "IMPLEMENTED" } }] }));
    const flying = sendDelivery(w.g, { taskId: "B1" });
    for (let i = 0; i < 100 && w.g.db.all("voyages.inFlight").length === 0; i++) await sleep(20);
    assert.equal(w.g.db.all("voyages.inFlight").length, 1, "the sky is full");
    const r = sendTransfer(w.g, { planetId: w.planetOf("A") });
    assert.equal(r.outcome, "docked");
    assert.equal(log(w.g).some((e) => e.kind.startsWith("limiter.") && e.planet_id === w.planetOf("A")), false);
    await flying;
    stable(w);
  } finally { w.cleanup(); }
});

test("a carry voyage is never in flight", async () => {
  const w = await oneStream();
  try {
    await landMoon(w, "A1");
    const undo = dieAt(w, "voyage.docked", "voyage.adrift");   // leaves the voyage open, as a dead process would
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("A") }), /the process died here/);
    undo();
    const open = w.g.db.all("voyages.carryByPlanet", { planet_id: w.planetOf("A") });
    assert.deepEqual(open.map((v) => v.status), ["working"]);
    assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  } finally { w.cleanup(); }
});

for (const [name, send, stream, arrival] of [["a transfer", sendTransfer, "A", "planet.delivered"], ["a supply run", sendSupplies, "C", "planet.supplied"]]) {
  test(`${name} whose process died between the merge and its events is finished without a second merge`, async () => {
    const w = await waterfall();
    try {
      await landMoon(w, "A1"); await landMoon(w, "B1");
      if (stream === "C") { sendTransfer(w.g, { planetId: w.planetOf("A") }); sendTransfer(w.g, { planetId: w.planetOf("B") }); }
      const target = () => (stream === "C" ? planet(w, "C").branch : hqBranch(w));
      const before = merges(w, target()).length;
      const undo = dieAt(w, "voyage.docked", "voyage.adrift");
      assert.throws(() => send(w.g, { planetId: w.planetOf(stream) }), /the process died here/);
      undo();
      assert.equal(merges(w, target()).length, before + 1, "the merge itself happened");
      const left = w.g.db.all("voyages.carryByPlanet", { planet_id: w.planetOf(stream) }).at(-1);
      assert.equal(left.status, "working"); assert.equal(ship(w.g, left.ship_id).status, "assigned");
      assert.deepEqual(planetActions(w.g, w.planetOf(stream)), [], "nothing is offered while the voyage is open");
      const from = lastId(w.g);
      const r = send(w.g, { planetId: w.planetOf(stream) });
      assert.deepEqual([r.outcome, r.voyageId], ["docked", left.id], "the same voyage is finished");
      assert.deepEqual(kinds(w.g, from), ["voyage.docked", arrival, "ship.released"]);
      assert.equal(merges(w, target()).length, before + 1, "nothing was merged twice");
      assert.equal(ship(w.g, left.ship_id).status, "idle");
      assert.throws(() => send(w.g, { planetId: w.planetOf(stream) }), Refusal);
      stable(w);
    } finally { w.cleanup(); }
  });
}

test("an open voyage of a process that is still alive is left to it, and the other direction waits", async () => {
  const w = await oneStream();
  try {
    await landMoon(w, "A1");
    const undo = dieAt(w, "voyage.docked", "voyage.adrift");
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("A") }), /the process died here/);
    undo();
    const open = w.g.db.all("voyages.carryByPlanet", { planet_id: w.planetOf("A") }).at(-1);
    assert.throws(() => sendSupplies(w.g, { planetId: w.planetOf("A") }), (e) => e instanceof Refusal && /a transfer for planet \S+ is still out/.test(e.message));
    // the same voyage, as another live process would have launched it: pid 1's stand-in is our parent
    const launched = log(w.g).find((e) => e.kind === "voyage.launched" && e.voyage_id === open.id);
    w.g.db.raw.prepare("UPDATE events SET payload = ? WHERE id = ?").run(JSON.stringify({ ...launched.payload, owner_pid: process.ppid }), launched.id);
    const n = lastId(w.g);
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("A") }), (e) => e instanceof Refusal && /under way in another process/.test(e.message));
    assert.equal(lastId(w.g), n);
  } finally { w.cleanup(); }
});

test("an error that is not a conflict sets the ship adrift and asks the owner; sending again is the reply", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }, { id: "A2" }] }]);
  try {
    await landMoon(w, "A1"); await landMoon(w, "A2");
    const real = w.g.git.mergeNoFF.bind(w.g.git);
    w.g.git.mergeNoFF = () => { throw new Error("git fell over"); };
    const from = lastId(w.g);
    const r = sendTransfer(w.g, { planetId: w.planetOf("A") });
    w.g.git.mergeNoFF = real;
    assert.deepEqual([r.outcome, r.reason], ["adrift", "transfer_error"]);
    assert.deepEqual(kinds(w.g, from).slice(-3), ["voyage.adrift", "ship.adrift", "decision.opened"]);
    const parked = voyage(w.g, r.voyageId);
    assert.equal(parked.status, "adrift"); assert.equal(ship(w.g, parked.ship_id).status, "adrift");
    const p = planet(w, "A");
    assert.deepEqual([p.status, p.delivered_event_id], ["open", null], "the ship is adrift, the place is not");
    const decisions = w.g.db.all("decisions.pendingByTarget", { target_id: w.planetOf("A") });
    assert.equal(decisions.length, 1);
    assert.deepEqual([decisions[0].kind, decisions[0].target_kind], ["adrift", "planet"]);
    assert.match(decisions[0].reasoning, /git fell over/); assert.match(decisions[0].reasoning, /Sending it again is the reply/);
    const s = planetState(w.g, w.planetOf("A"));
    assert.deepEqual([s.adrift.voyageId, s.adrift.reason, s.adrift.to, s.line], [r.voyageId, "transfer_error", "hq", "transfer adrift: transfer_error"]);
    assert.deepEqual(planetActions(w.g, w.planetOf("A")), ["transfer"], "the transfer stays on offer");
    assert.throws(() => sendSupplies(w.g, { planetId: w.planetOf("A") }), /has a transfer ship adrift/);
    assert.deepEqual(w.g.git.statusPaths(hqWorktree(w.g, w.systemId)), [], "Fleet HQ's worktree is clean");

    const again = lastId(w.g);
    const second = sendTransfer(w.g, { planetId: w.planetOf("A") });
    assert.equal(second.outcome, "docked"); assert.notEqual(second.voyageId, r.voyageId);
    assert.deepEqual(kinds(w.g, again), ["voyage.superseded", "ship.released", "decision.resolved", "ship.commissioned", "voyage.launched", "voyage.docked", "planet.delivered", "ship.released"]);
    assert.equal(voyage(w.g, r.voyageId).status, "superseded");
    assert.equal(ship(w.g, parked.ship_id).status, "idle");
    assert.deepEqual(w.g.db.all("decisions.pendingByTarget", { target_id: w.planetOf("A") }), []);
    assert.equal(w.g.db.get("decisions.byId", { id: decisions[0].id }).outcome, "resent");
    assert.equal(planetState(w.g, w.planetOf("A")).adrift, null);
    assert.equal(has(w, hqBranch(w), "src/A/A2.js"), true);
    stable(w);
  } finally { w.cleanup(); }
});

test("two senders, one transfer: the launch is decided under the write lock", async () => {
  const w = await oneStream(); const other = openGalaxy(w.dir);
  try {
    await landMoon(w, "A1");
    // The second sender gets in after this one's checks and before its launch transaction.
    const transaction = w.g.db.transaction.bind(w.g.db); let raced = null;
    w.g.db.transaction = (fn) => {
      if (raced === null) raced = sendTransfer(other, { planetId: w.planetOf("A") });
      return transaction(fn);
    };
    const n = lastId(w.g);
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("A") }), (e) => e instanceof Refusal && /holds no cargo/.test(e.message));
    w.g.db.transaction = transaction;
    assert.equal(raced.outcome, "docked");
    const carried = log(w.g).filter((e) => e.id > n);
    assert.equal(carried.filter((e) => e.kind === "voyage.launched").length, 1);
    assert.equal(carried.filter((e) => e.kind === "voyage.docked").length, 1);
    assert.equal(carried.filter((e) => e.kind === "planet.delivered").length, 1);
    assert.equal(w.g.db.all("ships.all").filter((s) => s.fleet === "hq").length, 1, "no ship was commissioned for the trip that did not fly");
    assert.equal(merges(w, hqBranch(w)).length, 1);
    stable(w);
  } finally { other.close(); w.cleanup(); }
});

test("cargo that docks while a transfer is merging is not recorded as carried", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(w, "A1");
    const p = planet(w, "A"); const planetDir = path.join(w.dir, p.worktree);
    // After the merge, as another process's dock would: the planet's branch gains a commit before the arrival is recorded.
    const real = w.g.git.mergeNoFF.bind(w.g.git); let moved = false;
    w.g.git.mergeNoFF = (...args) => {
      const out = real(...args);
      if (!moved) { moved = true; fs.writeFileSync(path.join(planetDir, "src", "A", "late.js"), "late\n"); w.g.git.commitAll(planetDir, "late cargo", { name: "x", email: "x@x" }); }
      return out;
    };
    const r = sendTransfer(w.g, { planetId: w.planetOf("A") });
    w.g.git.mergeNoFF = real;
    assert.equal(r.outcome, "docked");
    assert.equal(has(w, hqBranch(w), "src/A/late.js"), true, "the late work was carried too");
    assert.equal(planet(w, "A").delivered_sha, w.g.git.revParse(p.branch), "and the record names the commit that really arrived");
    assert.equal(log(w.g).filter((e) => e.kind === "planet.delivered").length, 1);
    stable(w);
  } finally { w.cleanup(); }
});

test("a deleted Fleet HQ worktree is recreated; a dirty one refuses and merges nothing", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }]);
  try {
    await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("A") });
    const hq = path.join(w.g.paths.worktrees, w.systemId, "hq");
    assert.equal(fs.existsSync(path.join(hq, "src", "A", "A1.js")), true);
    fs.rmSync(hq, { recursive: true, force: true });
    addMoon(w, "A", { id: "A2" }); await landMoon(w, "A2");
    assert.equal(sendTransfer(w.g, { planetId: w.planetOf("A") }).outcome, "docked");
    assert.equal(fs.existsSync(path.join(hq, "src", "A", "A2.js")), true, "the worktree is back and holds the new work");

    addMoon(w, "A", { id: "A3" }); await landMoon(w, "A3");
    fs.writeFileSync(path.join(hq, "stray.txt"), "left by hand\n");
    const n = lastId(w.g); const tip = w.g.git.revParse(hqBranch(w));
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("A") }), (e) => e instanceof Refusal && /has uncommitted changes — nothing was merged/.test(e.message));
    assert.equal(lastId(w.g), n); assert.equal(w.g.git.revParse(hqBranch(w)), tip);
    assert.equal(fs.readFileSync(path.join(hq, "stray.txt"), "utf8"), "left by hand\n", "the stray file is left alone");
    fs.rmSync(path.join(hq, "stray.txt"));
    assert.equal(sendTransfer(w.g, { planetId: w.planetOf("A") }).outcome, "docked");
    stable(w);
  } finally { w.cleanup(); }
});

test("a transfer ship left assigned by an older build is released by fleet recover", async () => {
  const w = await oneStream();
  try {
    await landMoon(w, "A1");
    const r = sendTransfer(w.g, { planetId: w.planetOf("A") });
    const v = voyage(w.g, r.voyageId);
    // a second trip whose release was never written
    const scope = { system_id: w.systemId, planet_id: w.planetOf("A"), voyage_id: `${v.ship_id}/A/carry/9`, ship_id: v.ship_id };
    appendAll(w.g.db, () => [
      { kind: "voyage.launched", ...scope, provider: "hq", payload: { role: "carry", round: 9, provider: "hq", ship_id: v.ship_id, to: "hq", owner_pid: 2147483646 } },
      { kind: "voyage.docked", ...scope, payload: { merge_sha: "m".repeat(40), to: "hq" } },
    ]);
    assert.equal(ship(w.g, v.ship_id).status, "assigned");
    const { released } = recoverStrandedShips(w.g);
    assert.deepEqual(released.map((s) => s.shipId), [v.ship_id]);
    assert.equal(ship(w.g, v.ship_id).status, "idle");
    stable(w);
  } finally { w.cleanup(); }
});

test("one stream, one planet: a stream id cannot be assigned twice in a system", async () => {
  const w = await worldWithStreams([{ id: "A", moons: [] }]);
  try {
    const n = lastId(w.g);
    assert.throws(() => assignPlanet(w.g, { systemId: w.systemId, streamId: "A", mission: "again", territory: ["src/x/**"] }),
      (e) => e instanceof Refusal && /stream 'A' is already assigned to planet '/.test(e.message));
    assert.equal(lastId(w.g), n);
  } finally { w.cleanup(); }
});
