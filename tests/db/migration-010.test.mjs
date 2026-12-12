// Migration 010: a voyage can be the plotting of a course for the galaxy, with no system, planet, moon or ship.
// Nothing else may change.
import assert from "node:assert/strict"; import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../../dist/db/open.js";
import { append } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { TransitionRefused, nextVoyageStatus } from "../../dist/core/transitions.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js"; import { sendCustoms } from "../../dist/server/commands/customs.js"; import { dockCargo } from "../../dist/server/commands/dock.js";
import { idleShip, worldWithMoon } from "../fixtures/world.mjs";
import { copyRowsDown, holdingTables, indexes, oldSchemaFile, rawDump, schemaVersion, tableSql } from "../fixtures/old-schema.mjs";

const pin = (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; };
const land = async (w, taskId) => { await sendDelivery(w.g, { taskId }); await sendCustoms(w.g, { taskId }); return dockCargo(w.g, { taskId }); };
function stable(db) { const before = dumpProjections(db); rebuild(db); assert.equal(dumpProjections(db), before); }
const ships = (w) => JSON.stringify(w.g.db.all("ships.all"));
const OLD_ROLES = "('implement','review','carry','plan','map','shakedown')";

/** A plotting of a course, launched by hand. */
function launchCourse(w, { round = 1, suffix = "", model } = {}) {
  const voyageId = `galaxy/course/${round}${suffix}`;
  append(w.g.db, { kind: "voyage.launched", voyage_id: voyageId, provider: "fake",
    payload: { role: "course", round, provider: "fake", ...(model ? { model } : {}), worktree: "wt", owner_pid: process.pid } });
  return voyageId;
}

test("010 keeps every row and the log; voyages of every older role come through", async () => {
  const w = await worldWithMoon("happy", pin); await land(w, "T1");
  // a drawing and a shakedown's reading beside the delivery and customs voyages
  for (const role of ["map", "shakedown"]) append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: `hq/${w.systemId}/${role}/1`, provider: "fake", payload: { role, round: 1, provider: "fake", worktree: "wt", owner_pid: 1 } });
  const file = oldSchemaFile(9, (raw) => copyRowsDown(w.g.db.raw, raw, 9));
  const old = new DatabaseSync(file); const before = rawDump(old); const events = old.prepare("SELECT * FROM events ORDER BY id").all(); const indexesBefore = indexes(old); old.close();
  assert.deepEqual([...new Set(before.voyages.map((v) => v.role))].sort(), ["implement", "map", "review", "shakedown"]);
  assert.ok(before.verdicts.length >= 1, "and a verdict that points at a voyage");
  const db = openDb(file);
  assert.equal(schemaVersion(db.raw), "11");
  assert.equal(JSON.stringify(rawDump(db.raw), null, 1), JSON.stringify(before, null, 1), "every row as it was");
  assert.deepEqual(db.raw.prepare("SELECT * FROM events ORDER BY id").all(), events, "the log is untouched");
  assert.deepEqual(indexes(db.raw), indexesBefore);
  assert.deepEqual(db.raw.prepare("PRAGMA index_list(voyages)").all().map((i) => i.origin), ["pk"], "voyages has its primary key's index and no other");
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(holdingTables(db.raw), []);
  stable(db);
  // and the migrated database takes a course voyage
  append(db, { kind: "voyage.launched", voyage_id: "galaxy/course/1", provider: "fake", payload: { role: "course", round: 1, provider: "fake", worktree: "wt", owner_pid: 1 } });
  assert.equal(db.get("voyages.byId", { id: "galaxy/course/1" }).role, "course");
  stable(db);
  db.close(); w.cleanup();
});

test("010 changes voyages' role list and nothing else", () => {
  const old = new DatabaseSync(oldSchemaFile(9)); const db = openDb(oldSchemaFile(9));
  const names = (raw) => raw.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((t) => t.name);
  assert.deepEqual(names(db.raw), names(old), "no table added or lost");
  for (const t of names(old).filter((name) => name !== "voyages" && name !== "moons")) assert.equal(tableSql(db.raw, t), tableSql(old, t), t);
  assert.deepEqual(indexes(db.raw), indexes(old));
  const cols = (raw, t) => raw.prepare(`PRAGMA table_info(${t})`).all();
  assert.deepEqual(cols(db.raw, "voyages"), cols(old, "voyages"), "every voyage column as it was");
  const norm = (sql) => sql.replace(/\s+/g, " ");
  assert.ok(norm(tableSql(old, "voyages")).includes(OLD_ROLES));
  assert.equal(norm(tableSql(db.raw, "voyages")), norm(tableSql(old, "voyages")).replace(OLD_ROLES, "('implement','review','carry','plan','map','shakedown','course')"));
  old.close(); db.close();
});

