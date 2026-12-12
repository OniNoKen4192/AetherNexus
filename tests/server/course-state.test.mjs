import assert from "node:assert/strict";
import test from "node:test";
import { append, appendAll } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { clearCourseTrouble, courseHistory, courseLine, courseView, pendingGalaxyTree, setCourseAside } from "../../dist/server/commands/course-state.js";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const body = (patch = {}) => ({ debrief: "", overview: "overview", sectors: [], prospects: [], drops: [], order: [], expedition: null, ...patch });
const ZERO = { sighted: 0, changed: 0, dropped: 0, expedition: 0 };
function launch(w, round = 1, owner_pid = process.pid) { const voyage_id = `galaxy/course/${round}`; append(w.g.db, { kind: "voyage.launched", voyage_id, provider: "fake", payload: { role: "course", round, provider: "fake", worktree: "wt", owner_pid } }); return voyage_id; }
function returned(w, voyage_id) { append(w.g.db, { kind: "voyage.returned", voyage_id, payload: { role: "course", report: { raw: "COURSE: PLOTTED" } } }); }
function plotted(w, voyage_id, course = body(), extra = {}) { append(w.g.db, { kind: "course.plotted", payload: { voyage_id, round: 1, ...course, notes: [], ...extra } }); }
function sighted(w, id) { append(w.g.db, { kind: "prospect.sighted", payload: { id, title: `Title ${id}`, purpose: "purpose" } }); }
function setOut(w, id, prospects) { append(w.g.db, { kind: "expedition.set_out", payload: { id, prospects, via: "command" } }); }
function back(w, id) { append(w.g.db, { kind: "expedition.returned", payload: { id } }); }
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

test("c05: an empty galaxy has the complete empty view and no line", () => withWorld((w) => {
  const view = courseView(w.g);
  assert.deepEqual(view, { status: "none", voyage_id: null, round: 0, provider: null, course: null, facts: null, notes: [], findings: [], unrecorded: false, ended: null, stale: null, dead: false, debrief_due: null, counts: ZERO });
  assert.equal(courseLine(view, { rung: "manual" }), "");
  assert.equal(courseLine(view, { rung: "highways" }), "");
}));

test("c07: ready course lines describe every counts combination", () => withWorld((w) => {
  const base = { ...courseView(w.g), status: "ready", course: body(), stale: null };
  const line = (sighted, changed, expedition, dropped = 0) => courseLine({ ...base, counts: { sighted, changed, dropped, expedition } }, { rung: "manual" });
  assert.equal(line(1, 0, 0), "a course is ready for you: 1 new prospect (nexus course show)");
  assert.equal(line(2, 0, 0), "a course is ready for you: 2 new prospects (nexus course show)");
  assert.equal(line(0, 1, 0), "a course is ready for you: 1 changed (nexus course show)");
  assert.equal(line(0, 0, 3), "a course is ready for you: an expedition of 3 (nexus course show)");
  assert.equal(line(2, 3, 0), "a course is ready for you: 2 new prospects, 3 changed (nexus course show)");
  assert.equal(line(1, 0, 2), "a course is ready for you: 1 new prospect, an expedition of 2 (nexus course show)");
  assert.equal(line(0, 2, 1), "a course is ready for you: 2 changed, an expedition of 1 (nexus course show)");
  assert.equal(line(2, 2, 2), "a course is ready for you: 2 new prospects, 2 changed, an expedition of 2 (nexus course show)");
  assert.equal(line(0, 0, 0), "a course is ready for you (nexus course show)");
  assert.equal(line(0, 0, 0, 4), "a course is ready for you (nexus course show)");
}));

