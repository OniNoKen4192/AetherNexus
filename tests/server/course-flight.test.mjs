// runVoyage for the galaxy: the orchestrator plots a course (role course). The voyage is launched, flown and ended like any
// other, with nothing standing where a moon, a planet or a system stands: no place is on its events, no ship is picked,
// commissioned, released or set adrift, and only a stop on all traffic covers it.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { DEFAULT_CONFIG, normalizeConfig, validateConfig } from "../../dist/config/schema.js";
import { roleWord, reasonWord, voyageStatusWord } from "../../dist/core/words.js";
import { Refusal } from "../../dist/server/errors.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { galaxyFailEvents, recordTreeWrite, runVoyage } from "../../dist/server/dispatch.js";
import { poolState } from "../../dist/server/limiter/pool.js";
import { chooseProvider } from "../../dist/server/limiter/limiter.js";

const now = () => new Date().toISOString();
const RAW = "COURSE: PLOTTED\n";
const plotted = (raw = RAW) => ({ kind: "done", ts: now(), data: { report: { raw }, session_id: "s-1" } });
const wall = () => ({ kind: "error", ts: now(), data: { classification: "rate_limited", message: "usage limit reached" } });
const adapterOf = (gen) => ({ id: "fake", roles: ["course"], classify: () => "unknown", dispatch: gen });
const untilAborted = (signal) => new Promise((res) => (signal.aborted ? res() : signal.addEventListener("abort", res, { once: true })));
const waiting = () => adapterOf(async function* (_job, ctx) { await untilAborted(ctx.signal); });
const returning = () => adapterOf(async function* () { yield { kind: "text", ts: now(), data: { text: "reading" } }; yield plotted(); });

// One system with no planet assigned: the galaxy's course flies beside it.
const world = (patch) => worldWithStreams([], patch);
const courseJob = (round = 1, prompt = "") => ({ role: "course", specPath: "", specText: "", prompt, round });
const plot = (w, extra = {}) => runVoyage(w.g, { role: "course", galaxy: true, provider: "fake", worktree: w.dir, touch: [], recallPollMs: 20, job: courseJob(), ...extra });
const drawing = (w) => runVoyage(w.g, { role: "map", systemId: w.systemId, provider: "fake", worktree: w.dir, touch: [], job: { ...courseJob(), role: "map" } });
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const kindsSince = (w, id) => since(w, id).map((e) => e.kind).filter((k) => k !== "voyage.event");
const voyage = (w, id) => w.g.db.get("voyages.byId", { id });
const pending = (w) => w.g.db.all("decisions.pending");
const NOWHERE = [null, null, null, null, null, null];
const noShipNoPlace = (w, start) => {
  assert.deepEqual(w.g.db.all("ships.all"), [], "no ship exists");
  const events = since(w, start);
  assert.ok(!events.some((e) => e.kind.startsWith("ship.")), "no ship event");
  for (const e of events) assert.deepEqual([e.system_id, e.planet_id, e.moon_id, e.task_id, e.assignment_id, e.ship_id], NOWHERE, `${e.kind} names no place and no ship`);
};
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}

test("a plotting launches for the galaxy and docks when it returns, with no ship and no place", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const start = maxId(w);
  const out = await plot(w);
  assert.deepEqual(out.done.data.report, { raw: RAW }); assert.equal(out.parkReason, undefined);
  assert.equal(out.shipId, null); assert.equal(out.voyageId, "galaxy/course/1"); assert.equal(out.events, 2);
  assert.deepEqual(kindsSince(w, start), ["voyage.launched", "voyage.returned"]);
  const events = since(w, start);
  const launched = events.find((e) => e.kind === "voyage.launched");
  assert.equal(launched.provider, "fake");
  assert.deepEqual(launched.payload, { role: "course", round: 1, provider: "fake", worktree: w.dir, owner_pid: process.pid });
  const returned = events.find((e) => e.kind === "voyage.returned");
  assert.deepEqual([returned.payload.role, returned.payload.session_id, returned.payload.report.raw], ["course", "s-1", RAW]);
  const row = voyage(w, out.voyageId);
  assert.deepEqual([row.status, row.ship_id, row.system_id, row.planet_id, row.moon_id, row.task_id, row.assignment_id, row.role, row.round], ["docked", null, null, null, null, null, null, "course", 1]);
  assert.equal(JSON.parse(row.report).raw, RAW);
  noShipNoPlace(w, start);
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []); assert.deepEqual(w.g.db.all("ships.stranded"), []);
  assert.deepEqual(pending(w), []);
  finish(w);
});

