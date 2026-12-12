// Migration 004: a voyage can belong to a planet (a transfer), a voyage can turn back, a planet records its cargo and
// where it has got to, and a moon records what it reconciles. Nothing else may change, and the cargo columns the
// migration fills must be the ones the reducers write on a rebuild.
import assert from "node:assert/strict"; import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../../dist/db/open.js";
import { append, appendAll } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { TransitionRefused } from "../../dist/core/transitions.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js"; import { sendCustoms } from "../../dist/server/commands/customs.js"; import { dockCargo } from "../../dist/server/commands/dock.js";
import { worldWithMoon, worldWithTwoMoons } from "../fixtures/world.mjs";
import { copyRowsDown, holdingTables, indexes, oldSchemaFile, rawDump, schemaVersion, tableSql } from "../fixtures/old-schema.mjs";

const pin = (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; };
const land = async (w, taskId) => { await sendDelivery(w.g, { taskId }); await sendCustoms(w.g, { taskId }); return dockCargo(w.g, { taskId }); };
const planet = (db, id) => db.get("planets.byId", { id });
const voyage = (db, id) => db.get("voyages.byId", { id });
const ship = (db, id) => db.get("ships.byId", { id });
function stable(db) { const before = dumpProjections(db); rebuild(db); assert.equal(dumpProjections(db), before); }

const HQ_SHIP = { id: "standing-mandate", name: "Standing Mandate", fleet: "hq", job: "transfer", faction: "hq", weight: "standard", formation: { id: "plain", name: "Ship", vessels: [{ hull: "ship", count: 1, role: "lead" }] } };
/** A transfer ship commissioned and launched for the world's planet, in one transaction as a real launch does it. */
function launchCarry(w, to = "hq", voyageId = `${HQ_SHIP.id}/P1/carry/1`, commission = true) {
  const scope = { system_id: w.systemId, planet_id: w.planetId };
  appendAll(w.g.db, () => [
    ...(commission ? [{ kind: "ship.commissioned", ship_id: HQ_SHIP.id, provider: "hq", payload: { ship: HQ_SHIP } }] : []),
    { kind: "voyage.launched", ...scope, voyage_id: voyageId, ship_id: HQ_SHIP.id, provider: "hq", payload: { role: "carry", round: 1, provider: "hq", ship_id: HQ_SHIP.id, to, planet_sha: "p".repeat(40), hq_sha: "h".repeat(40), cargo: { id: "trade-goods", label: "trade goods" }, owner_pid: process.pid } },
  ]);
  return { scope: { ...scope, voyage_id: voyageId, ship_id: HQ_SHIP.id }, voyageId };
}

test("004 keeps every row of a schema-3 database and fills a planet's cargo from the log", async () => {
  const w = await worldWithMoon("happy", pin);
  const { mergeSha } = await land(w, "T1");
  const before = rawDump(w.g.db.raw);
  const expected = { ...before, planets: before.planets.map((p) => ({ ...p, tasks_from: null })), systems: before.systems.map((s) => ({ ...s, map_from: null, map_event_id: null, shakedown_event_id: null, landing_event_id: null })) };
  for (const t of ["moons", "voyages", "verdicts", "ships", "planets", "systems"]) assert.ok(before[t].length > 0, `${t} has rows`);
  const merged = w.g.db.raw.prepare("SELECT id FROM events WHERE kind = 'moon.merged'").get().id;
  assert.deepEqual([planet(w.g.db, w.planetId).cargo_event_id, planet(w.g.db, w.planetId).cargo_sha], [merged, mergeSha], "today's reducer records the cargo");

  const file = oldSchemaFile(3, (raw) => copyRowsDown(w.g.db.raw, raw, 3));
  const old = new DatabaseSync(file); const events = old.prepare("SELECT * FROM events ORDER BY id").all(); old.close();
  const db = openDb(file);
  assert.equal(schemaVersion(db.raw), "10");   // 005 to 010 run after it and change none of these rows
  assert.equal(JSON.stringify(rawDump(db.raw), null, 1), JSON.stringify(expected, null, 1), "the migration and the reducers agree byte for byte");
  rebuild(db);
  assert.equal(JSON.stringify(rawDump(db.raw), null, 1), JSON.stringify(expected, null, 1), "and a rebuild of the migrated database changes nothing");
  assert.deepEqual(db.raw.prepare("SELECT * FROM events ORDER BY id").all(), events, "the log is untouched");
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(holdingTables(db.raw), [], "no holding table is left behind");
  db.close(); w.cleanup();
});

