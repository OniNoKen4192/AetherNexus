// The map end to end, through the server's HTTP surface and its own scheduler: a system gets a brief, the orchestrator
// draws its map, the owner approves once, and the streams are surveyed, delivered, inspected, docked and carried to
// Fleet HQ. The rules are tested where they live (tests/server/map*.test.mjs, scheduler-map.test.mjs); these tests are
// about the whole thing holding together. Fake provider only (tests/fixtures/waterfall.mjs pins the roles).
// Every world starts at `manual`, so the scripts are written before any scheduler can draw.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { startStreams } from "../fixtures/waterfall.mjs";
import { drawnWorld, mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";

const FAST = { server: { pollMs: 20, schedulerTickMs: 200 } };
async function until(fn, ms = 90000) {
  const end = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`); await delay(20); }
}
const events = (x) => x.w.g.db.all("events.all").map(rowToEvent);
const kind = (x, k) => events(x).filter((e) => e.kind === k);
const post = (x, name, body) => x.api(`/api/commands/${name}`, { method: "POST", body });
async function ok(x, name, body) {
  const response = await post(x, name, body);
  assert.ok(response.status === 200 || response.status === 202, `${name}: ${response.status} ${response.text}`);
  return response;
}
const rung = (x, level) => ok(x, "config.automation", { level });
const mapLaunches = (x) => kind(x, "voyage.launched").filter((e) => e.payload.role === "map");
const moon = (x, taskId) => x.w.g.db.get("moons.byTask", { task_id: taskId });
const hqFile = (x, rel) => path.join(x.w.dir, ".nexus", "worktrees", x.w.systemId, "hq", rel);
async function system(x) {
  const response = await x.api("/api/snapshot"); assert.equal(response.status, 200);
  return response.json.systems.find((s) => s.id === x.w.systemId);
}
const assignedPlanets = (s) => s.planets.filter((p) => p.body_status === "assigned");
async function finish(x) {
  await x.srv.close();
  const before = dumpProjections(x.w.g.db); rebuild(x.w.g.db);
  assert.equal(dumpProjections(x.w.g.db), before, "rebuild byte-equal");
}

test("highways: the brief becomes a map, the owner approves once, and the system lands at Fleet HQ", async () => {
  const x = await startStreams([], { map: true }, FAST);
  try {
    drawnWorld(x.w, x.w.systemId, [{ id: "a" }, { id: "b", deps: ["a"], tasks: [{ id: "b.01" }, { id: "b.02", deps: ["b.01"] }] }]);
    const head = x.w.g.git.headSha();
    await rung(x, "highways");

    // The scheduler draws; nothing is assigned until the owner has said yes.
    const waiting = await until(async () => { const s = await system(x); return s.map.status === "ready" ? s : null; });
    assert.equal(waiting.hq_line, "map ready for approval");
    assert.deepEqual(waiting.map.streams.map((s) => [s.id, s.stage]), [["a", 1], ["b", 2]]);
    assert.deepEqual(assignedPlanets(waiting), [], "no planet before the approval");
    await delay(700);   // three scheduler ticks: a waiting map is the owner's
    assert.equal((await system(x)).map.status, "ready");
    assert.equal(mapLaunches(x).length, 1, "drawn once");

    // The one decision. Everything below is the server's own doing.
    const approved = await ok(x, "map.approve", { systemId: x.w.systemId });
    assert.deepEqual(approved.json.result.assigned, ["a", "b"]);
    await until(() => kind(x, "planet.delivered").length === 2, 240000);

    const done = await system(x);
    assert.equal(done.map.status, "approved");
    // At `highways` the shakedown starts by itself once both have delivered (tests/e2e/landing.test.mjs follows it),
    // so Fleet HQ's line may already be a shakedown stage: the count is read from `hq`.
    assert.deepEqual([done.hq.delivered, done.hq.streams], [2, 2]);
    for (const taskId of ["a.01", "b.01", "b.02"]) assert.equal(moon(x, taskId).status, "merged", taskId);
    for (const rel of ["src/a/a.01.js", "src/b/b.01.js", "src/b/b.02.js"]) assert.ok(fs.existsSync(hqFile(x, rel)), `Fleet HQ holds ${rel}`);
    assert.equal(x.w.g.git.headSha(), head, "the main tree's HEAD never moved");
    const SHAKEDOWN_DECISIONS = ["shakedown_rejected", "shakedown_failed", "galaxy_conflict"];
    assert.deepEqual(kind(x, "decision.opened").map((e) => e.payload.kind).filter((k) => !SHAKEDOWN_DECISIONS.includes(k)), ["approve_map"], "the owner was asked one thing on the way to Fleet HQ");
    assert.equal(mapLaunches(x).length, 1);
    await finish(x);
  } finally { await x.close(); }
});

test("at roundabout nothing is drawn until the owner asks; a redraw carries the note; a discarded map is not drawn again at highways", async () => {
  const x = await startStreams([], { map: true }, FAST);
  try {
    scriptMap(x.w, x.w.systemId, mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] }));
    await rung(x, "roundabout");
    await delay(700);
    assert.equal(mapLaunches(x).length, 0, "no drawing by itself below highways");
    assert.deepEqual((await system(x)).map_actions, ["draw_map"]);

    assert.equal((await ok(x, "map.draw", { systemId: x.w.systemId })).status, 202);
    await until(async () => (await system(x)).map.status === "ready");

    // The owner wants one stream: the next drawing is told why.
    scriptMap(x.w, x.w.systemId, mapReply({ overview: "one stream", streams: [mapStream("whole", { territory: ["src/**"] })] }));
    assert.equal((await ok(x, "map.redraw", { systemId: x.w.systemId, note: "one stream is enough" })).status, 202);
    const redrawn = await until(async () => { const s = await system(x); return s.map.status === "ready" && s.map.streams.length === 1 ? s : null; });
    assert.equal(redrawn.map.note, "one stream is enough");
    assert.equal(mapLaunches(x).length, 2);

    await ok(x, "map.discard", { systemId: x.w.systemId });
    await rung(x, "highways");
    await delay(900);   // four scheduler ticks
    const after = await system(x);
    assert.deepEqual([after.map.status, after.hq_line, mapLaunches(x).length], ["none", "no map yet", 2], "a discarded map is the owner's to ask for");
    assert.deepEqual(assignedPlanets(after), []);
    assert.deepEqual(x.w.g.db.all("decisions.pending"), [], "no question is left open");
    await finish(x);
  } finally { await x.close(); }
});

test("a ground stop recalls a drawing in flight, and after the lift highways draws again", async () => {
  const x = await startStreams([], { map: true }, FAST);
  try {
    const reply = mapReply({ streams: [mapStream("a")] });
    // The recall poll is one second: the drawing has to outlast it.
    scriptMap(x.w, x.w.systemId, reply, undefined, { steps: [{ delay_ms: 6000 }, { done: { map: reply } }] });
    await rung(x, "highways");
    await until(async () => (await system(x)).map.status === "drawing");

    await ok(x, "traffic.stop", { target: "system", id: x.w.systemId });
    await until(() => kind(x, "voyage.recalled").length === 1, 30000);
    const stopped = await system(x);
    assert.deepEqual([stopped.map.status, stopped.hq_line, stopped.map_actions], ["none", "ground stop", []]);
    assert.deepEqual(x.w.g.db.all("decisions.pending"), [], "a recall asks nobody anything");
    await delay(700);
    assert.equal(mapLaunches(x).length, 1, "nothing is drawn under the stop");

    scriptMap(x.w, x.w.systemId, reply);
    await ok(x, "traffic.resume", { target: "system", id: x.w.systemId });
    await until(async () => (await system(x)).map.status === "ready");
    assert.equal(mapLaunches(x).length, 2);
    await finish(x);
  } finally { await x.close(); }
});
