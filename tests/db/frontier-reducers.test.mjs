// Migration 009 and the reducers of the frontier: sectors, prospects, the frontier's order, expeditions; a system's
// prospect and where a decision's answer came from.
import assert from "node:assert/strict"; import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../../dist/db/open.js";
import { append, appendAll } from "../../dist/db/events.js";
import { dumpProjections, rebuild, PROJECTION_TABLES } from "../../dist/db/rebuild.js";
import { generateSystem } from "../../dist/core/bodies.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { tmpDb } from "../helpers.mjs";
import { seedSystem, worldWithMoon } from "../fixtures/world.mjs";
import { copyRowsDown, indexes, oldSchemaFile, rawDump, schemaVersion, tableSql, before009, indexesBefore009 } from "../fixtures/old-schema.mjs";

const T = (n) => `2026-12-10T10:00:0${n}.000Z`;
function fresh() { const db = openDb(tmpDb()); return db; }
function stable(db) { const before = dumpProjections(db); rebuild(db); assert.equal(dumpProjections(db), before); }
const sector = (db, id, extra = {}) => append(db, { kind: "sector.added", payload: { id, title: `Sector ${id}`, goal: `goal of ${id}`, ...extra } });
const sight = (db, id, extra = {}, ts) => append(db, { kind: "prospect.sighted", ...(ts ? { ts } : {}), payload: { id, title: `Prospect ${id}`, purpose: `purpose of ${id}`, builds_on: [], ...extra } });
const prospect = (db, id) => db.get("prospects.byId", { id });
const order = (db) => db.all("prospects.all").map((p) => [p.id, p.position]);
const setOut = (db, id, prospects, extra = {}) => append(db, { kind: "expedition.set_out", payload: { id, prospects, via: "command", ...extra } });

test("sector.added inserts an open sector; sector.amended sets only the keys present; sector.closed closes it", () => {
  const db = fresh();
  const added = append(db, { kind: "sector.added", ts: T(1), payload: { id: "trade", title: "Trade", goal: "goods move" } });
  assert.deepEqual({ ...db.get("sectors.byId", { id: "trade" }) }, { id: "trade", title: "Trade", goal: "goods move", status: "open", added_ts: T(1), last_event_id: added.id });
  const a1 = append(db, { kind: "sector.amended", payload: { id: "trade", goal: "goods move fast" } });
  assert.deepEqual({ ...db.get("sectors.byId", { id: "trade" }) }, { id: "trade", title: "Trade", goal: "goods move fast", status: "open", added_ts: T(1), last_event_id: a1.id });
  append(db, { kind: "sector.amended", payload: { id: "trade", title: "Commerce" } });
  assert.deepEqual([db.get("sectors.byId", { id: "trade" }).title, db.get("sectors.byId", { id: "trade" }).goal], ["Commerce", "goods move fast"]);
  sector(db, "war");
  const closed = append(db, { kind: "sector.closed", payload: { id: "trade" } });
  assert.deepEqual([db.get("sectors.byId", { id: "trade" }).status, db.get("sectors.byId", { id: "trade" }).last_event_id], ["closed", closed.id]);
  assert.deepEqual(db.all("sectors.all").map((s) => [s.id, s.status]), [["trade", "closed"], ["war", "open"]], "in the order they were added");
  assert.throws(() => sector(db, "war"), /UNIQUE constraint failed/);
  for (const kind of ["sector.amended", "sector.closed"]) {
    assert.throws(() => append(db, { kind, payload: { id: "nope", title: "x" } }), /sector 'nope' is (amended|closed), which does not exist/);
    assert.throws(() => append(db, { kind, payload: {} }), /names no sector/);
  }
  stable(db); db.close();
});

