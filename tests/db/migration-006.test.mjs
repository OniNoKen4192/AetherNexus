// Migration 006: a planet records where its tasks come from and whether it has been surveyed. Nothing else may change.
// The same task teaches the log about survey voyages (role 'plan', planet-scoped) and their events.
import assert from "node:assert/strict"; import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../../dist/db/open.js";
import { append } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { TransitionRefused, nextMoonStatus, nextVoyageStatus } from "../../dist/core/transitions.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js"; import { sendCustoms } from "../../dist/server/commands/customs.js"; import { dockCargo } from "../../dist/server/commands/dock.js";
import { idleShip, worldWithMoon } from "../fixtures/world.mjs";
import { copyRowsDown, holdingTables, indexes, oldSchemaFile, rawDump, schemaVersion, tableSql, before009, indexesBefore009 } from "../fixtures/old-schema.mjs";

const pin = (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; };
const land = async (w, taskId) => { await sendDelivery(w.g, { taskId }); await sendCustoms(w.g, { taskId }); return dockCargo(w.g, { taskId }); };
function stable(db) { const before = dumpProjections(db); rebuild(db); assert.equal(dumpProjections(db), before); }
const planetRow = (w) => w.g.db.get("planets.byId", { id: w.planetId });
const scope = (w) => ({ system_id: w.systemId, planet_id: w.planetId });

/** A survey voyage launched for the world's planet, by hand. */
function launchSurvey(w, { round = 1, model, ownerPid = process.pid } = {}) {
  const ship = idleShip(w.g.db, "fake", "survey", "standard");
  const voyageId = `${ship.id}/P1/plan/${round}`;
  append(w.g.db, { kind: "voyage.launched", ...scope(w), voyage_id: voyageId, ship_id: ship.id, provider: "fake",
    payload: { role: "plan", round, provider: "fake", ...(model ? { model } : {}), ship_id: ship.id, worktree: "wt", owner_pid: ownerPid } });
  return { voyageId, shipId: ship.id };
}
const vscope = (w, v) => ({ ...scope(w), voyage_id: v.voyageId, ship_id: v.shipId });

test("006 keeps every existing row; an old planet has no tasks_from", async () => {
  const w = await worldWithMoon("happy", pin); await land(w, "T1");
  const file = oldSchemaFile(5, (raw) => copyRowsDown(w.g.db.raw, raw, 5));
  const old = new DatabaseSync(file); const before = rawDump(old); const events = old.prepare("SELECT * FROM events ORDER BY id").all(); old.close();
  assert.ok(before.planets.some((p) => p.stream_id === "P1"), "there is an assigned planet to carry over");
  const db = openDb(file);
  assert.equal(schemaVersion(db.raw), "11");
  const after = before009(rawDump(db.raw));   // 009 adds only empty tables and two NULL columns
  for (const p of after.planets) { assert.equal(p.tasks_from, null); assert.equal(p.surveyed_event_id, null); delete p.tasks_from; delete p.surveyed_event_id; delete p.provides; }
  // 007 runs after it (tests/db/migration-007.test.mjs)
  for (const v of after.voyages) delete v.system_id;
  for (const s of after.systems) { delete s.map_from; delete s.map_event_id; delete s.shakedown_event_id; delete s.landing_event_id; }   // 008's last two
  assert.equal(JSON.stringify(after, null, 1), JSON.stringify(before, null, 1), "every row as it was");
  assert.deepEqual(db.raw.prepare("SELECT * FROM events ORDER BY id").all(), events, "the log is untouched");
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(holdingTables(db.raw), []);
  stable(db);
  db.close(); w.cleanup();
});

test("006 changes only the planets table, and only by two columns", () => {
  const old = new DatabaseSync(oldSchemaFile(5)); const db = openDb(oldSchemaFile(5));
  // voyages and systems are changed by 007 (tests/db/migration-007.test.mjs), which also adds planets.provides
  for (const t of ["events", "ships", "verdicts", "query_stats", "ground_stops"]) assert.equal(tableSql(db.raw, t), tableSql(old, t), t);
  assert.equal(tableSql(db.raw, "decisions").replace(/\s+/g, " "), `${tableSql(old, "decisions").replace(/\s+/g, " ").slice(0, -1)}, via TEXT)`, "decisions gained 009's via and nothing else");
  assert.deepEqual(indexesBefore009(db.raw), indexes(old));
  const cols = (raw) => raw.prepare("PRAGMA table_info(planets)").all().map((c) => c.name);
  assert.deepEqual(cols(db.raw), [...cols(old), "tasks_from", "surveyed_event_id", "provides"]);
  old.close(); db.close();
});

