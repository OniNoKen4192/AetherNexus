// Migration 007: a voyage can be a drawing of a system's map, with no ship; a planet records what its stream provides;
// a system records who draws its map and which map was approved. Nothing else may change.
import assert from "node:assert/strict"; import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../../dist/db/open.js";
import { append } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { TransitionRefused, nextVoyageStatus } from "../../dist/core/transitions.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js"; import { sendCustoms } from "../../dist/server/commands/customs.js"; import { dockCargo } from "../../dist/server/commands/dock.js";
import { idleShip, seedSystem, worldWithMoon } from "../fixtures/world.mjs";
import { copyRowsDown, holdingTables, indexes, oldSchemaFile, rawDump, schemaVersion, tableSql, before009, indexesBefore009 } from "../fixtures/old-schema.mjs";

const pin = (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; };
const land = async (w, taskId) => { await sendDelivery(w.g, { taskId }); await sendCustoms(w.g, { taskId }); return dockCargo(w.g, { taskId }); };
function stable(db) { const before = dumpProjections(db); rebuild(db); assert.equal(dumpProjections(db), before); }
const ships = (w) => JSON.stringify(w.g.db.all("ships.all"));

/** A drawing of the world's system's map, launched by hand. */
function launchMap(w, { round = 1, model, ownerPid = process.pid } = {}) {
  const voyageId = `hq/${w.systemId}/map/${round}`;
  append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: voyageId, provider: "fake",
    payload: { role: "map", round, provider: "fake", ...(model ? { model } : {}), worktree: "wt", owner_pid: ownerPid } });
  return voyageId;
}
const vscope = (w, voyageId) => ({ system_id: w.systemId, voyage_id: voyageId });

test("007 keeps every voyage row and its indexes; an old system has no map_from", async () => {
  const w = await worldWithMoon("happy", pin); await land(w, "T1");
  const file = oldSchemaFile(6, (raw) => copyRowsDown(w.g.db.raw, raw, 6));
  const old = new DatabaseSync(file); const before = rawDump(old); const events = old.prepare("SELECT * FROM events ORDER BY id").all(); const indexesBefore = indexes(old); old.close();
  assert.ok(before.voyages.length >= 2, "there are voyages to carry over"); assert.ok(before.verdicts.length >= 1, "and a verdict that points at one");
  const db = openDb(file);
  assert.equal(schemaVersion(db.raw), "10");
  const after = before009(rawDump(db.raw));   // 009 adds only empty tables and two NULL columns
  for (const v of after.voyages) { assert.equal(v.system_id, null); delete v.system_id; }
  for (const p of after.planets) { assert.equal(p.provides, null); delete p.provides; }
  for (const s of after.systems) { assert.equal(s.map_from, null); assert.equal(s.map_event_id, null); delete s.map_from; delete s.map_event_id; delete s.shakedown_event_id; delete s.landing_event_id; }   // 008's last two
  assert.equal(JSON.stringify(after, null, 1), JSON.stringify(before, null, 1), "every row as it was");
  assert.deepEqual(db.raw.prepare("SELECT * FROM events ORDER BY id").all(), events, "the log is untouched");
  assert.deepEqual(indexesBefore009(db.raw), indexesBefore);
  assert.deepEqual(db.raw.prepare("PRAGMA index_list(voyages)").all().map((i) => i.origin), ["pk"], "voyages has its primary key's index and no other");
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(holdingTables(db.raw), []);
  stable(db);
  db.close(); w.cleanup();
});

