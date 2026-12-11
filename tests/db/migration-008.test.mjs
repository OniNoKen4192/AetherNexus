// Migration 008: a voyage can be the orchestrator's reading of a system's shakedown, with no ship; a system records which
// shakedown was recorded for it and what its landing stands at. Nothing else may change.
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
const sys = (w, id = w.systemId) => w.g.db.get("systems.byId", { id });
const SHA = (c) => c.repeat(40);

/** A reading of the world's system for its shakedown, launched by hand. */
function launchShakedown(w, { round = 1, suffix = "", model } = {}) {
  const voyageId = `hq/${w.systemId}/shakedown/${round}${suffix}`;
  append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: voyageId, provider: "fake",
    payload: { role: "shakedown", round, provider: "fake", ...(model ? { model } : {}), worktree: "wt", owner_pid: process.pid } });
  return voyageId;
}
const vscope = (w, voyageId) => ({ system_id: w.systemId, voyage_id: voyageId });
const reviewed = (w, extra = {}) => append(w.g.db, { kind: "system.reviewed", system_id: w.systemId,
  payload: { round: 1, voyage_id: `hq/${w.systemId}/shakedown/1`, hq_sha: SHA("a"), galaxy_sha: SHA("b"), suite_passed: true, status: "PASSED", result: "passed", overview: "o", findings: [], ...extra } });
const landed = (w, extra = {}) => append(w.g.db, { kind: "system.landed", system_id: w.systemId, ts: "2026-12-10T10:00:00.000Z",
  payload: { via: "merge", branch: "main", hq_sha: SHA("a"), head_before: SHA("b"), head_after: SHA("a"), overruled: [], ...extra } });