test("c08: a ready course becomes stale for expedition changes after plotting", () => withWorld((w) => {
  for (const id of ["a", "b", "c", "d"]) sighted(w, id);
  setOut(w, "E-1", ["a"]); back(w, "E-1");
  const first = launch(w); returned(w, first); plotted(w, first, body());
  assert.equal(courseView(w.g).stale, null);
  setOut(w, "E-2", ["b"]); let view = courseView(w.g);
  assert.equal(view.stale, null); assert.equal(courseLine(view, { rung: "manual" }), "a course is ready for you (nexus course show)");
  back(w, "E-2"); view = courseView(w.g);
  assert.equal(view.stale, "expedition E-2 has returned since this course was plotted");
  assert.equal(courseLine(view, { rung: "manual" }), "a course is waiting but expedition E-2 has returned since this course was plotted: plot it again or discard it");
  const second = launch(w, 2); returned(w, second); plotted(w, second, body({ expedition: { prospects: ["c"], why: "go" } }));
  assert.equal(courseView(w.g).stale, null);
  setOut(w, "E-3", ["c"]); view = courseView(w.g);
  assert.equal(view.stale, "expedition E-3 has set out since this course was plotted");
  assert.equal(courseLine(view, { rung: "manual" }), "a course is waiting but expedition E-3 has set out since this course was plotted: plot it again or discard it");
  back(w, "E-3"); setOut(w, "E-4", ["d"]);
  assert.equal(courseView(w.g).stale, "expedition E-3 has returned since this course was plotted");
}));

test("c09: question rejections retain findings and provider", () => withWorld((w) => {
  const id = launch(w); returned(w, id);
  append(w.g.db, { kind: "course.rejected", payload: { voyage_id: id, kind: "questions", findings: ["why?", "how?"] } });
  const view = courseView(w.g);
  assert.equal(view.status, "questions"); assert.deepEqual(view.findings, ["why?", "how?"]); assert.equal(view.provider, "fake");
  assert.equal(courseLine(view, { rung: "manual" }), "the orchestrator has questions: why?");
}));

test("c10: a set course uses its own body and facts and later reports debrief due", () => withWorld((w) => {
  sighted(w, "a"); const id = launch(w); returned(w, id);
  plotted(w, id, body({ prospects: [{ id: "a", title: "Old", purpose: "old" }] }), { notes: ["plotted note"] });
  const setBody = body({ overview: "set overview", prospects: [{ id: "a", title: "New", purpose: "new" }] });
  const facts = { expedition_id: "E-0", set_out: "a", returned: "b", prospects: [], splits: [], tokens: [] };
  append(w.g.db, { kind: "course.set", payload: { voyage_id: id, ...setBody, edited: true, facts } });
  let view = courseView(w.g);
  assert.equal(view.status, "set"); assert.deepEqual(view.course, { ...setBody, prospects: [{ ...setBody.prospects[0], sector: undefined, buildsOn: undefined }] });
  assert.deepEqual(view.facts, facts); assert.deepEqual(view.notes, []); assert.equal(view.stale, null); assert.equal(courseLine(view, { rung: "manual" }), "");
  setOut(w, "E-1", ["a"]); back(w, "E-1"); view = courseView(w.g);
  assert.equal(view.status, "set"); assert.equal(view.debrief_due, "E-1");
  assert.equal(courseLine(view, { rung: "manual" }), "expedition E-1 has returned: plot a course when you like");
  assert.equal(courseLine(view, { rung: "highways" }), "");
}));

test("c11: discard, relaunch, and out of fuel states are projected", () => withWorld((w) => {
  const first = launch(w); returned(w, first); plotted(w, first);
  append(w.g.db, { kind: "course.set_aside", payload: { outcome: "discarded" } }); let view = courseView(w.g);
  assert.equal(view.status, "discarded"); assert.equal(view.course, null); assert.equal(courseLine(view, { rung: "manual" }), "");
  const second = launch(w, 2); view = courseView(w.g);
  assert.equal(view.status, "plotting"); assert.equal(view.voyage_id, second); assert.equal(view.round, 2);
  append(w.g.db, { kind: "voyage.out_of_fuel", voyage_id: second, payload: {} }); view = courseView(w.g);
  assert.equal(view.status, "none"); assert.equal(view.ended, "out_of_fuel");
}));

