import { test } from "node:test";
import assert from "node:assert/strict";
import { append, appendAll } from "../../dist/db/events.js";
import { courseActions, events, snapshot, status } from "../../dist/server/commands/query.js";
import { courseView } from "../../dist/server/commands/course-state.js";
import { startStreams, worldWithStreams } from "../fixtures/waterfall.mjs";
import { courseProspect, courseReply, returnedWorld, scriptCourse } from "../fixtures/course.mjs";

const reply = courseReply({ prospects: [courseProspect("a", { buildsOn: [] }), courseProspect("b", { buildsOn: ["a"] })] });
async function waitFor(x, predicate) {
  const deadline = Date.now() + 60000;
  for (;;) {
    const snapshot = (await x.api("/api/snapshot")).json;
    if (predicate(snapshot)) return snapshot;
    if (Date.now() >= deadline) throw new Error("timed out waiting for snapshot");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
async function plot(x, text = "owner text", plotted = reply, round) {
  scriptCourse(x.w, plotted, round === undefined ? {} : { round });
  const response = await x.api("/api/commands/course.plot", { method: "POST", body: { text } });
  const snapshot = await waitFor(x, (value) => value.course.status === "ready" || value.course.status === "rejected" || value.course.status === "questions");
  return { response, snapshot };
}

test("1: course.plot launches and the snapshot carries the ready course", async () => {
  const x = await startStreams([], { course: true });
  try {
    const { response, snapshot } = await plot(x);
    assert.equal(response.status, 202);
    assert.deepEqual(response.json, { voyageId: "galaxy/course/1" });
    assert.equal(snapshot.course.status, "ready");
    assert.deepEqual(snapshot.course_actions, ["replot_course", "set_course", "discard_course"]);
    assert.equal(snapshot.course_line, "a course is ready for you: 2 new prospects (nexus course show)");
  } finally { await x.close(); }
});

test("2: course command bodies are strict", async () => {
  const x = await startStreams([], { course: true });
  try {
    const requests = [
      ["course.plot", { unknown: true }],
      ["course.plot", { text: 1 }],
      ["course.replot", {}],
      ["course.set", { text: 1 }],
      ["course.discard", { unknown: true }],
    ];
    for (const [name, body] of requests) {
      const response = await x.api(`/api/commands/${name}`, { method: "POST", body });
      assert.equal(response.status, 400, name);
    }
  } finally { await x.close(); }
});

test("3: h03: course refusals are plain 409 responses with the specified words", async () => {
  const x = await startStreams([]);
  try {
    const emptySet = await x.api("/api/commands/course.set", { method: "POST", body: {} });
    assert.equal(emptySet.status, 409);
    assert.deepEqual(emptySet.json, { error: "no course is waiting to be set" });
    const emptyShow = await x.api("/api/commands/course.show", { method: "POST", body: {} });
    assert.equal(emptyShow.status, 409);
    assert.deepEqual(emptyShow.json, { error: "there is no course to show" });
    await plot(x);
    const waiting = await x.api("/api/commands/course.plot", { method: "POST", body: {} });
    assert.equal(waiting.status, 409);
    assert.deepEqual(waiting.json, { error: "a course is waiting: set it, plot it again with a note, or discard it" });
  } finally { await x.close(); }
});

test("4: h04: course.set returns its result and records page as the resolution via", async () => {
  const x = await startStreams([]);
  try {
    await plot(x);
    const decision = x.w.g.db.all("decisions.pending").find((row) => row.kind === "set_course");
    const set = await x.api("/api/commands/course.set", { method: "POST", body: { via: "page" } });
    assert.equal(set.status, 200);
    assert.deepEqual(set.json, { result: { edited: false, sectors: [], sighted: ["a", "b"], amended: [], dropped: [], ordered: false } });
    const resolved = events(x.w.g, {}).filter((event) => event.kind === "decision.resolved").map((event) => event.payload);
    assert.deepEqual(resolved, [{ decision_id: decision.id, outcome: "set", via: "page" }]);
  } finally { await x.close(); }
});

test("5: h05: course.show returns the line and edited text can be set", async () => {
  const x = await startStreams([]);
  try {
    await plot(x);
    const courseLine = (await x.api("/api/snapshot")).json.course_line;
    assert.equal(courseLine, "a course is ready for you: 2 new prospects (nexus course show)");
    const shown = await x.api("/api/commands/course.show", { method: "POST", body: {} });
    assert.equal(shown.status, 200);
    assert.deepEqual(Object.keys(shown.json.result), ["text"]);
    assert.equal(shown.json.result.text.split("\n")[0], courseLine);
    assert.equal(shown.json.result.text.startsWith(`${courseLine}\n\nCOURSE: PLOTTED\n`), true);
    const edited = shown.json.result.text.replace(/=== PROSPECT a ===[\s\S]*?=== END PROSPECT ===\r?\n\r?\n/, "").replace("Builds on: a", "Builds on: none");
    assert.equal(edited.includes("PROSPECT a"), false);
    assert.equal(edited.includes("=== PROSPECT b ==="), true);
    const set = await x.api("/api/commands/course.set", { method: "POST", body: { text: edited } });
    assert.equal(set.status, 200);
    assert.deepEqual(set.json, { result: { edited: true, sectors: [], sighted: ["b"], amended: [], dropped: [], ordered: false } });
  } finally { await x.close(); }
});

test("6: course.replot launches round two and course.discard restores plotting", async () => {
  const x = await startStreams([], { course: true });
  try {
    await plot(x);
    scriptCourse(x.w, reply, { round: 2 });
    const replotted = await x.api("/api/commands/course.replot", { method: "POST", body: { note: "again" } });
    assert.equal(replotted.status, 202);
    assert.deepEqual(replotted.json, { voyageId: "galaxy/course/2" });
    await waitFor(x, (value) => value.course.status === "ready" && value.course.round === 2);
    const discarded = await x.api("/api/commands/course.discard", { method: "POST", body: {} });
    assert.equal(discarded.status, 200);
    assert.deepEqual(discarded.json.result, { discarded: true });
    const snapshot = (await x.api("/api/snapshot")).json;
    assert.equal(snapshot.course.status, "discarded");
    assert.deepEqual(snapshot.course_actions, ["plot_course"]);
  } finally { await x.close(); }
});

test("7: an empty snapshot exposes the course planning and role surface", async () => {
  const x = await startStreams([], { course: true });
  try {
    const snapshot = (await x.api("/api/snapshot")).json;
    assert.equal(snapshot.course.status, "none");
    assert.deepEqual(snapshot.course_actions, ["plot_course"]);
    assert.equal(snapshot.course_line, "");
    assert.equal(snapshot.planning.max_prospects, 20);
    assert.ok(Array.isArray(snapshot.roles.course));
  } finally { await x.close(); }
});

test("8: h08: a stop on all traffic leaves only the discard", async () => {
  const x = await startStreams([]);
  try {
    const stopped = await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "galaxy", note: "hold" } });
    assert.equal(stopped.status, 200);
    assert.deepEqual((await x.api("/api/snapshot")).json.course_actions, []);
    const resumed = await x.api("/api/commands/traffic.resume", { method: "POST", body: { target: "galaxy" } });
    assert.equal(resumed.status, 200);
    assert.deepEqual((await x.api("/api/snapshot")).json.course_actions, ["plot_course"]);
    await plot(x);
    assert.deepEqual((await x.api("/api/snapshot")).json.course_actions, ["replot_course", "set_course", "discard_course"]);
    const waitingStopped = await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "galaxy", note: "hold" } });
    assert.equal(waitingStopped.status, 200);
    const waiting = (await x.api("/api/snapshot")).json;
    assert.deepEqual(waiting.course_actions, ["discard_course"]);
    assert.deepEqual(courseActions(x.w.g), ["discard_course"]);
    assert.equal(waiting.course.status, "ready");
    assert.equal(waiting.course_line, "a course is ready for you: 2 new prospects (nexus course show)");
    const waitingResumed = await x.api("/api/commands/traffic.resume", { method: "POST", body: { target: "galaxy" } });
    assert.equal(waitingResumed.status, 200);
    assert.deepEqual((await x.api("/api/snapshot")).json.course_actions, ["replot_course", "set_course", "discard_course"]);
  } finally { await x.close(); }
});

