import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { sentWorld, sight } from "../fixtures/frontier.mjs";
import { courseProspect, courseReply, returnedWorld, scriptCourse } from "../fixtures/course.mjs";
import { append, appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { courseCheck, parseCourse } from "../../dist/validate/course-check.js";
import { Refusal } from "../../dist/server/errors.js";
import { courseLine, courseView } from "../../dist/server/commands/course-state.js";
import { expeditionFacts, factsText } from "../../dist/server/commands/expedition-facts.js";
import { putBackProspect } from "../../dist/server/commands/expedition.js";
import { addSector, closeSector, dropProspect, sightProspect } from "../../dist/server/commands/frontier.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { courseRefusal, discardCourse, galaxyWorktree, plotCourse, recordCourse, replotCourse, showCourse } from "../../dist/server/commands/course.js";

const valid = (id = "next") => courseReply({ prospects: [courseProspect(id, { buildsOn: [] })] });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const courses = (w) => events(w).filter((e) => e.kind.startsWith("course."));
const pending = (w) => w.g.db.all("decisions.pending");
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => events(w).filter((e) => e.id > id && e.kind !== "voyage.event");
function finish(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); w.cleanup(); }
function watch(w) { const out = [], adapter = w.g.adapters.fake; w.g.adapters.fake = { ...adapter, dispatch(job, ctx) { out.push(job.prompt); return adapter.dispatch(job, ctx); } }; return out; }
async function refused(call, message) { await assert.rejects(call, (e) => e instanceof Refusal && e.message === message); }

test("1: a first course is plotted and recorded without changing the frontier", async () => {
  const w = await worldWithStreams([]); scriptCourse(w, valid()); const sectors = w.g.db.all("sectors.all"), prospects = w.g.db.all("prospects.all");
  const r = await plotCourse(w.g, { text: "owner text" }); assert.deepEqual(r, { outcome: "plotted", voyageId: "galaxy/course/1", decisionId: 1, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 }, notes: [], flew: true });
  assert.deepEqual(events(w).filter((e) => ["course.requested", "voyage.launched", "course.plotted"].includes(e.kind)).map((e) => e.kind), ["course.requested", "voyage.launched", "course.plotted"]);
  assert.deepEqual(courses(w)[0].payload, { round: 1, asked_by: "owner", text: "owner text" }); assert.deepEqual(pending(w).map((d) => [d.kind, d.target_kind, d.target_id]), [["set_course", "galaxy", ""]]); assert.deepEqual(w.g.db.all("sectors.all"), sectors); assert.deepEqual(w.g.db.all("prospects.all"), prospects); finish(w);
});

test("2: the prompt carries the owner, frontier, and returned-expedition facts", async () => {
  const a = await worldWithStreams([]), seen = watch(a); sight(a, "p1"); scriptCourse(a, courseReply({ prospects: [courseProspect("p2", { buildsOn: [] })] })); await plotCourse(a.g, { text: "owner words" }); assert.match(seen[0], /^COURSE FOR THE GALAXY: round 1/); assert.match(seen[0], /owner words/); assert.match(seen[0], /p1/); assert.match(seen[0], /Purpose of p1/); finish(a);
  const w = await returnedWorld(), prompts = watch(w), facts = expeditionFacts(w.g, "E-1"); scriptCourse(w, courseReply({ debrief: "account", prospects: [courseProspect("p3", { buildsOn: [] })] })); await plotCourse(w.g, {}); assert.ok(prompts[0].includes(factsText(facts))); assert.equal(courses(w).find((e) => e.kind === "course.requested").payload.expedition_id, "E-1"); const plotted = courses(w).find((e) => e.kind === "course.plotted"); assert.deepEqual(plotted.payload.facts, facts); assert.equal(plotted.payload.debrief, "account"); finish(w);
});

test("3: every plotting refusal is exact and launches nothing", async () => {
  const stopWorld = await worldWithStreams([]); const { stop } = stopTraffic(stopWorld.g, { target: "galaxy", note: "hold" }), mark = events(stopWorld).length, msg = `ground stop on all traffic since ${stop.since}: hold`; assert.equal(courseRefusal(stopWorld.g), msg); await assert.rejects(plotCourse(stopWorld.g, {}), (e) => e instanceof Refusal && e.message === msg && e.details.stop.target_kind === "galaxy"); assert.equal(events(stopWorld).length, mark); finish(stopWorld);
  const local = await worldWithStreams([]); stopTraffic(local.g, { target: "system", id: local.systemId }); scriptCourse(local, valid()); assert.equal(courseRefusal(local.g), null); await plotCourse(local.g, {}); finish(local);
  const wait = await worldWithStreams([]); scriptCourse(wait, valid()); await plotCourse(wait.g, {}); await refused(() => plotCourse(wait.g, {}), "a course is waiting: set it, plot it again with a note, or discard it"); finish(wait);
  const none = await worldWithStreams([]); await refused(() => replotCourse(none.g, { note: "again" }), "there is no course to plot again — plot one first"); finish(none);
  const live = await worldWithStreams([]), adapter = live.g.adapters.fake, ac = new AbortController(); let launched; const launch = new Promise((resolve) => { launched = resolve; }); live.g.adapters.fake = { ...adapter, async *dispatch(_j, ctx) { await new Promise((r) => ctx.signal.addEventListener("abort", r, { once: true })); } }; const flight = plotCourse(live.g, { signal: ac.signal, onLaunched: launched }); await launch; await refused(() => plotCourse(live.g, {}), "a course is being plotted"); ac.abort(); await flight; finish(live);
});

test("4: an expedition out permits frontier changes but no expedition block", async () => {
  const good = await sentWorld(["p1"]); scriptCourse(good, valid("p2")); assert.equal((await plotCourse(good.g, {})).outcome, "plotted"); finish(good);
  const bad = await sentWorld(["p1"]); scriptCourse(bad, courseReply({ prospects: [courseProspect("p2", { buildsOn: [] })], expedition: { prospects: ["p2"], why: "now" } })); const r = await plotCourse(bad.g, {}); assert.deepEqual(r.findings.filter((x) => x.includes("expedition")), ["expedition E-1 is out: this course may only change the frontier"]); finish(bad);
});

test("5: dry-run findings persist and a second consecutive check rejection asks the owner", async () => {
  const bad = courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] }), w = await worldWithStreams([]); scriptCourse(w, bad, { round: 1 }); assert.ok((await plotCourse(w.g, {})).findings.includes("prospect p9: unknown prospect 'zz'")); const prompts = watch(w); scriptCourse(w, bad, { round: 2 }); const two = await plotCourse(w.g, {}); assert.match(prompts[0], /unknown prospect 'zz'/); assert.equal(two.decisionId, pending(w).find((d) => d.kind === "course_rejected").id); finish(w);
  const gap = await worldWithStreams([]); scriptCourse(gap, bad, { round: 1 }); await plotCourse(gap.g, {}); scriptCourse(gap, bad, { round: 2 }); await replotCourse(gap.g, { note: "answer" }); assert.equal(pending(gap).some((d) => d.kind === "course_rejected"), false); finish(gap);
});

