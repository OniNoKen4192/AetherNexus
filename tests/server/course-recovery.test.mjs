import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { courseProspect, courseReply, scriptCourse } from "../fixtures/course.mjs";
import { append, appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { answerQuestion } from "../../dist/server/commands/answer.js";
import { courseView } from "../../dist/server/commands/course-state.js";
import { courseRefusal, failStaleCourse, plotCourse, recallStaleCourse } from "../../dist/server/commands/course.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";

const reply = () => courseReply({ prospects: [courseProspect("next", { buildsOn: [] })] });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => events(w).filter((event) => event.id > id && event.kind !== "voyage.event");
const pending = (w) => w.g.db.all("decisions.pending");
async function refused(call, message) { await assert.rejects(call, (error) => error instanceof Refusal && error.message === message); }
function finish(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); w.cleanup(); }
function launch(w, { owner = 99999999, round = 1 } = {}) {
  appendAll(w.g.db, () => [{ kind: "course.requested", payload: { round, asked_by: "owner" } },
    { kind: "voyage.launched", voyage_id: `galaxy/course/${round}`, provider: "fake", payload: { role: "course", round, provider: "fake", worktree: w.dir, owner_pid: owner } }]);
  return `galaxy/course/${round}`;
}
function returned(w, id, raw = reply()) { append(w.g.db, { kind: "voyage.returned", voyage_id: id, payload: { role: "course", report: { raw } } }); }
const adapterChangingTree = (w) => ({ id: "fake", roles: ["course"], classify: () => "unknown", async *dispatch() {
  fs.writeFileSync(path.join(w.dir, "owner-change.txt"), `${Date.now()}\n`); w.git("add", "owner-change.txt"); w.git("commit", "-qm", "owner changes tree");
  yield { kind: "done", ts: new Date().toISOString(), data: { report: { raw: reply() }, session_id: "course" } };
} });

test("15: an unrecorded returned reply is recorded without another flight even under a stop", async () => {
  const w = await worldWithStreams([]), id = launch(w); returned(w, id); assert.equal(courseView(w.g).unrecorded, true); const count = w.g.db.all("voyages.courseAll").length; stopTraffic(w.g, { target: "galaxy" }); const r = await plotCourse(w.g, {}); assert.equal(r.outcome, "plotted"); assert.equal(r.voyageId, id); assert.equal(Object.hasOwn(r, "flew"), false); assert.equal(w.g.db.all("voyages.courseAll").length, count); assert.ok(events(w).some((e) => e.kind === "course.plotted" && e.payload.voyage_id === id)); finish(w);
});

test("16: dead plotting can fail or be recalled while live plotting refuses recovery", async () => {
  const failed = await worldWithStreams([]), id = launch(failed); assert.deepEqual(failStaleCourse(failed.g), { voyageId: id }); assert.equal(failed.g.db.get("voyages.byId", { id }).status, "adrift"); const decision = failed.g.db.all("decisions.pending")[0]; assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["course_failed", "galaxy", ""]); finish(failed);
  const automatic = await worldWithStreams([]); const first = launch(automatic); scriptCourse(automatic, reply(), { round: 2 }); const r = await plotCourse(automatic.g, {}); assert.equal(automatic.g.db.get("voyages.byId", { id: first }).status, "superseded"); assert.ok(events(automatic).some((e) => e.kind === "voyage.adrift" && e.voyage_id === first && e.payload.reason === "stale")); assert.equal(r.outcome, "plotted"); finish(automatic);
  const recalled = await worldWithStreams([]), rid = launch(recalled); stopTraffic(recalled.g, { target: "galaxy" }); assert.deepEqual(recallStaleCourse(recalled.g), { voyageId: rid }); assert.equal(recalled.g.db.get("voyages.byId", { id: rid }).status, "recalled"); assert.deepEqual(recalled.g.db.all("decisions.pending"), []); finish(recalled);
  for (const fn of [failStaleCourse, recallStaleCourse]) { const live = await worldWithStreams([]); const lid = launch(live, { owner: process.pid }); assert.throws(() => fn(live.g), (e) => e instanceof Refusal && e.message === `the course is being plotted in a live process (${lid})`); finish(live); }
});