test("007 changes voyages, planets and systems, and nothing else", () => {
  const old = new DatabaseSync(oldSchemaFile(6)); const db = openDb(oldSchemaFile(6));
  for (const t of ["events", "moons", "ships", "verdicts", "query_stats", "ground_stops"]) assert.equal(tableSql(db.raw, t), tableSql(old, t), t);
  assert.equal(tableSql(db.raw, "decisions").replace(/\s+/g, " "), `${tableSql(old, "decisions").replace(/\s+/g, " ").slice(0, -1)}, via TEXT)`, "decisions gained 009's via and nothing else");
  assert.deepEqual(indexesBefore009(db.raw), indexes(old));
  const cols = (raw, t) => raw.prepare(`PRAGMA table_info(${t})`).all();
  const names = (raw, t) => cols(raw, t).map((c) => c.name);
  assert.deepEqual(names(db.raw, "voyages"), [...names(old, "voyages"), "system_id"]);
  assert.deepEqual(names(db.raw, "planets"), [...names(old, "planets"), "provides"]);
  assert.deepEqual(names(db.raw, "systems"), [...names(old, "systems"), "map_from", "map_event_id", "shakedown_event_id", "landing_event_id", "prospect_id"]);
  // every column voyages had keeps its type and its NOT NULL, except ship_id, which may now be NULL
  const was = new Map(cols(old, "voyages").map((c) => [c.name, c]));
  for (const c of cols(db.raw, "voyages")) {
    if (c.name === "system_id") continue;
    const o = was.get(c.name);
    assert.deepEqual([c.type, c.pk, c.dflt_value], [o.type, o.pk, o.dflt_value], c.name);
    assert.equal(c.notnull, c.name === "ship_id" ? 0 : o.notnull, c.name);
  }
  assert.equal(was.get("ship_id").notnull, 1);
  // the only other difference in the table's definition is the role list
  const norm = (sql) => sql.replace(/\s+/g, " ");
  assert.equal(norm(tableSql(db.raw, "voyages")),
    norm(tableSql(old, "voyages")).replace("ship_id TEXT NOT NULL REFERENCES ships(id)", "ship_id TEXT REFERENCES ships(id)")
      .replace("('implement','review','carry','plan')", "('implement','review','carry','plan','map','shakedown','course')")   // 'shakedown' is 008's, 'course' 010's
      .replace("direction IN ('hq','planet')))", "direction IN ('hq','planet')), system_id TEXT REFERENCES systems(id))"));
  old.close(); db.close();
});

test("map_from accepts orchestrator, hand and nothing else; role accepts map", async () => {
  const w = await worldWithMoon("happy", pin);
  const set = (v) => w.g.db.raw.prepare("UPDATE systems SET map_from = ? WHERE id = ?").run(v, w.systemId).changes;
  assert.equal(set("orchestrator"), 1); assert.equal(set("hand"), 1); assert.equal(set(null), 1);
  assert.throws(() => set("survey"), /CHECK constraint failed/);
  const id = launchMap(w);
  assert.equal(w.g.db.get("voyages.byId", { id }).role, "map");
  assert.throws(() => w.g.db.raw.prepare("UPDATE voyages SET role = 'draw' WHERE id = ?").run(id), /CHECK constraint failed/);
  w.cleanup();
});

test("a map voyage is stored for a system, without a ship", async () => {
  const w = await worldWithMoon("happy", pin);
  const before = ships(w); const moonBefore = w.g.db.get("moons.byTask", { task_id: "T1" }); const planetBefore = w.g.db.get("planets.byId", { id: w.planetId });
  const id = launchMap(w, { model: "m-frontier" });
  const row = w.g.db.get("voyages.byId", { id });
  assert.deepEqual([row.ship_id, row.system_id, row.planet_id, row.moon_id, row.task_id, row.assignment_id, row.role, row.round, row.provider, row.model, row.status, row.direction, row.cargo],
    [null, w.systemId, null, null, null, null, "map", 1, "fake", "m-frontier", "launched", null, null]);
  assert.deepEqual(w.g.db.all("voyages.inFlight").map((x) => x.id), [id], "a drawing takes a flight slot");
  assert.deepEqual(w.g.db.all("voyages.mapBySystem", { system_id: w.systemId }).map((x) => x.id), [id]);
  assert.deepEqual(w.g.db.all("voyages.mapBySystem", { system_id: "S-other" }), []);
  assert.deepEqual(w.g.db.all("voyages.planByPlanet", { planet_id: w.planetId }), []);
  assert.equal(ships(w), before, "no ship was read into service");
  assert.deepEqual(w.g.db.get("moons.byTask", { task_id: "T1" }), moonBefore, "no moon moved");
  assert.deepEqual(w.g.db.get("planets.byId", { id: w.planetId }), planetBefore, "no planet moved");
  assert.deepEqual(w.g.db.all("ships.stranded"), []);
  stable(w.g.db); w.cleanup();
});