test("008 keeps every voyage and verdict row and the log; an old system has no shakedown and no landing", async () => {
  const w = await worldWithMoon("happy", pin); await land(w, "T1");
  const file = oldSchemaFile(7, (raw) => copyRowsDown(w.g.db.raw, raw, 7));
  const old = new DatabaseSync(file); const before = rawDump(old); const events = old.prepare("SELECT * FROM events ORDER BY id").all(); const indexesBefore = indexes(old); old.close();
  assert.ok(before.voyages.length >= 2, "there are voyages to carry over"); assert.ok(before.verdicts.length >= 1, "and a verdict that points at one");
  const db = openDb(file);
  assert.equal(schemaVersion(db.raw), "10");
  const after = before009(rawDump(db.raw));   // 009 adds only empty tables and two NULL columns
  for (const s of after.systems) { assert.equal(s.shakedown_event_id, null); assert.equal(s.landing_event_id, null); delete s.shakedown_event_id; delete s.landing_event_id; }
  assert.equal(JSON.stringify(after, null, 1), JSON.stringify(before, null, 1), "every row as it was");
  assert.deepEqual(db.raw.prepare("SELECT * FROM events ORDER BY id").all(), events, "the log is untouched");
  assert.deepEqual(indexesBefore009(db.raw), indexesBefore);
  assert.deepEqual(db.raw.prepare("PRAGMA index_list(voyages)").all().map((i) => i.origin), ["pk"], "voyages has its primary key's index and no other");
  assert.deepEqual(db.raw.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(holdingTables(db.raw), []);
  stable(db);
  db.close(); w.cleanup();
});

test("008 changes voyages' role list and adds two system columns, and nothing else", () => {
  const old = new DatabaseSync(oldSchemaFile(7)); const db = openDb(oldSchemaFile(7));
  for (const t of ["events", "planets", "moons", "ships", "verdicts", "query_stats", "ground_stops"]) assert.equal(tableSql(db.raw, t), tableSql(old, t), t);
  assert.equal(tableSql(db.raw, "decisions").replace(/\s+/g, " "), `${tableSql(old, "decisions").replace(/\s+/g, " ").slice(0, -1)}, via TEXT)`, "decisions gained 009's via and nothing else");
  assert.deepEqual(indexesBefore009(db.raw), indexes(old));
  const cols = (raw, t) => raw.prepare(`PRAGMA table_info(${t})`).all();
  assert.deepEqual(cols(db.raw, "voyages"), cols(old, "voyages"), "every voyage column as it was");
  assert.deepEqual(cols(db.raw, "systems").map((c) => c.name), [...cols(old, "systems").map((c) => c.name), "shakedown_event_id", "landing_event_id", "prospect_id"]);
  const norm = (sql) => sql.replace(/\s+/g, " ");
  assert.equal(norm(tableSql(db.raw, "voyages")), norm(tableSql(old, "voyages")).replace("('implement','review','carry','plan','map')", "('implement','review','carry','plan','map','shakedown','course')"));
  assert.equal(norm(tableSql(db.raw, "systems")), `${norm(tableSql(old, "systems")).slice(0, -1)}, shakedown_event_id INTEGER, landing_event_id INTEGER, prospect_id TEXT)`);
  old.close(); db.close();
});

test("a shakedown voyage is stored for a system, without a ship", async () => {
  const w = await worldWithMoon("happy", pin);
  const before = ships(w); const moonBefore = w.g.db.get("moons.byTask", { task_id: "T1" }); const planetBefore = w.g.db.get("planets.byId", { id: w.planetId });
  const id = launchShakedown(w, { model: "m-frontier" });
  const row = w.g.db.get("voyages.byId", { id });
  assert.deepEqual([row.ship_id, row.system_id, row.planet_id, row.moon_id, row.task_id, row.assignment_id, row.role, row.round, row.provider, row.model, row.status, row.direction, row.cargo],
    [null, w.systemId, null, null, null, null, "shakedown", 1, "fake", "m-frontier", "launched", null, null]);
  assert.throws(() => w.g.db.raw.prepare("UPDATE voyages SET role = 'shake' WHERE id = ?").run(id), /CHECK constraint failed/);
  assert.deepEqual(w.g.db.all("voyages.inFlight").map((x) => x.id), [id], "the reading takes a flight slot");
  const again = launchShakedown(w, { suffix: "#2" });
  assert.deepEqual(w.g.db.all("voyages.shakedownBySystem", { system_id: w.systemId }).map((x) => x.id), [id, again], "oldest first");
  assert.deepEqual(w.g.db.all("voyages.shakedownBySystem", { system_id: "S-other" }), []);
  assert.deepEqual(w.g.db.all("voyages.mapBySystem", { system_id: w.systemId }), [], "it is not a drawing");
  assert.equal(ships(w), before, "no ship was read into service");
  assert.deepEqual(w.g.db.get("moons.byTask", { task_id: "T1" }), moonBefore, "no moon moved");
  assert.deepEqual(w.g.db.get("planets.byId", { id: w.planetId }), planetBefore, "no planet moved");
  assert.deepEqual(w.g.db.all("ships.stranded"), []);
  stable(w.g.db); w.cleanup();
});

test("a shakedown voyage needs a system and takes no ship", async () => {
  const w = await worldWithMoon("happy", pin);
  const payload = { role: "shakedown", round: 1, provider: "fake", worktree: "wt", owner_pid: 1 };
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", voyage_id: "x/1", provider: "fake", payload }), /runs a shakedown for no system/);
  const ship = idleShip(w.g.db, "fake", "survey", "standard");
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "x/2", ship_id: ship.id, provider: "fake", payload }), /runs a shakedown and takes no ship/);
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "x/3", provider: "fake", payload: { ...payload, ship_id: ship.id } }), /takes no ship/);
  // a drawing's own refusals read as before
  assert.throws(() => append(w.g.db, { kind: "voyage.launched", voyage_id: "x/4", provider: "fake", payload: { ...payload, role: "map" } }), /draws for no system/);
  assert.equal(w.g.db.get("ships.byId", { id: ship.id }).status, "idle");
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  stable(w.g.db); w.cleanup();
});

