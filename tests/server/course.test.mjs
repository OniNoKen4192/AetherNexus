import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { sentWorld, sight } from "../fixtures/frontier.mjs";
import { courseProspect, courseReply, returnedWorld, scriptCourse } from "../fixtures/course.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { parseCourse } from "../../dist/validate/course-check.js";
import { Refusal } from "../../dist/server/errors.js";
import { courseView } from "../../dist/server/commands/course-state.js";
import { expeditionFacts, factsText } from "../../dist/server/commands/expedition-facts.js";
import { putBackProspect } from "../../dist/server/commands/expedition.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { courseRefusal, discardCourse, galaxyWorktree, plotCourse, replotCourse, showCourse } from "../../dist/server/commands/course.js";

const valid = (id = "next") => courseReply({ prospects: [courseProspect(id, { buildsOn: [] })] });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
const courses = (w) => events(w).filter((e) => e.kind.startsWith("course."));
const pending = (w) => w.g.db.all("decisions.pending");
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
  const live = await worldWithStreams([]), adapter = live.g.adapters.fake, ac = new AbortController(); live.g.adapters.fake = { ...adapter, async *dispatch(_j, ctx) { await new Promise((r) => ctx.signal.addEventListener("abort", r, { once: true })); } }; const flight = plotCourse(live.g, { signal: ac.signal }); await sleep(80); await refused(() => plotCourse(live.g, {}), "a course is being plotted"); ac.abort(); await flight; finish(live);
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
  const live = await worldWithStreams([]), adapter = live.g.adapters.fake, ac = new AbortController(); live.g.adapters.fake = { ...adapter, async *dispatch(_j, ctx) { await new Promise((r) => ctx.signal.addEventListener("abort", r, { once: true })); } }; const flight = plotCourse(live.g, { signal: ac.signal }); await sleep(80); assert.throws(() => discardCourse(live.g, {}), /a course is being plotted — issue a ground stop on all traffic to end the plotting, then discard/); ac.abort(); await flight; finish(live);
});

test("11: a set-aside race records nothing", async () => {
  const w = await worldWithStreams([]); scriptCourse(w, valid()); const planning = w.g.config.planning, max = planning.max_prospects; let fired = false; Object.defineProperty(planning, "max_prospects", { configurable: true, get() { if (!fired && courseView(w.g).unrecorded) { fired = true; discardCourse(w.g, {}); } return max; } }); await assert.rejects(plotCourse(w.g, {}), (e) => e instanceof Refusal && e.message === "the course 'galaxy/course/1' was set aside before it was recorded"); assert.equal(fired, true); const aside = courses(w).find((e) => e.kind === "course.set_aside"); assert.deepEqual(courses(w).filter((e) => e.id > aside.id && ["course.plotted", "course.rejected"].includes(e.kind)), []); finish(w);
});

test("12: the galaxy checkout follows the landed head and handles recreation and fetch failure", async () => {
  const w = await worldWithStreams([]), head = w.git("rev-parse", "HEAD"); assert.equal(galaxyWorktree(w.g).sha, head); fs.rmSync(w.g.paths.worktrees + "/galaxy", { recursive: true, force: true }); scriptCourse(w, valid()); await plotCourse(w.g, {}); assert.ok(fs.existsSync(w.g.paths.worktrees + "/galaxy")); assert.equal(w.g.git.revParse("HEAD"), head); finish(w);
  const remote = await worldWithStreams([], (c) => { c.landing = { via: "pull_request", remote: "missing", branch: "main" }; }), n = events(remote).length; await assert.rejects(plotCourse(remote.g, {}), (e) => e instanceof Refusal && /^missing\/main could not be fetched, so no course is plotted: /.test(e.message)); assert.equal(events(remote).length, n); finish(remote);
});

test("13: showing a course prints facts before round-trippable course text", async () => {
  const none = await worldWithStreams([]); assert.throws(() => showCourse(none.g), /there is no course to show/); finish(none); const w = await returnedWorld(), reply = courseReply({ debrief: "account", prospects: [courseProspect("p3", { buildsOn: [] })] }); scriptCourse(w, reply); await plotCourse(w.g, {}); const shown = showCourse(w.g), factsAt = shown.indexOf("The expedition, as recorded:"), courseAt = shown.indexOf("COURSE: PLOTTED"); assert.ok(factsAt >= 0 && factsAt < courseAt); assert.ok(shown.includes(factsText(expeditionFacts(w.g, "E-1")))); const actual = parseCourse(shown.slice(courseAt)), expected = parseCourse(reply); assert.deepEqual({ ...actual, findings: [] }, expected); finish(w);
});

test("14: course decisions and resolutions are galaxy-scoped and preserve via", async () => {
  const w = await worldWithStreams([]); scriptCourse(w, valid("one"), { round: 1 }); const one = await plotCourse(w.g, {}); scriptCourse(w, valid("two"), { round: 2 }); const two = await replotCourse(w.g, { note: "again", via: "conversation" }); discardCourse(w.g, { via: "page" }); for (const id of [one.decisionId, two.decisionId]) { const d = w.g.db.get("decisions.byId", { id }); assert.deepEqual([d.target_kind, d.target_id], ["galaxy", ""]); } assert.deepEqual(events(w).filter((e) => e.kind === "decision.resolved").map((e) => e.payload.via), ["conversation", "page"]); finish(w);
});