test("prospect.sighted inserts a sighted prospect at the end of the frontier", () => {
  const db = fresh(); sector(db, "trade");
  const a = sight(db, "ledger", { sector_id: "trade" }, T(1));
  assert.deepEqual({ ...prospect(db, "ledger") }, { id: "ledger", title: "Prospect ledger", purpose: "purpose of ledger", sector_id: "trade", builds_on: "[]",
    position: 1, status: "sighted", system_id: null, expedition_id: null, sighted_ts: T(1), last_event_id: a.id });
  sight(db, "market", { builds_on: ["ledger"] }); sight(db, "bank", { builds_on: ["ledger", "market"] });
  assert.deepEqual(order(db), [["ledger", 1], ["market", 2], ["bank", 3]]);
  assert.deepEqual([prospect(db, "market").sector_id, prospect(db, "market").builds_on, prospect(db, "bank").builds_on], [null, '["ledger"]', '["ledger","market"]']);
  assert.throws(() => sight(db, "ledger"), /UNIQUE constraint failed/);
  assert.throws(() => sight(db, "x", { sector_id: "nope" }), /FOREIGN KEY constraint failed/);
  assert.throws(() => append(db, { kind: "prospect.sighted", payload: { title: "t", purpose: "p" } }), /names no prospect/);
  assert.deepEqual(order(db).length, 3, "a refused event leaves no row");
  stable(db); db.close();
});

test("prospect.amended sets only the keys present; a null sector clears it", () => {
  const db = fresh(); sector(db, "trade"); sector(db, "war"); sight(db, "ledger", { sector_id: "trade" }); sight(db, "market");
  const view = () => { const p = prospect(db, "ledger"); return [p.title, p.purpose, p.sector_id, p.builds_on]; };
  append(db, { kind: "prospect.amended", payload: { id: "ledger", title: "The ledger" } });
  assert.deepEqual(view(), ["The ledger", "purpose of ledger", "trade", "[]"]);
  append(db, { kind: "prospect.amended", payload: { id: "ledger", purpose: "count goblins" } });
  assert.deepEqual(view(), ["The ledger", "count goblins", "trade", "[]"]);
  append(db, { kind: "prospect.amended", payload: { id: "ledger", builds_on: ["market"] } });
  assert.deepEqual(view(), ["The ledger", "count goblins", "trade", '["market"]']);
  append(db, { kind: "prospect.amended", payload: { id: "ledger", sector_id: "war" } });
  assert.deepEqual(view(), ["The ledger", "count goblins", "war", '["market"]']);
  append(db, { kind: "prospect.amended", payload: { id: "ledger", builds_on: [] } });
  assert.deepEqual(view(), ["The ledger", "count goblins", "war", "[]"], "an empty list is a list, not 'leave it'");
  const last = append(db, { kind: "prospect.amended", payload: { id: "ledger", sector_id: null } });
  assert.deepEqual(view(), ["The ledger", "count goblins", null, "[]"]);
  assert.deepEqual([prospect(db, "ledger").last_event_id, prospect(db, "ledger").position, prospect(db, "ledger").status], [last.id, 1, "sighted"]);
  assert.equal(prospect(db, "market").title, "Prospect market", "only that prospect");
  assert.throws(() => append(db, { kind: "prospect.amended", payload: { id: "nope", title: "x" } }), /prospect 'nope' is amended, which does not exist/);
  assert.throws(() => append(db, { kind: "prospect.amended", payload: { id: "ledger", sector_id: "nope" } }), /FOREIGN KEY constraint failed/);
  stable(db); db.close();
});

test("prospect.dropped marks it; frontier.ordered after a drop leaves the dropped row's position alone", () => {
  const db = fresh(); for (const id of ["a", "b", "c", "d"]) sight(db, id);
  const dropped = append(db, { kind: "prospect.dropped", payload: { id: "b" } });
  assert.deepEqual([prospect(db, "b").status, prospect(db, "b").position, prospect(db, "b").last_event_id], ["dropped", 2, dropped.id]);
  const before = { ...prospect(db, "b") };
  append(db, { kind: "frontier.ordered", payload: { order: ["d", "a", "c"] } });
  assert.deepEqual(db.all("prospects.all").filter((p) => p.status === "sighted").map((p) => [p.id, p.position]), [["d", 1], ["a", 2], ["c", 3]]);
  assert.deepEqual({ ...prospect(db, "b") }, before, "the dropped prospect is as it was");
  sight(db, "e");
  assert.equal(prospect(db, "e").position, 4, "the next one sighted goes after every position in use");
  assert.throws(() => append(db, { kind: "frontier.ordered", payload: { order: ["a", "nope"] } }), /prospect 'nope', which does not exist/);
  assert.deepEqual(prospect(db, "a").position, 2, "a refused order moves nothing");
  assert.throws(() => append(db, { kind: "prospect.dropped", payload: { id: "nope" } }), /prospect 'nope' is dropped, which does not exist/);
  stable(db); db.close();
});