test("6: questions, empty replies, and debrief requirements are enforced", async () => {
  const q = await worldWithStreams([]); scriptCourse(q, courseReply({ status: "QUESTIONS", overview: null, questions: "Which market?" })); assert.deepEqual((await plotCourse(q.g, {})).findings, ["Which market?"]); assert.equal(pending(q)[0].kind, "course_questions"); finish(q);
  const empty = await worldWithStreams([]); scriptCourse(empty, ""); assert.deepEqual((await plotCourse(empty.g, {})).findings, ["the course came back empty"]); finish(empty);
  const extra = await worldWithStreams([]); scriptCourse(extra, courseReply({ debrief: "none", prospects: [courseProspect("p", { buildsOn: [] })] })); assert.ok((await plotCourse(extra.g, {})).findings.includes("a debrief with no returned expedition to account for")); finish(extra);
  const due = await returnedWorld(); scriptCourse(due, valid()); assert.ok((await plotCourse(due.g, {})).findings.includes("an expedition returned: the course has no debrief")); finish(due);
});

test("7: fuel loss preserves the text of record for the next flight", async () => {
  const w = await worldWithStreams([]); scriptCourse(w, "", { round: 1, extra: { steps: [{ error: { classification: "rate_limited", message: "wall", resets_in_ms: 200 } }] } }); assert.equal((await plotCourse(w.g, { text: "owner record" })).outcome, "out_of_fuel"); const clock = w.g.now; w.g.now = () => clock() + 120000; const prompts = watch(w); scriptCourse(w, valid(), { round: 2 }); await plotCourse(w.g, {}); assert.equal(courses(w).filter((e) => e.kind === "course.requested")[1].payload.text, "owner record"); assert.match(prompts[0], /owner record/); finish(w);
});

test("8: plotting again requires and records a note and sets the waiting course aside", async () => {
  const w = await worldWithStreams([]); scriptCourse(w, valid("first"), { round: 1 }); const first = await plotCourse(w.g, { text: "record" }); await refused(() => replotCourse(w.g, { note: "" }), "plotting again needs a note: say what the next course must do differently"); const prompts = watch(w); scriptCourse(w, valid("second"), { round: 2 }); await replotCourse(w.g, { note: "different", via: "page" }); const request = courses(w).filter((e) => e.kind === "course.requested")[1]; assert.equal(request.payload.text, "record"); assert.equal(request.payload.note, "different"); assert.match(prompts[0], /first/); assert.match(prompts[0], /different/); assert.equal(courses(w).find((e) => e.kind === "course.set_aside").payload.outcome, "replotted"); assert.equal(w.g.db.get("decisions.byId", { id: first.decisionId }).outcome, "replotted"); finish(w);
});

test("9: a stale waiting course is carried into a plain new plotting", async () => {
  const w = await sentWorld(["p1", "p2"]); scriptCourse(w, valid("old"), { round: 1 }); await plotCourse(w.g, {}); append(w.g.db, { kind: "prospect.opened", system_id: w.systemId, payload: { id: "p1", expedition_id: "E-1", via: "command" } }); append(w.g.db, { kind: "system.landed", system_id: w.systemId, payload: { via: "merge", branch: "main", hq_sha: "a", head_before: "a", head_after: "a", overruled: [], removed: [] } }); putBackProspect(w.g, { id: "p2", note: "not now" }); assert.ok(courseView(w.g).stale); const prompts = watch(w); scriptCourse(w, courseReply({ debrief: "returned", prospects: [courseProspect("new", { buildsOn: [] })] }), { round: 2 }); await plotCourse(w.g, {}); assert.match(prompts[0], /old/); assert.ok(courses(w).some((e) => e.kind === "course.set_aside" && e.payload.outcome === "replotted")); finish(w);
});

test("10: discarding resolves decisions and refuses invalid discards", async () => {
  const w = await worldWithStreams([]); scriptCourse(w, valid()); const plotted = await plotCourse(w.g, {}); assert.deepEqual(discardCourse(w.g, { via: "conversation" }), { discarded: true }); assert.equal(courseView(w.g).status, "discarded"); assert.equal(w.g.db.get("decisions.byId", { id: plotted.decisionId }).outcome, "discarded"); assert.throws(() => discardCourse(w.g, {}), /there is no course to discard/); finish(w);
  const live = await worldWithStreams([]), adapter = live.g.adapters.fake, ac = new AbortController(); let launched; const launch = new Promise((resolve) => { launched = resolve; }); live.g.adapters.fake = { ...adapter, async *dispatch(_j, ctx) { await new Promise((r) => ctx.signal.addEventListener("abort", r, { once: true })); } }; const flight = plotCourse(live.g, { signal: ac.signal, onLaunched: launched }); await launch; assert.throws(() => discardCourse(live.g, {}), /a course is being plotted — issue a ground stop on all traffic to end the plotting, then discard/); ac.abort(); await flight; finish(live);
});

test("11: a set-aside race records nothing", async () => {
  const w = await worldWithStreams([]); scriptCourse(w, valid()); const planning = w.g.config.planning, max = planning.max_prospects; let fired = false; Object.defineProperty(planning, "max_prospects", { configurable: true, get() { if (!fired && courseView(w.g).unrecorded) { fired = true; discardCourse(w.g, {}); } return max; } }); await assert.rejects(plotCourse(w.g, {}), (e) => e instanceof Refusal && e.message === "the course 'galaxy/course/1' was set aside before it was recorded"); assert.equal(fired, true); const aside = courses(w).find((e) => e.kind === "course.set_aside"); assert.deepEqual(courses(w).filter((e) => e.id > aside.id && ["course.plotted", "course.rejected"].includes(e.kind)), []); finish(w);
});

