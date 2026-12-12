// Migration 005: a voyage can be recalled, and a ground stop is stored. Nothing else may change, and every voyage row
// of a schema-4 database must come through in its order.
import assert from "node:assert/strict"; import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../../dist/db/open.js";
import { append } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { TransitionRefused, nextVoyageStatus } from "../../dist/core/transitions.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js"; import { sendCustoms } from "../../dist/server/commands/customs.js"; import { dockCargo } from "../../dist/server/commands/dock.js";
import { worldWithMoon, worldWithTwoMoons } from "../fixtures/world.mjs";
import { copyRowsDown, holdingTables, indexes, oldSchemaFile, rawDump, schemaVersion, tableSql, before009 } from "../fixtures/old-schema.mjs";

const pin = (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; };
const land = async (w, taskId) => { await sendDelivery(w.g, { taskId }); await sendCustoms(w.g, { taskId }); return dockCargo(w.g, { taskId }); };
function stable(db) { const before = dumpProjections(db); rebuild(db); assert.equal(dumpProjections(db), before); }
const count = (db) => db.raw.prepare("SELECT COUNT(*) AS n FROM events").get().n;
const stops = (db) => db.raw.prepare("SELECT * FROM ground_stops ORDER BY id").all();

test("005 keeps every voyages row and its order", async () => {
  const w = await worldWithTwoMoons("happy", "happy", pin);
  await land(w, "T1"); await sendDelivery(w.g, { taskId: "T2" });
  // A schema-4 file with the statuses 005 must carry over: docked (T1), and T2's delivery rewritten to each in turn.
  for (const status of ["out_of_fuel", "turned_back", "holding"]) {
    const file = oldSchemaFile(4, (raw) => {
      copyRowsDown(w.g.db.raw, raw, 4);
      raw.prepare("UPDATE voyages SET status = ? WHERE task_id = 'T2' AND role = 'implement'").run(status);
    });
    const old = new DatabaseSync(file); const before = rawDump(old); const events = old.prepare("SELECT * FROM events ORDER BY id").all(); old.close();
    assert.ok(before.voyages.length >= 3 && before.verdicts.length >= 1, "there are voyages and a verdict to carry over");
    assert.ok(before.voyages.some((v) => v.status === "docked") && before.voyages.some((v) => v.status === status));
    const db = openDb(file);
    assert.equal(schemaVersion(db.raw), "10");
    const after = before009(rawDump(db.raw));   // 009 adds only empty tables and two NULL columns
    assert.deepEqual(after.ground_stops, []);
    delete after.ground_stops;
    for (const p of after.planets) { delete p.tasks_from; delete p.surveyed_event_id; delete p.provides; }   // 006's columns, then 007's
    for (const v of after.voyages) delete v.system_id;   // 007's
    for (const s of after.systems) { delete s.map_from; delete s.map_event_id; delete s.shakedown_event_id; delete s.landing_event_id; }   // 008's last two
    assert.equal(JSON.stringify(after, null, 1), JSON.stringify(before, null, 1), `every row as it was (${status})`);
    assert.deepEqual(db.raw.prepare("SELECT * FROM events ORDER BY id").all(), events, "the log is untouched");
    assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
    assert.deepEqual(holdingTables(db.raw), [], "no holding table is left behind");
    db.close();
  }
  w.cleanup();
});

