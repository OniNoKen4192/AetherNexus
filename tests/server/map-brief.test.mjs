import assert from "node:assert/strict";
import test from "node:test";
import { append, rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { openProspect } from "../../dist/server/commands/expedition.js";
import { approveMap, drawMap, redrawMap, showMap } from "../../dist/server/commands/map.js";
import { mapHistory, mapView } from "../../dist/server/commands/map-state.js";
import { Refusal } from "../../dist/server/errors.js";
import { systemIdFor } from "../../dist/server/commands/system.js";
import { sentWorld } from "../fixtures/frontier.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const mapEvent = (w, kind) => events(w).findLast((event) => event.kind === kind);
const prospectReply = (brief = "Build one.") => mapReply({ brief, streams: [mapStream("a")] });
const watch = (w) => {
  const real = w.g.adapters.fake; const prompts = [];
  w.g.adapters.fake = { ...real, dispatch: (job, context) => {
    if (job.role === "map") prompts.push(job.prompt);
    return real.dispatch(job, context);
  } };
  return prompts;
};
const finish = (w) => {
  const before = dumpProjections(w.g.db);
  rebuild(w.g.db);
  assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
};
async function prospectWorld() {
  const w = await sentWorld(["one"]);
  openProspect(w.g, { id: "one" });
  const systemId = systemIdFor("one");
  scriptMap(w, systemId, prospectReply());
  return { ...w, systemId };
}

test("a prospect prompt asks for the brief while a hand-made system's prompt stays plain", async () => {
  const w = await prospectWorld();
  const prompts = watch(w);
  await drawMap(w.g, { systemId: w.systemId });
  assert.match(prompts[0], /Title: Title one/);
  assert.match(prompts[0], /Purpose:\nPurpose of one\./);
  assert.match(prompts[0], /=== BRIEF ===/);
  assert.doesNotMatch(prompts[0], /\{\{[^}]+\}\}/);
  finish(w);

  const plain = await worldWithStreams([], { map: true });
  scriptMap(plain, plain.systemId, mapReply({ brief: "ignored", streams: [mapStream("a")] }));
  const plainPrompts = watch(plain);
  await drawMap(plain.g, { systemId: plain.systemId });
  assert.doesNotMatch(plainPrompts[0], /Purpose:/);
  assert.doesNotMatch(plainPrompts[0], /=== BRIEF ===/);
  finish(plain);
});

test("a drawn prospect map keeps and shows its brief", async () => {
  const w = await prospectWorld();
  const result = await drawMap(w.g, { systemId: w.systemId });
  assert.equal(result.outcome, "drawn");
  assert.equal(mapView(w.g, w.systemId).brief, "Build one.");
  assert.equal(mapEvent(w, "map.drawn").payload.brief, "Build one.");
  assert.match(showMap(w.g, w.systemId), /=== BRIEF ===\nBuild one\./);
  finish(w);
});

test("the drawing history carries the brief as a plain key, and only when the map was drawn with one", async () => {
  const w = await prospectWorld();
  await drawMap(w.g, { systemId: w.systemId });
  const lastMap = mapHistory(w.g, w.systemId).lastMap;
  assert.deepEqual(Object.keys(lastMap).sort(), ["brief", "overview", "streams"]);
  assert.equal(lastMap.brief, "Build one.");
  assert.equal(JSON.parse(JSON.stringify(lastMap)).brief, "Build one.");
  finish(w);

  const plain = await worldWithStreams([], { map: true });
  scriptMap(plain, plain.systemId, mapReply({ brief: "Ignored.", streams: [mapStream("a")] }));
  await drawMap(plain.g, { systemId: plain.systemId });
  assert.equal(Object.hasOwn(mapHistory(plain.g, plain.systemId).lastMap, "brief"), false);
  finish(plain);
});

test("in a prospect prompt the rules for the brief are a section of their own", async () => {
  const w = await prospectWorld();
  const prompts = watch(w);
  await drawMap(w.g, { systemId: w.systemId });
  const section = (heading) => {
    const start = prompts[0].indexOf(`## ${heading}\n`);
    if (start < 0) return "";
    const rest = prompts[0].slice(start);
    const end = rest.indexOf("\n## ", 1);
    return end < 0 ? rest : rest.slice(0, end);
  };
  assert.match(section("What to do"), /A stream is one line of work/);
  assert.match(section("Rules for the brief"), /=== BRIEF ===/);
  assert.doesNotMatch(section("Rules for the brief"), /A stream is one line of work/);
  finish(w);
});