test("004 changes only what it says", () => {
  const old = new DatabaseSync(oldSchemaFile(3)); const db = openDb(oldSchemaFile(3));
  const voyages = tableSql(db.raw, "voyages");
  assert.match(voyages, /task_id TEXT, assignment_id INTEGER,/);
  assert.match(voyages, /'out_of_fuel','turned_back','recalled'\)\)/);   // 'recalled' is 005's
  assert.deepEqual(db.raw.prepare("PRAGMA table_info(voyages)").all().map((c) => c.name),
    [...old.prepare("PRAGMA table_info(voyages)").all().map((c) => c.name), "direction", "system_id"]);   // the last is 007's
  assert.deepEqual(db.raw.prepare("PRAGMA table_info(planets)").all().map((c) => c.name),
    [...old.prepare("PRAGMA table_info(planets)").all().map((c) => c.name), "cargo_event_id", "cargo_sha", "delivered_event_id", "delivered_sha", "supplied_event_id", "supplied_hq_sha", "tasks_from", "surveyed_event_id", "provides"]);   // 006's two, then 007's
  assert.deepEqual(db.raw.prepare("PRAGMA table_info(moons)").all().map((c) => c.name),
    [...old.prepare("PRAGMA table_info(moons)").all().map((c) => c.name), "reconciles"]);
  for (const t of ["events", "ships", "verdicts", "query_stats"]) assert.equal(tableSql(db.raw, t), tableSql(old, t), t);
  assert.equal(tableSql(db.raw, "decisions").replace(/\s+/g, " "), `${tableSql(old, "decisions").replace(/\s+/g, " ").slice(0, -1)}, via TEXT)`, "decisions gained 009's via and nothing else");
  // systems: 007 adds who draws the system's map and which map was approved
  assert.equal(tableSql(db.raw, "systems").replace(/\s+/g, " "), `${tableSql(old, "systems").replace(/\s+/g, " ").slice(0, -1)}, map_from TEXT CHECK (map_from IS NULL OR map_from IN ('orchestrator','hand')), map_event_id INTEGER, shakedown_event_id INTEGER, landing_event_id INTEGER, prospect_id TEXT)`);
  // automatic indexes are renumbered when a table is rebuilt; 005 adds a table with an index of its own
  const named = (raw) => indexes(raw).filter((i) => i.sql !== null && i.tbl_name !== "ground_stops");
  assert.deepEqual(named(db.raw), named(old));
  old.close(); db.close();
});