test("9: h09: courseActions excludes setting for stale and rejected courses", async () => {
  const stale = await startStreams([]);
  try {
    const sightedA = await stale.api("/api/commands/prospect.sight", { method: "POST", body: { id: "a", title: "A", purpose: "a" } });
    assert.equal(sightedA.status, 200);
    const sightedB = await stale.api("/api/commands/prospect.sight", { method: "POST", body: { id: "b", title: "B", purpose: "b" } });
    assert.equal(sightedB.status, 200);
    await plot(stale, "owner", courseReply({ expedition: { prospects: ["a", "b"], why: "go" } }));
    const before = (await stale.api("/api/snapshot")).json;
    assert.equal(before.course.status, "ready");
    assert.equal(before.course.stale, null);
    assert.deepEqual(before.course_actions, ["replot_course", "set_course", "discard_course"]);
    const setOut = await stale.api("/api/commands/expedition.set_out", { method: "POST", body: { prospects: ["a", "b"] } });
    assert.equal(setOut.status, 200);
    assert.equal(courseView(stale.w.g).status, "ready");
    assert.equal(courseView(stale.w.g).stale, "expedition E-1 has set out since this course was plotted");
    assert.deepEqual(courseActions(stale.w.g), ["plot_course", "replot_course", "discard_course"]);
    assert.equal((await stale.api("/api/snapshot")).json.course_line, "a course is waiting but expedition E-1 has set out since this course was plotted: plot it again or discard it");
    const set = await stale.api("/api/commands/course.set", { method: "POST", body: {} });
    assert.equal(set.status, 409);
    assert.deepEqual(set.json, { error: "the course cannot be set: expedition E-1 has set out since this course was plotted — plot it again" });
  } finally { await stale.close(); }
  const rejected = await startStreams([]);
  try {
    await plot(rejected, "owner", courseReply({ prospects: [courseProspect("bad", { buildsOn: ["missing"] })] }));
    assert.equal(courseView(rejected.w.g).status, "rejected");
    assert.deepEqual(courseView(rejected.w.g).findings, ["prospect bad: unknown prospect 'missing'"]);
    assert.deepEqual(courseActions(rejected.w.g), ["plot_course", "replot_course", "discard_course"]);
    assert.equal((await rejected.api("/api/snapshot")).json.course_line, "course rejected: prospect bad: unknown prospect 'missing'");
  } finally { await rejected.close(); }
});