test("17: a galaxy main-tree question gates recording and both answers are atomic", async () => {
  const mine = await worldWithStreams([]); mine.g.adapters.fake = adapterChangingTree(mine); const tree = await plotCourse(mine.g, {}); assert.equal(tree.outcome, "tree_question"); await assert.rejects(plotCourse(mine.g, {}), (e) => e instanceof Refusal && e.message === `the galaxy has an unanswered main-tree question (decision ${tree.decisionId}) — answer it first`); const answered = answerQuestion(mine.g, { decisionId: tree.decisionId, answer: "mine", via: "page" }); assert.equal(answered.moonStatus, null); assert.equal(answered.parked, false); assert.equal(answered.course.outcome, "plotted"); assert.equal(events(mine).find((e) => e.kind === "decision.resolved").payload.via, "page"); finish(mine);
  const other = await worldWithStreams([]); other.g.adapters.fake = adapterChangingTree(other); const question = await plotCourse(other.g, {}); const before = events(other).length; const rejected = answerQuestion(other.g, { decisionId: question.decisionId, answer: "not_mine", via: "conversation" }); assert.deepEqual(rejected.course.findings, ["the main tree changed while the course was plotted"]); const written = events(other).slice(before); assert.deepEqual(written.map((e) => e.kind), ["course.rejected", "decision.resolved"]); assert.equal(written[1].payload.via, "conversation"); finish(other);
});

test("g01: an unrecorded reply is recorded once even under a galaxy stop", async () => {
  for (const stopped of [false, true]) {
    const w = await worldWithStreams([]);
    const id = launch(w);
    returned(w, id);
    if (stopped) stopTraffic(w.g, { target: "galaxy" });
    const before = maxId(w);
    assert.deepEqual(await plotCourse(w.g, {}), { outcome: "plotted", voyageId: "galaxy/course/1", decisionId: 1, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 }, notes: [] });
    assert.deepEqual(since(w, before).map((event) => event.kind), ["course.plotted", "decision.opened"]);
    assert.equal(w.g.db.all("voyages.courseAll").length, 1);
    finish(w);
  }
});

test("g02: stale plotting failure, recall, stop handling, and automatic replacement are exact", async () => {
  const empty = await worldWithStreams([]);
  assert.throws(() => failStaleCourse(empty.g), (error) => error instanceof Refusal && error.message === "no course is being plotted");
  assert.throws(() => recallStaleCourse(empty.g), (error) => error instanceof Refusal && error.message === "no course is being plotted");
  finish(empty);
  for (const localStop of [false, true]) {
    const w = await worldWithStreams([]);
    launch(w);
    if (localStop) stopTraffic(w.g, { target: "system", id: w.systemId });
    assert.throws(() => recallStaleCourse(w.g), (error) => error instanceof Refusal && error.message === "no ground stop covers the galaxy");
    finish(w);
  }
  const failed = await worldWithStreams([]);
  launch(failed);
  const failedAt = maxId(failed);
  failStaleCourse(failed.g);
  const failedEvents = since(failed, failedAt);
  assert.deepEqual(failedEvents.map((event) => event.kind), ["voyage.adrift", "decision.opened"]);
  assert.equal(failedEvents[1].id, failedEvents[0].id + 1);
  assert.deepEqual(failedEvents[0].payload, { reason: "stale", details: "the plotting's process is gone" });
  assert.throws(() => failStaleCourse(failed.g), (error) => error instanceof Refusal && error.message === "no course is being plotted");
  finish(failed);
  const recalled = await worldWithStreams([]);
  const recalledId = launch(recalled);
  stopTraffic(recalled.g, { target: "galaxy" });
  const recalledAt = maxId(recalled);
  recallStaleCourse(recalled.g);
  assert.deepEqual(since(recalled, recalledAt).map((event) => [event.kind, event.voyage_id, event.payload]), [["voyage.recalled", recalledId, { stop: { target_kind: "galaxy", target_id: "" }, stale: true }]]);
  finish(recalled);
  const held = await worldWithStreams([]);
  const heldId = launch(held);
  const { stop } = stopTraffic(held.g, { target: "galaxy", note: "hold" });
  const heldAt = maxId(held);
  await assert.rejects(() => plotCourse(held.g, {}), (error) => error instanceof Refusal && error.message === `ground stop on all traffic since ${stop.since}: hold` && error.details.stop.target_kind === "galaxy");
  assert.equal(maxId(held), heldAt);
  assert.equal(held.g.db.get("voyages.byId", { id: heldId }).status, "launched");
  finish(held);
  const automatic = await worldWithStreams([]);
  launch(automatic);
  scriptCourse(automatic, reply(), { round: 2 });
  const automaticAt = maxId(automatic);
  assert.equal((await plotCourse(automatic.g, { via: "page" })).outcome, "plotted");
  const automaticEvents = since(automatic, automaticAt);
  assert.deepEqual(automaticEvents.map((event) => event.kind), ["voyage.adrift", "decision.opened", "course.requested", "voyage.superseded", "decision.resolved", "voyage.launched", "voyage.returned", "course.plotted", "decision.opened"]);
  assert.deepEqual(automaticEvents.find((event) => event.kind === "decision.resolved").payload, { decision_id: 1, outcome: "replotted", via: "page" });
  finish(automatic);
});