test("c12: recall preserves the prior ready course until replotted aside", () => withWorld((w) => {
  const first = launch(w); returned(w, first); const firstBody = body({ overview: "first" }); plotted(w, first, firstBody);
  const second = launch(w, 2); append(w.g.db, { kind: "voyage.recalled", voyage_id: second, payload: {} }); let view = courseView(w.g);
  assert.equal(view.status, "ready"); assert.equal(view.ended, "recalled"); assert.deepEqual(view.course, firstBody); assert.equal(view.voyage_id, second); assert.equal(view.round, 2);
  append(w.g.db, { kind: "course.set_aside", payload: { outcome: "replotted" } }); view = courseView(w.g);
  assert.equal(view.status, "none"); assert.equal(view.ended, null);
}));

test("c13: only a record for the newest returned voyage clears unrecorded", () => withWorld((w) => {
  const first = launch(w); returned(w, first); assert.equal(courseView(w.g).unrecorded, true);
  append(w.g.db, { kind: "course.rejected", payload: { voyage_id: first, kind: "check", findings: ["bad"] } }); assert.equal(courseView(w.g).unrecorded, false);
  const second = launch(w, 2); returned(w, second); assert.equal(courseView(w.g).unrecorded, true);
  append(w.g.db, { kind: "course.set_aside", payload: { outcome: "replotted" } }); assert.equal(courseView(w.g).unrecorded, false);
  const third = launch(w, 3); returned(w, third); assert.equal(courseView(w.g).unrecorded, true);
  plotted(w, third); assert.equal(courseView(w.g).unrecorded, false);
}));

test("c15: course history accumulates and closes at discard or set", () => withWorld((w) => {
  const empty = { text: null, note: null, lastCourse: null, findings: [], questions: [], askedBy: null };
  assert.deepEqual(courseHistory(w.g), empty);
  append(w.g.db, { kind: "course.requested", payload: { round: 1, asked_by: "owner", text: "focus" } });
  append(w.g.db, { kind: "course.rejected", payload: { voyage_id: "v1", kind: "check", findings: ["F"] } });
  append(w.g.db, { kind: "course.rejected", payload: { voyage_id: "v1", kind: "questions", findings: ["Q"] } });
  assert.deepEqual(courseHistory(w.g), { text: "focus", note: null, lastCourse: null, findings: ["F"], questions: ["Q"], askedBy: "owner" });
  const firstBody = body({ overview: "first" }); plotted(w, "v1", firstBody);
  assert.deepEqual(courseHistory(w.g), { text: "focus", note: null, lastCourse: firstBody, findings: [], questions: [], askedBy: "owner" });
  append(w.g.db, { kind: "course.set_aside", payload: { outcome: "replotted", note: "again" } });
  append(w.g.db, { kind: "course.requested", payload: { round: 2, asked_by: "return" } });
  append(w.g.db, { kind: "course.rejected", payload: { voyage_id: "v2", kind: "questions", findings: ["Q2"] } });
  assert.deepEqual(courseHistory(w.g), { text: "focus", note: "again", lastCourse: firstBody, findings: [], questions: ["Q2"], askedBy: "return" });
  append(w.g.db, { kind: "course.set_aside", payload: { outcome: "discarded" } }); assert.deepEqual(courseHistory(w.g), empty);
  append(w.g.db, { kind: "course.requested", payload: { round: 3, asked_by: "owner", text: "second" } }); plotted(w, "v3");
  append(w.g.db, { kind: "course.set", payload: { voyage_id: "v3", ...body(), edited: false } }); assert.deepEqual(courseHistory(w.g), empty);
}));

