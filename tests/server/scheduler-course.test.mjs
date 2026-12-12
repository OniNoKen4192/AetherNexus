import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { returnedWorld, courseProspect, courseReply, scriptCourse } from "../fixtures/course.mjs";
import { sentWorld } from "../fixtures/frontier.mjs";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { append, appendAll, rowToEvent } from "../../dist/db/events.js";
import { planWithHolds } from "../../dist/server/scheduler/plan.js";
import { createScheduler } from "../../dist/server/scheduler/loop.js";
import { createVoyageRunner } from "../../dist/server/http/runner.js";
import { setAutomationLevel } from "../../dist/server/commands/config.js";
import { courseHistory, courseView } from "../../dist/server/commands/course-state.js";
import { discardCourse, plotCourse, setCourse } from "../../dist/server/commands/course.js";
import { openProspect, putBackProspect } from "../../dist/server/commands/expedition.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";

const roles = (config) => {
  config.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["fake"], shakedown: ["fake"], course: ["fake"] };
};
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const planned = (w, rung) => planWithHolds(w.g, { ownPid: process.pid, rung });
const courseActions = (w, rung) => planned(w, rung).actions.filter((action) => action.action.endsWith("_course"));
const reply = (id = "p3") => courseReply({ debrief: "account", prospects: [courseProspect(id, { buildsOn: [] })] });
async function until(fn) {
  for (let n = 0; n < 2000; n++) {
    if (fn()) return;
    await wait(10);
  }
  throw new Error("timed out");
}
async function startScheduler(w, reports = [], runnerOverride) {
  const runner = runnerOverride ?? createVoyageRunner({ onFailure() {} });
  const original = runner.report.bind(runner);
  runner.report = (notice) => {
    reports.push(notice);
    original(notice);
  };
  const scheduler = createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 });
  scheduler.wake();
  await scheduler.settled();
  return { runner, scheduler };
}
async function close(run) {
  await run.scheduler.stop();
  await run.runner.abortAll();
}
async function pass(run) {
  run.scheduler.wake();
  await run.scheduler.settled();
}
function launchCourse(w, { round = 1, owner = 99999999 } = {}) {
  const id = `galaxy/course/${round}`;
  appendAll(w.g.db, () => [
    { kind: "course.requested", payload: { round, asked_by: "owner" } },
    { kind: "voyage.launched", voyage_id: id, provider: "fake", payload: { role: "course", round, provider: "fake", worktree: w.dir, owner_pid: owner } },
  ]);
  return id;
}
function returnCourse(w, id, raw = courseReply({ prospects: [courseProspect("next", { buildsOn: [] })] })) {
  append(w.g.db, { kind: "voyage.returned", voyage_id: id, payload: { role: "course", report: { raw } } });
}
function land(w, systemId, expeditionId = "E-1") {
  append(w.g.db, { kind: "prospect.opened", system_id: systemId, payload: { id: "p1", expedition_id: expeditionId, via: "command" } });
  append(w.g.db, { kind: "system.landed", system_id: systemId,
    payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } });
}

test("1: the plan plots only at highways after a return", async () => {
  const w = await returnedWorld(roles);
  try {
    assert.deepEqual(courseActions(w, "highways"), [{ action: "plot_course", taskId: "", first: false, askedBy: "return" }]);
    for (const rung of ["manual", "verdicts", "roundabout"]) {
      assert.deepEqual(courseActions(w, rung), []);
      assert.equal(planned(w, rung).holds.some((hold) => hold.role === "course"), false);
    }
  } finally {
    w.cleanup();
  }
});