test("expedition.set_out inserts the expedition, its prospects in order, and marks each prospect", () => {
  const db = fresh(); for (const id of ["a", "b", "c"]) sight(db, id);
  assert.equal(db.get("expeditions.out"), undefined); assert.equal(db.get("expeditions.count").n, 0);
  const ev = append(db, { kind: "expedition.set_out", ts: T(2), payload: { id: "E-1", prospects: ["c", "a"], via: "page" } });
  assert.deepEqual({ ...db.get("expeditions.byId", { id: "E-1" }) }, { id: "E-1", status: "out", set_out_ts: T(2), returned_ts: null, via: "page", last_event_id: ev.id });
  assert.deepEqual({ ...db.get("expeditions.out") }, { ...db.get("expeditions.byId", { id: "E-1" }) });
  assert.deepEqual(db.all("expeditionProspects.byExpedition", { expedition_id: "E-1" }).map((r) => ({ ...r })), [
    { expedition_id: "E-1", prospect_id: "c", position: 1, put_back_event_id: null, put_back_note: null },
    { expedition_id: "E-1", prospect_id: "a", position: 2, put_back_event_id: null, put_back_note: null }]);
  assert.deepEqual(["a", "b", "c"].map((id) => prospect(db, id).expedition_id), ["E-1", null, "E-1"]);
  assert.deepEqual([prospect(db, "a").last_event_id, prospect(db, "a").position], [ev.id, 1], "its place on the frontier is kept");
  assert.equal(db.get("expeditions.count").n, 1);
  assert.throws(() => setOut(db, "E-2", ["b"]), /expedition 'E-2' sets out while expedition 'E-1' is out/);
  assert.equal(prospect(db, "b").expedition_id, null);
  stable(db); db.close();
});

test("an expedition that names an unknown prospect, or one twice, writes nothing", () => {
  const db = fresh(); sight(db, "a");
  assert.throws(() => setOut(db, "E-1", ["a", "nope"]), /expedition 'E-1' names prospect 'nope', which does not exist/);
  assert.throws(() => setOut(db, "E-1", ["a", "a"]), /UNIQUE constraint failed/);
  assert.throws(() => append(db, { kind: "expedition.set_out", payload: { prospects: ["a"] } }), /names no expedition/);
  assert.equal(db.get("expeditions.count").n, 0); assert.equal(prospect(db, "a").expedition_id, null);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'expedition.set_out'").get().n, 0);
  stable(db); db.close();
});

