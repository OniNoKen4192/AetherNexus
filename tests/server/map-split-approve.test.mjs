import test from "node:test";
import assert from "node:assert/strict";
import { append, rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { openProspect } from "../../dist/server/commands/expedition.js";
import { expeditionView, frontierView } from "../../dist/server/commands/frontier-state.js";
import { addSector, amendProspect, closeSector, sightProspect } from "../../dist/server/commands/frontier.js";
import { approveMap, drawMap, showMap, splitMap } from "../../dist/server/commands/map.js";
import { mapView } from "../../dist/server/commands/map-state.js";
import { Refusal } from "../../dist/server/errors.js";
import { systemIdFor } from "../../dist/server/commands/system.js";
import { sentWorld, sight } from "../fixtures/frontier.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const four = () => [mapStream("a"), mapStream("b", { deps: ["a"] }), mapStream("c"), mapStream("d", { deps: ["c"] })];
const whole = () => mapReply({ brief: "Build all four.", streams: four() });
const split = (buildsOn = "none") => mapReply({ brief: "Build a and b.", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })],
  prospect: { id: "one-rest", title: "The rest", purpose: "what is left", buildsOn } });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const finish = (w) => { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); w.cleanup(); };

async function waitingSplit({ buildsOn = "none", close = false } = {}) {
  const w = await sentWorld(["one"]);
  addSector(w.g, { id: "s1", title: "S", goal: "g" });
  amendProspect(w.g, { id: "one", sectorId: "s1" });
  sight(w, "two");
  openProspect(w.g, { id: "one" });
  const systemId = systemIdFor("one");
  scriptMap(w, systemId, whole()); await drawMap(w.g, { systemId });
  scriptMap(w, systemId, split(buildsOn)); await splitMap(w.g, { systemId, keep: ["a", "b"] });
  if (close) closeSector(w.g, { id: "s1" });
  return { ...w, systemId };
}

test("a split sights nothing until approval, then sights the rest first in the approval transaction", async () => {
  const w = await waitingSplit();
  assert.equal(frontierView(w.g).frontier.some((p) => p.id === "one-rest"), false);
  assert.equal(w.g.db.get("prospects.byId", { id: "one-rest" }), undefined);
  const start = events(w).at(-1).id;
  assert.deepEqual(approveMap(w.g, { systemId: w.systemId }), {
    systemId: w.systemId, streams: ["a", "b"], assigned: ["a", "b"], edited: false, finished: false, sighted: "one-rest",
  });
  assert.deepEqual(frontierView(w.g).frontier.map((p) => p.id), ["one-rest", "two"]);
  const row = w.g.db.get("prospects.byId", { id: "one-rest" });
  assert.deepEqual([row.title, row.purpose, row.sector_id, row.builds_on, row.expedition_id], ["The rest", "what is left", "s1", "[]", null]);
  assert.deepEqual(w.g.db.all("planets.bySystem", { system_id: w.systemId }).filter((p) => p.body_status === "assigned").map((p) => p.stream_id).sort(), ["a", "b"]);
  assert.equal(w.g.db.get("systems.byId", { id: w.systemId }).brief, "Build a and b.");
  assert.equal(mapView(w.g, w.systemId).status, "approved");
  const written = events(w).filter((e) => e.id > start);
  assert.deepEqual(written.slice(0, 4).map((e) => e.kind), ["map.approved", "decision.resolved", "prospect.sighted", "frontier.ordered"]);
  assert.equal(written.find((e) => e.kind === "prospect.sighted").payload.split_from, "one");
  assert.equal(mapView(w.g, w.systemId).split.prospect.id, "one-rest");
  assert.match(showMap(w.g, w.systemId), /=== PROSPECT one-rest ===/);
  finish(w);
});

test("approval carries sighted as an ordinary key only when this call sights a prospect", async () => {
  const splitWorld = await waitingSplit();
  const splitResult = approveMap(splitWorld.g, { systemId: splitWorld.systemId });
  assert.ok(Object.keys(splitResult).includes("sighted"));
  assert.equal(JSON.parse(JSON.stringify(splitResult)).sighted, "one-rest");
  finish(splitWorld);

  const plain = await worldWithStreams([], { map: true });
  scriptMap(plain, plain.systemId, mapReply({ streams: [mapStream("a")] })); await drawMap(plain.g, { systemId: plain.systemId });
  const plainResult = approveMap(plain.g, { systemId: plain.systemId });
  assert.equal(Object.hasOwn(plainResult, "sighted"), false);
  assert.equal("sighted" in plainResult, false);
  assert.deepEqual(plainResult, {
    systemId: plain.systemId, streams: ["a"], assigned: ["a"], edited: false, finished: false,
  });
  finish(plain);
});