test("12: the galaxy checkout follows the landed head and handles recreation and fetch failure", async () => {
  const w = await worldWithStreams([]), head = w.git("rev-parse", "HEAD"); assert.equal(galaxyWorktree(w.g).sha, head); fs.rmSync(w.g.paths.worktrees + "/galaxy", { recursive: true, force: true }); scriptCourse(w, valid()); await plotCourse(w.g, {}); assert.ok(fs.existsSync(w.g.paths.worktrees + "/galaxy")); assert.equal(execFileSync("git", ["-C", path.join(w.g.paths.worktrees, "galaxy"), "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), head); finish(w);
  const remote = await worldWithStreams([], (c) => { c.landing = { via: "pull_request", remote: "missing", branch: "main" }; }), n = events(remote).length; await assert.rejects(plotCourse(remote.g, {}), (e) => e instanceof Refusal && /^missing\/main could not be fetched, so no course is plotted: /.test(e.message)); assert.equal(events(remote).length, n); finish(remote);
});

test("13: showing a course prints facts before round-trippable course text", async () => {
  const none = await worldWithStreams([]); assert.throws(() => showCourse(none.g), /there is no course to show/); finish(none); const w = await returnedWorld(), reply = courseReply({ debrief: "account", prospects: [courseProspect("p3", { buildsOn: [] })] }); scriptCourse(w, reply); await plotCourse(w.g, {}); const shown = showCourse(w.g), factsAt = shown.indexOf("The expedition, as recorded:"), courseAt = shown.indexOf("COURSE: PLOTTED"); assert.ok(factsAt >= 0 && factsAt < courseAt); assert.ok(shown.includes(factsText(expeditionFacts(w.g, "E-1")))); const actual = parseCourse(shown.slice(courseAt)), expected = parseCourse(reply); assert.deepEqual({ ...actual, findings: [] }, expected); finish(w);
});

test("14: course decisions and resolutions are galaxy-scoped and preserve via", async () => {
  const w = await worldWithStreams([]); scriptCourse(w, valid("one"), { round: 1 }); const one = await plotCourse(w.g, {}); scriptCourse(w, valid("two"), { round: 2 }); const two = await replotCourse(w.g, { note: "again", via: "conversation" }); discardCourse(w.g, { via: "page" }); for (const id of [one.decisionId, two.decisionId]) { const d = w.g.db.get("decisions.byId", { id }); assert.deepEqual([d.target_kind, d.target_id], ["galaxy", ""]); } assert.deepEqual(events(w).filter((e) => e.kind === "decision.resolved").map((e) => e.payload.via), ["conversation", "page"]); finish(w);
});

test("f01: plotted event, decision reasoning, and remarks have their complete contract", async () => {
  const w = await worldWithStreams([]);
  scriptCourse(w, courseReply({ prospects: [courseProspect("next", { buildsOn: [] })], questions: "a remark\n\n another " }));
  const result = await plotCourse(w.g, {});
  const log = events(w);
  const requested = log.find((event) => event.kind === "course.requested");
  const launched = log.find((event) => event.kind === "voyage.launched");
  const plotted = log.find((event) => event.kind === "course.plotted");
  const opened = log.find((event) => event.kind === "decision.opened");
  assert.equal(launched.id, requested.id + 1);
  assert.equal(opened.id, plotted.id + 1);
  assert.equal(plotted.voyage_id, "galaxy/course/1");
  assert.deepEqual(Object.keys(plotted.payload).sort(), ["drops", "expedition", "notes", "order", "overview", "prospects", "round", "sectors", "voyage_id"].sort());
  assert.equal(plotted.payload.expedition, null);
  assert.match(opened.payload.reasoning, /1 new prospect/);
  assert.doesNotMatch(opened.payload.reasoning, /[a-z]_[a-z]/);
  assert.deepEqual(result.notes, ["a remark", "another"]);
  assert.deepEqual(plotted.payload.notes, result.notes);
  finish(w);
});

test("f02: the rendered prompt carries every part of the galaxy record", async () => {
  const empty = await worldWithStreams([]);
  const emptyPrompts = watch(empty);
  scriptCourse(empty, valid());
  await plotCourse(empty.g, {});
  assert.ok(emptyPrompts[0].startsWith("COURSE FOR THE GALAXY: round 1\n"));
  assert.equal(emptyPrompts[0].includes("{{"), false);
  finish(empty);
  const w = await worldWithStreams([], (config) => { config.planning.max_prospects = 7; });
  addSector(w.g, { id: "core", title: "Core engine", goal: "A fast core." });
  addSector(w.g, { id: "old", title: "Old", goal: "Old goal." });
  closeSector(w.g, { id: "old" });
  sightProspect(w.g, { id: "first", title: "First", purpose: "First purpose." });
  sightProspect(w.g, { id: "tools", title: "Tools", purpose: "First paragraph.\n\nSecond paragraph.", sectorId: "core", buildsOn: ["first"] });
  sightProspect(w.g, { id: "gone", title: "Gone thing", purpose: "Gone." });
  dropProspect(w.g, { id: "gone" });
  const prompts = watch(w);
  scriptCourse(w, valid("new"));
  await plotCourse(w.g, { text: "owner words" });
  const prompt = prompts[0];
  assert.match(prompt, /owner words/);
  assert.match(prompt, /core.*Core engine.*A fast core\./);
  assert.ok(prompt.split("\n").some((line) => line.includes("old") && line.includes("closed")));
  assert.ok(prompt.indexOf("first: First") < prompt.indexOf("tools: Tools"));
  assert.ok(prompt.split("\n").includes("Second paragraph."));
  assert.ok(prompt.split("\n").some((line) => line.includes("gone") && line.includes("Gone thing") && line.includes("dropped")));
  assert.match(prompt, /7/);
  finish(w);
  const sent = await sentWorld(["p1", "p2"]);
  const sentPrompts = watch(sent);
  scriptCourse(sent, valid("p3"));
  await plotCourse(sent.g, {});
  for (const id of ["p1", "p2"]) {
    assert.ok(sentPrompts[0].split("\n").some((line) => line.includes(id) && line.includes(`Title ${id}`) && line.includes("in expedition")));
  }
  assert.match(sentPrompts[0], /E-1/);
  finish(sent);
  const returned = await returnedWorld();
  const returnedPrompts = watch(returned);
  scriptCourse(returned, courseReply({ debrief: "account", prospects: [courseProspect("p3", { buildsOn: [] })] }));
  await plotCourse(returned.g, {});
  assert.ok(returnedPrompts[0].split("\n").some((line) => line.includes("p1") && line.includes("Title p1") && line.includes("landed")));
  assert.ok(returnedPrompts[0].includes(factsText(expeditionFacts(returned.g, "E-1"))));
  finish(returned);
});

test("f03: each state-dependent example and questions form parses cleanly", async () => {
  const cases = [
    [await worldWithStreams([]), false, null],
    [await returnedWorld(), true, null],
    [await sentWorld(["p1"]), false, "E-1"],
  ];
  for (const [w, factsGiven, expeditionOut] of cases) {
    const prompts = watch(w);
    const reply = factsGiven ? courseReply({ debrief: "account", prospects: [courseProspect("new", { buildsOn: [] })] }) : valid("new");
    scriptCourse(w, reply);
    await plotCourse(w.g, {});
    const prompt = prompts[0];
    const start = prompt.indexOf("COURSE: PLOTTED", prompt.indexOf("## Your reply"));
    const end = prompt.indexOf("## Rules for the reply");
    const parsed = parseCourse(prompt.slice(start, end));
    assert.equal(parsed.status, "PLOTTED");
    assert.deepEqual(parsed.findings, []);
    assert.equal(Boolean(parsed.debrief), factsGiven);
    assert.equal(parsed.expedition === null, expeditionOut !== null);
    assert.equal(parsed.sectors.length, 1);
    assert.equal(parsed.prospects.length, 2);
    assert.deepEqual(courseCheck(parsed, { factsGiven, expeditionOut, known: { prospects: [], sectors: [] }, maxProspects: 20, fromFile: false, applyFindings: [] }), []);
    const questionAt = prompt.lastIndexOf("COURSE: QUESTIONS");
    const questions = parseCourse(prompt.slice(questionAt));
    assert.equal(questions.status, "QUESTIONS");
    assert.deepEqual(questions.findings, []);
    assert.notEqual(questions.questions, "");
    assert.equal(prompt.includes("{{"), false);
    finish(w);
  }
});

test("f04: prior questions and rejection history are retained or discarded exactly", async () => {
  const questions = await worldWithStreams([]);
  const prompts = watch(questions);
  scriptCourse(questions, courseReply({ status: "QUESTIONS", overview: null, questions: "Which market?\nWhich price?" }), { round: 1 });
  await plotCourse(questions.g, {});
  scriptCourse(questions, valid(), { round: 2 });
  await replotCourse(questions.g, { note: "the home market" });
  assert.match(prompts[1], /Which market\?/);
  assert.match(prompts[1], /Which price\?/);
  assert.match(prompts[1], /the home market/);
  finish(questions);
  const rejected = await worldWithStreams([]);
  const bad = courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] });
  scriptCourse(rejected, bad, { round: 1 });
  await plotCourse(rejected.g, { text: "the text" });
  scriptCourse(rejected, bad, { round: 2 });
  await plotCourse(rejected.g, {});
  discardCourse(rejected.g, {});
  const after = watch(rejected);
  scriptCourse(rejected, valid("fresh"), { round: 3 });
  await plotCourse(rejected.g, {});
  assert.equal(after[0].includes("zz"), false);
  assert.equal(after[0].includes("the text"), false);
  assert.deepEqual(courses(rejected).filter((event) => event.kind === "course.requested").at(-1).payload, { round: 3, asked_by: "owner" });
  finish(rejected);
});