test("prospect.opened stores the prospect's system, written together with the system's creation", () => {
  const db = fresh(); sight(db, "ledger"); sight(db, "market"); setOut(db, "E-1", ["ledger"]);
  const gen = generateSystem(7); const systemId = "S-20261210-ledger";
  const [created, opened] = appendAll(db, () => [
    { kind: "system.created", system_id: systemId, payload: { kind: "feature", title: "Prospect ledger", brief: "b", base_sha: "0".repeat(40), integration_branch: `system/${systemId}/integration`, seed: 7, theme: gen.theme, planets: gen.planets, map_from: "orchestrator", prospect_id: "ledger" } },
    { kind: "prospect.opened", system_id: systemId, payload: { id: "ledger", expedition_id: "E-1" } }]);
  assert.equal(db.get("systems.byId", { id: systemId }).prospect_id, "ledger");
  assert.deepEqual([prospect(db, "ledger").system_id, prospect(db, "ledger").expedition_id, prospect(db, "ledger").status, prospect(db, "ledger").last_event_id], [systemId, "E-1", "sighted", opened.id]);
  assert.ok(created.id < opened.id);
  assert.deepEqual({ ...db.get("prospects.bySystem", { system_id: systemId }) }, { ...prospect(db, "ledger") });
  assert.equal(db.get("prospects.bySystem", { system_id: "S-other" }), undefined);
  // outside an expedition
  seedSystem(db, "S-20261210-market", 9);
  append(db, { kind: "prospect.opened", system_id: "S-20261210-market", payload: { id: "market", expedition_id: null } });
  assert.deepEqual([prospect(db, "market").system_id, prospect(db, "market").expedition_id], ["S-20261210-market", null]);
  assert.throws(() => append(db, { kind: "prospect.opened", payload: { id: "market", expedition_id: null } }), /prospect 'market' is opened as no system/);
  assert.throws(() => append(db, { kind: "prospect.opened", system_id: "S-nope", payload: { id: "market", expedition_id: null } }), /FOREIGN KEY constraint failed/);
  assert.throws(() => append(db, { kind: "prospect.opened", system_id: systemId, payload: { id: "nope", expedition_id: null } }), /prospect 'nope' is opened, which does not exist/);
  stable(db); db.close();
});

test("an old-style system.created and decision.resolved without the new keys store NULL; with them, the values", () => {
  const db = fresh(); seedSystem(db);
  assert.equal(db.get("systems.byId", { id: "S-20261013-demo" }).prospect_id, null);
  const open = (kind) => append(db, { kind: "decision.opened", payload: { kind, target_kind: "system", target_id: "S-20261013-demo", reasoning: "r" } });
  open("map_failed"); open("land");
  const [d1, d2] = db.all("decisions.pending");
  assert.deepEqual([d1.via, d2.via], [null, null], "a pending decision has none");
  append(db, { kind: "decision.resolved", payload: { decision_id: d1.id, outcome: "redrawn" } });
  append(db, { kind: "decision.resolved", ts: T(3), payload: { decision_id: d2.id, outcome: "landed", human_note: "go", via: "conversation" } });
  const r1 = db.get("decisions.byId", { id: d1.id }); const r2 = db.get("decisions.byId", { id: d2.id });
  assert.deepEqual([r1.status, r1.outcome, r1.via], ["resolved", "redrawn", null]);
  assert.deepEqual([r2.status, r2.outcome, r2.human_note, r2.via, r2.resolved_ts], ["resolved", "landed", "go", "conversation", T(3)]);
  stable(db); db.close();
});

test("prospect.put_back records the event and the note on the expedition's row and frees the prospect", () => {
  const db = fresh(); for (const id of ["a", "b"]) sight(db, id); setOut(db, "E-1", ["a", "b"]);
  const ev = append(db, { kind: "prospect.put_back", payload: { id: "a", expedition_id: "E-1", note: "not this time", via: "command" } });
  assert.deepEqual(db.all("expeditionProspects.byExpedition", { expedition_id: "E-1" }).map((r) => [r.prospect_id, r.put_back_event_id, r.put_back_note]), [["a", ev.id, "not this time"], ["b", null, null]]);
  assert.deepEqual([prospect(db, "a").expedition_id, prospect(db, "a").status, prospect(db, "a").last_event_id, prospect(db, "b").expedition_id], [null, "sighted", ev.id, "E-1"]);
  assert.equal(db.get("expeditions.byId", { id: "E-1" }).status, "out", "the expedition is still out");
  assert.throws(() => append(db, { kind: "prospect.put_back", payload: { id: "a", expedition_id: "E-1", note: "again", via: "command" } }), /prospect 'a' is put back from expedition 'E-1', which it is not in/, "it is put back once");
  assert.throws(() => append(db, { kind: "prospect.put_back", payload: { id: "b", expedition_id: "E-9", note: "n", via: "command" } }), /from expedition 'E-9', which it is not in/);
  assert.throws(() => append(db, { kind: "prospect.put_back", payload: { id: "nope", expedition_id: "E-1", note: "n", via: "command" } }), /prospect 'nope' is put back from expedition 'E-1', which does not exist/);
  assert.equal(prospect(db, "b").expedition_id, "E-1");
  // a prospect that went out again is not put back from the expedition it came home with
  append(db, { kind: "expedition.returned", payload: { id: "E-1" } }); sight(db, "c"); setOut(db, "E-2", ["b", "c"]);
  assert.throws(() => append(db, { kind: "prospect.put_back", payload: { id: "b", expedition_id: "E-1", note: "n", via: "command" } }), /prospect 'b' is put back from expedition 'E-1', which it is not in/);
  assert.equal(prospect(db, "b").expedition_id, "E-2");
  stable(db); db.close();
});

