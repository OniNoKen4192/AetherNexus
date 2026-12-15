import test from "node:test";
import assert from "node:assert/strict";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { sentWorld, sight } from "../fixtures/frontier.mjs";
import { courseProspect, courseReply, courseSector, returnedWorld, scriptCourse } from "../fixtures/course.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { courseView } from "../../dist/server/commands/course-state.js";
import { expeditionFacts } from "../../dist/server/commands/expedition-facts.js";
import { expeditionView, frontierView } from "../../dist/server/commands/frontier-state.js";
import { addSector, amendProspect, closeSector, dropProspect } from "../../dist/server/commands/frontier.js";
import { setOutExpedition } from "../../dist/server/commands/expedition.js";
import { stopCovering, stopMessage, stopTraffic } from "../../dist/server/commands/traffic.js";
import { plotCourse, setCourse, showCourse } from "../../dist/server/commands/course.js";

const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const plotted = (w) => w.g.db.all("events.courseLog").map(rowToEvent).filter((e) => e.kind === "course.plotted").at(-1);
const valid = (id = "next") => courseReply({ prospects: [courseProspect(id, { buildsOn: [] })] });
async function plot(w, reply) { scriptCourse(w, reply); await plotCourse(w.g, {}); }
function finish(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal"); w.cleanup(); }
function fullReply() {
  return courseReply({ sectors: [courseSector("s1")], prospects: [
    courseProspect("a", { sector: "s1", buildsOn: [] }),
    courseProspect("b", { buildsOn: ["a"] }),
    courseProspect("keep", { title: "Keep changed", purpose: null }),
  ], drops: ["gone"], order: ["b", "a", "keep"], expedition: { prospects: ["a", "b"], why: "next" } });
}
async function fullWorld() {
  const w = await worldWithStreams([]); addSector(w.g, { id: "old", title: "Old", goal: "Old goal" });
  sight(w, "keep", { sectorId: "old" }); sight(w, "gone"); await plot(w, fullReply()); return w;
}
test("1: r01: a full course is set in one ordered transaction", async () => {
  const w = await fullWorld(), before = maxId(w); const result = setCourse(w.g, { via: "page" }); const written = since(w, before);
  assert.deepEqual(written.map((e) => e.kind), ["course.set", "decision.resolved", "sector.added", "prospect.sighted", "prospect.sighted", "prospect.amended", "prospect.dropped", "frontier.ordered", "expedition.set_out"]);
  assert.deepEqual(written.map((e) => e.id), written.map((_, i) => before + i + 1));
  assert.deepEqual(written[1].payload, { decision_id: 1, outcome: "set", via: "page" }); assert.equal(written.at(-1).payload.via, "page");
  assert.deepEqual(written.find((e) => e.kind === "prospect.amended").payload, { id: "keep", title: "Keep changed" });
  assert.equal(w.g.db.get("prospects.byId", { id: "keep" }).purpose, "Purpose of keep.");
  assert.deepEqual(result, { edited: false, sectors: ["s1"], sighted: ["a", "b"], amended: ["keep"], dropped: ["gone"], ordered: true, expedition: { id: "E-1", prospects: ["a", "b"] } }); finish(w);
});

test("2: reads agree after a full course is set", async () => {
  const w = await fullWorld(); setCourse(w.g, {}); const frontier = frontierView(w.g), expedition = expeditionView(w.g);
  assert.equal(frontier.frontier.find((p) => p.id === "keep").title, "Keep changed"); assert.equal([...frontier.frontier, ...frontier.elsewhere].some((p) => p.id === "gone"), false);
  assert.equal(expedition.id, "E-1"); assert.equal(expedition.status, "out"); assert.deepEqual(expedition.prospects.map((p) => p.id), ["a", "b"]); assert.equal(courseView(w.g).status, "set");
  assert.equal(w.g.db.all("decisions.pendingByTarget", { target_id: "" }).some((d) => d.target_kind === "galaxy"), false); finish(w);
});

test("3: a course without expedition or order reports neither", async () => {
  const w = await worldWithStreams([]); await plot(w, valid()); const result = setCourse(w.g, {}); assert.equal(Object.hasOwn(result, "expedition"), false); assert.equal(result.ordered, false); finish(w);
});

test("4: r04: a set course preserves the plotted debrief and facts and clears debrief due", async () => {
  const w = await returnedWorld(); await plot(w, courseReply({ debrief: "account", prospects: [courseProspect("p3", { buildsOn: [] })] }));
  assert.equal(courseView(w.g).debrief_due, "E-1"); const plottedEvent = plotted(w); amendProspect(w.g, { id: "p1", title: "Renamed by hand" }); const fresh = expeditionFacts(w.g, "E-1");
  assert.notDeepEqual(fresh, plottedEvent.payload.facts); assert.equal(courseView(w.g).stale, null); const before = maxId(w); setCourse(w.g, {}); const event = since(w, before)[0];
  assert.equal(event.kind, "course.set"); assert.equal(event.payload.expedition_id, "E-1"); assert.equal(event.payload.debrief, "account"); assert.equal(event.payload.debrief, plottedEvent.payload.debrief);
  assert.deepEqual(event.payload.facts, plottedEvent.payload.facts); assert.notDeepEqual(event.payload.facts, fresh); assert.equal(courseView(w.g).debrief_due, null); finish(w);
});

test("5: nothing waiting and a second set both refuse without writes", async () => {
  const empty = await worldWithStreams([]), firstMark = maxId(empty); assert.throws(() => setCourse(empty.g, {}), (e) => e instanceof Refusal && e.message === "no course is waiting to be set"); assert.equal(maxId(empty), firstMark); finish(empty);
  const w = await worldWithStreams([]); await plot(w, valid()); setCourse(w.g, {}); const mark = maxId(w); assert.throws(() => setCourse(w.g, {}), (e) => e instanceof Refusal && e.message === "no course is waiting to be set"); assert.equal(maxId(w), mark); finish(w);
});

test("6: a stale expedition course refuses without writes", async () => {
  const w = await worldWithStreams([]); sight(w, "a"); await plot(w, courseReply({ expedition: { prospects: ["a"], why: "now" } })); setOutExpedition(w.g, { prospects: ["a"] }); const mark = maxId(w);
  assert.throws(() => setCourse(w.g, {}), (e) => e instanceof Refusal && e.message === "the course cannot be set: expedition E-1 has set out since this course was plotted — plot it again"); assert.equal(maxId(w), mark); finish(w);
});

test("7: a prospect dropped after plotting refuses without writes", async () => {
  const w = await worldWithStreams([]); sight(w, "keep"); await plot(w, courseReply({ prospects: [courseProspect("keep", { title: "Changed" })] })); dropProspect(w.g, { id: "keep" }); const mark = maxId(w);
  assert.throws(() => setCourse(w.g, {}), (e) => e instanceof Refusal && e.message.startsWith("the course no longer applies: prospect keep: ")); assert.equal(maxId(w), mark); finish(w);
});

test("8: a sector closed after plotting refuses without writes", async () => {
  const w = await worldWithStreams([]); addSector(w.g, { id: "s", title: "S", goal: "G" }); await plot(w, courseReply({ prospects: [courseProspect("a", { sector: "s", buildsOn: [] })] })); closeSector(w.g, { id: "s" }); const mark = maxId(w);
  assert.throws(() => setCourse(w.g, {}), (e) => e instanceof Refusal && e.message === "the course no longer applies: prospect a: sector 's' is closed"); assert.equal(maxId(w), mark); finish(w);
});

test("9: r09: multiple changes produce one ordered semicolon-joined refusal", async () => {
  const w = await worldWithStreams([]); addSector(w.g, { id: "s", title: "S", goal: "G" }); sight(w, "keep"); await plot(w, courseReply({ prospects: [courseProspect("a", { sector: "s", buildsOn: [] }), courseProspect("keep", { title: "Changed" })] })); closeSector(w.g, { id: "s" }); dropProspect(w.g, { id: "keep" }); const mark = maxId(w);
  assert.throws(() => setCourse(w.g, {}), (e) => e instanceof Refusal && e.message === "the course no longer applies: prospect a: sector 's' is closed; prospect keep: prospect 'keep' has been dropped"); assert.equal(maxId(w), mark); finish(w);
});

test("10: r10: edited text can delete one prospect and records only the set changes", async () => {
  const w = await worldWithStreams([]); await plot(w, courseReply({ prospects: [courseProspect("a", { buildsOn: [] }), courseProspect("b", { buildsOn: ["a"] })], order: ["a", "b"], expedition: { prospects: ["a", "b"], why: "go" } }));
  const plottedEvent = plotted(w); const text = showCourse(w.g).replace(/=== PROSPECT b ===[\s\S]*?=== END PROSPECT ===\n\n/, "").replace("=== ORDER ===\na\nb\n", "=== ORDER ===\na\n").replace("=== EXPEDITION ===\na\nb\nWhy: go", "=== EXPEDITION ===\na\nWhy: go");
  assert.equal(text.includes("PROSPECT b"), false); assert.equal(text.split("\n").some((line) => line === "b"), false); assert.equal(text.includes("=== EXPEDITION ==="), true); assert.equal(text.includes("Why: go"), true);
  const before = maxId(w); const result = setCourse(w.g, { text }); const written = since(w, before); const event = written[0];
  assert.deepEqual(written.map((e) => e.kind), ["course.set", "decision.resolved", "prospect.sighted", "frontier.ordered", "expedition.set_out"]);
  assert.deepEqual(result, { edited: true, sectors: [], sighted: ["a"], amended: [], dropped: [], ordered: true, expedition: { id: "E-1", prospects: ["a"] } });
  assert.deepEqual(event.payload, { voyage_id: plottedEvent.payload.voyage_id, overview: "what changes", sectors: [], prospects: [{ id: "a", title: "Prospect a", purpose: "build a", buildsOn: [] }], drops: [], order: ["a"], expedition: { prospects: ["a"], why: "go" }, edited: true });
  assert.equal(event.voyage_id, plottedEvent.payload.voyage_id); assert.equal(w.g.db.get("prospects.byId", { id: "b" }), undefined); assert.deepEqual(expeditionView(w.g).prospects.map((p) => p.id), ["a"]); finish(w);
});

test("11: editing only debrief and overview preserves plotted debrief and is not a changed course", async () => {
  const w = await returnedWorld(); await plot(w, courseReply({ debrief: "plotted account", overview: "old view", prospects: [courseProspect("p3", { buildsOn: [] })] }));
  const text = showCourse(w.g).replace("plotted account", "file account").replace("old view", "new view"), before = maxId(w); const result = setCourse(w.g, { text }), event = since(w, before)[0];
  assert.equal(result.edited, false); assert.equal(event.payload.debrief, "plotted account"); assert.equal(event.payload.overview, "new view"); finish(w);
});

test("12: edited dependency and shape failures are exact and write nothing", async () => {
  const w = await worldWithStreams([]); await plot(w, courseReply({ prospects: [courseProspect("a", { buildsOn: [] }), courseProspect("b", { buildsOn: ["a"] })] })); const missing = showCourse(w.g).replace(/=== PROSPECT a ===[\s\S]*?=== END PROSPECT ===\n\n/, ""), mark = maxId(w);
  assert.throws(() => setCourse(w.g, { text: missing }), (e) => e instanceof Refusal && e.message === "the course no longer applies: prospect b: unknown prospect 'a'"); assert.equal(maxId(w), mark); finish(w);
  const bad = await worldWithStreams([]); await plot(bad, valid("base")); const text = courseReply({ prospects: [courseProspect("new", { title: null, buildsOn: [] })] }), badMark = maxId(bad);
  assert.throws(() => setCourse(bad.g, { text }), (e) => e instanceof Refusal && e.message === "the course no longer passes its check: prospect new: no title"); assert.equal(maxId(bad), badMark); finish(bad);
});

test("13: an absent or questions status line does not prevent setting edited text", async () => {
  for (const status of [null, "QUESTIONS"]) { const w = await worldWithStreams([]); await plot(w, valid()); const text = courseReply({ status, prospects: [courseProspect("next", { buildsOn: [] })] }); assert.equal(setCourse(w.g, { text }).edited, false); assert.equal(courseView(w.g).status, "set"); finish(w); }
});

test("14: while an expedition is out frontier-only sets and an added expedition fails its check", async () => {
  const good = await sentWorld(["p1"]); await plot(good, valid("p2")); assert.deepEqual(setCourse(good.g, {}).sighted, ["p2"]); finish(good);
  const bad = await sentWorld(["p1"]); await plot(bad, valid("p2")); const text = courseReply({ prospects: [courseProspect("p2", { buildsOn: [] })], expedition: { prospects: ["p2"], why: "now" } }), mark = maxId(bad);
  assert.throws(() => setCourse(bad.g, { text }), (e) => e instanceof Refusal && e.message === "the course no longer passes its check: expedition E-1 is out: this course may only change the frontier"); assert.equal(maxId(bad), mark); finish(bad);
});

test("15: an all-traffic stop blocks an expedition but permits a frontier-only course", async () => {
  const blocked = await worldWithStreams([]); sight(blocked, "a"); await plot(blocked, courseReply({ expedition: { prospects: ["a"], why: "now" } })); const { stop } = stopTraffic(blocked.g, { target: "galaxy", note: "hold" }), mark = maxId(blocked), message = `ground stop on all traffic since ${stop.since}: hold`;
  assert.throws(() => setCourse(blocked.g, {}), (e) => e instanceof Refusal && e.message === message && e.details.stop.target_kind === "galaxy"); assert.equal(maxId(blocked), mark); finish(blocked);
  const allowed = await worldWithStreams([]); await plot(allowed, valid()); stopTraffic(allowed.g, { target: "galaxy", note: "hold" }); assert.deepEqual(setCourse(allowed.g, {}).sighted, ["next"]); finish(allowed);
});

test("r16: the first step rechecks the course and stop under the write lock", async () => {
  const replaced = await fullWorld(), replacedPlot = plotted(replaced), replacedMark = maxId(replaced); let replacedReads = 0;
  const replacedInput = { get via() { replacedReads += 1; append(replaced.g.db, { kind: "course.set_aside", payload: { outcome: "replotted" } }); append(replaced.g.db, { kind: "course.plotted", voyage_id: replacedPlot.voyage_id, payload: { ...replacedPlot.payload, overview: "second" } }); return "page"; } };
  assert.throws(() => setCourse(replaced.g, replacedInput), (e) => e instanceof Refusal && e.message === "no course is waiting to be set");
  assert.equal(replacedReads, 1); assert.deepEqual(since(replaced, replacedMark).map((e) => e.kind), ["course.set_aside", "course.plotted"]); assert.equal(courseView(replaced.g).status, "ready"); finish(replaced);

  const won = await fullWorld(), wonMark = maxId(won); let wonReads = 0;
  const wonInput = { get via() { wonReads += 1; setCourse(won.g, {}); return "page"; } };
  assert.throws(() => setCourse(won.g, wonInput), (e) => e instanceof Refusal && e.message === "no course is waiting to be set");
  const wonEvents = since(won, wonMark); assert.equal(wonReads, 1); assert.equal(wonEvents.length, 9); assert.equal(wonEvents.filter((e) => e.kind === "course.set").length, 1); finish(won);

  const stopped = await fullWorld(), stoppedMark = maxId(stopped); let stoppedReads = 0;
  const stoppedInput = { get via() { stoppedReads += 1; stopTraffic(stopped.g, { target: "galaxy", note: "hold" }); return "page"; } };
  assert.throws(() => setCourse(stopped.g, stoppedInput), (e) => { const stop = stopCovering(stopped.g, {}); return e instanceof Refusal && e.message === stopMessage(stopped.g, stop) && assert.deepEqual(e.details, { stop }) === undefined; });
  assert.equal(stoppedReads, 1); assert.deepEqual(since(stopped, stoppedMark).map((e) => e.kind), ["traffic.stopped"]); finish(stopped);
});

test("r17: later steps rethrow refusals with their label and preserve other errors", async () => {
  const changed = await worldWithStreams([]); addSector(changed.g, { id: "s", title: "S", goal: "G" }); sight(changed, "keep");
  await plot(changed, courseReply({ prospects: [courseProspect("a", { sector: "s", buildsOn: [] }), courseProspect("keep", { title: "Changed" })] }));
  const changedMark = maxId(changed); let changedReads = 0;
  const changedInput = { get via() { changedReads += 1; closeSector(changed.g, { id: "s" }); dropProspect(changed.g, { id: "keep" }); return "page"; } };
  assert.throws(() => setCourse(changed.g, changedInput), (e) => e instanceof Refusal && e.message === "the course no longer applies: prospect a: sector 's' is closed");
  assert.equal(changedReads, 1); assert.deepEqual(since(changed, changedMark).map((e) => e.kind), ["sector.closed", "prospect.dropped"]); assert.equal(courseView(changed.g).status, "ready");
  assert.throws(() => setCourse(changed.g, {}), (e) => e instanceof Refusal && e.message === "the course no longer applies: prospect a: sector 's' is closed; prospect keep: prospect 'keep' has been dropped"); finish(changed);

  const broken = await fullWorld(), brokenMark = maxId(broken), realGet = broken.g.db.get.bind(broken.g.db), boom = new TypeError("boom"); let brokenReads = 0, thrown;
  const brokenInput = { get via() { brokenReads += 1; broken.g.db.get = (statement, parameters) => { if (statement === "sectors.byId") throw boom; return realGet(statement, parameters); }; return "page"; } };
  try { setCourse(broken.g, brokenInput); } catch (error) { thrown = error; } finally { broken.g.db.get = realGet; }
  assert.equal(thrown, boom); assert.equal(thrown instanceof Refusal, false); assert.equal(brokenReads, 1); assert.equal(maxId(broken), brokenMark); assert.equal(courseView(broken.g).status, "ready"); finish(broken);
});

test("r18: a later step's wrapped refusal preserves its details", async () => {
  const w = await worldWithStreams([]); addSector(w.g, { id: "s", title: "S", goal: "G" });
  await plot(w, courseReply({ prospects: [courseProspect("a", { sector: "s", buildsOn: [] })] }));
  const realGet = w.g.db.get.bind(w.g.db); let thrown;
  const input = { get via() { w.g.db.get = (statement, parameters) => { if (statement === "sectors.byId") throw new Refusal("no", { stop: { id: 1 } }); return realGet(statement, parameters); }; return "page"; } };
  try { setCourse(w.g, input); } catch (error) { thrown = error; } finally { w.g.db.get = realGet; }
  assert.equal(thrown instanceof Refusal, true);
  assert.equal(thrown.message.startsWith("the course no longer applies:"), true);
  assert.deepEqual(thrown.details, { stop: { id: 1 } });
  finish(w);
});