test("2: the loop plots one returned course and then waits", async () => {
  const w = await returnedWorld(roles);
  let run;
  try {
    scriptCourse(w, reply());
    run = await startScheduler(w);
    setAutomationLevel(w.g, { level: "highways" });
    await pass(run);
    await until(() => courseView(w.g).status === "ready");
    await pass(run);
    const log = events(w);
    assert.equal(log.filter((event) => event.kind === "voyage.launched" && event.payload.role === "course").length, 1);
    assert.equal(log.filter((event) => event.kind === "course.requested" && event.payload.asked_by === "return" && event.payload.expedition_id === "E-1").length, 1);
    assert.equal(log.filter((event) => event.kind === "course.plotted" && event.payload.expedition_id === "E-1" && event.payload.debrief === "account").length, 1);
    assert.deepEqual(log.filter((event) => event.kind === "scheduler.acted" && event.payload.action === "plot_course").map((event) => event.payload),
      [{ action: "plot_course", rung: "highways" }]);
    assert.equal(log.some((event) => event.kind === "scheduler.acted" && event.payload.action === "plot_course" && event.system_id !== null), false);
    assert.equal(courseView(w.g).status, "ready");
    assert.deepEqual(courseActions(w, "highways"), []);
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});

test("3: a discarded returned course is not plotted again", async () => {
  const w = await returnedWorld(roles);
  let run;
  try {
    scriptCourse(w, reply());
    run = await startScheduler(w);
    setAutomationLevel(w.g, { level: "highways" });
    await pass(run);
    await until(() => courseView(w.g).status === "ready");
    discardCourse(w.g, {});
    const launches = events(w).filter((event) => event.kind === "voyage.launched" && event.payload.role === "course").length;
    assert.deepEqual(courseActions(w, "highways"), []);
    for (let n = 0; n < 4; n++) {
      await pass(run);
    }
    assert.equal(events(w).filter((event) => event.kind === "voyage.launched" && event.payload.role === "course").length, launches);
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});

test("4: a waiting course made stale by a return is plotted once more", async () => {
  const w = await sentWorld(["p1", "p2"], roles);
  let run;
  try {
    scriptCourse(w, courseReply({ prospects: [courseProspect("old", { buildsOn: [] })] }), { round: 1 });
    await plotCourse(w.g, {});
    land(w, w.systemId);
    putBackProspect(w.g, { id: "p2", note: "not now" });
    assert.notEqual(courseView(w.g).stale, null);
    assert.deepEqual(courseActions(w, "highways"), [{ action: "plot_course", taskId: "", first: false, askedBy: "return" }]);
    scriptCourse(w, reply("new"), { round: 2 });
    run = await startScheduler(w);
    setAutomationLevel(w.g, { level: "highways" });
    await pass(run);
    await until(() => courseView(w.g).status === "ready" && courseView(w.g).round === 2);
    assert.equal(courseView(w.g).stale, null);
    assert.deepEqual(courseActions(w, "highways"), []);
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});

test("5: one check rejection is retried and a second opens the decision", async () => {
  const w = await returnedWorld(roles);
  let run;
  try {
    const bad = courseReply({ debrief: "account", prospects: [courseProspect("p9", { buildsOn: ["zz"] })] });
    scriptCourse(w, bad, { round: 1 });
    scriptCourse(w, bad, { round: 2 });
    run = await startScheduler(w);
    setAutomationLevel(w.g, { level: "highways" });
    await pass(run);
    await until(() => courseView(w.g).round === 2 && courseView(w.g).status === "rejected");
    for (let n = 0; n < 3; n++) {
      await pass(run);
    }
    assert.equal(events(w).filter((event) => event.kind === "voyage.launched" && event.payload.role === "course").length, 2);
    assert.equal(w.g.db.all("decisions.pendingByTarget", { target_id: "" }).some((decision) => decision.kind === "course_rejected" && decision.target_kind === "galaxy"), true);
    assert.deepEqual(courseActions(w, "highways"), []);
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});

test("6: a retry preserves an owner's request and text", async () => {
  const w = await worldWithStreams([], roles);
  let run;
  try {
    const bad = courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] });
    scriptCourse(w, bad, { round: 1 });
    await plotCourse(w.g, { text: "the text" });
    assert.deepEqual(courseActions(w, "highways"), [{ action: "plot_course", taskId: "", first: false, askedBy: "owner" }]);
    scriptCourse(w, courseReply({ prospects: [courseProspect("p9", { buildsOn: [] })] }), { round: 2 });
    run = await startScheduler(w);
    setAutomationLevel(w.g, { level: "highways" });
    await pass(run);
    await until(() => courseView(w.g).round === 2);
    assert.equal(events(w).filter((event) => event.kind === "course.requested").at(-1).payload.asked_by, "owner");
    assert.equal(courseHistory(w.g).text, "the text");
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});

test("7: a wall hold is recorded once and plotting resumes after its reset", async () => {
  const w = await returnedWorld(roles);
  let run;
  try {
    scriptCourse(w, "", { round: 1, extra: { steps: [{ error: { classification: "rate_limited", message: "wall", resets_in_ms: 200 } }] } });
    run = await startScheduler(w);
    setAutomationLevel(w.g, { level: "highways" });
    await pass(run);
    await until(() => courseView(w.g).ended === "out_of_fuel");
    const hold = planned(w, "highways").holds.filter((item) => item.role === "course");
    assert.deepEqual(courseActions(w, "highways"), []);
    assert.equal(hold.length, 1);
    assert.deepEqual(hold[0], { taskId: "", role: "course", provider: "fake", reason: "dry", until: hold[0].until });
    await pass(run);
    await pass(run);
    const held = events(w).filter((event) => event.kind === "limiter.held" && event.payload.role === "course");
    assert.equal(held.length, 1);
    assert.equal(held[0].system_id, null);
    w.g.now = () => new Date(hold[0].until).getTime() + 1;
    scriptCourse(w, reply(), { round: 2 });
    assert.deepEqual(courseActions(w, "highways"), [{ action: "plot_course", taskId: "", first: false, askedBy: "return" }]);
    await pass(run);
    await until(() => courseView(w.g).round === 2);
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});

test("8: a second wall hit opens rate_limited and stops course work", async () => {
  const w = await returnedWorld(roles);
  let run;
  try {
    const wall = { steps: [{ error: { classification: "rate_limited", message: "wall", resets_in_ms: 200 } }] };
    scriptCourse(w, "", { round: 1, extra: wall });
    scriptCourse(w, "", { round: 2, extra: wall });
    run = await startScheduler(w);
    setAutomationLevel(w.g, { level: "highways" });
    await pass(run);
    await until(() => courseView(w.g).round === 1 && courseView(w.g).ended === "out_of_fuel");
    const untilValue = planned(w, "highways").holds.find((hold) => hold.role === "course").until;
    w.g.now = () => new Date(untilValue).getTime() + 1;
    await pass(run);
    await until(() => w.g.db.all("decisions.pendingByTarget", { target_id: "" }).some((decision) => decision.kind === "rate_limited"));
    assert.equal(courseView(w.g).round, 2);
    assert.equal(w.g.db.all("decisions.pendingByTarget", { target_id: "" }).some((decision) => decision.kind === "rate_limited" && decision.target_kind === "galaxy"), true);
    assert.deepEqual(courseActions(w, "highways"), []);
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});

test("9: an unrecorded course is finished from verdicts up including under a stop", async () => {
  const w = await worldWithStreams([], roles);
  let run;
  try {
    const id = launchCourse(w);
    returnCourse(w, id);
    stopTraffic(w.g, { target: "galaxy" });
    assert.deepEqual(courseActions(w, "manual"), []);
    for (const rung of ["verdicts", "roundabout", "highways"]) {
      assert.deepEqual(courseActions(w, rung), [{ action: "finish_course", taskId: "", first: false }]);
    }
    const launches = events(w).filter((event) => event.kind === "voyage.launched").length;
    run = await startScheduler(w);
    setAutomationLevel(w.g, { level: "verdicts" });
    await pass(run);
    assert.equal(events(w).some((event) => event.kind === "course.plotted"), true);
    assert.equal(events(w).filter((event) => event.kind === "voyage.launched").length, launches);
    assert.deepEqual(events(w).filter((event) => event.kind === "scheduler.acted" && event.payload.action === "finish_course").map((event) => event.payload),
      [{ action: "finish_course", rung: "verdicts" }]);
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});

test("10: a dead plotting fails normally and is recalled under a stop", async () => {
  const failed = await worldWithStreams([], roles);
  let failedRun;
  try {
    const id = launchCourse(failed);
    assert.deepEqual(courseActions(failed, "manual"), []);
    for (const rung of ["verdicts", "roundabout", "highways"]) {
      assert.deepEqual(courseActions(failed, rung), [{ action: "fail_stale_course", taskId: "", first: false }]);
    }
    failedRun = await startScheduler(failed);
    setAutomationLevel(failed.g, { level: "verdicts" });
    await pass(failedRun);
    assert.equal(failed.g.db.get("voyages.byId", { id }).status, "adrift");
    assert.equal(failed.g.db.all("decisions.pendingByTarget", { target_id: "" }).some((decision) => decision.kind === "course_failed"), true);
  } finally {
    if (failedRun) await close(failedRun);
    failed.cleanup();
  }
  const recalled = await worldWithStreams([], roles);
  let recalledRun;
  try {
    const id = launchCourse(recalled);
    stopTraffic(recalled.g, { target: "galaxy" });
    assert.deepEqual(courseActions(recalled, "verdicts"), [{ action: "recall_stale_course", taskId: "", first: false }]);
    recalledRun = await startScheduler(recalled);
    setAutomationLevel(recalled.g, { level: "verdicts" });
    await pass(recalledRun);
    assert.equal(recalled.g.db.get("voyages.byId", { id }).status, "recalled");
    assert.deepEqual(recalled.g.db.all("decisions.pendingByTarget", { target_id: "" }), []);
  } finally {
    if (recalledRun) await close(recalledRun);
    recalled.cleanup();
  }
});

test("11: course work follows returns and precedes prospect opening", async () => {
  const finish = await sentWorld(["p1", "p2"], roles);
  try {
    const first = openProspect(finish.g, { id: "p1" });
    append(finish.g.db, { kind: "system.landed", system_id: first.systemId,
      payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } });
    const second = openProspect(finish.g, { id: "p2" });
    append(finish.g.db, { kind: "system.landed", system_id: second.systemId,
      payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } });
    const id = launchCourse(finish);
    returnCourse(finish, id);
    const actions = planned(finish, "highways").actions;
    const returned = actions.findIndex((action) => action.action === "return_expedition");
    const course = actions.findIndex((action) => action.action === "finish_course");
    assert.ok(returned >= 0 && course > returned);
  } finally {
    finish.cleanup();
  }
  const opening = await sentWorld(["a"], roles);
  try {
    const id = launchCourse(opening);
    returnCourse(opening, id);
    const actions = planned(opening, "highways").actions;
    const course = actions.findIndex((action) => action.action === "finish_course");
    const prospect = actions.findIndex((action) => action.action === "open_prospect");
    assert.ok(course >= 0 && prospect > course);
  } finally {
    opening.cleanup();
  }
});

test("12: the scheduler never sets discards or adds a note", async () => {
  const w = await returnedWorld(roles);
  let run;
  try {
    scriptCourse(w, reply());
    run = await startScheduler(w);
    setAutomationLevel(w.g, { level: "highways" });
    await pass(run);
    await until(() => courseView(w.g).status === "ready");
    for (let n = 0; n < 10; n++) {
      await pass(run);
    }
    const log = events(w);
    assert.equal(log.some((event) => event.kind === "course.set"), false);
    assert.equal(log.some((event) => event.kind === "course.set_aside"), false);
    assert.equal(log.some((event) => event.kind === "course.requested" && Object.hasOwn(event.payload, "note")), false);
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});

test("13: setting the scheduler course leaves prospect opening and no course action", async () => {
  const w = await returnedWorld(roles);
  try {
    scriptCourse(w, courseReply({ debrief: "account", prospects: [courseProspect("a", { buildsOn: [] })], expedition: { prospects: ["a"], why: "go" } }));
    await plotCourse(w.g, { askedBy: "return" });
    setCourse(w.g, {});
    const actions = planned(w, "highways").actions;
    assert.equal(actions.some((action) => action.action === "open_prospect" && action.prospectId === "a"), true);
    assert.deepEqual(actions.filter((action) => action.action.endsWith("_course")), []);
  } finally {
    w.cleanup();
  }
});

test("14: a plotting failure is reported twice per unchanged course state", async () => {
  const w = await returnedWorld(roles);
  const reports = [];
  const runner = {
    async start() { throw new Error("launch broke"); },
    cancel() {},
    async abortAll() {},
    failures() { return []; },
    report() {},
    inFlight() { return 0; },
    tracks() { return false; },
  };
  let run;
  try {
    run = await startScheduler(w, reports, runner);
    setAutomationLevel(w.g, { level: "highways" });
    for (let n = 0; n < 6; n++) {
      await pass(run);
    }
    assert.deepEqual(reports, [
      { taskId: "course", message: "the scheduler could not plot a course: launch broke" },
      { taskId: "course", message: "the scheduler could not plot a course: launch broke" },
    ]);
  } finally {
    if (run) await close(run);
    w.cleanup();
  }
});