test("it docks when it returns, and can end out_of_fuel, recalled and adrift; an adrift one can be superseded", async () => {
  const w = await worldWithMoon("happy", pin);
  const before = ships(w);
  const first = launchShakedown(w);
  append(w.g.db, { kind: "voyage.event", ...vscope(w, first), payload: { event: { kind: "text", ts: "t", data: { text: "reading" } } } });
  assert.equal(w.g.db.get("voyages.byId", { id: first }).status, "working");
  const report = { status: "PASSED", raw: "SHAKEDOWN: PASSED\n" };
  append(w.g.db, { kind: "voyage.returned", ...vscope(w, first), payload: { role: "shakedown", report, session_id: "s1" } });
  let row = w.g.db.get("voyages.byId", { id: first });
  assert.equal(row.status, "docked"); assert.deepEqual(JSON.parse(row.report), report); assert.equal(row.session_id, "s1");
  for (const [n, kind, status] of [[2, "voyage.out_of_fuel", "out_of_fuel"], [3, "voyage.recalled", "recalled"], [4, "voyage.adrift", "adrift"]]) {
    const id = launchShakedown(w, { round: n });
    append(w.g.db, { kind, ...vscope(w, id), payload: { reason: "r", details: "d" } });
    row = w.g.db.get("voyages.byId", { id });
    assert.equal(row.status, status);
    if (status === "adrift") { append(w.g.db, { kind: "voyage.superseded", ...vscope(w, id), payload: {} }); assert.equal(w.g.db.get("voyages.byId", { id }).status, "superseded"); }
  }
  assert.deepEqual(w.g.db.all("voyages.shakedownBySystem", { system_id: w.systemId }).map((v) => v.status), ["docked", "out_of_fuel", "recalled", "superseded"]);
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  assert.equal(ships(w), before, "no ship row changed in any of them");
  stable(w.g.db); w.cleanup();
});

test("only a launched or working reading docks from its return", () => {
  assert.equal(nextVoyageStatus("launched", "voyage.returned:shakedown", "v"), "docked");
  assert.equal(nextVoyageStatus("working", "voyage.returned:shakedown", "v"), "docked");
  for (const from of ["holding", "docked", "adrift", "out_of_fuel", "recalled", "superseded"]) assert.throws(() => nextVoyageStatus(from, "voyage.returned:shakedown", "v"), TransitionRefused, from);
});

test("system.reviewed marks the system's shakedown; a second one replaces it", async () => {
  const w = await worldWithMoon("happy", pin); seedSystem(w.g.db, "S-other", 7);
  assert.equal(sys(w).shakedown_event_id, null);
  const first = reviewed(w);
  assert.deepEqual([sys(w).shakedown_event_id, sys(w).last_event_id, sys(w).status], [first.id, first.id, "open"]);
  const second = reviewed(w, { round: 2, result: "problems", status: "PROBLEMS" });
  assert.deepEqual([sys(w).shakedown_event_id, sys(w).last_event_id], [second.id, second.id]);
  assert.equal(sys(w, "S-other").shakedown_event_id, null, "only that system");
  assert.equal(sys(w).landing_event_id, null);
  assert.throws(() => append(w.g.db, { kind: "system.reviewed", payload: { round: 1 } }), /a shakedown is recorded for no system/);
  assert.throws(() => append(w.g.db, { kind: "system.reviewed", system_id: "S-nope", payload: { round: 1 } }), /which does not exist/);
  stable(w.g.db); w.cleanup();
});

test("landing.opened marks the open landing; landing.closed clears it and leaves the shakedown", async () => {
  const w = await worldWithMoon("happy", pin);
  const shakedown = reviewed(w);
  const opened = append(w.g.db, { kind: "landing.opened", system_id: w.systemId, payload: { number: 7, url: "https://example.test/pull/7", remote: "origin", branch: "main", head_sha: SHA("a"), overruled: [], note: null } });
  assert.deepEqual([sys(w).landing_event_id, sys(w).last_event_id, sys(w).status, sys(w).landed_ts], [opened.id, opened.id, "open", null]);
  const closed = append(w.g.db, { kind: "landing.closed", system_id: w.systemId, payload: { number: 7, url: "https://example.test/pull/7" } });
  assert.deepEqual([sys(w).landing_event_id, sys(w).last_event_id, sys(w).status, sys(w).shakedown_event_id], [null, closed.id, "open", shakedown.id]);
  for (const kind of ["landing.opened", "landing.closed"]) assert.throws(() => append(w.g.db, { kind, payload: { number: 1, url: "u" } }), /for no system/);
  stable(w.g.db); w.cleanup();
});