test("a repeated id gets a suffix; the round is the caller's; voyages.courseAll lists them oldest first", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const one = await plot(w); const two = await plot(w); const three = await plot(w, { job: courseJob(2) });
  assert.deepEqual([one.voyageId, two.voyageId, three.voyageId], ["galaxy/course/1", "galaxy/course/1#2", "galaxy/course/2"]);
  assert.deepEqual(w.g.db.all("voyages.courseAll").map((v) => v.id), [one.voyageId, two.voyageId, three.voyageId]);
  assert.deepEqual(w.g.db.all("voyages.mapBySystem", { system_id: w.systemId }), [], "it is not a drawing");
  finish(w);
});

test("the model it is told to fly reaches the adapter and the launch record; a fuel reading is recorded for no place", async () => {
  const w = await world();
  let seen; w.g.adapters.fake = adapterOf(async function* (job, ctx) {
    seen = { model: job.model, role: job.role, voyageId: job.voyageId, cwd: ctx.cwd, touch: ctx.touch };
    yield { kind: "fuel", ts: now(), data: { window: "weekly", used: 0.4 } }; yield plotted();
  });
  const start = maxId(w);
  const out = await plot(w, { model: "m-frontier" });
  assert.deepEqual(seen, { model: "m-frontier", role: "course", voyageId: out.voyageId, cwd: w.dir, touch: [] });
  assert.equal(voyage(w, out.voyageId).model, "m-frontier");
  const reading = since(w, start).find((e) => e.kind === "fuel.reading");
  assert.ok(reading, "the reading is stored"); assert.equal(reading.provider, "fake");
  noShipNoPlace(w, start);
  finish(w);
});

test("a role and a target that disagree throw, and nothing is appended", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [] }]); w.g.adapters.fake = returning();
  const start = maxId(w);
  const base = { provider: "fake", worktree: w.dir, touch: [] };
  await assert.rejects(runVoyage(w.g, { ...base, role: "course", systemId: w.systemId, job: courseJob() }), /a 'course' voyage cannot fly for a system/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "course", planetId: w.planetOf("a"), job: courseJob() }), /a 'course' voyage cannot fly for a planet/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "course", job: courseJob() }), /a 'course' voyage cannot fly for nothing/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "map", job: { ...courseJob(), role: "map" } }), /a 'map' voyage cannot fly for nothing/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "map", galaxy: true, job: { ...courseJob(), role: "map" } }), /a 'map' voyage cannot fly for the galaxy/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "implement", galaxy: true, job: { ...courseJob(), role: "implement" } }), /an 'implement' voyage cannot fly for the galaxy/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "course", galaxy: true, systemId: w.systemId, job: courseJob() }), /cannot fly for/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "course", galaxy: false, job: courseJob() }), /cannot fly for/);
  await assert.rejects(plot(w, { provider: "nobody" }), (e) => e instanceof Refusal && /provider 'nobody' is not configured/.test(e.message));
  assert.equal(maxId(w), start, "nothing was appended");
  finish(w);
});

test("it takes a flight slot and is refused by a full sky and by per_provider_max; it keeps a drawing on the ground", async () => {
  for (const [patch, message] of [
    [(c) => { c.scheduler.max_concurrent_ships = 1; }, /1 voyage in flight — the limit is 1 \(scheduler\.max_concurrent_ships\)/],
    [(c) => { c.scheduler.per_provider_max = { fake: 1 }; }, /provider 'fake' is at its limit of 1/],
  ]) {
    const w = await world(patch); w.g.adapters.fake = waiting();
    const ac = new AbortController();
    const first = plot(w, { signal: ac.signal });
    await sleep(30);
    assert.deepEqual(w.g.db.all("voyages.inFlight").map((v) => v.role), ["course"]);
    const before = maxId(w);
    await assert.rejects(plot(w, { job: courseJob(2) }), (e) => e instanceof Refusal && message.test(e.message));
    await assert.rejects(drawing(w), (e) => e instanceof Refusal && message.test(e.message));
    assert.equal(maxId(w), before, "a refused launch appends nothing");
    ac.abort(); await first;
    finish(w);
  }
});