test("a prospect map without a brief is rejected by the map check", async () => {
  const w = await prospectWorld();
  scriptMap(w, w.systemId, mapReply({ streams: [mapStream("a")] }));
  const result = await drawMap(w.g, { systemId: w.systemId });
  assert.equal(result.outcome, "rejected");
  assert.equal(result.kind, "check");
  assert.ok(result.findings.includes("the map has no brief"));
  finish(w);
});

test("approval installs the brief without changing the prospect", async () => {
  const w = await prospectWorld();
  await drawMap(w.g, { systemId: w.systemId });
  approveMap(w.g, { systemId: w.systemId });
  assert.equal(w.g.db.get("systems.byId", { id: w.systemId }).brief, "Build one.");
  assert.equal(mapEvent(w, "map.approved").payload.brief, "Build one.");
  assert.equal(w.g.db.get("prospects.bySystem", { system_id: w.systemId }).purpose, "Purpose of one.");
  assert.equal(mapView(w.g, w.systemId).brief, "Build one.");
  finish(w);
});

test("an edited brief counts as an edit and an unchanged file does not", async () => {
  const unchanged = await prospectWorld();
  await drawMap(unchanged.g, { systemId: unchanged.systemId });
  const same = approveMap(unchanged.g, { systemId: unchanged.systemId, text: showMap(unchanged.g, unchanged.systemId) });
  assert.equal(same.edited, false);
  finish(unchanged);

  const changed = await prospectWorld();
  await drawMap(changed.g, { systemId: changed.systemId });
  const text = showMap(changed.g, changed.systemId).replace("Build one.", "Build one well.");
  const result = approveMap(changed.g, { systemId: changed.systemId, text });
  assert.equal(result.edited, true);
  assert.equal(changed.g.db.get("systems.byId", { id: changed.systemId }).brief, "Build one well.");
  finish(changed);
});

test("a prospect approval file without a brief is refused and writes no approval", async () => {
  const w = await prospectWorld();
  await drawMap(w.g, { systemId: w.systemId });
  const text = showMap(w.g, w.systemId).replace(/=== BRIEF ===\nBuild one\.\n\n/, "");
  assert.throws(() => approveMap(w.g, { systemId: w.systemId, text }),
    (error) => error instanceof Refusal && error.message.includes("the map has no brief"));
  assert.equal(mapEvent(w, "map.approved"), undefined);
  finish(w);
});

test("a plain system ignores a reply's brief block", async () => {
  const w = await worldWithStreams([], { map: true });
  const original = w.g.db.get("systems.byId", { id: w.systemId }).brief;
  scriptMap(w, w.systemId, mapReply({ brief: "Ignore me.", streams: [mapStream("a")] }));
  assert.equal((await drawMap(w.g, { systemId: w.systemId })).outcome, "drawn");
  assert.equal(mapView(w.g, w.systemId).brief, null);
  assert.equal(Object.hasOwn(mapEvent(w, "map.drawn").payload, "brief"), false);
  approveMap(w.g, { systemId: w.systemId });
  assert.equal(Object.hasOwn(mapEvent(w, "map.approved").payload, "brief"), false);
  assert.equal(w.g.db.get("systems.byId", { id: w.systemId }).brief, original);
  finish(w);
});

test("a redraw prompt includes the brief from the previous drawing", async () => {
  const w = await prospectWorld();
  await drawMap(w.g, { systemId: w.systemId });
  scriptMap(w, w.systemId, prospectReply("Build one better."));
  const prompts = watch(w);
  await redrawMap(w.g, { systemId: w.systemId, note: "try again" });
  assert.match(prompts[0], /What came before[\s\S]*=== BRIEF ===\nBuild one\./);
  finish(w);
});

test("an older approval without a brief replays without changing the system brief", async () => {
  const w = await prospectWorld();
  const before = w.g.db.get("systems.byId", { id: w.systemId }).brief;
  append(w.g.db, { kind: "map.approved", system_id: w.systemId,
    payload: { voyage_id: "old", streams: [], overview: "old", edited: false } });
  assert.equal(w.g.db.get("systems.byId", { id: w.systemId }).brief, before);
  rebuild(w.g.db);
  assert.equal(w.g.db.get("systems.byId", { id: w.systemId }).brief, before);
  finish(w);
});
