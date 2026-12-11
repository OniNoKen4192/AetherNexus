import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { openProspect } from "../../dist/server/commands/expedition.js";
import { approveMap, discardMap, drawMap, redrawMap, splitMap } from "../../dist/server/commands/map.js";
import { mapHistory, mapLine, mapView } from "../../dist/server/commands/map-state.js";
import { Refusal } from "../../dist/server/errors.js";
import { mapActions, systemIdFor } from "../../dist/server/commands/system.js";
import { sentWorld } from "../fixtures/frontier.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const four = () => [mapStream("a"), mapStream("b", { deps: ["a"] }), mapStream("c"), mapStream("d", { deps: ["c"] })];
const wholeReply = (more = {}) => mapReply({ brief: "Build all four.", streams: four(), ...more });
const splitReply = (more = {}) => mapReply({ brief: "Build a and b.", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })],
  prospect: { id: "one-rest" }, ...more });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const asides = (w) => events(w).filter((event) => event.kind === "map.set_aside");
const finish = (w) => { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); w.cleanup(); };
const watch = (w) => {
  const real = w.g.adapters.fake; const prompts = [];
  w.g.adapters.fake = { ...real, dispatch: (job, context) => { if (job.role === "map") prompts.push(job.prompt); return real.dispatch(job, context); } };
  return prompts;
};
async function prospectWorld(reply = wholeReply()) {
  const w = await sentWorld(["one"]);
  openProspect(w.g, { id: "one" });
  const systemId = systemIdFor("one");
  scriptMap(w, systemId, reply);
  return { ...w, systemId };
}
async function waitingWorld(reply = wholeReply()) {
  const w = await prospectWorld(reply);
  assert.equal((await drawMap(w.g, { systemId: w.systemId })).outcome, "drawn");
  return w;
}
const refused = (message) => (error) => error instanceof Refusal && error.message === message;

test("waiting prospect maps offer dependency groups and an orchestrator suggestion", async () => {
  const grouped = await waitingWorld();
  assert.deepEqual(mapView(grouped.g, grouped.systemId).split_choices, [
    { keep: ["a", "b"], why: "group", reason: null }, { keep: ["c", "d"], why: "group", reason: null },
  ]);
  assert.deepEqual(mapActions(grouped.g, grouped.systemId), ["redraw_map", "approve_map", "split_map", "discard_map"]);
  assert.equal(mapLine(mapView(grouped.g, grouped.systemId)), "map ready for approval (could be split)");
  finish(grouped);

  const suggested = await waitingWorld(mapReply({ brief: "Build a and b.", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })],
    split: { keep: ["a"], reason: "a is useful alone" } }));
  assert.deepEqual(mapView(suggested.g, suggested.systemId).split_choices,
    [{ keep: ["a"], why: "suggested", reason: "a is useful alone" }]);
  finish(suggested);
});

test("one stream, hand-made, and approved maps do not offer a split", async () => {
  const one = await waitingWorld(mapReply({ brief: "Build a.", streams: [mapStream("a")] }));
  assert.deepEqual(mapView(one.g, one.systemId).split_choices, []);
  assert.equal(mapActions(one.g, one.systemId).includes("split_map"), false);
  finish(one);

  const hand = await worldWithStreams([], { map: true });
  scriptMap(hand, hand.systemId, mapReply({ streams: four() }));
  await drawMap(hand.g, { systemId: hand.systemId });
  assert.deepEqual(mapView(hand.g, hand.systemId).split_choices, []);
  assert.equal(mapActions(hand.g, hand.systemId).includes("split_map"), false);
  finish(hand);

  const approved = await waitingWorld();
  approveMap(approved.g, { systemId: approved.systemId });
  assert.deepEqual(mapView(approved.g, approved.systemId).split_choices, []);
  assert.equal(mapActions(approved.g, approved.systemId).includes("split_map"), false);
  finish(approved);
});