test("beforeLaunch events are written with the launch, and a throw refuses it", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const start = maxId(w);
  await plot(w, { beforeLaunch: () => [{ kind: "course.requested", payload: { round: 1, asked_by: "owner", text: "a product" } }] });
  const first = since(w, start).filter((e) => e.kind !== "voyage.event").slice(0, 2);
  assert.deepEqual(first.map((e) => e.kind), ["course.requested", "voyage.launched"]);
  assert.equal(first[1].id, first[0].id + 1, "one transaction");
  assert.deepEqual(w.g.db.all("events.courseLog").map((e) => e.kind), ["course.requested"]);
  const before = maxId(w); let dispatched = false;
  w.g.adapters.fake = adapterOf(async function* () { dispatched = true; yield plotted(); });
  await assert.rejects(plot(w, { job: courseJob(2), beforeLaunch: () => { throw new Refusal("not now"); } }), /not now/);
  assert.equal(maxId(w), before); assert.equal(dispatched, false);
  finish(w);
});

test("a stop on all traffic refuses the launch, and one issued mid-flight recalls it", async () => {
  const w = await world(); w.g.adapters.fake = waiting();
  const flying = plot(w); await sleep(30);
  const mark = maxId(w);
  stopTraffic(w.g, { target: "galaxy" });
  const out = await flying;
  assert.equal(out.parkReason, "recalled"); assert.equal(out.done, undefined); assert.equal(out.shipId, null);
  assert.deepEqual(kindsSince(w, mark), ["traffic.stopped", "voyage.recalled"]);
  const recalled = since(w, mark).find((e) => e.kind === "voyage.recalled");
  assert.equal(recalled.payload.stop.target_kind, "galaxy");
  assert.deepEqual([recalled.system_id, recalled.planet_id, recalled.moon_id, recalled.ship_id], [null, null, null, null]);
  assert.equal(voyage(w, out.voyageId).status, "recalled");
  assert.deepEqual(pending(w), [], "a recall asks nobody");
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  const before = maxId(w);
  await assert.rejects(plot(w, { job: courseJob(2) }), (e) => e instanceof Refusal && e.message.startsWith("ground stop on") && e.details.stop.target_kind === "galaxy");
  assert.equal(maxId(w), before, "a refused launch appends nothing");
  assert.deepEqual(w.g.db.all("ships.all"), []);
  finish(w);
});

test("a stop on a system neither refuses nor recalls the plotting", async () => {
  const w = await world(); w.g.adapters.fake = adapterOf(async function* () { await sleep(120); yield plotted(); });
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const out = await plot(w);
  assert.ok(out.done); assert.equal(voyage(w, out.voyageId).status, "docked");
  finish(w);
});

test("a wall hit ends the plotting out of fuel; a second in a row opens rate_limited on the galaxy", async () => {
  const w = await world(); w.g.adapters.fake = adapterOf(async function* () { yield wall(); });
  const start = maxId(w);
  const first = await plot(w);
  assert.equal(first.parkReason, "out_of_fuel"); assert.equal(first.shipId, null);
  assert.deepEqual(kindsSince(w, start), ["voyage.launched", "fuel.exhausted", "voyage.out_of_fuel"]);
  const exhausted = since(w, start).find((e) => e.kind === "fuel.exhausted");
  assert.deepEqual([exhausted.provider, exhausted.payload.voyage_id], ["fake", first.voyageId]);
  assert.equal(voyage(w, first.voyageId).status, "out_of_fuel");
  assert.equal(poolState(w.g, "fake").state, "dry"); assert.deepEqual(pending(w), []);
  noShipNoPlace(w, start);

  // a drawing's wall hit in between is the system's, not the galaxy's
  const between = await drawing(w);
  assert.equal(between.parkReason, "out_of_fuel"); assert.deepEqual(pending(w), []);

  const mark = maxId(w);
  const second = await plot(w, { job: courseJob(2) });
  assert.equal(second.parkReason, "rate_limited");
  assert.deepEqual(kindsSince(w, mark), ["voyage.launched", "fuel.exhausted", "voyage.adrift", "decision.opened"]);
  const tail = since(w, mark).slice(-2);
  assert.equal(tail[1].id, tail[0].id + 1, "the voyage and the decision are one transaction");
  assert.equal(voyage(w, second.voyageId).status, "adrift");
  const decisions = pending(w);
  assert.equal(decisions.length, 1);
  assert.deepEqual([decisions[0].kind, decisions[0].target_kind, decisions[0].target_id], ["rate_limited", "galaxy", ""]);
  assert.equal(decisions[0].reasoning, `plotting the course hit the fake wall twice in a row (${second.voyageId}). Plotting it again is the reply.`);
  noShipNoPlace(w, mark);
  finish(w);
});

