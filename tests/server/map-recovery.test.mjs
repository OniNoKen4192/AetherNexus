// What a crash leaves behind for a map, and how the next command finishes it: an approval whose planets are not all
// assigned, a reply that came back and was never recorded, a drawing whose process died.
import { test } from "node:test"; import assert from "node:assert/strict";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { approveMap, drawMap, failStaleMap, recallStaleMap, recordMap } from "../../dist/server/commands/map.js";
import { mapView } from "../../dist/server/commands/map-state.js";
import { mapActions } from "../../dist/server/commands/system.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { parseMap } from "../../dist/validate/map-check.js";

const world = () => worldWithStreams([], { map: true });
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const kinds = (w, id = 0) => since(w, id).map((e) => e.kind).filter((k) => k !== "voyage.event" && k !== "fuel.reading");
const pending = (w) => w.g.db.all("decisions.pending");
const drawings = (w) => w.g.db.all("voyages.mapBySystem", { system_id: w.systemId });
const planets = (w) => w.g.db.all("planets.bySystem", { system_id: w.systemId }).filter((p) => p.body_status === "assigned");
const view = (w) => mapView(w.g, w.systemId);
const refused = (re) => (e) => e instanceof Refusal && re.test(e.message);
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
const REPLY = mapReply({ streams: [mapStream("a", { provides: "src/a/index.js" }), mapStream("b", { deps: ["a"] }), mapStream("c", { deps: ["a"] })] });
const DEAD_PID = 2 ** 22 + 12345;   // above any pid this machine hands out
/** A drawing left open by a process with this pid. */
function stranded(w, ownerPid) {
  const voyageId = `hq/${w.systemId}/map/${drawings(w).length + 1}`;
  append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: voyageId, provider: "fake", payload: { role: "map", round: 1, provider: "fake", worktree: "wt", owner_pid: ownerPid } });
  return voyageId;
}
const cameBack = (w, voyageId, raw = REPLY) =>
  append(w.g.db, { kind: "voyage.returned", system_id: w.systemId, voyage_id: voyageId, payload: { role: "map", report: { status: "DRAWN", raw } } });

test("a crash between the approval and the last assign is finished by the next approve, with no stream assigned twice", async () => {
  const w = await world(); scriptMap(w, w.systemId, REPLY);
  const drawn = await drawMap(w.g, { systemId: w.systemId });
  // the approval is written and the process dies after the first planet
  const streams = parseMap(REPLY).streams;
  append(w.g.db, { kind: "map.approved", system_id: w.systemId, payload: { voyage_id: drawn.voyageId, streams, overview: "overview", edited: false } });
  append(w.g.db, { kind: "decision.resolved", system_id: w.systemId, payload: { decision_id: drawn.decisionId, outcome: "approved" } });
  assignPlanet(w.g, { systemId: w.systemId, streamId: "a", mission: "do a", territory: ["src/a/**"], dependsOn: [], provides: "src/a/index.js", fromMap: true });
  assert.deepEqual([view(w).status, view(w).assigned, view(w).streams.length], ["approved", 1, 3]);
  assert.deepEqual(mapActions(w.g, w.systemId), ["approve_map"]);

  assert.throws(() => approveMap(w.g, { systemId: w.systemId, text: REPLY }), refused(/is approved — a file cannot change it/));
  const r = approveMap(w.g, { systemId: w.systemId });
  assert.deepEqual(r, { systemId: w.systemId, streams: ["a", "b", "c"], assigned: ["b", "c"], edited: false, finished: true });
  assert.deepEqual(since(w, 0).filter((e) => e.kind === "planet.assigned").map((e) => e.payload.stream_id), ["a", "b", "c"]);
  assert.equal(since(w, 0).filter((e) => e.kind === "map.approved").length, 1);
  assert.deepEqual(planets(w).map((p) => p.stream_id).sort(), ["a", "b", "c"]);
  assert.deepEqual([view(w).assigned, mapActions(w.g, w.systemId)], [3, []]);
  finish(w);
});

test("finishing an approved map is allowed under a ground stop", async () => {
  const w = await world(); scriptMap(w, w.systemId, REPLY);
  const drawn = await drawMap(w.g, { systemId: w.systemId });
  append(w.g.db, { kind: "map.approved", system_id: w.systemId, payload: { voyage_id: drawn.voyageId, streams: parseMap(REPLY).streams, overview: "overview", edited: false } });
  stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.deepEqual(mapActions(w.g, w.systemId), ["approve_map"]);
  assert.deepEqual(approveMap(w.g, { systemId: w.systemId }).assigned, ["a", "b", "c"]);
  finish(w);
});

test("a waiting map is not approved under a ground stop", async () => {
  const w = await world(); scriptMap(w, w.systemId, REPLY);
  await drawMap(w.g, { systemId: w.systemId });
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const start = maxId(w);
  assert.throws(() => approveMap(w.g, { systemId: w.systemId }), (e) => e instanceof Refusal && /^ground stop on system/.test(e.message) && e.details.stop.target_id === w.systemId);
  assert.equal(maxId(w), start);
  finish(w);
});