test("splitting redraws the kept streams, records the standing split, and cannot split twice", async () => {
  const w = await waitingWorld(); const prompts = watch(w);
  scriptMap(w, w.systemId, splitReply());
  const result = await splitMap(w.g, { systemId: w.systemId, keep: ["a", "b"], note: "ship ab first" });
  assert.equal(result.outcome, "drawn");
  assert.deepEqual(asides(w).map((event) => event.payload),
    [{ outcome: "split", kept: ["a", "b"], patterns: ["src/a/**", "src/b/**"], note: "ship ab first" }]);
  const resolved = events(w).find((event) => event.kind === "decision.resolved" && event.payload.outcome === "redrawn");
  assert.equal(w.g.db.get("decisions.byId", { id: resolved.payload.decision_id }).outcome, "redrawn");
  for (const text of ["The owner split this map", "a, b", "ship ab first", "=== PROSPECT"]) assert.match(prompts[0], new RegExp(text));
  const view = mapView(w.g, w.systemId);
  assert.deepEqual(view.split, { kept: ["a", "b"], note: "ship ab first",
    prospect: { id: "one-rest", title: "The rest", purpose: "what is left", buildsOnThis: false } });
  assert.deepEqual(view.split_choices, []);
  assert.equal(mapActions(w.g, w.systemId).includes("split_map"), false);
  assert.equal(mapLine(view), "map ready for approval (split: one-rest goes to the frontier)");
  assert.equal(w.g.db.get("prospects.byId", { id: "one-rest" }), undefined);
  await assert.rejects(splitMap(w.g, { systemId: w.systemId, keep: ["a"] }),
    refused("the map of Title one is already split — discard it to start again from the whole prospect"));
  finish(w);
});

test("split refusals are exact and leave the waiting map untouched", async () => {
  const hand = await worldWithStreams([], { map: true });
  await assert.rejects(splitMap(hand.g, { systemId: hand.systemId, keep: ["a"] }),
    refused(`system ${hand.g.db.get("systems.byId", { id: hand.systemId }).title} was not opened from a prospect — only a prospect's map can be split`));
  assert.deepEqual(asides(hand), []); finish(hand);

  const none = await prospectWorld();
  await assert.rejects(splitMap(none.g, { systemId: none.systemId, keep: ["a"] }),
    refused("no map of Title one is waiting — a split is the answer to a waiting map"));
  assert.deepEqual(asides(none), []); finish(none);

  const w = await waitingWorld();
  for (const [keep, message] of [
    [["a", "zz"], "'zz' is not a stream of this map"],
    [["a", "a"], "stream 'a' is named more than once"],
    [["a", "b", "c", "d"], "a split that keeps every stream is no split"],
    [["b"], "b depends on a, which is not kept"],
  ]) {
    await assert.rejects(splitMap(w.g, { systemId: w.systemId, keep }), refused(message));
    assert.deepEqual(asides(w), []); assert.equal(mapView(w.g, w.systemId).status, "ready");
  }
  finish(w);
});

test("split drawings enforce the kept streams and required prospect, and discard restores the whole map", async () => {
  const outside = await waitingWorld();
  scriptMap(outside, outside.systemId, splitReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] }), mapStream("c")] }));
  const extra = await splitMap(outside.g, { systemId: outside.systemId, keep: ["a", "b"] });
  assert.equal(extra.outcome, "rejected"); assert.ok(extra.findings.includes("'c': not one of the kept streams (a, b)")); finish(outside);

  const missing = await waitingWorld();
  scriptMap(missing, missing.systemId, mapReply({ brief: "Build a and b.", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] }));
  const noProspect = await splitMap(missing.g, { systemId: missing.systemId, keep: ["a", "b"] });
  assert.equal(noProspect.outcome, "rejected");
  assert.ok(noProspect.findings.includes("a split map names the prospect for the rest: the prospect block is missing")); finish(missing);

  const discarded = await waitingWorld();
  scriptMap(discarded, discarded.systemId, splitReply());
  await splitMap(discarded.g, { systemId: discarded.systemId, keep: ["a", "b"] });
  discardMap(discarded.g, { systemId: discarded.systemId });
  scriptMap(discarded, discarded.systemId, wholeReply());
  assert.equal((await drawMap(discarded.g, { systemId: discarded.systemId })).outcome, "drawn");
  assert.equal(mapView(discarded.g, discarded.systemId).split, null);
  assert.deepEqual(mapView(discarded.g, discarded.systemId).split_choices.map((choice) => choice.keep), [["a", "b"], ["c", "d"]]);
  finish(discarded);
});