test("tasks_from accepts survey, hand and nothing else", async () => {
  const w = await worldWithMoon("happy", pin);
  assert.equal(w.g.db.raw.prepare("UPDATE planets SET tasks_from = 'survey' WHERE id = ?").run(w.planetId).changes, 1);
  assert.equal(w.g.db.raw.prepare("UPDATE planets SET tasks_from = 'hand' WHERE id = ?").run(w.planetId).changes, 1);
  assert.throws(() => w.g.db.raw.prepare("UPDATE planets SET tasks_from = 'plan' WHERE id = ?").run(w.planetId), /CHECK constraint failed/);
  w.cleanup();
});

test("a plan voyage is stored for a planet, without a moon", async () => {
  const w = await worldWithMoon("happy", pin);
  const moonBefore = w.g.db.get("moons.byTask", { task_id: "T1" });
  const v = launchSurvey(w, { model: "m-frontier" });
  const row = w.g.db.get("voyages.byId", { id: v.voyageId });
  assert.deepEqual([row.moon_id, row.task_id, row.assignment_id, row.planet_id, row.role, row.model, row.status, row.direction, row.cargo],
    [null, null, null, w.planetId, "plan", "m-frontier", "launched", null, null]);
  assert.equal(w.g.db.get("ships.byId", { id: v.shipId }).status, "assigned");
  assert.deepEqual(w.g.db.all("voyages.inFlight").map((x) => x.id), [v.voyageId], "a survey takes a flight slot");
  assert.deepEqual(w.g.db.all("voyages.planByPlanet", { planet_id: w.planetId }).map((x) => x.id), [v.voyageId]);
  assert.deepEqual(w.g.db.all("voyages.carryByPlanet", { planet_id: w.planetId }), []);
  assert.deepEqual(w.g.db.get("moons.byTask", { task_id: "T1" }), moonBefore, "no moon moved");
  stable(w.g.db); w.cleanup();
});

test("a plan voyage needs a planet and an idle ship", async () => {
  const w = await worldWithMoon("happy", pin);
  const ship = idleShip(w.g.db, "fake", "survey", "standard");
  const payload = { role: "plan", round: 1, provider: "fake", ship_id: ship.id, worktree: "wt", owner_pid: 1 };
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "x/1", ship_id: ship.id, provider: "fake", payload }), /for no planet/);
  const v = launchSurvey(w);
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", ...scope(w), voyage_id: "x/2", ship_id: v.shipId, provider: "fake", payload: { ...payload, ship_id: v.shipId } }), /not idle/);
  stable(w.g.db); w.cleanup();
});

test("a plan voyage docks when it returns", async () => {
  const w = await worldWithMoon("happy", pin);
  const v = launchSurvey(w);
  append(w.g.db, { kind: "voyage.event", ...vscope(w, v), payload: { event: { kind: "text", ts: "t", data: { text: "reading" } } } });
  assert.equal(w.g.db.get("voyages.byId", { id: v.voyageId }).status, "working");
  const report = { status: "CHARTED", raw: "SURVEY: CHARTED\n" };
  append(w.g.db, { kind: "voyage.returned", ...vscope(w, v), payload: { role: "plan", report, session_id: "s1" } });
  const row = w.g.db.get("voyages.byId", { id: v.voyageId });
  assert.equal(row.status, "docked"); assert.deepEqual(JSON.parse(row.report), report); assert.equal(row.session_id, "s1");
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  stable(w.g.db); w.cleanup();
});

test("a plan voyage can also end out_of_fuel, recalled and adrift, and an adrift one can be superseded", async () => {
  const w = await worldWithMoon("happy", pin);
  for (const [n, kind, status] of [[1, "voyage.out_of_fuel", "out_of_fuel"], [2, "voyage.recalled", "recalled"], [3, "voyage.adrift", "adrift"]]) {
    const v = launchSurvey(w, { round: n });
    append(w.g.db, { kind, ...vscope(w, v), payload: { reason: "r" } });
    assert.equal(w.g.db.get("voyages.byId", { id: v.voyageId }).status, status);
    if (status === "adrift") {
      append(w.g.db, { kind: "ship.adrift", ...vscope(w, v), payload: { voyage_id: v.voyageId, outcome: "adrift" } });
      append(w.g.db, { kind: "voyage.superseded", ...vscope(w, v), payload: {} });
      append(w.g.db, { kind: "ship.released", ...vscope(w, v), payload: { voyage_id: v.voyageId, outcome: "superseded" } });
      assert.equal(w.g.db.get("voyages.byId", { id: v.voyageId }).status, "superseded");
    } else append(w.g.db, { kind: "ship.released", ...vscope(w, v), payload: { voyage_id: v.voyageId, outcome: status } });
    assert.equal(w.g.db.get("ships.byId", { id: v.shipId }).status, "idle");
  }
  assert.equal(w.g.db.all("voyages.planByPlanet", { planet_id: w.planetId }).length, 3);
  stable(w.g.db); w.cleanup();
});