test("h10: via is passed through by every course command", async () => {
  const x = await startStreams([]);
  try {
    scriptCourse(x.w, courseReply({ status: "QUESTIONS", overview: null, questions: "Which market?" }), { round: 1 });
    scriptCourse(x.w, reply, { round: 2 });
    scriptCourse(x.w, reply, { round: 3 });
    const first = await x.api("/api/commands/course.plot", { method: "POST", body: { text: "t" } });
    assert.equal(first.status, 202);
    assert.deepEqual(first.json, { voyageId: "galaxy/course/1" });
    const questioned = await waitFor(x, (value) => value.course.status === "questions");
    assert.deepEqual(questioned.course_actions, ["plot_course", "replot_course", "discard_course"]);
    assert.equal(questioned.course_line, "the orchestrator has questions: Which market?");
    const second = await x.api("/api/commands/course.plot", { method: "POST", body: { via: "page" } });
    assert.equal(second.status, 202);
    assert.deepEqual(second.json, { voyageId: "galaxy/course/2" });
    await waitFor(x, (value) => value.course.status === "ready" && value.course.round === 2);
    const third = await x.api("/api/commands/course.replot", { method: "POST", body: { note: "again", via: "conversation" } });
    assert.equal(third.status, 202);
    assert.deepEqual(third.json, { voyageId: "galaxy/course/3" });
    await waitFor(x, (value) => value.course.status === "ready" && value.course.round === 3);
    const shown = await x.api("/api/commands/course.show", { method: "POST", body: { via: "page" } });
    assert.equal(shown.status, 200);
    const invalid = await x.api("/api/commands/course.show", { method: "POST", body: { via: "nope" } });
    assert.equal(invalid.status, 400);
    const discarded = await x.api("/api/commands/course.discard", { method: "POST", body: { via: "page" } });
    assert.equal(discarded.status, 200);
    assert.deepEqual(discarded.json, { result: { discarded: true } });
    const log = events(x.w.g, {});
    assert.deepEqual(log.filter((event) => event.kind === "decision.resolved").map((event) => event.payload), [{ decision_id: 1, outcome: "replotted", via: "page" }, { decision_id: 2, outcome: "replotted", via: "conversation" }, { decision_id: 3, outcome: "discarded", via: "page" }]);
    assert.deepEqual(log.filter((event) => event.kind === "course.set_aside").map((event) => event.payload), [{ outcome: "replotted", note: "again" }, { outcome: "discarded" }]);
  } finally { await x.close(); }
});