test("g03: main-tree questions gate a failed plotting and answer atomically", async () => {
  const mine = await worldWithStreams([]);
  mine.g.adapters.fake = adapterChangingTree(mine);
  const tree = await plotCourse(mine.g, {});
  const mineAt = maxId(mine);
  assert.deepEqual(answerQuestion(mine.g, { decisionId: tree.decisionId, answer: "mine", via: "page" }), { moonStatus: null, parked: false, course: { outcome: "plotted", voyageId: "galaxy/course/1", decisionId: 2, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 }, notes: [] } });
  assert.deepEqual(since(mine, mineAt).map((event) => event.kind), ["decision.resolved", "course.plotted", "decision.opened"]);
  assert.throws(() => answerQuestion(mine.g, { decisionId: 1, answer: "mine" }), (error) => error instanceof Refusal && error.message === "decision 1 is 'resolved' — only a pending decision can be answered");
  assert.throws(() => answerQuestion(mine.g, { decisionId: 2, answer: "mine" }), (error) => error instanceof Refusal && error.message === "decision 2 is not a main-tree question — it asks you to set the course: nexus course set (or course replot, course discard)");
  finish(mine);
  const failed = await worldWithStreams([]);
  const original = failed.g.adapters.fake;
  failed.g.adapters.fake = { id: "fake", roles: ["course"], classify: () => "unknown", async *dispatch() {
    fs.writeFileSync(path.join(failed.dir, "owner-change.txt"), `${Date.now()}\n`);
    failed.git("add", "owner-change.txt");
    failed.git("commit", "-qm", "owner changes tree");
    throw new Error("backend broke");
  } };
  assert.deepEqual(await plotCourse(failed.g, {}), { outcome: "failed", voyageId: "galaxy/course/1", reason: "backend_failure" });
  assert.deepEqual(pending(failed).map((decision) => decision.kind), ["main_tree_changed", "course_failed"]);
  assert.equal(courseRefusal(failed.g), "the galaxy has an unanswered main-tree question (decision 1) — answer it first");
  const gatedAt = maxId(failed);
  await refused(() => plotCourse(failed.g, {}), "the galaxy has an unanswered main-tree question (decision 1) — answer it first");
  assert.equal(maxId(failed), gatedAt);
  const answerAt = maxId(failed);
  assert.deepEqual(answerQuestion(failed.g, { decisionId: 1, answer: "mine", via: "conversation" }), { moonStatus: null, parked: false, course: { outcome: "failed", voyageId: "galaxy/course/1", reason: "adrift" } });
  assert.deepEqual(since(failed, answerAt).map((event) => [event.kind, event.payload]), [["decision.resolved", { decision_id: 1, outcome: "mine", via: "conversation" }]]);
  failed.g.adapters.fake = original;
  scriptCourse(failed, reply(), { round: 2 });
  const next = await plotCourse(failed.g, {});
  assert.equal(next.outcome, "plotted");
  assert.equal(next.voyageId, "galaxy/course/2");
  finish(failed);
});