test("a returned plotting between two wall hits breaks the row", async () => {
  const w = await world();
  const hit = adapterOf(async function* () { yield wall(); });
  w.g.adapters.fake = hit; await plot(w);
  w.g.adapters.fake = returning(); await plot(w, { job: courseJob(2) });
  w.g.adapters.fake = hit; const third = await plot(w, { job: courseJob(3) });
  assert.equal(third.parkReason, "out_of_fuel"); assert.deepEqual(pending(w), []);
  finish(w);
});

test("a crash, a timeout and an interrupt end the plotting with course_failed on the galaxy", async () => {
  const cases = [
    ["backend_failure", () => adapterOf(async function* () { throw new Error("socket hang up"); }), {}, "socket hang up"],
    ["backend_failure", () => adapterOf(async function* () { /* the stream ends without a result */ }), {}, "the stream ended without a result"],
    ["capacity", () => adapterOf(async function* () { yield { kind: "error", ts: now(), data: { classification: "capacity", message: "overloaded" } }; }), {}, "overloaded"],
    ["timeout", waiting, { timeoutMs: 40 }, "no result within 40 ms"],
    ["interrupted", waiting, { signal: AbortSignal.timeout(40) }, "the dispatching process was interrupted"],
  ];
  for (const [reason, adapter, extra, details] of cases) {
    const w = await world(); w.g.adapters.fake = adapter();
    const start = maxId(w);
    const out = await plot(w, extra);
    assert.equal(out.parkReason, reason); assert.equal(out.shipId, null);
    assert.deepEqual(kindsSince(w, start), ["voyage.launched", "voyage.adrift", "decision.opened"], reason);
    const tail = since(w, start).slice(-2);
    assert.equal(tail[1].id, tail[0].id + 1, "the voyage and the decision are consecutive");
    const row = voyage(w, out.voyageId);
    assert.equal(row.status, "adrift"); assert.deepEqual(JSON.parse(row.report).adrift, { reason, details });
    const [decision] = pending(w);
    assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["course_failed", "galaxy", ""]);
    assert.equal(decision.reasoning, `plotting the course failed (${out.voyageId}): ${reason} — ${details}. Plotting it again is the reply.`);
    assert.deepEqual(w.g.db.all("voyages.inFlight"), [], "it keeps no flight slot");
    noShipNoPlace(w, start);
    finish(w);
  }
});

test("galaxyFailEvents: a reason without details; a plotting ended by hand while it flew is left as it is", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* (job) {
    const events = galaxyFailEvents(w.g, { voyageId: job.voyageId, reason: "stale" });
    assert.deepEqual(events.map((e) => [e.kind, e.system_id ?? null, e.voyage_id ?? null, e.ship_id ?? null]), [["voyage.adrift", null, job.voyageId, null], ["decision.opened", null, null, null]]);
    assert.deepEqual(events[0].payload, { reason: "stale" });
    assert.deepEqual(events[1].payload, { kind: "course_failed", target_kind: "galaxy", target_id: "", reasoning: `plotting the course failed (${job.voyageId}): stale. Plotting it again is the reply.` });
    appendAll(w.g.db, () => events);
    yield plotted();
  });
  const out = await plot(w);
  assert.equal(out.done, undefined); assert.equal(out.parkReason, "stale");
  assert.equal(voyage(w, out.voyageId).status, "adrift");
  assert.ok(!w.g.db.all("events.byVoyage", { voyage_id: out.voyageId }).some((e) => e.kind === "voyage.returned"));
  assert.equal(pending(w).length, 1);
  finish(w);
});

test("a change to the main tree during the plotting asks the galaxy, and the voyage still docks; the server's own write is excused", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* () {
    recordTreeWrite(w.g, ["docs/ours.md"]);
    fs.mkdirSync(path.join(w.dir, "docs"), { recursive: true }); fs.writeFileSync(path.join(w.dir, "docs", "ours.md"), "ours\n");
    yield plotted();
  });
  await plot(w);
  assert.deepEqual(pending(w), [], "the server's own write is excused");
  w.g.adapters.fake = adapterOf(async function* () {
    fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n"); w.git("add", "stray.txt"); w.git("commit", "-qm", "the owner commits mid-plot");
    yield plotted();
  });
  const head = w.g.git.headSha();
  const start = maxId(w);
  const out = await plot(w, { job: courseJob(2) });
  assert.ok(out.done); assert.equal(voyage(w, out.voyageId).status, "docked");
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["main_tree_changed", "galaxy", ""]);
  const why = JSON.parse(decision.reasoning);
  assert.equal(why.voyage_id, out.voyageId); assert.equal(why.head_before, head); assert.notEqual(why.head_after, head);
  assert.deepEqual(kindsSince(w, start), ["voyage.launched", "decision.opened", "voyage.returned"]);
  noShipNoPlace(w, start);
  finish(w);
});