test("a standing split survives fuel loss, rejection, and a later redraw note", async () => {
  const fuel = await waitingWorld();
  scriptMap(fuel, fuel.systemId, splitReply(), undefined, { steps: [{ error: { classification: "rate_limited", message: "wall", resets_in_ms: 200 } }] });
  assert.equal((await splitMap(fuel.g, { systemId: fuel.systemId, keep: ["a", "b"], note: "ship ab first" })).outcome, "out_of_fuel");
  const clock = fuel.g.now; fuel.g.now = () => clock() + 120_000; scriptMap(fuel, fuel.systemId, splitReply());
  assert.equal((await drawMap(fuel.g, { systemId: fuel.systemId })).outcome, "drawn");
  assert.deepEqual(mapView(fuel.g, fuel.systemId).split.kept, ["a", "b"]); finish(fuel);

  const rejected = await waitingWorld();
  scriptMap(rejected, rejected.systemId, splitReply({ streams: [mapStream("a")] }));
  assert.equal((await splitMap(rejected.g, { systemId: rejected.systemId, keep: ["a", "b"] })).outcome, "rejected");
  scriptMap(rejected, rejected.systemId, splitReply());
  assert.equal((await drawMap(rejected.g, { systemId: rejected.systemId })).outcome, "drawn"); finish(rejected);

  const redrawn = await waitingWorld();
  scriptMap(redrawn, redrawn.systemId, splitReply());
  await splitMap(redrawn.g, { systemId: redrawn.systemId, keep: ["a", "b"], note: "ship ab first" });
  const prompts = watch(redrawn); scriptMap(redrawn, redrawn.systemId, splitReply());
  assert.equal((await redrawMap(redrawn.g, { systemId: redrawn.systemId, note: "smaller brief" })).outcome, "drawn");
  assert.match(prompts[0], /ship ab first/); assert.match(prompts[0], /smaller brief/); finish(redrawn);
});

test("a discard that lands while a split reply is being recorded wins: nothing is recorded", async () => {
  const w = await waitingWorld();
  scriptMap(w, w.systemId, splitReply());
  const planning = w.g.config.planning; const max = planning.max_streams; let fired = false;
  Object.defineProperty(planning, "max_streams", { configurable: true, get() {
    if (!fired) {
      const v = mapView(w.g, w.systemId);
      if (v.unrecorded && v.status !== "drawing") { fired = true; discardMap(w.g, { systemId: w.systemId }); }
    }
    return max;
  } });
  await assert.rejects(splitMap(w.g, { systemId: w.systemId, keep: ["a", "b"], note: "ship ab first" }),
    (error) => error instanceof Refusal && error.message.endsWith("was set aside before it was recorded"));
  assert.equal(fired, true);
  const discarded = asides(w).find((event) => event.payload.outcome === "discarded");
  assert.ok(discarded);
  assert.deepEqual(events(w).filter((event) => event.id > discarded.id && (event.kind === "map.drawn" || event.kind === "map.rejected")), []);
  assert.equal(mapView(w.g, w.systemId).status, "none");
  assert.equal(mapView(w.g, w.systemId).split, null);
  assert.equal(mapActions(w.g, w.systemId).includes("approve_map"), false);
  assert.equal(mapActions(w.g, w.systemId).includes("split_map"), false);
  finish(w);
});