test("h11: an unrecorded reply is returned with 200 when nothing flies", async () => {
  const x = await startStreams([]);
  try {
    appendAll(x.w.g.db, () => [{ kind: "course.requested", payload: { round: 1, asked_by: "owner" } }, { kind: "voyage.launched", voyage_id: "galaxy/course/1", provider: "fake", payload: { role: "course", round: 1, provider: "fake", worktree: x.w.dir, owner_pid: 99999999 } }]);
    append(x.w.g.db, { kind: "voyage.returned", voyage_id: "galaxy/course/1", payload: { role: "course", report: { raw: reply } } });
    const plotted = await x.api("/api/commands/course.plot", { method: "POST", body: {} });
    assert.equal(plotted.status, 200);
    assert.deepEqual(plotted.json, { result: { outcome: "plotted", voyageId: "galaxy/course/1", decisionId: 1, counts: { sighted: 2, changed: 0, dropped: 0, expedition: 0 }, notes: [] } });
    assert.equal(x.w.g.db.all("voyages.courseAll").length, 1);
    assert.equal((await x.api("/api/snapshot")).json.course.status, "ready");
  } finally { await x.close(); }
});

test("h12: the snapshot reports waiting course fuel without changing status", async () => {
  const highways = await returnedWorld((config) => { config.automation.level = "highways"; });
  try {
    const before = snapshot(highways.g, { ownPid: process.pid, failures: [] });
    assert.equal(before.course.debrief_due, "E-1");
    assert.deepEqual(before.course_actions, ["plot_course"]);
    assert.equal(before.course_line, "");
    append(highways.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: new Date(Date.now() + 3600000).toISOString(), voyage_id: "prior" } });
    const beforeRead = highways.g.db.get("events.maxId").id;
    assert.equal(snapshot(highways.g, { ownPid: process.pid, failures: [] }).course_line, "waiting on fake fuel");
    assert.equal(status(highways.g).course_line, "");
    assert.equal(highways.g.db.get("events.maxId").id, beforeRead);
  } finally { highways.cleanup(); }
  const roundabout = await returnedWorld((config) => { config.automation.level = "roundabout"; });
  try {
    append(roundabout.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: new Date(Date.now() + 3600000).toISOString(), voyage_id: "prior" } });
    assert.equal(snapshot(roundabout.g, { ownPid: process.pid, failures: [] }).course_line, "expedition E-1 has returned: plot a course when you like");
    assert.equal(status(roundabout.g).course_line, "expedition E-1 has returned: plot a course when you like");
  } finally { roundabout.cleanup(); }
  const empty = await worldWithStreams([], (config) => { config.automation.level = "highways"; });
  try {
    append(empty.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: new Date(Date.now() + 3600000).toISOString(), voyage_id: "prior" } });
    assert.equal(snapshot(empty.g, { ownPid: process.pid, failures: [] }).course_line, "");
  } finally { empty.cleanup(); }
});

test("h13: a stop on one system leaves the course actions unchanged", async () => {
  const x = await startStreams([]);
  try {
    const before = (await x.api("/api/snapshot")).json.course_actions;
    const stopped = await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "system", id: x.w.systemId } });
    assert.equal(stopped.status, 200);
    assert.deepEqual((await x.api("/api/snapshot")).json.course_actions, before);
  } finally { await x.close(); }
});

test("h14: an open galaxy decision suppresses the waiting course fuel line", async () => {
  const highways = await returnedWorld((config) => { config.automation.level = "highways"; });
  try {
    append(highways.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: new Date(Date.now() + 3600000).toISOString(), voyage_id: "prior" } });
    append(highways.g.db, { kind: "decision.opened", payload: { kind: "course_rejected", target_kind: "galaxy", target_id: "", reasoning: "the course needs attention" } });
    const decision = highways.g.db.all("decisions.pendingByTarget", { target_id: "" }).find((row) => row.kind === "course_rejected");
    assert.equal(snapshot(highways.g, { ownPid: process.pid, failures: [] }).course_line.startsWith("waiting on"), false);
    append(highways.g.db, { kind: "decision.resolved", payload: { decision_id: decision.id, outcome: "replotted" } });
    assert.equal(snapshot(highways.g, { ownPid: process.pid, failures: [] }).course_line, "waiting on fake fuel");
  } finally { highways.cleanup(); }
});
