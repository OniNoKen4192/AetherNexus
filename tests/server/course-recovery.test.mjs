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
import { failStaleCourse, plotCourse, recallStaleCourse } from "../../dist/server/commands/course.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";

const reply = () => courseReply({ prospects: [courseProspect("next", { buildsOn: [] })] });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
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