test("005 changes only what it says", () => {
  const old = new DatabaseSync(oldSchemaFile(4)); const db = openDb(oldSchemaFile(4));
  // voyages: 005 widens the status list; 007 runs after it, lets ship_id be NULL, widens the role list and adds system_id
  assert.equal(tableSql(db.raw, "voyages"), tableSql(old, "voyages").replace("'out_of_fuel','turned_back')", "'out_of_fuel','turned_back','recalled')")
    .replace("ship_id TEXT NOT NULL REFERENCES ships(id)", "ship_id TEXT REFERENCES ships(id)").replace("'carry','plan')", "'carry','plan','map','shakedown','course')")
    .replace("direction IN ('hq','planet')))", "direction IN ('hq','planet')),\n                       system_id TEXT REFERENCES systems(id))"));
  for (const t of ["events", "moons", "ships", "verdicts", "query_stats"]) assert.equal(tableSql(db.raw, t), tableSql(old, t), t);
  assert.equal(tableSql(db.raw, "decisions").replace(/\s+/g, " "), `${tableSql(old, "decisions").replace(/\s+/g, " ").slice(0, -1)}, via TEXT)`, "decisions gained 009's via and nothing else");
  // systems: 007 adds who draws the system's map and which map was approved
  assert.equal(tableSql(db.raw, "systems").replace(/\s+/g, " "), `${tableSql(old, "systems").replace(/\s+/g, " ").slice(0, -1)}, map_from TEXT CHECK (map_from IS NULL OR map_from IN ('orchestrator','hand')), map_event_id INTEGER, shakedown_event_id INTEGER, landing_event_id INTEGER, prospect_id TEXT)`);
  // planets: 006 runs after 005 and adds two columns
  assert.equal(tableSql(db.raw, "planets"), tableSql(old, "planets").replace("supplied_hq_sha TEXT,", "supplied_hq_sha TEXT, tasks_from TEXT CHECK (tasks_from IS NULL OR tasks_from IN ('survey','hand')), surveyed_event_id INTEGER, provides TEXT,"));
  const named = (raw) => indexes(raw).filter((i) => i.sql !== null);   // automatic indexes are renumbered when a table is rebuilt
  assert.deepEqual(named(db.raw).filter((i) => i.tbl_name !== "ground_stops"), named(old));
  assert.deepEqual(named(db.raw).filter((i) => i.tbl_name === "ground_stops").map((i) => i.name), ["ground_stops_standing"]);
  assert.deepEqual(db.raw.prepare("PRAGMA table_info(ground_stops)").all().map((c) => c.name),
    ["id", "target_kind", "target_id", "task_id", "note", "since_ts", "stop_event_id", "lifted_event_id"]);
  assert.throws(() => db.raw.prepare("INSERT INTO ground_stops(target_kind, target_id, note, since_ts, stop_event_id) VALUES ('ship', 'x', '', 't', 1)").run(), /CHECK constraint failed/);
  old.close(); db.close();
});

test("a failure in the middle of 005 leaves the database at schema 4 with every row", async () => {
  const w = await worldWithMoon("happy", pin); await land(w, "T1");
  const file = oldSchemaFile(4, (raw) => {
    copyRowsDown(w.g.db.raw, raw, 4);
    raw.exec("CREATE TABLE blocker (voyage_id TEXT NOT NULL REFERENCES voyages(id))");
    raw.exec("INSERT INTO blocker SELECT id FROM voyages LIMIT 1");
  });
  const old = new DatabaseSync(file); const before = rawDump(old); const sql = tableSql(old, "voyages"); old.close();
  assert.throws(() => openDb(file), /FOREIGN KEY constraint failed/);
  const raw = new DatabaseSync(file);
  assert.equal(schemaVersion(raw), "4");
  assert.deepEqual(rawDump(raw), before);
  assert.equal(tableSql(raw, "voyages"), sql);
  assert.deepEqual(holdingTables(raw), []);
  assert.equal(raw.prepare("SELECT 1 FROM sqlite_master WHERE name = 'ground_stops'").get(), undefined);
  raw.close(); w.cleanup();
});

test("a voyage can be recalled from launched and from working, and nowhere else", () => {
  assert.equal(nextVoyageStatus("launched", "voyage.recalled", "v"), "recalled");
  assert.equal(nextVoyageStatus("working", "voyage.recalled", "v"), "recalled");
  for (const from of ["holding", "cleared", "en_route", "docked", "superseded", "adrift", "quarantined", "out_of_fuel", "turned_back", "recalled"]) {
    assert.throws(() => nextVoyageStatus(from, "voyage.recalled", "v"), TransitionRefused, from);
  }
});

test("a recalled voyage can be superseded", () => {
  assert.equal(nextVoyageStatus("recalled", "voyage.superseded", "v"), "superseded");
});

test("the voyage.recalled event sets a flying voyage recalled, and the database accepts the status", async () => {
  const w = await worldWithMoon("happy", pin);
  const { voyageId } = await sendDelivery(w.g, { taskId: "T1" });
  const v = w.g.db.get("voyages.byId", { id: voyageId });
  // a delivery that is holding its cargo is back already: there is nothing to recall
  assert.throws(() => append(w.g.db, { kind: "voyage.recalled", system_id: w.systemId, planet_id: w.planetId, voyage_id: voyageId, ship_id: v.ship_id, payload: {} }), TransitionRefused);
  assert.equal(w.g.db.raw.prepare("UPDATE voyages SET status = 'recalled' WHERE id = ?").run(voyageId).changes, 1);
  assert.throws(() => w.g.db.raw.prepare("UPDATE voyages SET status = 'lost' WHERE id = ?").run(voyageId), /CHECK constraint failed/);
  w.cleanup();
});