test("expedition.returned marks it returned at the event's own time, and another may then set out", () => {
  const db = fresh(); for (const id of ["a", "b"]) sight(db, id); setOut(db, "E-1", ["a"]);
  const ev = append(db, { kind: "expedition.returned", ts: T(5), payload: { id: "E-1" } });
  const row = db.get("expeditions.byId", { id: "E-1" });
  assert.deepEqual([row.status, row.returned_ts, row.last_event_id], ["returned", T(5), ev.id]);
  assert.equal(db.get("expeditions.out"), undefined);
  assert.equal(prospect(db, "a").expedition_id, "E-1", "a prospect it brought home still names it");
  assert.throws(() => append(db, { kind: "expedition.returned", payload: { id: "E-1" } }), /expedition 'E-1' is 'returned'; only an expedition that is out can return/);
  assert.throws(() => append(db, { kind: "expedition.returned", payload: { id: "E-9" } }), /expedition 'E-9' returns, which does not exist/);
  setOut(db, "E-2", ["b"]);
  assert.equal(db.get("expeditions.out").id, "E-2"); assert.equal(db.get("expeditions.count").n, 2);
  stable(db); db.close();
});

test("rebuild clears and refills the frontier's tables in an order the foreign keys accept", () => {
  const db = fresh(); sector(db, "trade"); sight(db, "a", { sector_id: "trade" }); sight(db, "b", { builds_on: ["a"] });
  setOut(db, "E-1", ["a", "b"]); seedSystem(db, "S-20261210-a", 3);
  append(db, { kind: "prospect.opened", system_id: "S-20261210-a", payload: { id: "a", expedition_id: "E-1" } });
  append(db, { kind: "prospect.put_back", payload: { id: "b", expedition_id: "E-1", note: "later", via: "page" } });
  for (const t of ["sectors", "prospects", "expeditions", "expedition_prospects"]) assert.ok(PROJECTION_TABLES.includes(t), t);
  const dump = JSON.parse(dumpProjections(db));
  assert.deepEqual([dump.sectors.length, dump.prospects.length, dump.expeditions.length, dump.expedition_prospects.length], [1, 2, 1, 2]);
  stable(db);
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
});