test("a map voyage needs a system and takes no ship; a voyage with a ship still needs one", async () => {
  const w = await worldWithMoon("happy", pin);
  const payload = { role: "map", round: 1, provider: "fake", worktree: "wt", owner_pid: 1 };
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", voyage_id: "x/1", provider: "fake", payload }), /draws for no system/);
  const ship = idleShip(w.g.db, "fake", "survey", "standard");
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "x/2", ship_id: ship.id, provider: "fake", payload }), /takes no ship/);
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "x/3", provider: "fake", payload: { ...payload, ship_id: ship.id } }), /takes no ship/);
  // a survey without a ship is still refused
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, planet_id: w.planetId, voyage_id: "x/4", provider: "fake",
    payload: { role: "plan", round: 1, provider: "fake", worktree: "wt", owner_pid: 1 } }), /not idle/);
  // and so is a delivery
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "x/5", provider: "fake",
    payload: { role: "implement", round: 1, provider: "fake" } }), Error);
  assert.equal(w.g.db.get("ships.byId", { id: ship.id }).status, "idle");
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  stable(w.g.db); w.cleanup();
});

test("it docks when it returns, and can end out_of_fuel, recalled and adrift; an adrift one can be superseded", async () => {
  const w = await worldWithMoon("happy", pin);
  idleShip(w.g.db, "fake", "survey", "standard");
  const before = ships(w);
  const first = launchMap(w);
  append(w.g.db, { kind: "voyage.event", ...vscope(w, first), payload: { event: { kind: "text", ts: "t", data: { text: "reading" } } } });
  assert.equal(w.g.db.get("voyages.byId", { id: first }).status, "working");
  const report = { status: "DRAWN", raw: "MAP: DRAWN\n" };
  append(w.g.db, { kind: "voyage.returned", ...vscope(w, first), payload: { role: "map", report, session_id: "s1" } });
  let row = w.g.db.get("voyages.byId", { id: first });
  assert.equal(row.status, "docked"); assert.deepEqual(JSON.parse(row.report), report); assert.equal(row.session_id, "s1");
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);

  for (const [n, kind, status] of [[2, "voyage.out_of_fuel", "out_of_fuel"], [3, "voyage.recalled", "recalled"], [4, "voyage.adrift", "adrift"]]) {
    const id = launchMap(w, { round: n });
    append(w.g.db, { kind, ...vscope(w, id), payload: { reason: "r", details: "d" } });
    row = w.g.db.get("voyages.byId", { id });
    assert.equal(row.status, status);
    if (status === "adrift") {
      assert.deepEqual(JSON.parse(row.report).adrift, { reason: "r", details: "d" });
      append(w.g.db, { kind: "voyage.superseded", ...vscope(w, id), payload: {} });
      assert.equal(w.g.db.get("voyages.byId", { id }).status, "superseded");
    }
  }
  assert.deepEqual(w.g.db.all("voyages.mapBySystem", { system_id: w.systemId }).map((v) => v.status), ["docked", "out_of_fuel", "recalled", "superseded"]);
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  assert.equal(ships(w), before, "no ship row changed in any of them");
  assert.deepEqual(w.g.db.all("ships.stranded"), []);
  stable(w.g.db); w.cleanup();
});

test("only a launched or working drawing docks from its return", () => {
  assert.equal(nextVoyageStatus("launched", "voyage.returned:map", "v"), "docked");
  assert.equal(nextVoyageStatus("working", "voyage.returned:map", "v"), "docked");
  for (const from of ["holding", "docked", "adrift", "out_of_fuel", "recalled", "superseded"]) assert.throws(() => nextVoyageStatus(from, "voyage.returned:map", "v"), TransitionRefused, from);
});