test("the rest inherits dependencies on request and leaves a closed sector", async () => {
  const direct = await waitingSplit({ buildsOn: "this" });
  approveMap(direct.g, { systemId: direct.systemId });
  assert.equal(direct.g.db.get("prospects.byId", { id: "one-rest" }).builds_on, '["one"]');
  finish(direct);

  const inherited = await sentWorld(["zero", "one"]);
  const zero = openProspect(inherited.g, { id: "zero" });
  append(inherited.g.db, { kind: "system.landed", system_id: zero.systemId,
    payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } });
  openProspect(inherited.g, { id: "one" });
  const inheritedId = systemIdFor("one");
  scriptMap(inherited, inheritedId, whole()); await drawMap(inherited.g, { systemId: inheritedId });
  scriptMap(inherited, inheritedId, split("this")); await splitMap(inherited.g, { systemId: inheritedId, keep: ["a", "b"] });
  approveMap(inherited.g, { systemId: inheritedId });
  assert.equal(inherited.g.db.get("prospects.byId", { id: "one-rest" }).builds_on, '["zero","one"]');
  finish(inherited);

  const closed = await waitingSplit({ close: true });
  approveMap(closed.g, { systemId: closed.systemId });
  assert.equal(closed.g.db.get("prospects.byId", { id: "one-rest" }).sector_id, null);
  finish(closed);
});

test("a taken id and a missing file block refuse without approving; a renamed file succeeds", async () => {
  const w = await waitingSplit(); const shown = showMap(w.g, w.systemId);
  sightProspect(w.g, { id: "one-rest", title: "T", purpose: "p" });
  assert.throws(() => approveMap(w.g, { systemId: w.systemId }), (e) => e instanceof Refusal && e.message.includes("prospect 'one-rest' already exists"));
  assert.equal(events(w).some((e) => e.kind === "map.approved"), false);
  assert.equal(mapView(w.g, w.systemId).status, "ready");
  const renamed = shown.replaceAll("one-rest", "one-later");
  const result = approveMap(w.g, { systemId: w.systemId, text: renamed });
  assert.equal(result.edited, true); assert.equal(result.sighted, "one-later");
  finish(w);

  const missing = await waitingSplit();
  const without = showMap(missing.g, missing.systemId).replace(/=== PROSPECT[\s\S]*?=== END PROSPECT ===\n?/, "");
  assert.throws(() => approveMap(missing.g, { systemId: missing.systemId, text: without }),
    (e) => e instanceof Refusal && e.message.includes("the prospect block is missing"));
  assert.equal(mapView(missing.g, missing.systemId).status, "ready");
  finish(missing);
});

test("finishing a half-assigned split approval sights nothing twice", async () => {
  const w = await waitingSplit(); const realRun = w.g.db.run; let assigns = 0;
  w.g.db.run = (name, params) => { if (name === "planets.assign" && ++assigns === 2) throw new Error("fail once"); return realRun(name, params); };
  assert.throws(() => approveMap(w.g, { systemId: w.systemId }), /fail once/);
  w.g.db.run = realRun;
  const result = approveMap(w.g, { systemId: w.systemId });
  assert.equal(result.finished, true); assert.equal(Object.hasOwn(result, "sighted"), false);
  assert.equal(events(w).filter((e) => e.kind === "prospect.sighted" && e.payload.id === "one-rest").length, 1);
  finish(w);
});

test("a split map whose original prospect is not on record is refused", async () => {
  const w = await waitingSplit();
  const otherSystemId = w.g.db.all("systems.all").find((system) => system.id !== w.systemId).id;
  append(w.g.db, { kind: "prospect.opened", system_id: otherSystemId, payload: { id: "one" } });
  assert.throws(() => approveMap(w.g, { systemId: w.systemId }),
    (e) => e instanceof Refusal && e.message.includes("is not on record"));
  assert.equal(events(w).some((e) => e.kind === "map.approved"), false);
  assert.equal(events(w).some((e) => e.kind === "prospect.sighted" && e.payload.id === "one-rest"), false);
  assert.equal(mapView(w.g, w.systemId).status, "ready");
  finish(w);
});

test("the owner waiting text distinguishes splittable maps, and an unsplit approval sights nothing", async () => {
  const w = await sentWorld(["one"]); openProspect(w.g, { id: "one" }); const systemId = systemIdFor("one");
  scriptMap(w, systemId, whole()); await drawMap(w.g, { systemId });
  assert.ok(expeditionView(w.g).waiting_on_owner.includes("approve or split the map of Title one"));
  scriptMap(w, systemId, split()); await splitMap(w.g, { systemId, keep: ["a", "b"] });
  assert.ok(expeditionView(w.g).waiting_on_owner.includes("approve the map of Title one"));
  finish(w);

  const plain = await worldWithStreams([], { map: true });
  scriptMap(plain, plain.systemId, mapReply({ streams: [mapStream("a")] })); await drawMap(plain.g, { systemId: plain.systemId });
  const result = approveMap(plain.g, { systemId: plain.systemId });
  assert.equal(Object.hasOwn(result, "sighted"), false); assert.equal(events(plain).some((e) => e.kind === "prospect.sighted"), false);
  finish(plain);
});
