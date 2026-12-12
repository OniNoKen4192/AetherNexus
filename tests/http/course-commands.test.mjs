import { test } from "node:test";
import assert from "node:assert/strict";
import { courseActions } from "../../dist/server/commands/query.js";
import { startStreams } from "../fixtures/waterfall.mjs";
import { courseProspect, courseReply, scriptCourse } from "../fixtures/course.mjs";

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

test("3: course refusals are plain 409 responses with the specified words", async () => {
  const x = await startStreams([], { course: true });
  try {
    const emptySet = await x.api("/api/commands/course.set", { method: "POST", body: {} });
    assert.equal(emptySet.status, 409);
    assert.match(emptySet.json.error, /no course is waiting to be set/);
    const emptyShow = await x.api("/api/commands/course.show", { method: "POST", body: {} });
    assert.equal(emptyShow.status, 409);
    assert.match(emptyShow.json.error, /there is no course to show/);
    await plot(x);
    const waiting = await x.api("/api/commands/course.plot", { method: "POST", body: {} });
    assert.equal(waiting.status, 409);
    assert.match(waiting.json.error, /a course is waiting: set it, plot it again with a note, or discard it/);
  } finally { await x.close(); }
});

test("4: course.set returns its result and records page as the resolution via", async () => {
  const x = await startStreams([], { course: true });
  try {
    await plot(x);
    const decision = x.w.g.db.all("decisions.pending").find((row) => row.kind === "set_course");
    const set = await x.api("/api/commands/course.set", { method: "POST", body: { via: "page" } });
    assert.equal(set.status, 200);
    assert.deepEqual(set.json.result.sighted, ["a", "b"]);
    assert.equal(x.w.g.db.get("decisions.byId", { id: decision.id }).via, "page");
  } finally { await x.close(); }
});

test("5: course.show returns the line and edited text can be set", async () => {
  const x = await startStreams([], { course: true });
  try {
    await plot(x);
    const shown = await x.api("/api/commands/course.show", { method: "POST", body: {} });
    assert.equal(shown.status, 200);
    assert.ok(shown.json.result.text.startsWith("a course is ready for you:"));
    const edited = shown.json.result.text.replace(/=== PROSPECT a ===[\s\S]*?=== END PROSPECT ===\r?\n\r?\n/, "").replace("Builds on: a", "Builds on: none");
    const set = await x.api("/api/commands/course.set", { method: "POST", body: { text: edited } });
    assert.equal(set.status, 200);
    assert.equal(set.json.result.edited, true);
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

test("8: a stop on all traffic removes every course action", async () => {
  const x = await startStreams([], { course: true });
  try {
    const stopped = await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "galaxy", note: "hold" } });
    assert.equal(stopped.status, 200);
    assert.deepEqual((await x.api("/api/snapshot")).json.course_actions, []);
  } finally { await x.close(); }
});

test("9: courseActions excludes setting for stale and rejected courses", async () => {
  const stale = await startStreams([], { course: true });
  try {
    await stale.api("/api/commands/prospect.sight", { method: "POST", body: { id: "a", title: "A", purpose: "a" } });
    await stale.api("/api/commands/prospect.sight", { method: "POST", body: { id: "b", title: "B", purpose: "b" } });
    await plot(stale, "owner", courseReply({ expedition: { prospects: ["a", "b"], why: "go" } }));
    await stale.api("/api/commands/expedition.set_out", { method: "POST", body: { prospects: ["a", "b"] } });
    assert.deepEqual(courseActions(stale.w.g), ["plot_course", "replot_course", "discard_course"]);
  } finally { await stale.close(); }
  const rejected = await startStreams([], { course: true });
  try {
    await plot(rejected, "owner", courseReply({ prospects: [courseProspect("bad", { buildsOn: ["missing"] })] }));
    assert.deepEqual(courseActions(rejected.w.g), ["plot_course", "replot_course", "discard_course"]);
  } finally { await rejected.close(); }
});