test("a discard that lands while a split reply is being turned away wins: nothing is recorded", async () => {
  const w = await waitingWorld();
  scriptMap(w, w.systemId, splitReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] }), mapStream("c")] }));
  const planning = w.g.config.planning; const max = planning.max_streams; let fired = false;
  Object.defineProperty(planning, "max_streams", { configurable: true, get() {
    if (!fired) {
      const v = mapView(w.g, w.systemId);
      if (v.unrecorded && v.status !== "drawing") { fired = true; discardMap(w.g, { systemId: w.systemId }); }
    }
    return max;
  } });
  await assert.rejects(splitMap(w.g, { systemId: w.systemId, keep: ["a", "b"] }),
    (error) => error instanceof Refusal && error.message.endsWith("was set aside before it was recorded"));
  assert.equal(fired, true);
  const discarded = asides(w).find((event) => event.payload.outcome === "discarded");
  assert.ok(discarded);
  assert.deepEqual(events(w).filter((event) => event.id > discarded.id && (event.kind === "map.drawn" || event.kind === "map.rejected")), []);
  assert.equal(mapView(w.g, w.systemId).status, "none");
  assert.equal(mapView(w.g, w.systemId).split, null);
  assert.equal(mapActions(w.g, w.systemId).includes("approve_map"), false);
  assert.equal(mapActions(w.g, w.systemId).includes("split_map"), false);
  assert.deepEqual(mapHistory(w.g, w.systemId).findings, []);
  finish(w);
});

test("after a rejection and after a redraw the split still stands and the next map is checked as a split map", async () => {
  const rejected = await waitingWorld();
  scriptMap(rejected, rejected.systemId, splitReply({ streams: [mapStream("a")] }));
  assert.equal((await splitMap(rejected.g, { systemId: rejected.systemId, keep: ["a", "b"] })).outcome, "rejected");
  scriptMap(rejected, rejected.systemId, splitReply());
  assert.equal((await drawMap(rejected.g, { systemId: rejected.systemId })).outcome, "drawn");
  assert.deepEqual(mapView(rejected.g, rejected.systemId).split, { kept: ["a", "b"], note: null,
    prospect: { id: "one-rest", title: "The rest", purpose: "what is left", buildsOnThis: false } });
  finish(rejected);

  const redrawn = await waitingWorld();
  scriptMap(redrawn, redrawn.systemId, splitReply());
  assert.equal((await splitMap(redrawn.g, { systemId: redrawn.systemId, keep: ["a", "b"], note: "ship ab first" })).outcome, "drawn");
  scriptMap(redrawn, redrawn.systemId, splitReply());
  assert.equal((await redrawMap(redrawn.g, { systemId: redrawn.systemId, note: "smaller brief" })).outcome, "drawn");
  assert.equal(mapView(redrawn.g, redrawn.systemId).split.prospect.id, "one-rest");
  assert.equal(mapLine(mapView(redrawn.g, redrawn.systemId)), "map ready for approval (split: one-rest goes to the frontier)");
  scriptMap(redrawn, redrawn.systemId, wholeReply());
  const result = await redrawMap(redrawn.g, { systemId: redrawn.systemId, note: "all of it" });
  assert.equal(result.outcome, "rejected");
  assert.ok(result.findings.includes("'c': not one of the kept streams (a, b)"));
  finish(redrawn);
});

test("a redraw of a split map shows the orchestrator the prospect it named for the rest", async () => {
  const w = await waitingWorld();
  assert.equal(Object.hasOwn(mapHistory(w.g, w.systemId).lastMap, "prospect"), false, "a map that is not split carries no prospect");
  scriptMap(w, w.systemId, splitReply());
  assert.equal((await splitMap(w.g, { systemId: w.systemId, keep: ["a", "b"] })).outcome, "drawn");
  assert.deepEqual(mapHistory(w.g, w.systemId).lastMap.prospect, { id: "one-rest", title: "The rest", purpose: "what is left", buildsOnThis: false });
  const prompts = watch(w); scriptMap(w, w.systemId, splitReply());
  assert.equal((await redrawMap(w.g, { systemId: w.systemId, note: "give the rest a better purpose" })).outcome, "drawn");
  assert.match(prompts[0], /=== PROSPECT one-rest ===/);
  assert.match(prompts[0], /what is left/);
  assert.match(prompts[0], /give the rest a better purpose/);
  finish(w);
});