test("after 004 the new columns are checked and foreign keys still hold", async () => {
  const w = await worldWithMoon("happy", pin); await land(w, "T1");
  const db = openDb(oldSchemaFile(3, (raw) => copyRowsDown(w.g.db.raw, raw, 3)));
  assert.equal(db.raw.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
  assert.throws(() => db.raw.prepare("UPDATE voyages SET direction='sideways'").run(), /CHECK constraint failed/);
  assert.throws(() => db.raw.prepare("UPDATE voyages SET status='lost'").run(), /CHECK constraint failed/);
  assert.throws(() => db.raw.prepare("UPDATE moons SET reconciles='not json'").run(), /CHECK constraint failed/);
  assert.throws(() => db.raw.prepare("UPDATE voyages SET ship_id='no-such-ship'").run(), /FOREIGN KEY constraint failed/);
  assert.throws(() => db.raw.prepare("UPDATE verdicts SET voyage_id='no-such-voyage'").run(), /FOREIGN KEY constraint failed/);
  assert.ok(db.raw.prepare("UPDATE voyages SET task_id=NULL, assignment_id=NULL, direction='hq' WHERE role='review'").run().changes > 0);
  db.close(); w.cleanup();
});

test("a failure in the middle of 004 leaves the database at schema 3 with every row", async () => {
  const w = await worldWithMoon("happy", pin); await land(w, "T1");
  // A table 004 does not know about still points at a voyage, so `DROP TABLE voyages` fails after the rows were set aside.
  const file = oldSchemaFile(3, (raw) => {
    copyRowsDown(w.g.db.raw, raw, 3);
    raw.exec("CREATE TABLE blocker (voyage_id TEXT NOT NULL REFERENCES voyages(id))");
    raw.exec("INSERT INTO blocker SELECT id FROM voyages LIMIT 1");
  });
  const old = new DatabaseSync(file); const before = rawDump(old); const sql = tableSql(old, "voyages"); old.close();
  assert.throws(() => openDb(file), /FOREIGN KEY constraint failed/);
  const raw = new DatabaseSync(file);
  assert.equal(schemaVersion(raw), "3");
  assert.deepEqual(rawDump(raw), before);
  assert.equal(tableSql(raw, "voyages"), sql);
  assert.deepEqual(holdingTables(raw), []);
  raw.close(); w.cleanup();
});

test("a carry voyage is stored without a moon and takes its ship", async () => {
  const w = await worldWithMoon("happy", pin);
  const moonBefore = w.g.db.get("moons.byTask", { task_id: "T1" }).status;
  const { voyageId } = launchCarry(w, "hq");
  const v = voyage(w.g.db, voyageId);
  assert.deepEqual([v.moon_id, v.task_id, v.assignment_id, v.planet_id, v.role, v.direction, v.status, v.provider], [null, null, null, w.planetId, "carry", "hq", "launched", "hq"]);
  assert.deepEqual(JSON.parse(v.cargo), { id: "trade-goods", label: "trade goods" });
  assert.equal(ship(w.g.db, HQ_SHIP.id).status, "assigned");
  assert.equal(w.g.db.get("moons.byTask", { task_id: "T1" }).status, moonBefore, "no moon moved");
  assert.deepEqual(w.g.db.all("voyages.carryByPlanet", { planet_id: w.planetId }).map((r) => r.id), [voyageId]);
  // the ship is taken: a second launch on it is refused and appends nothing
  const count = () => w.g.db.raw.prepare("SELECT COUNT(*) AS n FROM events").get().n; const n = count();
  assert.throws(() => launchCarry(w, "hq", `${HQ_SHIP.id}/P1/carry/2`, false), /not idle/);
  assert.equal(count(), n);
  stable(w.g.db); w.cleanup();
});

test("a carry voyage docks straight from launched; planet.delivered and planet.supplied record where the cargo has got to", async () => {
  const w = await worldWithMoon("happy", pin);
  const out = launchCarry(w, "hq");
  const rows = appendAll(w.g.db, () => [
    { kind: "voyage.docked", ...out.scope, payload: { merge_sha: "m".repeat(40), to: "hq" } },
    { kind: "planet.delivered", ...out.scope, payload: { planet_sha: "p".repeat(40), hq_sha: "m".repeat(40), voyage_id: out.voyageId } },
    { kind: "ship.released", ...out.scope, payload: { voyage_id: out.voyageId, outcome: "docked" } },
  ]);
  assert.equal(voyage(w.g.db, out.voyageId).status, "docked");
  assert.ok(voyage(w.g.db, out.voyageId).docked_ts);
  assert.deepEqual([ship(w.g.db, HQ_SHIP.id).status, ship(w.g.db, HQ_SHIP.id).voyage_count], ["idle", 1]);
  let p = planet(w.g.db, w.planetId);
  assert.deepEqual([p.delivered_event_id, p.delivered_sha, p.supplied_event_id], [rows[1].id, "p".repeat(40), null]);

  const back = launchCarry(w, "planet", `${HQ_SHIP.id}/P1/carry/2`, false);
  assert.equal(voyage(w.g.db, back.voyageId).direction, "planet");
  const supplied = appendAll(w.g.db, () => [
    { kind: "voyage.docked", ...back.scope, payload: { merge_sha: "s".repeat(40), to: "planet" } },
    { kind: "planet.supplied", ...back.scope, payload: { hq_sha: "m".repeat(40), voyage_id: back.voyageId } },
    { kind: "ship.released", ...back.scope, payload: { voyage_id: back.voyageId, outcome: "docked" } },
  ]);
  p = planet(w.g.db, w.planetId);
  assert.deepEqual([p.supplied_event_id, p.supplied_hq_sha, p.delivered_event_id], [supplied[1].id, "m".repeat(40), rows[1].id]);
  // supplies with no ship (the planet already held the work): the event alone records it
  const alone = append(w.g.db, { kind: "planet.supplied", system_id: w.systemId, planet_id: w.planetId, payload: { hq_sha: "n".repeat(40), voyage_id: null } });
  assert.deepEqual([planet(w.g.db, w.planetId).supplied_event_id, planet(w.g.db, w.planetId).supplied_hq_sha], [alone.id, "n".repeat(40)]);
  stable(w.g.db); w.cleanup();
});

test("a carry voyage can turn back, go adrift and be superseded; a delivery voyage cannot turn back", async () => {
  const w = await worldWithMoon("happy", pin);
  const a = launchCarry(w, "hq");
  appendAll(w.g.db, () => [
    { kind: "voyage.turned_back", ...a.scope, payload: { to: "hq", planet_sha: "p".repeat(40), hq_sha: "h".repeat(40), files: [{ path: "src/lib/thing.js", kind: "both_modified" }] } },
    { kind: "ship.released", ...a.scope, payload: { voyage_id: a.voyageId, outcome: "turned_back" } },
  ]);
  assert.equal(voyage(w.g.db, a.voyageId).status, "turned_back");
  assert.deepEqual([ship(w.g.db, HQ_SHIP.id).status, ship(w.g.db, HQ_SHIP.id).voyage_count], ["idle", 0], "a trip that turned back is not a flown trip");
  assert.deepEqual(w.g.db.all("ships.stranded"), []);

  const b = launchCarry(w, "hq", `${HQ_SHIP.id}/P1/carry/2`, false);
  appendAll(w.g.db, () => [
    { kind: "voyage.adrift", ...b.scope, payload: { reason: "transfer_error", details: "boom" } },
    { kind: "ship.adrift", ...b.scope, payload: { voyage_id: b.voyageId, outcome: "adrift" } },
  ]);
  assert.equal(voyage(w.g.db, b.voyageId).status, "adrift");
  assert.equal(planet(w.g.db, w.planetId).status, "open", "the ship is adrift, the place is not");
  appendAll(w.g.db, () => [
    { kind: "voyage.superseded", ...b.scope, payload: {} },
    { kind: "ship.released", ...b.scope, payload: { voyage_id: b.voyageId, outcome: "superseded" } },
  ]);
  assert.deepEqual([voyage(w.g.db, b.voyageId).status, ship(w.g.db, HQ_SHIP.id).status], ["superseded", "idle"]);

  // a delivery that is holding its cargo cannot "turn back": that word belongs to a transfer in flight
  const delivery = await sendDelivery(w.g, { taskId: "T1" });
  assert.equal(voyage(w.g.db, delivery.voyageId).status, "holding");
  assert.throws(() => append(w.g.db, { kind: "voyage.turned_back", system_id: w.systemId, planet_id: w.planetId, voyage_id: delivery.voyageId, payload: {} }), TransitionRefused);
  // and a carry voyage that has docked does not dock twice
  assert.throws(() => append(w.g.db, { kind: "voyage.docked", ...a.scope, payload: {} }), TransitionRefused);
  stable(w.g.db); w.cleanup();
});

test("each delivery that docks is the planet's newest cargo", async () => {
  const w = await worldWithTwoMoons("happy", "happy", pin);
  assert.deepEqual([planet(w.g.db, w.planetId).cargo_event_id, planet(w.g.db, w.planetId).cargo_sha], [null, null]);
  const first = await land(w, "T1");
  const e1 = planet(w.g.db, w.planetId).cargo_event_id;
  assert.equal(planet(w.g.db, w.planetId).cargo_sha, first.mergeSha);
  const second = await land(w, "T2");
  const p = planet(w.g.db, w.planetId);
  assert.ok(p.cargo_event_id > e1); assert.equal(p.cargo_sha, second.mergeSha);
  assert.deepEqual([p.delivered_event_id, p.supplied_event_id], [null, null]);
  stable(w.g.db); w.cleanup();
});

test("moon.assigned stores what the task reconciles, and a cancelled delivery clears it", async () => {
  const w = await worldWithMoon("happy", pin);
  assert.equal(w.g.db.get("moons.byTask", { task_id: "T1" }).reconciles, null, "an ordinary task reconciles nothing");
  // a second moon assigned the way the reconciliation path will: the same event, with `reconciles` in its payload
  const moons = w.g.db.all("moons.byPlanet", { planet_id: w.planetId }); const free = moons.find((m) => m.body_status === "barren");
  const reconciles = { voyage_id: "standing-mandate/P1/carry/1", hq_sha: "h".repeat(40), files: [{ path: "src/lib/thing.js", kind: "both_modified" }] };
  append(w.g.db, { kind: "moon.assigned", system_id: w.systemId, planet_id: w.planetId, moon_id: free.id, task_id: "P1-RECONCILE-1",
    payload: { task_id: "P1-RECONCILE-1", spec_path: ".nexus/specs/P1-RECONCILE-1.md", spec_sha: "x", touch: ["src/lib/thing.js"], depends_on: [], tier: "", reconciles } });
  const row = w.g.db.get("moons.byTask", { task_id: "P1-RECONCILE-1" });
  assert.deepEqual(JSON.parse(row.reconciles), reconciles);
  stable(w.g.db);
  append(w.g.db, { kind: "moon.cleared", system_id: w.systemId, planet_id: w.planetId, moon_id: free.id, payload: {} });
  assert.equal(w.g.db.get("moons.byId", { id: free.id }).reconciles, null);
  stable(w.g.db); w.cleanup();
});