test("f05: every plotting refusal applies to both entry points without writes", async () => {
  const stopped = await worldWithStreams([]);
  const { stop } = stopTraffic(stopped.g, { target: "galaxy", note: "hold" });
  const stopMessage = `ground stop on all traffic since ${stop.since}: hold`;
  assert.equal(courseRefusal(stopped.g), stopMessage);
  assert.equal(courseRefusal(stopped.g, { replot: true }), stopMessage);
  for (const call of [() => plotCourse(stopped.g, {}), () => replotCourse(stopped.g, { note: "again" })]) {
    const before = maxId(stopped);
    await assert.rejects(call, (error) => error instanceof Refusal && error.message === stopMessage && error.details.stop.target_kind === "galaxy");
    assert.equal(maxId(stopped), before);
  }
  finish(stopped);
  const live = await worldWithStreams([]);
  const adapter = live.g.adapters.fake;
  const abort = new AbortController();
  let notify;
  const launched = new Promise((resolve) => { notify = resolve; });
  live.g.adapters.fake = { ...adapter, async *dispatch(_job, context) { await new Promise((resolve) => context.signal.addEventListener("abort", resolve, { once: true })); } };
  const flight = plotCourse(live.g, { signal: abort.signal, onLaunched: notify });
  await launched;
  assert.equal(courseRefusal(live.g), "a course is being plotted");
  assert.equal(courseRefusal(live.g, { replot: true }), "a course is being plotted");
  for (const call of [() => plotCourse(live.g, {}), () => replotCourse(live.g, { note: "again" })]) {
    const before = maxId(live);
    await refused(call, "a course is being plotted");
    assert.equal(maxId(live), before);
  }
  abort.abort();
  await flight;
  finish(live);
  const waiting = await worldWithStreams([]);
  scriptCourse(waiting, valid());
  await plotCourse(waiting.g, {});
  assert.equal(courseRefusal(waiting.g), "a course is waiting: set it, plot it again with a note, or discard it");
  assert.equal(courseRefusal(waiting.g, { replot: true }), null);
  finish(waiting);
  const empty = await worldWithStreams([]);
  assert.equal(courseRefusal(empty.g), null);
  assert.equal(courseRefusal(empty.g, { replot: true }), "there is no course to plot again — plot one first");
  finish(empty);
  const local = await worldWithStreams([]);
  scriptCourse(local, courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] }));
  await plotCourse(local.g, {});
  stopTraffic(local.g, { target: "system", id: local.systemId });
  assert.equal(courseRefusal(local.g), null);
  assert.equal(courseRefusal(local.g, { replot: true }), null);
  finish(local);
});

test("f06: an expedition out permits only frontier changes and returns whole results", async () => {
  const good = await sentWorld(["p1"]);
  scriptCourse(good, valid("p2"));
  assert.deepEqual(await plotCourse(good.g, {}), { outcome: "plotted", voyageId: "galaxy/course/1", decisionId: 1, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 }, notes: [], flew: true });
  finish(good);
  const bad = await sentWorld(["p1"]);
  scriptCourse(bad, courseReply({ prospects: [courseProspect("zz", { buildsOn: [] })], expedition: { prospects: ["zz", "p1"], why: "now" } }));
  assert.deepEqual(await plotCourse(bad.g, {}), { outcome: "rejected", voyageId: "galaxy/course/1", kind: "check", findings: ["expedition E-1 is out: this course may only change the frontier"], decisionId: null });
  finish(bad);
});

test("f07: consecutive check rejections open and resolve decisions only in the specified cases", async () => {
  const bad = courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] });
  const w = await worldWithStreams([]);
  scriptCourse(w, bad, { round: 1 });
  assert.deepEqual(await plotCourse(w.g, {}), { outcome: "rejected", voyageId: "galaxy/course/1", kind: "check", findings: ["prospect p9: unknown prospect 'zz'"], decisionId: null });
  assert.deepEqual(pending(w), []);
  scriptCourse(w, bad, { round: 2 });
  const second = await plotCourse(w.g, {});
  const decision = pending(w)[0];
  assert.equal(second.decisionId, decision.id);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["course_rejected", "galaxy", ""]);
  assert.match(decision.reasoning, /unknown prospect 'zz'/);
  const tail = events(w).slice(-2);
  assert.deepEqual(tail.map((event) => event.kind), ["course.rejected", "decision.opened"]);
  assert.equal(tail[1].id, tail[0].id + 1);
  scriptCourse(w, bad, { round: 3 });
  const third = await plotCourse(w.g, {});
  assert.equal(w.g.db.get("decisions.byId", { id: second.decisionId }).outcome, "replotted");
  assert.equal(third.decisionId, pending(w)[0].id);
  finish(w);
  const noted = await worldWithStreams([]);
  scriptCourse(noted, bad, { round: 1 });
  await plotCourse(noted.g, {});
  scriptCourse(noted, bad, { round: 2 });
  assert.equal((await replotCourse(noted.g, { note: "try again" })).decisionId, null);
  assert.deepEqual(pending(noted), []);
  finish(noted);
  const questioned = await worldWithStreams([]);
  scriptCourse(questioned, bad, { round: 1 });
  await plotCourse(questioned.g, {});
  scriptCourse(questioned, courseReply({ status: "QUESTIONS", overview: null, questions: "Which?" }), { round: 2 });
  await plotCourse(questioned.g, {});
  scriptCourse(questioned, bad, { round: 3 });
  assert.equal((await replotCourse(questioned.g, { note: "answer" })).decisionId, null);
  assert.deepEqual(pending(questioned), []);
  finish(questioned);
});