test("traffic.stopped then traffic.resumed leaves one lifted row", async () => {
  const w = await worldWithMoon("happy", pin);
  const target = { target_kind: "system", target_id: w.systemId };
  const stopped = append(w.g.db, { kind: "traffic.stopped", system_id: w.systemId, payload: { ...target, note: "wrong auth model" } });
  assert.deepEqual(w.g.db.all("stops.standing").map((r) => [r.target_kind, r.target_id, r.task_id, r.note, r.since_ts, r.stop_event_id, r.lifted_event_id]),
    [["system", w.systemId, null, "wrong auth model", stopped.ts, stopped.id, null]]);
  const resumed = append(w.g.db, { kind: "traffic.resumed", system_id: w.systemId, payload: target });
  assert.deepEqual(w.g.db.all("stops.standing"), []);
  const rows = stops(w.g.db);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].lifted_event_id, rows[0].since_ts], [resumed.id, stopped.ts]);
  // lifted stops are history: the same target can be stopped again
  append(w.g.db, { kind: "traffic.stopped", system_id: w.systemId, payload: { ...target, note: "" } });
  assert.equal(stops(w.g.db).length, 2);
  assert.equal(w.g.db.all("stops.standing").length, 1);
  stable(w.g.db); w.cleanup();
});

test("a moon's stop stores the moon id with the task id beside it; the galaxy's has an empty id", async () => {
  const w = await worldWithMoon("happy", pin);
  const moon = w.g.db.get("moons.byTask", { task_id: "T1" });
  append(w.g.db, { kind: "traffic.stopped", system_id: w.systemId, planet_id: w.planetId, moon_id: moon.id, task_id: "T1", payload: { target_kind: "moon", target_id: moon.id, task_id: "T1", note: "" } });
  append(w.g.db, { kind: "traffic.stopped", payload: { target_kind: "galaxy", target_id: "", note: "" } });
  assert.deepEqual(w.g.db.all("stops.standing").map((r) => [r.target_kind, r.target_id, r.task_id]), [["moon", moon.id, "T1"], ["galaxy", "", null]]);
  stable(w.g.db); w.cleanup();
});

test("two standing stops on one target cannot exist", async () => {
  const w = await worldWithMoon("happy", pin);
  const ev = { kind: "traffic.stopped", system_id: w.systemId, payload: { target_kind: "system", target_id: w.systemId, note: "" } };
  append(w.g.db, ev);
  const n = count(w.g.db);
  assert.throws(() => append(w.g.db, ev), /UNIQUE constraint failed/);
  assert.equal(count(w.g.db), n, "the refused stop appended nothing");
  assert.equal(w.g.db.all("stops.standing").length, 1);
  stable(w.g.db); w.cleanup();
});

test("traffic.resumed with nothing standing throws", async () => {
  const w = await worldWithMoon("happy", pin);
  const n = count(w.g.db);
  assert.throws(() => append(w.g.db, { kind: "traffic.resumed", system_id: w.systemId, payload: { target_kind: "system", target_id: w.systemId } }), /no ground stop stands on system/);
  assert.equal(count(w.g.db), n);
  w.cleanup();
});

test("rebuild leaves the projections byte-equal with a stop standing and one lifted", async () => {
  const w = await worldWithMoon("happy", pin); await land(w, "T1");
  append(w.g.db, { kind: "traffic.stopped", system_id: w.systemId, planet_id: w.planetId, payload: { target_kind: "planet", target_id: w.planetId, note: "one" } });
  append(w.g.db, { kind: "traffic.resumed", system_id: w.systemId, planet_id: w.planetId, payload: { target_kind: "planet", target_id: w.planetId } });
  append(w.g.db, { kind: "traffic.stopped", payload: { target_kind: "galaxy", target_id: "", note: "two" } });
  assert.match(dumpProjections(w.g.db), /"ground_stops"/);
  assert.equal(stops(w.g.db).length, 2);
  stable(w.g.db); w.cleanup();
});