test("a course voyage is stored for no place and without a ship", async () => {
  const w = await worldWithMoon("happy", pin);
  const before = ships(w); const moonBefore = w.g.db.get("moons.byTask", { task_id: "T1" }); const systemBefore = w.g.db.get("systems.byId", { id: w.systemId });
  const id = launchCourse(w, { model: "m-frontier" });
  const row = w.g.db.get("voyages.byId", { id });
  assert.deepEqual([row.ship_id, row.system_id, row.planet_id, row.moon_id, row.task_id, row.assignment_id, row.role, row.round, row.provider, row.model, row.status, row.direction, row.cargo],
    [null, null, null, null, null, null, "course", 1, "fake", "m-frontier", "launched", null, null]);
  assert.throws(() => w.g.db.raw.prepare("UPDATE voyages SET role = 'plot' WHERE id = ?").run(id), /CHECK constraint failed/);
  assert.deepEqual(w.g.db.all("voyages.inFlight").map((x) => x.id), [id], "the plotting takes a flight slot");
  const again = launchCourse(w, { suffix: "#2" });
  assert.deepEqual(w.g.db.all("voyages.courseAll").map((x) => x.id), [id, again], "oldest first");
  assert.deepEqual(w.g.db.all("voyages.mapBySystem", { system_id: w.systemId }), []); assert.deepEqual(w.g.db.all("voyages.shakedownBySystem", { system_id: w.systemId }), []);
  assert.equal(ships(w), before, "no ship was read into service");
  assert.deepEqual(w.g.db.get("moons.byTask", { task_id: "T1" }), moonBefore, "no moon moved");
  assert.deepEqual(w.g.db.get("systems.byId", { id: w.systemId }), systemBefore, "no system moved");
  stable(w.g.db); w.cleanup();
});

test("a course voyage names no place and takes no ship", async () => {
  const w = await worldWithMoon("happy", pin);
  const payload = { role: "course", round: 1, provider: "fake", worktree: "wt", owner_pid: 1 };
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "x/1", provider: "fake", payload }), /plots a course for the galaxy, not for a place in it/);
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", planet_id: w.planetId, voyage_id: "x/2", provider: "fake", payload }), /not for a place in it/);
  const ship = idleShip(w.g.db, "fake", "survey", "standard");
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", voyage_id: "x/3", ship_id: ship.id, provider: "fake", payload }), /plots a course and takes no ship/);
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", voyage_id: "x/4", provider: "fake", payload: { ...payload, ship_id: ship.id } }), /takes no ship/);
  assert.equal(w.g.db.get("ships.byId", { id: ship.id }).status, "idle");
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  stable(w.g.db); w.cleanup();
});

test("it docks when it returns, and can end out_of_fuel, recalled and adrift; an adrift one can be superseded", async () => {
  const w = await worldWithMoon("happy", pin);
  const before = ships(w);
  const first = launchCourse(w);
  append(w.g.db, { kind: "voyage.event", voyage_id: first, payload: { event: { kind: "text", ts: "t", data: { text: "reading" } } } });
  assert.equal(w.g.db.get("voyages.byId", { id: first }).status, "working");
  const report = { raw: "COURSE: PLOTTED\n" };
  append(w.g.db, { kind: "voyage.returned", voyage_id: first, payload: { role: "course", report, session_id: "s1" } });
  let row = w.g.db.get("voyages.byId", { id: first });
  assert.equal(row.status, "docked"); assert.deepEqual(JSON.parse(row.report), report); assert.equal(row.session_id, "s1");
  for (const [n, kind, status] of [[2, "voyage.out_of_fuel", "out_of_fuel"], [3, "voyage.recalled", "recalled"], [4, "voyage.adrift", "adrift"]]) {
    const id = launchCourse(w, { round: n });
    append(w.g.db, { kind, voyage_id: id, payload: { reason: "r", details: "d" } });
    row = w.g.db.get("voyages.byId", { id });
    assert.equal(row.status, status);
    if (status === "adrift") { append(w.g.db, { kind: "voyage.superseded", voyage_id: id, payload: {} }); assert.equal(w.g.db.get("voyages.byId", { id }).status, "superseded"); }
  }
  assert.deepEqual(w.g.db.all("voyages.courseAll").map((v) => v.status), ["docked", "out_of_fuel", "recalled", "superseded"]);
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  assert.equal(ships(w), before, "no ship row changed in any of them");
  stable(w.g.db); w.cleanup();
});

test("only a launched or working plotting docks from its return", () => {
  assert.equal(nextVoyageStatus("launched", "voyage.returned:course", "v"), "docked");
  assert.equal(nextVoyageStatus("working", "voyage.returned:course", "v"), "docked");
  for (const from of ["holding", "docked", "adrift", "out_of_fuel", "recalled", "superseded"]) assert.throws(() => nextVoyageStatus(from, "voyage.returned:course", "v"), TransitionRefused, from);
});

test("the course's own events write no projection, a galaxy decision writes its row, and both replay", async () => {
  const w = await worldWithMoon("happy", pin);
  const before = dumpProjections(w.g.db);
  for (const [kind, payload] of [
    ["course.requested", { round: 1, asked_by: "owner", text: "a product" }],
    ["course.plotted", { voyage_id: "galaxy/course/1", round: 1, overview: "o", sectors: [], prospects: [], drops: [], order: [], expedition: null, notes: "" }],
    ["course.rejected", { voyage_id: "galaxy/course/1", kind: "check", findings: ["x"] }],
    ["course.set", { voyage_id: "galaxy/course/1", sectors: [], prospects: [], drops: [], order: [], expedition: null, edited: false }],
    ["course.set_aside", { outcome: "discarded" }],
  ]) append(w.g.db, { kind, payload });
  assert.equal(dumpProjections(w.g.db), before, "nothing is projected from a course's events");
  assert.deepEqual(w.g.db.all("events.courseLog").map((e) => e.kind), ["course.requested", "course.plotted", "course.rejected", "course.set", "course.set_aside"]);
  append(w.g.db, { kind: "decision.opened", payload: { kind: "set_course", target_kind: "galaxy", target_id: "", reasoning: "a course is ready" } });
  const [decision] = w.g.db.all("decisions.pending");
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["set_course", "galaxy", ""]);
  stable(w.g.db); w.cleanup();
});