test("planet.assigned stores provides; system.created stores map_from; map.approved marks the system", async () => {
  const w = await worldWithMoon("happy", pin);
  assert.equal(w.g.db.get("planets.byId", { id: w.planetId }).provides, null, "nothing was said for the world's planet");
  const barren = w.g.db.all("planets.bySystem", { system_id: w.systemId }).filter((p) => p.body_status === "barren");
  const assign = (planet, extra) => append(w.g.db, { kind: "planet.assigned", system_id: w.systemId, planet_id: planet.id,
    payload: { stream_id: `P-${planet.name}`, mission: "m", territory: ["docs/**"], depends_on: [], branch: `b-${planet.name}`, worktree: `wt-${planet.name}`, tasks_from: "survey", ...extra } });
  const assigned = assign(barren[0], { provides: "the parser's public types\nand its error codes" });
  let row = w.g.db.get("planets.byId", { id: barren[0].id });
  assert.deepEqual([row.provides, row.tasks_from, row.last_event_id], ["the parser's public types\nand its error codes", "survey", assigned.id]);
  assign(barren[1], {});
  assert.equal(w.g.db.get("planets.byId", { id: barren[1].id }).provides, null);

  seedSystem(w.g.db, "S-old", 7);
  assert.equal(w.g.db.get("systems.byId", { id: "S-old" }).map_from, null, "a system.created with no map_from reads as by hand");
  for (const [id, from] of [["S-orch", "orchestrator"], ["S-hand", "hand"]]) {
    const created = w.g.db.all("events.all").map((e) => ({ ...e, payload: JSON.parse(e.payload) })).find((e) => e.kind === "system.created" && e.system_id === "S-old");
    append(w.g.db, { kind: "system.created", system_id: id, payload: { ...created.payload, integration_branch: `system/${id}/integration`, map_from: from } });
    const sys = w.g.db.get("systems.byId", { id });
    assert.deepEqual([sys.map_from, sys.map_event_id], [from, null]);
  }

  const streams = [{ id: "core", mission: "m", territory: ["src/core/**"], dependsOn: [], provides: "nothing" }];
  const approved = append(w.g.db, { kind: "map.approved", system_id: "S-orch", payload: { voyage_id: "hq/S-orch/map/1", streams, overview: "o", edited: false } });
  const sys = w.g.db.get("systems.byId", { id: "S-orch" });
  assert.deepEqual([sys.map_event_id, sys.last_event_id], [approved.id, approved.id]);
  assert.equal(w.g.db.get("systems.byId", { id: "S-hand" }).map_event_id, null, "only that system");
  assert.throws(() => append(w.g.db, { kind: "map.approved", payload: { voyage_id: null, streams, overview: "o", edited: true } }), /for no system/);
  assert.deepEqual(w.g.db.all("events.mapBySystem", { system_id: "S-orch" }).map((e) => e.id), [approved.id]);
  stable(w.g.db); w.cleanup();
});

test("map.drawn, map.rejected and map.set_aside change no projection", async () => {
  const w = await worldWithMoon("happy", pin);
  const before = dumpProjections(w.g.db);
  const scope = { system_id: w.systemId };
  const ids = [
    append(w.g.db, { kind: "map.rejected", ...scope, payload: { voyage_id: "v1", kind: "check", findings: ["the map has no stream"] } }).id,
    append(w.g.db, { kind: "map.drawn", ...scope, payload: { voyage_id: "v2", streams: [], overview: "o", notes: [] } }).id,
    append(w.g.db, { kind: "map.set_aside", ...scope, payload: { outcome: "redrawn", note: "split the parser" } }).id,
  ];
  assert.equal(dumpProjections(w.g.db), before);
  assert.deepEqual(w.g.db.all("events.mapBySystem", { system_id: w.systemId }).map((e) => e.id), ids, "in the order they happened");
  assert.deepEqual(w.g.db.all("events.mapBySystem", { system_id: "S-other" }), []);
  stable(w.g.db); w.cleanup();
});
