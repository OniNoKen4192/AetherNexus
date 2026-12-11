import assert from "node:assert/strict";
import test from "node:test";
import { append, appendAll } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { clearCourseTrouble, courseHistory, courseLine, courseView, pendingGalaxyTree, setCourseAside } from "../../dist/server/commands/course-state.js";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const body = (patch = {}) => ({ debrief: "", overview: "overview", sectors: [], prospects: [], drops: [], order: [], expedition: null, ...patch });
function launch(w, round = 1, owner_pid = process.pid) { const voyage_id = `galaxy/course/${round}`; append(w.g.db, { kind: "voyage.launched", voyage_id, provider: "fake", payload: { role: "course", round, provider: "fake", worktree: "wt", owner_pid } }); return voyage_id; }
function returned(w, voyage_id) { append(w.g.db, { kind: "voyage.returned", voyage_id, payload: { role: "course", report: { raw: "COURSE: PLOTTED" } } }); }
function plotted(w, voyage_id, course = body(), extra = {}) { append(w.g.db, { kind: "course.plotted", payload: { voyage_id, round: 1, ...course, notes: [], ...extra } }); }
async function withWorld(run) { const w = await worldWithStreams([]); try { await run(w); const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); } finally { w.cleanup(); } }

test("5-6. empty and plotting course views", () => withWorld((w) => {
  let view = courseView(w.g); assert.deepEqual([view.status, view.voyage_id, view.round, view.course, view.counts], ["none", null, 0, null, { sighted: 0, changed: 0, dropped: 0, expedition: 0 }]);
  assert.equal(courseLine(view, { rung: "manual" }), ""); launch(w); view = courseView(w.g);
  assert.deepEqual([view.status, view.provider, view.dead, courseLine(view, { rung: "manual" })], ["plotting", "fake", false, "plotting a course (fake)"]);
  append(w.g.db, { kind: "voyage.recalled", voyage_id: "galaxy/course/1", payload: {} }); launch(w, 2, 2147483646); assert.equal(courseView(w.g).dead, true);
}));

test("7-8. a ready course keeps optional fields, counts parts and becomes stale", () => withWorld((w) => {
  append(w.g.db, { kind: "prospect.sighted", payload: { id: "known", title: "Known", purpose: "Purpose" } });
  const id = launch(w); returned(w, id); const course = body({ prospects: [{ id: "new", title: "New", purpose: "New" }, { id: "known", title: "Known", purpose: "Changed", sector: null }], expedition: { prospects: ["new"], why: "go" } });
  plotted(w, id, course, { notes: ["note"] }); let view = courseView(w.g);
  assert.deepEqual(view.course.prospects, [{ ...course.prospects[0], sector: undefined, buildsOn: undefined }, { ...course.prospects[1], buildsOn: undefined }]);
  assert.deepEqual([view.notes, view.counts], [["note"], { sighted: 1, changed: 1, dropped: 0, expedition: 1 }]);
  assert.equal(courseLine(view, { rung: "manual" }), "a course is ready for you: 1 new prospect, 1 changed, an expedition of 1 (nexus course show)");
  append(w.g.db, { kind: "expedition.set_out", payload: { id: "E-1", prospects: ["known"], via: "command" } }); view = courseView(w.g);
  assert.equal(view.stale, "expedition E-1 has set out since this course was plotted");
  append(w.g.db, { kind: "expedition.returned", payload: { id: "E-1" } }); assert.equal(courseView(w.g).stale, "expedition E-1 has returned since this course was plotted");
}));

