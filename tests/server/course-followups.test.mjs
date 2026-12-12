// What the whole-branch review of the course added: a plotting that died with its process, a discard after a wall hit,
// a course that names a prospect no longer on the frontier, and the line while the galaxy's main-tree question waits.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { sentWorld } from "../fixtures/frontier.mjs";
import { courseProspect, courseReply } from "../fixtures/course.mjs";
import { append, appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { answerQuestion } from "../../dist/server/commands/answer.js";
import { courseLine, courseView } from "../../dist/server/commands/course-state.js";
import { courseFindings } from "../../dist/server/commands/course-apply.js";
import { courseRefusal, discardCourse, plotCourse } from "../../dist/server/commands/course.js";
import { courseActions, status } from "../../dist/server/commands/query.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { courseLines } from "../../dist/cli/format.js";

const reply = () => courseReply({ prospects: [courseProspect("next", { buildsOn: [] })] });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const kinds = (w, after) => events(w).filter((event) => event.id > after && event.kind !== "voyage.event").map((event) => event.kind);
const maxId = (w) => w.g.db.get("events.maxId").id;
function finish(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); w.cleanup(); }
function launch(w, { owner = 99999999, round = 1 } = {}) {
  appendAll(w.g.db, () => [{ kind: "course.requested", payload: { round, asked_by: "owner" } },
    { kind: "voyage.launched", voyage_id: `galaxy/course/${round}`, provider: "fake", payload: { role: "course", round, provider: "fake", worktree: w.dir, owner_pid: owner } }]);
  return `galaxy/course/${round}`;
}
const empty = (over = {}) => ({ overview: "o", sectors: [], prospects: [], drops: [], order: [], expedition: null, ...over });

test("a plotting that died with its process says so, and can be plotted again or discarded", async () => {
  const w = await worldWithStreams([]); const id = launch(w); const view = courseView(w.g);
  assert.deepEqual([view.status, view.dead], ["plotting", true]);
  assert.equal(courseLine(view, { rung: "manual" }), "the plotting of the course stopped with its process: plot a course again or discard it");
  assert.equal(courseRefusal(w.g), null);
  assert.deepEqual(courseActions(w.g), ["plot_course", "discard_course"]);
  const mark = maxId(w);
  assert.deepEqual(discardCourse(w.g, { via: "page" }), { discarded: true });
  assert.equal(w.g.db.get("voyages.byId", { id }).status, "superseded");
  assert.ok(kinds(w, mark).includes("voyage.adrift")); assert.ok(kinds(w, mark).includes("course.set_aside"));
  assert.equal(courseView(w.g).status, "discarded"); assert.deepEqual(w.g.db.all("decisions.pending"), []);
  finish(w);
});

test("a dead plotting under a stop on all traffic is recalled by the discard, with no decision", async () => {
  const w = await worldWithStreams([]); const id = launch(w); stopTraffic(w.g, { target: "galaxy" });
  assert.deepEqual(discardCourse(w.g, {}), { discarded: true });
  assert.ok(events(w).some((event) => event.kind === "voyage.recalled" && event.voyage_id === id));
  assert.equal(courseView(w.g).status, "discarded"); assert.deepEqual(w.g.db.all("decisions.pending"), []);
  finish(w);
});

test("a plotting in a live process is still refused, for a new plotting and for a discard", async () => {
  const w = await worldWithStreams([]); launch(w, { owner: process.pid }); const mark = maxId(w);
  assert.equal(courseRefusal(w.g), "a course is being plotted");
  assert.deepEqual(courseActions(w.g), []);
  assert.throws(() => discardCourse(w.g, {}), (error) => error instanceof Refusal && error.message.startsWith("a course is being plotted"));
  assert.equal(maxId(w), mark); finish(w);
});

test("after a wall hit the course can be discarded, so the fleet does not plot it again", async () => {
  const w = await worldWithStreams([]); const id = launch(w, { owner: process.pid });
  append(w.g.db, { kind: "voyage.out_of_fuel", voyage_id: id, payload: {} });
  assert.deepEqual([courseView(w.g).status, courseView(w.g).ended], ["none", "out_of_fuel"]);
  assert.deepEqual(courseActions(w.g), ["plot_course", "discard_course"]);
  assert.deepEqual(discardCourse(w.g, {}), { discarded: true }); assert.equal(courseView(w.g).status, "discarded");
  finish(w);
});

test("a course cannot change a prospect that is no longer on the frontier", async () => {
  const w = await sentWorld(["one"]); const mark = maxId(w);
  assert.deepEqual(courseFindings(w.g, empty({ prospects: [{ id: "one", title: "Renamed", purpose: "", sector: undefined, buildsOn: undefined }] })),
    ["prospect one: prospect 'one' is no longer on the frontier"]);
  assert.equal(maxId(w), mark); finish(w);
});

test("while the galaxy's main-tree question waits, the course's line asks for the answer", async () => {
  const w = await worldWithStreams([]);
  w.g.adapters.fake = { id: "fake", roles: ["course"], classify: () => "unknown", async *dispatch() {
    fs.writeFileSync(path.join(w.dir, "owner-change.txt"), "x\n"); w.git("add", "owner-change.txt"); w.git("commit", "-qm", "owner changes tree");
    yield { kind: "done", ts: new Date().toISOString(), data: { report: { raw: reply() }, session_id: "course" } };
  } };
  const tree = await plotCourse(w.g, {}); assert.equal(tree.outcome, "tree_question");
  const line = `the course is back; answer the main-tree question first: nexus decision answer ${tree.decisionId} --mine | --not-mine`;
  assert.equal(status(w.g).course_line, line);
  const answered = answerQuestion(w.g, { decisionId: tree.decisionId, answer: "mine" });
  // What `nexus decision answer` prints after "resolved; ": the reply that flew is recorded, so it is not "nothing flew".
  assert.equal(answered.course.outcome, "plotted");
  assert.equal(courseLines({ ...answered.course, flew: true })[0], "course plotted: 1 new prospect — waiting for you (nexus course show)");
  assert.equal(status(w.g).course_line, "a course is ready for you: 1 new prospect (nexus course show)");
  finish(w);
});