test("f08: questions, empty replies, and debrief checks return exact whole results", async () => {
  const questions = await worldWithStreams([]);
  scriptCourse(questions, courseReply({ status: "QUESTIONS", overview: null, questions: "Which?\n\n  And why?  " }));
  const q = await plotCourse(questions.g, {});
  assert.deepEqual(q, { outcome: "rejected", voyageId: "galaxy/course/1", kind: "questions", findings: ["Which?", "And why?"], decisionId: q.decisionId });
  const qd = pending(questions)[0];
  assert.equal(q.decisionId, qd.id);
  assert.deepEqual([qd.kind, qd.target_kind, qd.target_id], ["course_questions", "galaxy", ""]);
  assert.match(qd.reasoning, /Which\?/);
  assert.match(qd.reasoning, /And why\?/);
  finish(questions);
  const noQuestion = await worldWithStreams([]);
  scriptCourse(noQuestion, courseReply({ status: "QUESTIONS", overview: null, questions: "" }));
  assert.deepEqual(await plotCourse(noQuestion.g, {}), { outcome: "rejected", voyageId: "galaxy/course/1", kind: "check", findings: ["the course asks questions but says none"], decisionId: null });
  assert.deepEqual(pending(noQuestion), []);
  finish(noQuestion);
  const empty = await worldWithStreams([]);
  scriptCourse(empty, "");
  const emptyResult = await plotCourse(empty.g, {});
  assert.deepEqual(emptyResult, { outcome: "rejected", voyageId: "galaxy/course/1", kind: "check", findings: ["the course came back empty"], decisionId: null });
  const before = maxId(empty);
  assert.deepEqual(recordCourse(empty.g, "galaxy/course/1"), emptyResult);
  assert.equal(maxId(empty), before);
  finish(empty);
  const extra = await worldWithStreams([]);
  scriptCourse(extra, courseReply({ debrief: "none", prospects: [courseProspect("p", { buildsOn: [] })] }));
  assert.deepEqual((await plotCourse(extra.g, {})).findings, ["a debrief with no returned expedition to account for"]);
  finish(extra);
  const due = await returnedWorld();
  scriptCourse(due, valid());
  assert.deepEqual((await plotCourse(due.g, {})).findings, ["an expedition returned: the course has no debrief"]);
  finish(due);
});

test("f09: wall hits, holds, recovery decisions, and text persistence are exact", async () => {
  const wall = { steps: [{ error: { classification: "rate_limited", message: "wall", resets_in_ms: 200 } }] };
  const w = await worldWithStreams([]);
  scriptCourse(w, "", { round: 1, extra: wall });
  scriptCourse(w, "", { round: 2, extra: wall });
  scriptCourse(w, valid(), { round: 3 });
  assert.deepEqual(await plotCourse(w.g, { text: "rec" }), { outcome: "out_of_fuel", voyageId: "galaxy/course/1", reason: "out_of_fuel" });
  assert.deepEqual(pending(w), []);
  const heldAt = maxId(w);
  await assert.rejects(() => plotCourse(w.g, {}), (error) => error instanceof Refusal && error.message.startsWith("the galaxy is waiting on fake fuel (dry), resets "));
  assert.equal(maxId(w), heldAt);
  const clock = w.g.now;
  w.g.now = () => clock() + 120000;
  assert.deepEqual(await plotCourse(w.g, {}), { outcome: "failed", voyageId: "galaxy/course/2", reason: "rate_limited" });
  const decision = pending(w).find((item) => item.kind === "rate_limited");
  assert.deepEqual([decision.target_kind, decision.target_id], ["galaxy", ""]);
  const nextClock = w.g.now;
  w.g.now = () => nextClock() + 120000;
  assert.equal((await plotCourse(w.g, { via: "conversation" })).outcome, "plotted");
  assert.equal(w.g.db.get("decisions.byId", { id: decision.id }).outcome, "replotted");
  assert.deepEqual(events(w).find((event) => event.kind === "decision.resolved" && event.payload.decision_id === decision.id).payload, { decision_id: decision.id, outcome: "replotted", via: "conversation" });
  assert.deepEqual(courses(w).filter((event) => event.kind === "course.requested").map((event) => event.payload.text), ["rec", "rec", "rec"]);
  finish(w);
});

test("f10: requests, notes, set-aside events, and unrecorded recovery keep exact order", async () => {
  const w = await worldWithStreams([]);
  scriptCourse(w, valid("first"), { round: 1 });
  await plotCourse(w.g, { text: "  record \n" });
  assert.deepEqual(courses(w).find((event) => event.kind === "course.requested").payload, { round: 1, asked_by: "owner", text: "record" });
  const prompts = watch(w);
  const mark = maxId(w);
  scriptCourse(w, valid("second"), { round: 2 });
  await replotCourse(w.g, { note: "  different  ", via: "page", askedBy: "return" });
  const written = since(w, mark);
  assert.deepEqual(written.slice(0, 4).map((event) => event.kind), ["course.requested", "course.set_aside", "decision.resolved", "voyage.launched"]);
  assert.deepEqual(written[0].payload, { round: 2, asked_by: "return", text: "record", note: "different" });
  assert.deepEqual(written[1].payload, { outcome: "replotted", note: "different" });
  assert.deepEqual(written[2].payload, { decision_id: 1, outcome: "replotted", via: "page" });
  assert.match(prompts[0], /=== PROSPECT first ===/);
  assert.match(prompts[0], /different/);
  scriptCourse(w, valid("third"), { round: 3 });
  await replotCourse(w.g, { text: "a new text", note: "third" });
  assert.deepEqual(courses(w).filter((event) => event.kind === "course.requested").at(-1).payload, { round: 3, asked_by: "owner", text: "a new text", note: "third" });
  finish(w);
  const recovered = await worldWithStreams([]);
  appendAll(recovered.g.db, () => [
    { kind: "course.requested", payload: { round: 1, asked_by: "owner", text: "record" } },
    { kind: "voyage.launched", voyage_id: "galaxy/course/1", provider: "fake", payload: { role: "course", round: 1, provider: "fake", worktree: recovered.dir, owner_pid: 99999999 } },
  ]);
  append(recovered.g.db, { kind: "voyage.returned", voyage_id: "galaxy/course/1", payload: { role: "course", report: { raw: valid("first") } } });
  scriptCourse(recovered, valid("second"), { round: 2 });
  const before = maxId(recovered);
  const result = await replotCourse(recovered.g, { note: "again" });
  assert.equal(result.voyageId, "galaxy/course/2");
  assert.deepEqual(since(recovered, before).map((event) => event.kind), ["course.plotted", "decision.opened", "course.requested", "course.set_aside", "decision.resolved", "voyage.launched", "voyage.returned", "course.plotted", "decision.opened"]);
  finish(recovered);
});