test("a reply that came back and was never recorded is recorded by the next draw, with no second flight", async () => {
  const w = await world();
  const voyageId = stranded(w, process.pid); cameBack(w, voyageId);
  assert.deepEqual([view(w).status, view(w).unrecorded], ["none", true]);
  const start = maxId(w);
  const r = await drawMap(w.g, { systemId: w.systemId });
  assert.deepEqual([r.outcome, r.voyageId, r.streams, r.flew], ["drawn", voyageId, 3, undefined]);
  assert.deepEqual(kinds(w, start), ["map.drawn", "decision.opened"]);
  assert.equal(since(w, 0).filter((e) => e.kind === "voyage.launched").length, 1, "nothing flew for it");
  assert.equal(view(w).unrecorded, false);
  // recorded once, however often it is asked
  const again = recordMap(w.g, w.systemId, voyageId);
  assert.deepEqual([again.outcome, again.decisionId], ["drawn", r.decisionId]);
  assert.equal(since(w, 0).filter((e) => e.kind === "map.drawn").length, 1);
  assert.deepEqual(pending(w).map((d) => d.kind), ["approve_map"]);
  finish(w);
});

test("an unrecorded reply is recorded under a ground stop: it is finishing what had begun", async () => {
  const w = await world();
  const voyageId = stranded(w, process.pid); cameBack(w, voyageId);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.equal((await drawMap(w.g, { systemId: w.systemId })).outcome, "drawn");
  finish(w);
});

test("a drawing whose process died is ended and drawn again by map draw", async () => {
  const w = await world(); scriptMap(w, w.systemId, REPLY);
  const dead = stranded(w, DEAD_PID);
  assert.deepEqual([view(w).status, view(w).stale], ["drawing", true]);
  const start = maxId(w);
  const r = await drawMap(w.g, { systemId: w.systemId });
  assert.equal(r.outcome, "drawn"); assert.notEqual(r.voyageId, dead);
  assert.deepEqual(kinds(w, start).slice(0, 5), ["voyage.adrift", "decision.opened", "voyage.superseded", "decision.resolved", "voyage.launched"]);
  const failed = since(w, start)[0];
  assert.deepEqual([failed.voyage_id, failed.payload.reason], [dead, "stale"]);
  assert.equal(w.g.db.get("voyages.byId", { id: dead }).status, "superseded");
  assert.deepEqual(pending(w).map((d) => d.kind), ["approve_map"]); assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  finish(w);
});

test("under a ground stop map draw refuses before it touches a dead drawing", async () => {
  const w = await world(); scriptMap(w, w.systemId, REPLY);
  const dead = stranded(w, DEAD_PID);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const start = maxId(w);
  await assert.rejects(drawMap(w.g, { systemId: w.systemId }), (e) => e instanceof Refusal && /^ground stop on system/.test(e.message));
  assert.equal(maxId(w), start);
  assert.equal(w.g.db.get("voyages.byId", { id: dead }).status, "launched");
  assert.deepEqual(pending(w), []);
  finish(w);
});

test("failStaleMap ends a dead drawing as failed with map_failed, and leaves a live drawing alone", async () => {
  const w = await world();
  assert.throws(() => failStaleMap(w.g, { systemId: w.systemId }), refused(/no map of Waterfall is being drawn/));
  const live = stranded(w, process.ppid);
  const start = maxId(w);
  assert.throws(() => failStaleMap(w.g, { systemId: w.systemId }), refused(/is being drawn in a live process/));
  assert.throws(() => recallStaleMap(w.g, { systemId: w.systemId }), refused(/is being drawn in a live process/));
  assert.equal(maxId(w), start); assert.equal(w.g.db.get("voyages.byId", { id: live }).status, "launched");
  finish(w);

  const d = await world();
  const dead = stranded(d, DEAD_PID);
  assert.deepEqual(failStaleMap(d.g, { systemId: d.systemId }), { voyageId: dead });
  const [decision] = pending(d);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["map_failed", "system", d.systemId]);
  assert.deepEqual([view(d).status, view(d).findings], ["failed", ["stale"]]);
  assert.deepEqual(d.g.db.all("voyages.inFlight"), []);
  finish(d);
});

test("recallStaleMap ends it recalled under a stop, and only under a stop", async () => {
  const w = await world();
  const dead = stranded(w, DEAD_PID);
  assert.throws(() => recallStaleMap(w.g, { systemId: w.systemId }), refused(/no ground stop covers system/));
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const start = maxId(w);
  assert.deepEqual(recallStaleMap(w.g, { systemId: w.systemId }), { voyageId: dead });
  assert.deepEqual(kinds(w, start), ["voyage.recalled"]);
  assert.deepEqual(since(w, start)[0].payload, { stop: { target_kind: "system", target_id: w.systemId }, stale: true });
  assert.deepEqual(pending(w), []); assert.deepEqual([view(w).status, view(w).ended], ["none", "recalled"]);
  assert.throws(() => recallStaleMap(w.g, { systemId: w.systemId }), refused(/no map of Waterfall is being drawn/));
  finish(w);
});