test("c17: setting a course aside emits exact trimmed events", () => withWorld((w) => {
  assert.deepEqual(setCourseAside(w.g, "discarded", "command"), []);
  assert.deepEqual(setCourseAside(w.g, "replotted", "command"), [{ kind: "course.set_aside", payload: { outcome: "replotted" } }]);
  assert.deepEqual(setCourseAside(w.g, "replotted", "command", "   "), [{ kind: "course.set_aside", payload: { outcome: "replotted" } }]);
  assert.deepEqual(setCourseAside(w.g, "replotted", "command", " again "), [{ kind: "course.set_aside", payload: { outcome: "replotted", note: "again" } }]);
  const id = launch(w); returned(w, id); plotted(w, id);
  append(w.g.db, { kind: "decision.opened", payload: { kind: "set_course", target_kind: "galaxy", target_id: "" } });
  const decision = w.g.db.all("decisions.pendingByTarget", { target_id: "" }).find((row) => row.kind === "set_course");
  const events = setCourseAside(w.g, "discarded", "conversation", "  no  ");
  assert.deepEqual(events, [
    { kind: "course.set_aside", payload: { outcome: "discarded", note: "no" } },
    { kind: "decision.resolved", payload: { decision_id: decision.id, outcome: "discarded", via: "conversation" } },
  ]);
  appendAll(w.g.db, () => events); assert.deepEqual(setCourseAside(w.g, "discarded", "command"), []);
}));

test("c18: pending galaxy tree ignores other targets and decision kinds", () => withWorld((w) => {
  assert.equal(pendingGalaxyTree(w.g), undefined);
  append(w.g.db, { kind: "decision.opened", system_id: w.systemId, payload: { kind: "main_tree_changed", target_kind: "system", target_id: w.systemId } });
  assert.equal(pendingGalaxyTree(w.g), undefined);
  append(w.g.db, { kind: "decision.opened", payload: { kind: "set_course", target_kind: "galaxy", target_id: "" } });
  assert.equal(pendingGalaxyTree(w.g), undefined);
  append(w.g.db, { kind: "decision.opened", payload: { kind: "main_tree_changed", target_kind: "galaxy", target_id: "" } });
  const row = w.g.db.all("decisions.pendingByTarget", { target_id: "" }).find((candidate) => candidate.kind === "main_tree_changed");
  assert.deepEqual(pendingGalaxyTree(w.g), { id: row.id, reasoning: "" });
}));

test("a01: empty findings use fallback course status lines", () => withWorld((w) => {
  const base = { ...courseView(w.g), findings: [] };
  assert.equal(courseLine({ ...base, status: "rejected" }, { rung: "manual" }), "course rejected");
  assert.equal(courseLine({ ...base, status: "questions" }, { rung: "manual" }), "the orchestrator has questions");
  assert.equal(courseLine({ ...base, status: "failed" }, { rung: "manual" }), "plotting the course failed: unknown");
}));

test("a failed plotting's line shows the reason in words, never a stored identifier", () => {
  const base = { status: "failed", stale: null, dead: false, provider: null, debrief_due: null, counts: { sighted: 0, changed: 0, expedition: 0 } };
  for (const [stored, shown] of [["rate_limited", "out of fuel twice in a row"], ["backend_failure", "backend failure"], ["timeout", "timeout"], ["backend_failure: the tools stalled", "backend failure: the tools stalled"], ["lost in_transit", "lost in_transit"]]) {
    assert.equal(courseLine({ ...base, findings: [stored] }, { rung: "manual" }), `plotting the course failed: ${shown}`);
  }
});

test("an expedition that returns while the course is being plotted makes that course stale", () => withWorld((w) => {
  sighted(w, "p1"); setOut(w, "E-1", ["p1"]);
  append(w.g.db, { kind: "course.requested", payload: { round: 1, asked_by: "owner" } });
  const voyage = launch(w); back(w, "E-1"); returned(w, voyage); plotted(w, voyage);
  assert.equal(courseView(w.g).stale, "expedition E-1 has returned since this course was plotted");
}));

test("an expedition that returned before the course was asked for does not make it stale", () => withWorld((w) => {
  sighted(w, "p1"); setOut(w, "E-1", ["p1"]); back(w, "E-1");
  append(w.g.db, { kind: "course.requested", payload: { round: 1, asked_by: "return", expedition_id: "E-1" } });
  const voyage = launch(w); returned(w, voyage); plotted(w, voyage);
  assert.equal(courseView(w.g).stale, null);
}));