test("f11: a stale waiting course is set aside atomically before a plain new flight", async () => {
  const w = await sentWorld(["p1", "p2"]);
  scriptCourse(w, valid("old"), { round: 1 });
  await plotCourse(w.g, {});
  append(w.g.db, { kind: "prospect.opened", system_id: w.systemId, payload: { id: "p1", expedition_id: "E-1", via: "command" } });
  append(w.g.db, { kind: "system.landed", system_id: w.systemId, payload: { via: "merge", branch: "main", hq_sha: "a", head_before: "a", head_after: "a", overruled: [], removed: [] } });
  putBackProspect(w.g, { id: "p2", note: "not now" });
  assert.equal(courseView(w.g).stale, "expedition E-1 has returned since this course was plotted");
  assert.equal(courseRefusal(w.g), null);
  const prompts = watch(w);
  const before = maxId(w);
  scriptCourse(w, courseReply({ debrief: "returned", prospects: [courseProspect("new", { buildsOn: [] })] }), { round: 2 });
  await plotCourse(w.g, { via: "page" });
  const first = since(w, before).slice(0, 4);
  assert.deepEqual(first.map((event) => event.kind), ["course.requested", "course.set_aside", "decision.resolved", "voyage.launched"]);
  assert.deepEqual(first[0].payload, { round: 2, asked_by: "owner", expedition_id: "E-1" });
  assert.deepEqual(first[1].payload, { outcome: "replotted" });
  assert.deepEqual(first[2].payload, { decision_id: 1, outcome: "replotted", via: "page" });
  assert.match(prompts[0], /=== PROSPECT old ===/);
  finish(w);
});

test("f12: discarding is atomic, idempotence is refused, and live plotting cannot be discarded", async () => {
  const bad = courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] });
  const w = await worldWithStreams([]);
  scriptCourse(w, bad, { round: 1 });
  await plotCourse(w.g, {});
  scriptCourse(w, bad, { round: 2 });
  await plotCourse(w.g, {});
  const before = maxId(w);
  discardCourse(w.g, {});
  const discarded = since(w, before);
  assert.deepEqual(discarded.map((event) => event.kind), ["course.set_aside", "decision.resolved"]);
  assert.equal(discarded[1].id, discarded[0].id + 1);
  assert.deepEqual(discarded.map((event) => event.payload), [{ outcome: "discarded" }, { decision_id: 1, outcome: "discarded", via: "command" }]);
  assert.equal(courseView(w.g).status, "discarded");
  const mark = maxId(w);
  assert.throws(() => discardCourse(w.g, {}), (error) => error instanceof Refusal && error.message === "there is no course to discard");
  assert.equal(maxId(w), mark);
  finish(w);
  const live = await worldWithStreams([]);
  const adapter = live.g.adapters.fake;
  const abort = new AbortController();
  let notify;
  const launched = new Promise((resolve) => { notify = resolve; });
  live.g.adapters.fake = { ...adapter, async *dispatch(_job, context) { await new Promise((resolve) => context.signal.addEventListener("abort", resolve, { once: true })); } };
  const flight = plotCourse(live.g, { signal: abort.signal, onLaunched: notify });
  await launched;
  const liveMark = maxId(live);
  assert.throws(() => discardCourse(live.g, {}), (error) => error instanceof Refusal && error.message === "a course is being plotted — issue a ground stop on all traffic to end the plotting, then discard");
  assert.equal(maxId(live), liveMark);
  abort.abort();
  await flight;
  finish(live);
});

test("f13: recording races, moved-on voyages, and invalid voyage ids are refused exactly", async () => {
  for (const raw of [valid(), courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] })]) {
    const w = await worldWithStreams([]);
    scriptCourse(w, raw);
    const planning = w.g.config.planning;
    const maximum = planning.max_prospects;
    let fired = false;
    Object.defineProperty(planning, "max_prospects", {
      configurable: true,
      get() {
        if (!fired && courseView(w.g).unrecorded) {
          fired = true;
          discardCourse(w.g, {});
        }
        return maximum;
      },
    });
    await refused(() => plotCourse(w.g, {}), "the course 'galaxy/course/1' was set aside before it was recorded");
    assert.equal(fired, true);
    assert.deepEqual(courses(w).filter((event) => event.kind === "course.rejected"), []);
    assert.deepEqual(pending(w), []);
    finish(w);
  }
  const moved = await worldWithStreams([]);
  scriptCourse(moved, valid());
  const planning = moved.g.config.planning;
  const maximum = planning.max_prospects;
  let fired = false;
  Object.defineProperty(planning, "max_prospects", {
    configurable: true,
    get() {
      if (!fired && courseView(moved.g).unrecorded) {
        fired = true;
        appendAll(moved.g.db, () => [
          { kind: "course.requested", payload: { round: 2, asked_by: "owner" } },
          { kind: "voyage.launched", voyage_id: "galaxy/course/2", provider: "fake", payload: { role: "course", round: 2, provider: "fake", worktree: moved.dir, owner_pid: process.pid } },
        ]);
      }
      return maximum;
    },
  });
  await refused(() => plotCourse(moved.g, {}), "the course has moved on: the plotting 'galaxy/course/1' is not recorded");
  assert.deepEqual(courses(moved).filter((event) => event.kind === "course.plotted"), []);
  assert.throws(() => recordCourse(moved.g, "galaxy/course/2"), (error) => error instanceof Refusal && error.message === "voyage 'galaxy/course/2' is not a plotting of a course that came back");
  assert.throws(() => recordCourse(moved.g, "nope"), (error) => error instanceof Refusal && error.message === "voyage 'nope' is not a plotting of a course that came back");
  finish(moved);
});