test("009 keeps every row of a schema-8 database with systems and decisions in it, and the log", async () => {
  const w = await worldWithMoon("happy", (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; });
  await sendDelivery(w.g, { taskId: "T1" });
  append(w.g.db, { kind: "decision.opened", payload: { kind: "map_failed", target_kind: "system", target_id: w.systemId, reasoning: "r" } });
  const pending = w.g.db.all("decisions.pending");
  append(w.g.db, { kind: "decision.resolved", payload: { decision_id: pending.at(-1).id, outcome: "redrawn" } });
  const file = oldSchemaFile(8, (raw) => copyRowsDown(w.g.db.raw, raw, 8));
  const old = new DatabaseSync(file); const before = rawDump(old); const events = old.prepare("SELECT * FROM events ORDER BY id").all(); const indexesBefore = indexes(old); old.close();
  assert.ok(before.systems.length >= 1 && before.decisions.length >= 1, "there are systems and decisions to carry over");
  assert.ok(before.decisions.some((d) => d.status === "resolved"), "one of them resolved");
  for (const t of ["sectors", "prospects", "expeditions", "expedition_prospects"]) assert.equal(before[t], undefined, `${t} did not exist`);
  assert.ok(!Object.hasOwn(before.systems[0], "prospect_id") && !Object.hasOwn(before.decisions[0], "via"));
  const db = openDb(file);
  assert.equal(schemaVersion(db.raw), "10");
  const after = before009(rawDump(db.raw));
  assert.equal(JSON.stringify(after, null, 1), JSON.stringify(before, null, 1), "every row as it was");
  assert.deepEqual(db.raw.prepare("SELECT * FROM events ORDER BY id").all(), events, "the log is untouched");
  assert.deepEqual(indexesBefore009(db.raw), indexesBefore);
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
  stable(db);
  // and the migrated database takes the new events
  append(db, { kind: "prospect.sighted", payload: { id: "next", title: "Next", purpose: "p", builds_on: [] } });
  assert.equal(db.get("prospects.byId", { id: "next" }).position, 1);
  stable(db);
  db.close(); w.cleanup();
});

test("009 adds four tables and two nullable columns, and nothing else", () => {
  const old = new DatabaseSync(oldSchemaFile(8)); const db = openDb(oldSchemaFile(8));
  for (const t of ["events", "planets", "moons", "ships", "verdicts", "query_stats", "ground_stops"]) assert.equal(tableSql(db.raw, t), tableSql(old, t), t);
  const norm = (sql) => sql.replace(/\s+/g, " ");
  // 010 rebuilds voyages with one more role and nothing else.
  assert.equal(norm(tableSql(db.raw, "voyages")), norm(tableSql(old, "voyages")).replace(",'shakedown')", ",'shakedown','course')"), "voyages");
  assert.equal(norm(tableSql(db.raw, "systems")), `${norm(tableSql(old, "systems")).slice(0, -1)}, prospect_id TEXT)`);
  assert.equal(norm(tableSql(db.raw, "decisions")), `${norm(tableSql(old, "decisions")).slice(0, -1)}, via TEXT)`);
  const tables = (raw) => raw.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
  assert.deepEqual(tables(db.raw), [...tables(old), "sectors", "prospects", "expeditions", "expedition_prospects"].sort());
  assert.deepEqual(indexesBefore009(db.raw), indexes(old));
  assert.deepEqual(indexes(db.raw).filter((i) => i.sql !== null), indexes(old).filter((i) => i.sql !== null), "no index of its own beyond the primary keys");
  const cols = (t) => db.raw.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  assert.deepEqual(cols("sectors"), ["id", "title", "goal", "status", "added_ts", "last_event_id"]);
  assert.deepEqual(cols("prospects"), ["id", "title", "purpose", "sector_id", "builds_on", "position", "status", "system_id", "expedition_id", "sighted_ts", "last_event_id"]);
  assert.deepEqual(cols("expeditions"), ["id", "status", "set_out_ts", "returned_ts", "via", "last_event_id"]);
  assert.deepEqual(cols("expedition_prospects"), ["expedition_id", "prospect_id", "position", "put_back_event_id", "put_back_note"]);
  for (const [sql, why] of [
    ["INSERT INTO sectors VALUES ('s','t','g','shut','ts',1)", /CHECK constraint failed/],
    ["INSERT INTO expeditions VALUES ('E-1','gone','ts',NULL,NULL,1)", /CHECK constraint failed/],
    ["INSERT INTO prospects VALUES ('p','t','u',NULL,'[]',1,'opened',NULL,NULL,'ts',1)", /CHECK constraint failed/],
    ["INSERT INTO prospects VALUES ('p','t','u',NULL,'not json',1,'sighted',NULL,NULL,'ts',1)", /CHECK constraint failed/],
    ["INSERT INTO expedition_prospects VALUES ('E-nope','p-nope',1,NULL,NULL)", /FOREIGN KEY constraint failed/],
  ]) assert.throws(() => db.raw.exec(sql), why, sql);
  old.close(); db.close();
});