test("the fake provider flies course.json, or course-<round>.json when the prompt's first line names a round with a script", async () => {
  const w = await world();
  const out = await plot(w, { job: courseJob(1, "COURSE FOR THE GALAXY: round 1\n") });
  assert.match(out.done.data.report.raw, /^COURSE: PLOTTED\n[\s\S]*=== PROSPECT next-step ===/);
  assert.deepEqual(Object.keys(out.done.data.report), ["raw"]);
  fs.writeFileSync(path.join(w.scriptsDir, "course-2.json"), JSON.stringify({ name: "course-2", role: "course", steps: [{ done: { course: "COURSE: QUESTIONS\n=== QUESTIONS ===\nWhich market?" } }] }));
  const two = await plot(w, { job: courseJob(2, "COURSE FOR THE GALAXY: round 2\n") });
  assert.equal(two.done.data.report.raw, "COURSE: QUESTIONS\n=== QUESTIONS ===\nWhich market?");
  const three = await plot(w, { job: courseJob(3, "COURSE FOR THE GALAXY: round 3\n") });
  assert.match(three.done.data.report.raw, /next-step/, "no script for round 3: the default");
  finish(w);
});

test("config: roles.course defaults to the review order and planning.max_prospects to 20; both validate", () => {
  const config = (patch) => { const value = structuredClone(DEFAULT_CONFIG); patch?.(value); return value; };
  assert.deepEqual(DEFAULT_CONFIG.roles.course, ["claude", "fake"]); assert.equal(DEFAULT_CONFIG.planning.max_prospects, 20);
  assert.deepEqual(validateConfig(DEFAULT_CONFIG), []);
  const older = config((c) => { c.providers = { a: { adapter: "fake" }, b: { adapter: "fake" } }; c.roles = { implement: ["a"], review: ["b", "a"] }; c.planning = { max_tasks: 7 }; });
  assert.deepEqual(validateConfig(older), [], "a file from before this piece is valid");
  const normalized = normalizeConfig(older);
  assert.deepEqual(normalized.roles.course, ["b", "a"]); assert.notStrictEqual(normalized.roles.course, normalized.roles.review);
  assert.deepEqual(normalized.planning, { max_tasks: 7, max_streams: 6, max_prospects: 20 });
  assert.deepEqual(normalizeConfig(config((c) => { c.roles.course = ["fake"]; })).roles.course, ["fake"]);
  assert.equal(normalizeConfig(config((c) => { c.planning.max_prospects = 3; })).planning.max_prospects, 3);
  assert.ok(validateConfig(config((c) => { c.roles.course = ["nope"]; })).includes("roles.course names unknown provider 'nope'"));
  assert.ok(validateConfig(config((c) => { c.roles.course = "a"; })).some((error) => error.includes("roles.course") && error.includes("array of strings")));
  for (const value of [0, 1.5, "3"]) assert.ok(validateConfig(config((c) => { c.planning.max_prospects = value; })).includes("'planning.max_prospects' must be an integer >= 1"));
});

test("an empty roles.course is treated as the other roles' empty lists are: no provider to choose", async () => {
  const w = await world((c) => { c.roles = { ...c.roles, course: [], map: [] }; });
  assert.deepEqual(chooseProvider(w.g, { role: "course", tier: null, mayRefuel: false }), { kind: "none", message: "no provider is configured for the course role" });
  assert.deepEqual(chooseProvider(w.g, { role: "map", tier: null, mayRefuel: false }), { kind: "none", message: "no provider is configured for the map role" });
  w.cleanup();
});

test("words: the role, a returned course voyage and the galaxy's decision kinds", () => {
  assert.equal(roleWord("course"), "course"); assert.equal(voyageStatusWord("docked", "course"), "returned");
  assert.deepEqual(["set_course", "course_rejected", "course_questions", "course_failed"].map(reasonWord), ["set the course", "course rejected", "questions about the course", "plotting failed"]);
});