test("f14: the galaxy checkout follows the configured landed head and is cleaned before flight", async () => {
  const gitIn = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
  const w = await worldWithStreams([]);
  const head = w.git("rev-parse", "main");
  const checkout = galaxyWorktree(w.g);
  assert.deepEqual(checkout, { dir: path.join(w.g.paths.worktrees, "galaxy"), sha: head, from: "main tree" });
  assert.equal(gitIn(checkout.dir, "rev-parse", "HEAD"), head);
  assert.throws(() => gitIn(checkout.dir, "symbolic-ref", "-q", "HEAD"));
  fs.writeFileSync(path.join(checkout.dir, "junk.txt"), "junk");
  const tracked = gitIn(checkout.dir, "ls-files").split("\n")[0];
  fs.writeFileSync(path.join(checkout.dir, tracked), "changed");
  fs.writeFileSync(path.join(w.dir, "new.txt"), "new\n");
  w.git("add", "new.txt");
  w.git("commit", "-qm", "owner moves main");
  const nextHead = w.git("rev-parse", "main");
  let cwd;
  const adapter = w.g.adapters.fake;
  w.g.adapters.fake = {
    ...adapter,
    dispatch(job, context) {
      cwd = context.cwd;
      return adapter.dispatch(job, context);
    },
  };
  scriptCourse(w, valid());
  await plotCourse(w.g, {});
  assert.equal(cwd, checkout.dir);
  assert.equal(gitIn(checkout.dir, "rev-parse", "HEAD"), nextHead);
  assert.equal(gitIn(checkout.dir, "status", "--porcelain"), "");
  assert.equal(fs.existsSync(path.join(checkout.dir, "junk.txt")), false);
  fs.rmSync(checkout.dir, { recursive: true, force: true });
  assert.equal(gitIn(galaxyWorktree(w.g).dir, "rev-parse", "HEAD"), nextHead);
  finish(w);
  const branch = await worldWithStreams([]);
  const mainHead = branch.git("rev-parse", "main");
  branch.git("checkout", "-q", "-b", "feature");
  fs.writeFileSync(path.join(branch.dir, "feature.txt"), "feature\n");
  branch.git("add", "feature.txt");
  branch.git("commit", "-qm", "feature work");
  assert.deepEqual({ from: galaxyWorktree(branch.g).from, sha: galaxyWorktree(branch.g).sha }, { from: "main", sha: mainHead });
  finish(branch);
  const missing = await worldWithStreams([]); missing.g.config.landing = { via: "merge", branch: "nope" };   // after the world is built: creating its system would be refused too
  const missingMark = maxId(missing);
  await refused(() => plotCourse(missing.g, {}), "the galaxy's branch 'nope' does not exist, so no course is plotted: set landing.branch to the branch systems land on");
  assert.equal(maxId(missing), missingMark);
  finish(missing);
  const remote = await worldWithStreams([], (config) => { config.landing = { via: "pull_request" }; });
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-remote-"));
  execFileSync("git", ["init", "-q", "--bare", bare]);
  remote.git("remote", "add", "origin", bare);
  remote.git("push", "-q", "origin", "main");
  const pushed = remote.git("rev-parse", "main");
  fs.writeFileSync(path.join(remote.dir, "local.txt"), "local\n");
  remote.git("add", "local.txt");
  remote.git("commit", "-qm", "local only");
  assert.deepEqual({ from: galaxyWorktree(remote.g).from, sha: galaxyWorktree(remote.g).sha }, { from: "origin/main", sha: pushed });
  finish(remote);
  fs.rmSync(bare, { recursive: true, force: true });
  const noRemote = await worldWithStreams([], (config) => { config.landing = { via: "pull_request" }; });
  const noRemoteMark = maxId(noRemote);
  await assert.rejects(() => plotCourse(noRemote.g, {}), (error) => error instanceof Refusal && /^origin\/main could not be fetched, so no course is plotted: \S/.test(error.message));
  assert.equal(maxId(noRemote), noRemoteMark);
  await assert.rejects(() => plotCourse(noRemote.g, { provider: "nope" }), (error) => error instanceof Refusal && !error.message.includes("could not be fetched"));
  finish(noRemote);
});

test("f15: showing a course places facts first and round-trips remarks", async () => {
  const w = await returnedWorld();
  const reply = courseReply({ debrief: "account", prospects: [courseProspect("p3", { buildsOn: [] })], questions: "a remark\nanother" });
  scriptCourse(w, reply);
  await plotCourse(w.g, {});
  const shown = showCourse(w.g);
  assert.ok(shown.startsWith(`${courseLine(courseView(w.g), { rung: w.g.config.automation.level })}\n\nThe expedition, as recorded:\n${factsText(expeditionFacts(w.g, "E-1"))}\n\nCOURSE: PLOTTED\n`));
  assert.equal(parseCourse(shown).questions, "a remark\nanother");
  finish(w);
  const plain = await worldWithStreams([]);
  scriptCourse(plain, valid());
  await plotCourse(plain.g, {});
  const line = courseLine(courseView(plain.g), { rung: plain.g.config.automation.level });
  assert.ok(showCourse(plain.g).startsWith(`${line}\n\nCOURSE: PLOTTED\n`));
  finish(plain);
  for (const state of ["empty", "rejected", "discarded"]) {
    const absent = await worldWithStreams([]);
    if (state === "rejected") {
      scriptCourse(absent, "");
      await plotCourse(absent.g, {});
    }
    if (state === "discarded") {
      scriptCourse(absent, valid());
      await plotCourse(absent.g, {});
      discardCourse(absent.g, {});
    }
    assert.throws(() => showCourse(absent.g), (error) => error instanceof Refusal && error.message === "there is no course to show");
    finish(absent);
  }
});

test("f16: all course decisions are galaxy-scoped and all resolutions preserve their via", async () => {
  const w = await worldWithStreams([]);
  const bad = courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] });
  scriptCourse(w, bad, { round: 1 });
  await plotCourse(w.g, {});
  scriptCourse(w, bad, { round: 2 });
  await plotCourse(w.g, {});
  scriptCourse(w, courseReply({ status: "QUESTIONS", overview: null, questions: "Which?" }), { round: 3 });
  await plotCourse(w.g, { via: "page" });
  scriptCourse(w, valid(), { round: 4 });
  await replotCourse(w.g, { note: "answer", via: "conversation" });
  discardCourse(w.g, {});
  const opened = events(w).filter((event) => event.kind === "decision.opened");
  assert.ok(opened.every((event) => event.payload.target_kind === "galaxy" && event.payload.target_id === ""));
  assert.deepEqual(opened.map((event) => event.payload.kind), ["course_rejected", "course_questions", "set_course"]);
  assert.deepEqual(events(w).filter((event) => event.kind === "decision.resolved").map((event) => [event.payload.outcome, event.payload.via]), [["replotted", "page"], ["replotted", "conversation"], ["discarded", "command"]]);
  finish(w);
});

test("f17: recording an older plotted voyage returns that voyage's own counts", async () => {
  const w = await worldWithStreams([]);
  scriptCourse(w, valid("one"), { round: 1 });
  const first = await plotCourse(w.g, {});
  scriptCourse(w, courseReply({ prospects: [courseProspect("two", { buildsOn: [] }), courseProspect("three", { buildsOn: ["two"] })], expedition: { prospects: ["two", "three"], why: "together" } }), { round: 2 });
  const second = await replotCourse(w.g, { note: "more" });
  const before = maxId(w);
  assert.deepEqual(recordCourse(w.g, "galaxy/course/1"), { outcome: "plotted", voyageId: "galaxy/course/1", decisionId: second.decisionId, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 }, notes: [] });
  assert.equal(maxId(w), before);
  assert.equal(first.decisionId, 1);
  finish(w);
});