test("system.landed lands the system: its status, when, and its own event as the landing", async () => {
  const w = await worldWithMoon("happy", pin); seedSystem(w.g.db, "S-other", 7);
  const shakedown = reviewed(w);
  const ev = landed(w);
  const row = sys(w);
  assert.deepEqual([row.status, row.landed_ts, row.landing_event_id, row.last_event_id, row.shakedown_event_id], ["landed", "2026-12-10T10:00:00.000Z", ev.id, ev.id, shakedown.id]);
  assert.equal(row.landed_ts, ev.ts, "the event's own time, not the clock's");
  assert.deepEqual([sys(w, "S-other").status, sys(w, "S-other").landed_ts, sys(w, "S-other").landing_event_id], ["open", null, null]);
  assert.throws(() => append(w.g.db, { kind: "system.landed", payload: { via: "merge" } }), /a landing is recorded for no system/);
  stable(w.g.db); w.cleanup();
});

test("a pull request's landing replaces the opened landing with the landed one", async () => {
  const w = await worldWithMoon("happy", pin);
  reviewed(w);
  append(w.g.db, { kind: "landing.opened", system_id: w.systemId, payload: { number: 7, url: "u", remote: "origin", branch: "main", head_sha: SHA("a"), overruled: [], note: null } });
  const ev = landed(w, { via: "pull_request", url: "u", merge_commit: SHA("c") });
  assert.deepEqual([sys(w).status, sys(w).landing_event_id], ["landed", ev.id]);
  stable(w.g.db); w.cleanup();
});

test("the stages of a round change no projection and are read back in order", async () => {
  const w = await worldWithMoon("happy", pin);
  const before = dumpProjections(w.g.db);
  const scope = { system_id: w.systemId };
  const ids = [
    append(w.g.db, { kind: "shakedown.started", ...scope, payload: { round: 1, hq_sha: SHA("a"), owner_pid: 1 } }).id,
    append(w.g.db, { kind: "galaxy.taken_in", ...scope, payload: { round: 1, galaxy_ref: "main", galaxy_sha: SHA("b"), hq_sha: SHA("a"), merged: false, commits: 0 } }).id,
    append(w.g.db, { kind: "suite.ran", ...scope, payload: { round: 1, command: "npm test", exit_code: 0, duration_ms: 12, timed_out: false, passed: true, tail: "ok", hq_sha: SHA("a") } }).id,
    append(w.g.db, { kind: "shakedown.rejected", ...scope, payload: { round: 1, voyage_id: "v", kind: "check", findings: ["the reply has no status line"] } }).id,
    append(w.g.db, { kind: "shakedown.stopped", ...scope, payload: { round: 1, kind: "recalled" } }).id,
  ];
  assert.equal(dumpProjections(w.g.db), before);
  ids.push(reviewed(w).id);
  ids.push(append(w.g.db, { kind: "landing.opened", ...scope, payload: { number: 7, url: "u", remote: "origin", branch: "main", head_sha: SHA("a"), overruled: [], note: null } }).id);
  ids.push(append(w.g.db, { kind: "landing.closed", ...scope, payload: { number: 7, url: "u" } }).id);
  ids.push(landed(w).id);
  append(w.g.db, { kind: "map.set_aside", ...scope, payload: { outcome: "discarded" } });
  assert.deepEqual(w.g.db.all("events.shakedownBySystem", { system_id: w.systemId }).map((e) => e.id), ids, "this piece's events only, in the order they happened");
  assert.deepEqual(w.g.db.all("events.shakedownBySystem", { system_id: "S-other" }), []);
  stable(w.g.db); w.cleanup();
});
