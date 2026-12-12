// Migration 011: the stored words for a cancelled delivery. A moon is never dropped: its delivery is cancelled.
//   moon status `dropped` -> `delivery_cancelled`; event `moon.dropped` -> `delivery.cancelled`; outcome `drop` -> `delivery_cancelled`.
// The log is rewritten in those words and in nothing else.
import assert from "node:assert/strict"; import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../../dist/db/open.js";
import { append } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { TransitionRefused, nextMoonStatus } from "../../dist/core/transitions.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js"; import { sendCustoms } from "../../dist/server/commands/customs.js";
import { cancelDelivery } from "../../dist/server/commands/park.js";
import { worldWithMoon } from "../fixtures/world.mjs";
import { copyRowsDown, holdingTables, indexes, oldSchemaFile, rawDump, schemaVersion, tableSql } from "../fixtures/old-schema.mjs";

const pin = (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; };
function stable(db) { const before = dumpProjections(db); rebuild(db); assert.equal(dumpProjections(db), before); }
const log = (raw) => raw.prepare("SELECT * FROM events ORDER BY id").all();
const OLD_STATUSES = "'quarantined','dropped','awaiting_pickup')";
const NEW_STATUSES = "'quarantined','delivery_cancelled','awaiting_pickup')";

test("011 rewrites a cancelled delivery's words in the log and the rows, and nothing else", async () => {
  // a delivery rejected at customs and then cancelled: a decision resolved by the cancel, a ship released by it
  const w = await worldWithMoon("happy", pin);
  await sendDelivery(w.g, { taskId: "T1" }); await sendCustoms(w.g, { taskId: "T1", reviewScript: "review-reject" });
  cancelDelivery(w.g, { taskId: "T1" });
  const today = { rows: rawDump(w.g.db.raw), log: log(w.g.db.raw) };
  assert.ok(today.log.some((e) => e.kind === "delivery.cancelled"), "today's code writes the new event");
  assert.ok(today.log.some((e) => e.kind === "decision.resolved" && JSON.parse(e.payload).outcome === "delivery_cancelled"));
  assert.ok(today.log.some((e) => e.kind === "ship.released" && JSON.parse(e.payload).outcome === "delivery_cancelled"));
  assert.ok(today.rows.decisions.some((d) => d.outcome === "delivery_cancelled"));

  const file = oldSchemaFile(10, (raw) => copyRowsDown(w.g.db.raw, raw, 10));
  const old = new DatabaseSync(file); const oldLog = log(old); const indexesBefore = indexes(old);
  assert.ok(oldLog.some((e) => e.kind === "moon.dropped") && !oldLog.some((e) => e.kind === "delivery.cancelled"), "the old file holds the old event");
  assert.ok(oldLog.some((e) => e.kind === "ship.released" && JSON.parse(e.payload).outcome === "drop"));
  assert.ok(old.prepare("SELECT outcome FROM decisions").all().some((d) => d.outcome === "drop"));
  old.close();

  const db = openDb(file);
  assert.equal(schemaVersion(db.raw), "11");
  assert.deepEqual(log(db.raw), today.log, "the log reads as today's code would have written it");
  assert.equal(JSON.stringify(rawDump(db.raw), null, 1), JSON.stringify(today.rows, null, 1), "and so does every row");
  assert.deepEqual(indexes(db.raw), indexesBefore);
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(holdingTables(db.raw), []);
  stable(db);
  db.close(); w.cleanup();
});

test("011 renames the status of a moon left between its cancel and its clearing, with voyages and verdicts pointing at it", async () => {
  const w = await worldWithMoon("happy", pin);
  await sendDelivery(w.g, { taskId: "T1" }); await sendCustoms(w.g, { taskId: "T1", reviewScript: "review-reject" });
  const file = oldSchemaFile(10, (raw) => {
    copyRowsDown(w.g.db.raw, raw, 10);
    // what a crash between the two events of a cancel left behind, in the old words
    const m = raw.prepare("SELECT * FROM moons WHERE task_id = 'T1'").get();
    const at = raw.prepare("INSERT INTO events (ts, kind, system_id, planet_id, moon_id, task_id, assignment_id, payload) SELECT ts, 'moon.dropped', system_id, planet_id, moon_id, task_id, assignment_id, '{}' FROM events WHERE id = ?").run(m.last_event_id).lastInsertRowid;
    raw.prepare("UPDATE moons SET status = 'dropped', last_event_id = ? WHERE id = ?").run(Number(at), m.id);
  });
  const old = new DatabaseSync(file); const before = rawDump(old); old.close();
  assert.ok(before.voyages.length >= 2 && before.verdicts.length >= 1);
  const db = openDb(file);
  const expected = { ...before, moons: before.moons.map((m) => (m.status === "dropped" ? { ...m, status: "delivery_cancelled" } : m)) };
  assert.equal(JSON.stringify(rawDump(db.raw), null, 1), JSON.stringify(expected, null, 1));
  assert.equal(db.get("moons.byTask", { task_id: "T1" }).status, "delivery_cancelled");
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
  stable(db);
  // the moon can still be cleared
  const m = db.get("moons.byTask", { task_id: "T1" });
  append(db, { kind: "moon.cleared", system_id: w.systemId, planet_id: m.planet_id, moon_id: m.id, task_id: "T1", assignment_id: m.assignment_id, payload: {} });
  assert.equal(db.get("moons.byId", { id: m.id }).body_status, "barren");
  db.close(); w.cleanup();
});

test("011 changes the moons' status list and nothing else in the schema", () => {
  const old = new DatabaseSync(oldSchemaFile(10)); const db = openDb(oldSchemaFile(10));
  const names = (raw) => raw.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((t) => t.name);
  assert.deepEqual(names(db.raw), names(old), "no table added or lost");
  for (const t of names(old).filter((name) => name !== "moons")) assert.equal(tableSql(db.raw, t), tableSql(old, t), t);
  assert.deepEqual(indexes(db.raw), indexes(old));
  const cols = (raw, t) => raw.prepare(`PRAGMA table_info(${t})`).all();
  assert.deepEqual(cols(db.raw, "moons"), cols(old, "moons"), "every moon column as it was");
  assert.ok(tableSql(old, "moons").includes(OLD_STATUSES));
  const norm = (sql) => sql.replace(/\s+/g, " ");
  assert.equal(norm(tableSql(db.raw, "moons")), norm(tableSql(old, "moons")).replace(OLD_STATUSES, NEW_STATUSES), "the definition as it was, with the one word renamed");
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_list(moons)").all(), old.prepare("PRAGMA foreign_key_list(moons)").all());
  old.close(); db.close();
});

test("the old words are gone from the transitions", () => {
  assert.equal(nextMoonStatus("adrift", "delivery.cancelled", "t"), "delivery_cancelled");
  assert.throws(() => nextMoonStatus("adrift", "moon.dropped", "t"), TransitionRefused);
});