test("only a plan voyage docks straight from its return", () => {
  assert.equal(nextVoyageStatus("launched", "voyage.returned:plan", "v"), "docked");
  assert.equal(nextVoyageStatus("working", "voyage.returned:plan", "v"), "docked");
  for (const from of ["holding", "docked", "adrift", "out_of_fuel", "recalled", "superseded"]) assert.throws(() => nextVoyageStatus(from, "voyage.returned:plan", "v"), TransitionRefused, from);
  assert.equal(nextVoyageStatus("working", "voyage.returned:implement", "v"), "holding");
});

test("planet.assigned stores tasks_from; planet.amended replaces mission, territory and tasks_from; planet.surveyed marks the planet", async () => {
  const w = await worldWithMoon("happy", pin);
  assert.equal(planetRow(w).tasks_from, "survey", "worldWithMoon's planet has a territory, so its tasks come from a survey");
  const sys = w.g.db.get("systems.byId", { id: w.systemId });
  const barren = w.g.db.all("planets.bySystem", { system_id: w.systemId }).find((p) => p.body_status === "barren");
  const assigned = append(w.g.db, { kind: "planet.assigned", system_id: sys.id, planet_id: barren.id,
    payload: { stream_id: "P2", mission: "m2", territory: ["docs/**"], depends_on: [], branch: "b2", worktree: "wt2", tasks_from: "survey" } });
  let row = w.g.db.get("planets.byId", { id: barren.id });
  assert.deepEqual([row.tasks_from, row.surveyed_event_id, row.mission, row.territory], ["survey", null, "m2", JSON.stringify(["docs/**"])]);
  assert.equal(row.last_event_id, assigned.id);

  const amended = append(w.g.db, { kind: "planet.amended", system_id: sys.id, planet_id: barren.id, payload: { mission: "m3", territory: [], tasks_from: "hand" } });
  row = w.g.db.get("planets.byId", { id: barren.id });
  assert.deepEqual([row.tasks_from, row.mission, row.territory, row.last_event_id], ["hand", "m3", "[]", amended.id]);
  assert.deepEqual([row.stream_id, row.branch, row.worktree, row.depends_on, row.body_status], ["P2", "b2", "wt2", "[]", "assigned"], "nothing else moved");

  const surveyed = append(w.g.db, { kind: "planet.surveyed", system_id: sys.id, planet_id: barren.id, payload: { voyage_id: "v", tasks: ["P2.01"], overview_path: "plans/x.md" } });
  row = w.g.db.get("planets.byId", { id: barren.id });
  assert.deepEqual([row.surveyed_event_id, row.last_event_id], [surveyed.id, surveyed.id]);
  assert.deepEqual(w.g.db.all("events.kindByPlanet", { kind: "planet.surveyed", planet_id: barren.id }).map((e) => e.id), [surveyed.id]);
  assert.deepEqual(w.g.db.all("events.kindByPlanet", { kind: "planet.surveyed", planet_id: w.planetId }), []);
  stable(w.g.db); w.cleanup();
});

test("survey.rejected changes no projection", async () => {
  const w = await worldWithMoon("happy", pin);
  const before = dumpProjections(w.g.db);
  append(w.g.db, { kind: "survey.rejected", ...scope(w), voyage_id: null, payload: { voyage_id: "v", kind: "check", findings: ["no status line"] } });
  assert.equal(dumpProjections(w.g.db), before);
  assert.equal(w.g.db.all("events.kindByPlanet", { kind: "survey.rejected", planet_id: w.planetId }).length, 1);
  stable(w.g.db); w.cleanup();
});

test("an emitted or a gated moon can be dropped; a moon in flight cannot", async () => {
  assert.equal(nextMoonStatus("emitted", "delivery.cancelled", "t"), "delivery_cancelled");
  assert.equal(nextMoonStatus("gated", "delivery.cancelled", "t"), "delivery_cancelled");
  for (const from of ["implementing", "audited", "reviewing", "merged", "barren"]) assert.throws(() => nextMoonStatus(from, "delivery.cancelled", "t"), TransitionRefused, from);
  const w = await worldWithMoon("happy", pin);
  const moon = w.g.db.get("moons.byTask", { task_id: "T1" });
  const mscope = { ...scope(w), moon_id: moon.id, task_id: "T1", assignment_id: moon.assignment_id };
  append(w.g.db, { kind: "delivery.cancelled", ...mscope, payload: {} });
  append(w.g.db, { kind: "moon.cleared", ...mscope, payload: {} });
  assert.equal(w.g.db.get("moons.byId", { id: moon.id }).body_status, "barren");
  stable(w.g.db); w.cleanup();
});

test("task ids are found by their prefix, literally", async () => {
  const w = await worldWithMoon("happy", pin);
  const ids = (prefix) => w.g.db.all("moons.taskIdsWithPrefix", { prefix }).map((r) => r.task_id);
  assert.deepEqual(ids("T"), ["T1"]); assert.deepEqual(ids("T1"), ["T1"]);
  assert.deepEqual(ids("T1."), []); assert.deepEqual(ids("_"), [], "an underscore is not a wildcard"); assert.deepEqual(ids("%"), []);
  w.cleanup();
});