test("9-13. decisions, endings, setting aside and unrecorded returns", () => withWorld((w) => {
  const first = launch(w); returned(w, first); assert.equal(courseView(w.g).unrecorded, true);
  append(w.g.db, { kind: "course.rejected", payload: { voyage_id: first, kind: "check", findings: ["bad"] } }); let view = courseView(w.g);
  assert.deepEqual([view.status, view.findings, courseLine(view, { rung: "manual" })], ["rejected", ["bad"], "course rejected: bad"]);
  append(w.g.db, { kind: "course.rejected", payload: { voyage_id: first, kind: "questions", findings: ["why?"] } }); assert.equal(courseView(w.g).status, "questions");
  append(w.g.db, { kind: "course.set_aside", payload: { outcome: "discarded" } }); assert.equal(courseView(w.g).status, "discarded");
  const second = launch(w, 2); append(w.g.db, { kind: "voyage.out_of_fuel", voyage_id: second, payload: {} }); assert.deepEqual([courseView(w.g).status, courseView(w.g).ended], ["none", "out_of_fuel"]);
  const third = launch(w, 3); append(w.g.db, { kind: "voyage.adrift", voyage_id: third, payload: { reason: "lost" } }); view = courseView(w.g);
  assert.deepEqual([view.status, view.findings, courseLine(view, { rung: "manual" })], ["failed", ["lost"], "plotting the course failed: lost"]);
}));

test("14. a returned expedition stays due until its matching course is set", () => withWorld((w) => {
  append(w.g.db, { kind: "prospect.sighted", payload: { id: "p", title: "P", purpose: "P" } }); append(w.g.db, { kind: "expedition.set_out", payload: { id: "E-1", prospects: ["p"], via: "command" } });
  assert.equal(courseView(w.g).debrief_due, null); append(w.g.db, { kind: "expedition.returned", payload: { id: "E-1" } }); let view = courseView(w.g);
  assert.equal(courseLine(view, { rung: "manual" }), "expedition E-1 has returned: plot a course when you like"); assert.equal(courseLine(view, { rung: "highways" }), "");
  append(w.g.db, { kind: "course.set", payload: { voyage_id: null, ...body(), edited: false } }); assert.equal(courseView(w.g).debrief_due, "E-1");
  append(w.g.db, { kind: "course.set", payload: { voyage_id: null, expedition_id: "E-1", ...body(), edited: false } }); assert.equal(courseView(w.g).debrief_due, null);
}));

test("15. course history closes at a discard and at a set", () => withWorld((w) => {
  append(w.g.db, { kind: "course.requested", payload: { round: 1, asked_by: "owner", text: "focus" } }); plotted(w, "v1");
  append(w.g.db, { kind: "course.rejected", payload: { voyage_id: "v1", kind: "check", findings: ["F"] } }); append(w.g.db, { kind: "course.set_aside", payload: { outcome: "replotted", note: "again" } });
  assert.deepEqual(courseHistory(w.g), { text: "focus", note: "again", lastCourse: body(), findings: ["F"], questions: [], askedBy: "owner" });
  append(w.g.db, { kind: "course.set", payload: { voyage_id: "v1", ...body(), edited: false } }); assert.deepEqual(courseHistory(w.g), { text: null, note: null, lastCourse: null, findings: [], questions: [], askedBy: null });
}));

test("16-18. trouble and tree decisions are galaxy-scoped", () => withWorld((w) => {
  const id = launch(w); append(w.g.db, { kind: "voyage.adrift", voyage_id: id, payload: { reason: "x" } });
  for (const kind of ["course_failed", "main_tree_changed"]) append(w.g.db, { kind: "decision.opened", payload: { kind, target_kind: "galaxy", target_id: "", reasoning: kind } });
  append(w.g.db, { kind: "decision.opened", system_id: w.systemId, payload: { kind: "course_failed", target_kind: "system", target_id: w.systemId, reasoning: "other" } });
  assert.equal(pendingGalaxyTree(w.g).reasoning, "main_tree_changed"); const events = clearCourseTrouble(w.g, "discarded", "page");
  assert.deepEqual(events.map((event) => event.kind), ["voyage.superseded", "decision.resolved"]); assert.deepEqual(setCourseAside(w.g, "discarded", "command", "  note  ")[0].payload, { outcome: "discarded", note: "note" });
  appendAll(w.g.db, () => events); assert.deepEqual(w.g.db.all("decisions.pendingByTarget", { target_id: "" }).map((row) => row.kind), ["main_tree_changed"]);
}));