test("h01: every rendered prompt has clean heading and placeholder layout", async () => {
  const empty = await worldWithStreams([]);
  const emptyPrompts = watch(empty);
  scriptCourse(empty, valid());
  await plotCourse(empty.g, {});
  const returned = await returnedWorld();
  const returnedPrompts = watch(returned);
  scriptCourse(returned, courseReply({ debrief: "account", prospects: [courseProspect("p9", { buildsOn: ["zz"] })] }), { round: 1 });
  await plotCourse(returned.g, { text: "the text" });
  scriptCourse(returned, courseReply({ debrief: "account", prospects: [courseProspect("p9", { buildsOn: [] })] }), { round: 2 });
  await plotCourse(returned.g, {});
  scriptCourse(returned, courseReply({ debrief: "account", prospects: [courseProspect("p8", { buildsOn: [] })] }), { round: 3 });
  await replotCourse(returned.g, { note: "smaller" });
  const sent = await sentWorld(["p1"]);
  const sentPrompts = watch(sent);
  scriptCourse(sent, valid("p2"), { round: 1 });
  await plotCourse(sent.g, {});
  scriptCourse(sent, valid("p3"), { round: 2 });
  await replotCourse(sent.g, { note: "smaller" });
  const prompts = [...emptyPrompts, ...returnedPrompts, ...sentPrompts];
  assert.equal(prompts.length, 6);
  for (const prompt of prompts) {
    const lines = prompt.split("\n");
    for (const [index, line] of lines.entries()) {
      if (!/^#{2,3} /.test(line)) continue;
      assert.equal(lines[index - 1], "");
      assert.equal(lines[index + 1], "");
    }
    assert.equal(prompt.includes("\n\n\n"), false);
    assert.equal(prompt.includes("{{"), false);
  }
  const factsAt = returnedPrompts[1].indexOf("## Facts to debrief");
  const historyAt = returnedPrompts[1].indexOf("## What came before");
  const taskAt = returnedPrompts[1].indexOf("## What to do");
  assert.ok(factsAt >= 0 && factsAt < historyAt && historyAt < taskAt);
  assert.equal(emptyPrompts[0].includes("## Facts to debrief"), false);
  assert.equal(emptyPrompts[0].includes("## What came before"), false);
  finish(empty);
  finish(returned);
  finish(sent);
});

test("h02: expedition prompt lines omit prospects put back on the frontier", async () => {
  const putBack = await sentWorld(["p1", "p2"]);
  putBackProspect(putBack.g, { id: "p1", note: "later" });
  const putBackPrompts = watch(putBack);
  scriptCourse(putBack, valid("p3"));
  await plotCourse(putBack.g, {});
  const putBackLines = putBackPrompts[0].split("\n");
  const putBackAt = putBackLines.indexOf("### Expedition out");
  assert.equal(putBackLines[putBackAt + 2], "E-1: p2");
  const frontierAt = putBackLines.indexOf("### Frontier, in order");
  const elsewhereAt = putBackLines.indexOf("### Away from the frontier");
  assert.ok(putBackLines.slice(frontierAt, elsewhereAt).includes("p1: Title p1"));
  finish(putBack);
  const sent = await sentWorld(["p1", "p2"]);
  const sentPrompts = watch(sent);
  scriptCourse(sent, valid("p3"));
  await plotCourse(sent.g, {});
  const sentLines = sentPrompts[0].split("\n");
  const sentAt = sentLines.indexOf("### Expedition out");
  assert.equal(sentLines[sentAt + 2], "E-1: p1, p2");
  finish(sent);
});

test("h03: waiting and replot refusals write nothing and replot observes rule five", async () => {
  const waiting = await worldWithStreams([]);
  scriptCourse(waiting, valid());
  await plotCourse(waiting.g, {});
  const waitingAt = maxId(waiting);
  await refused(() => plotCourse(waiting.g, {}), "a course is waiting: set it, plot it again with a note, or discard it");
  assert.equal(maxId(waiting), waitingAt);
  finish(waiting);
  const empty = await worldWithStreams([]);
  const emptyAt = maxId(empty);
  await refused(() => replotCourse(empty.g, { note: "again" }), "there is no course to plot again — plot one first");
  assert.equal(maxId(empty), emptyAt);
  finish(empty);
  const changed = await worldWithStreams([]);
  const original = changed.g.adapters.fake;
  scriptCourse(changed, courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] }), { round: 1 });
  await plotCourse(changed.g, {});
  changed.g.adapters.fake = { id: "fake", roles: ["course"], classify: () => "unknown", async *dispatch() {
    fs.writeFileSync(path.join(changed.dir, "owner-change.txt"), `${Date.now()}\n`);
    changed.git("add", "owner-change.txt");
    changed.git("commit", "-qm", "owner changes tree");
    throw new Error("backend broke");
  } };
  assert.deepEqual(await plotCourse(changed.g, {}), { outcome: "failed", voyageId: "galaxy/course/2", reason: "backend_failure" });
  const tree = pending(changed).find((decision) => decision.kind === "main_tree_changed");
  changed.g.adapters.fake = original;
  const message = `the galaxy has an unanswered main-tree question (decision ${tree.id}) — answer it first`;
  assert.equal(courseRefusal(changed.g, { replot: true }), message);
  const changedAt = maxId(changed);
  await refused(() => replotCourse(changed.g, { note: "again" }), message);
  assert.equal(maxId(changed), changedAt);
  finish(changed);
});

test("h04: set-aside races leave the discard event newest for valid and rejected replies", async () => {
  for (const raw of [valid(), courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] })]) {
    const w = await worldWithStreams([]);
    scriptCourse(w, raw);
    const planning = w.g.config.planning;
    const maximum = planning.max_prospects;
    let fired = false;
    Object.defineProperty(planning, "max_prospects", {
      configurable: true,
      get() {
        if (!fired && courseView(w.g).unrecorded) {
          fired = true;
          discardCourse(w.g, {});
        }
        return maximum;
      },
    });
    await refused(() => plotCourse(w.g, {}), "the course 'galaxy/course/1' was set aside before it was recorded");
    const newest = events(w).at(-1);
    assert.equal(newest.kind, "course.set_aside");
    assert.deepEqual(newest.payload, { outcome: "discarded" });
    assert.deepEqual(pending(w), []);
    finish(w);
  }
});

test("h05: a third check rejection replaces the second rejection decision", async () => {
  const w = await worldWithStreams([]);
  const bad = courseReply({ prospects: [courseProspect("p9", { buildsOn: ["zz"] })] });
  scriptCourse(w, bad, { round: 1 });
  await plotCourse(w.g, {});
  scriptCourse(w, bad, { round: 2 });
  const second = await plotCourse(w.g, {});
  assert.equal(pending(w).length, 1);
  scriptCourse(w, bad, { round: 3 });
  const third = await plotCourse(w.g, {});
  assert.equal(pending(w).length, 1);
  const decision = pending(w)[0];
  assert.equal(decision.kind, "course_rejected");
  assert.equal(decision.target_kind, "galaxy");
  assert.equal(decision.target_id, "");
  assert.equal(decision.id, third.decisionId);
  assert.notEqual(decision.id, second.decisionId);
  finish(w);
});
