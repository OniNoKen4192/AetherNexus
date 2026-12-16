// runVoyage for a system: the orchestrator at Fleet HQ draws the system's map (role map). The voyage is launched, flown and
// ended like any other, with the system standing where a moon or a planet stands, and with no ship: none is picked,
// commissioned, released or set adrift, and no ship event is ever written for it.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { makeGalaxy } from "../helpers.mjs";
import { appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { recordTreeWrite, runVoyage, systemFailEvents } from "../../dist/server/dispatch.js";
import { poolState } from "../../dist/server/limiter/pool.js";

const now = () => new Date().toISOString();
const drawn = (raw = "MAP: DRAWN\n") => ({ kind: "done", ts: now(), data: { report: { status: "DRAWN", raw }, session_id: "s-1" } });
const wall = () => ({ kind: "error", ts: now(), data: { classification: "rate_limited", message: "usage limit reached" } });
const adapterOf = (gen) => ({ id: "fake", roles: ["implement", "review", "plan", "map"], classify: () => "unknown", dispatch: gen });
const untilAborted = (signal) => new Promise((res) => (signal.aborted ? res() : signal.addEventListener("abort", res, { once: true })));
const waiting = () => adapterOf(async function* (_job, ctx) { await untilAborted(ctx.signal); });
const returning = () => adapterOf(async function* () { yield { kind: "text", ts: now(), data: { text: "reading" } }; yield drawn(); });

// One system with no planet assigned, and one planet's stream beside it for the tests that need a planet.
const world = (patch) => worldWithStreams([], patch);
const mapJob = (round = 1) => ({ role: "map", specPath: "", specText: "", prompt: "", round });
const draw = (w, extra = {}) => runVoyage(w.g, { role: "map", systemId: w.systemId, provider: "fake", worktree: w.dir, touch: [], recallPollMs: 20, job: mapJob(), ...extra });
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const kindsSince = (w, id) => since(w, id).map((e) => e.kind).filter((k) => k !== "voyage.event");
const voyage = (w, id) => w.g.db.get("voyages.byId", { id });
const pending = (w) => w.g.db.all("decisions.pending");
const noShip = (w, start) => {
  assert.deepEqual(w.g.db.all("ships.all"), [], "no ship exists");
  const events = since(w, start);
  assert.ok(!events.some((e) => e.kind.startsWith("ship.")), "no ship event");
  assert.ok(events.every((e) => e.ship_id === null), "no event names a ship");
};
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}

test("a drawing launches for a system and docks when it returns, with no ship", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const start = maxId(w);
  const out = await draw(w);
  assert.equal(out.done.data.report.status, "DRAWN"); assert.equal(out.parkReason, undefined);
  assert.equal(out.shipId, null); assert.equal(out.voyageId, `hq/${w.systemId}/map/1`); assert.equal(out.events, 2);
  assert.deepEqual(kindsSince(w, start), ["voyage.launched", "voyage.returned"]);
  const events = since(w, start);
  const launched = events.find((e) => e.kind === "voyage.launched");
  assert.deepEqual([launched.system_id, launched.planet_id, launched.moon_id, launched.task_id, launched.assignment_id, launched.ship_id, launched.provider], [w.systemId, null, null, null, null, null, "fake"]);
  assert.deepEqual(launched.payload, { role: "map", round: 1, provider: "fake", worktree: w.dir, owner_pid: process.pid });
  const returned = events.find((e) => e.kind === "voyage.returned");
  assert.deepEqual([returned.system_id, returned.payload.role, returned.payload.session_id, returned.payload.report.raw], [w.systemId, "map", "s-1", "MAP: DRAWN\n"]);
  const logged = events.filter((e) => e.kind === "voyage.event");
  assert.equal(logged.length, 2); assert.ok(logged.every((e) => e.system_id === w.systemId && e.voyage_id === out.voyageId));
  const row = voyage(w, out.voyageId);
  assert.deepEqual([row.status, row.ship_id, row.system_id, row.planet_id, row.moon_id, row.role, row.round], ["docked", null, w.systemId, null, null, "map", 1]);
  assert.equal(JSON.parse(row.report).raw, "MAP: DRAWN\n");
  noShip(w, start);
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []); assert.deepEqual(w.g.db.all("ships.stranded"), []);
  assert.deepEqual(pending(w), []);
  finish(w);
});

test("a repeated id gets a suffix; the round is the caller's", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const one = await draw(w); const two = await draw(w); const three = await draw(w, { job: mapJob(2) });
  assert.deepEqual([one.voyageId, two.voyageId, three.voyageId], [`hq/${w.systemId}/map/1`, `hq/${w.systemId}/map/1#2`, `hq/${w.systemId}/map/2`]);
  assert.deepEqual(w.g.db.all("voyages.mapBySystem", { system_id: w.systemId }).map((v) => v.id), [one.voyageId, two.voyageId, three.voyageId]);
  finish(w);
});

test("the model it is told to fly reaches the adapter and the launch record; the worktree and an empty touch list too", async () => {
  const w = await world((c) => { c.providers.fake.weights = { "m-frontier": "heavy", default: "light" }; });
  let seen; w.g.adapters.fake = adapterOf(async function* (job, ctx) { seen = { model: job.model, role: job.role, voyageId: job.voyageId, cwd: ctx.cwd, touch: ctx.touch }; yield drawn(); });
  const start = maxId(w);
  const out = await draw(w, { model: "m-frontier" });
  assert.deepEqual(seen, { model: "m-frontier", role: "map", voyageId: out.voyageId, cwd: w.dir, touch: [] });
  assert.equal(voyage(w, out.voyageId).model, "m-frontier");
  assert.equal(since(w, start).find((e) => e.kind === "voyage.launched").payload.model, "m-frontier");
  const plain = await draw(w, { job: mapJob(2) });
  assert.equal(seen.model, undefined); assert.equal(voyage(w, plain.voyageId).model, null);
  noShip(w, start);
  finish(w);
});

test("a fuel reading on the way is recorded for the system", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* () { yield { kind: "fuel", ts: now(), data: { window: "weekly", used: 0.4 } }; yield drawn(); });
  const start = maxId(w);
  await draw(w);
  const reading = since(w, start).find((e) => e.kind === "fuel.reading");
  assert.ok(reading, "the reading is stored");
  assert.deepEqual([reading.system_id, reading.planet_id, reading.ship_id, reading.provider], [w.systemId, null, null, "fake"]);
  finish(w);
});

test("a map role for a planet, and a plan role for a system, throw", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [] }]); w.g.adapters.fake = returning();
  const start = maxId(w);
  const base = { provider: "fake", worktree: w.dir, touch: [] };
  await assert.rejects(runVoyage(w.g, { ...base, role: "map", planetId: w.planetOf("a"), job: mapJob() }), /a 'map' voyage cannot fly for a planet/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "map", taskId: "T1", job: mapJob() }), /a 'map' voyage cannot fly for a moon/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "plan", systemId: w.systemId, job: { ...mapJob(), role: "plan" } }), /a 'plan' voyage cannot fly for a system/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "implement", systemId: w.systemId, job: { ...mapJob(), role: "implement" } }), /an 'implement' voyage cannot fly for a system/);
  await assert.rejects(runVoyage(w.g, { ...base, role: "map", systemId: w.systemId, planetId: w.planetOf("a"), job: mapJob() }), /cannot fly for/);
  await assert.rejects(draw(w, { systemId: "S-nope" }), (e) => e instanceof Refusal && /system 'S-nope' does not exist/.test(e.message));
  await assert.rejects(draw(w, { provider: "nobody" }), (e) => e instanceof Refusal && /provider 'nobody' is not configured/.test(e.message));
  assert.equal(maxId(w), start, "nothing was appended");
  finish(w);
});

test("it takes a flight slot and is refused by a full sky and by per_provider_max", async () => {
  for (const [patch, message] of [
    [(c) => { c.scheduler.max_concurrent_ships = 1; }, /1 voyage in flight — the limit is 1 \(scheduler\.max_concurrent_ships\)/],
    [(c) => { c.scheduler.per_provider_max = { fake: 1 }; }, /provider 'fake' is at its limit of 1/],
  ]) {
    const w = await world(patch); w.g.adapters.fake = waiting();
    const ac = new AbortController();
    const first = draw(w, { signal: ac.signal });
    await sleep(30);
    assert.deepEqual(w.g.db.all("voyages.inFlight").map((v) => v.role), ["map"]);
    const before = maxId(w);
    await assert.rejects(draw(w, { job: mapJob(2) }), (e) => e instanceof Refusal && message.test(e.message));
    assert.equal(maxId(w), before, "a refused launch appends nothing");
    ac.abort(); await first;
    finish(w);
  }
});

test("a drawing in flight keeps a survey on the ground when the sky is full, and the other way round", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [] }], (c) => { c.scheduler.max_concurrent_ships = 1; }); w.g.adapters.fake = waiting();
  const survey = (extra = {}) => runVoyage(w.g, { role: "plan", planetId: w.planetOf("a"), provider: "fake", worktree: w.dir, touch: [], recallPollMs: 20, job: { ...mapJob(), role: "plan" }, ...extra });
  let ac = new AbortController();
  let flying = draw(w, { signal: ac.signal }); await sleep(30);
  await assert.rejects(survey(), /1 voyage in flight/);
  ac.abort(); await flying;
  ac = new AbortController();
  flying = survey({ signal: ac.signal }); await sleep(30);
  await assert.rejects(draw(w, { job: mapJob(2) }), /1 voyage in flight/);
  ac.abort(); await flying;
  finish(w);
});

test("beforeLaunch events are written with the launch, and a throw refuses it", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const start = maxId(w);
  await draw(w, { beforeLaunch: () => [{ kind: "map.set_aside", system_id: w.systemId, payload: { outcome: "redrawn", note: "written with the launch" } }] });
  const first = since(w, start).filter((e) => e.kind !== "voyage.event").slice(0, 2);
  assert.deepEqual(first.map((e) => e.kind), ["map.set_aside", "voyage.launched"]);
  assert.equal(first[1].id, first[0].id + 1, "one transaction");
  const before = maxId(w); let dispatched = false;
  w.g.adapters.fake = adapterOf(async function* () { dispatched = true; yield drawn(); });
  await assert.rejects(draw(w, { job: mapJob(2), beforeLaunch: () => { throw new Refusal("not now"); } }), /not now/);
  assert.equal(maxId(w), before); assert.equal(dispatched, false);
  finish(w);
});

test("a ground stop on the system or on all traffic refuses the launch; one issued mid-flight recalls it", async () => {
  for (const [target, id, kind] of [["system", (w) => w.systemId, "system"], ["galaxy", () => undefined, "galaxy"]]) {
    const w = await world(); w.g.adapters.fake = waiting();
    const start = maxId(w);
    const flying = draw(w); await sleep(30);
    const mark = maxId(w);
    stopTraffic(w.g, { target, ...(id(w) ? { id: id(w) } : {}) });
    const out = await flying;
    assert.equal(out.parkReason, "recalled"); assert.equal(out.done, undefined); assert.equal(out.shipId, null);
    assert.deepEqual(kindsSince(w, mark), ["traffic.stopped", "voyage.recalled"]);
    const recalled = since(w, mark).find((e) => e.kind === "voyage.recalled");
    assert.equal(recalled.payload.stop.target_kind, kind); assert.equal(recalled.system_id, w.systemId);
    assert.equal(voyage(w, out.voyageId).status, "recalled");
    assert.deepEqual(pending(w), [], "a recall asks nobody");
    assert.deepEqual(w.g.db.all("voyages.inFlight"), []);

    const before = maxId(w);
    await assert.rejects(draw(w, { job: mapJob(2) }), (e) => e instanceof Refusal && e.message.startsWith("ground stop on") && e.details.stop.target_kind === kind);
    assert.equal(maxId(w), before, "a refused launch appends nothing");
    noShip(w, start);
    finish(w);
  }
});

test("a stop on another system does not reach the drawing", async () => {
  const w = await world(); w.g.adapters.fake = adapterOf(async function* () { await sleep(120); yield drawn(); });
  const other = createSystem(w.g, { slug: "other", title: "Other", brief: "fixture", seed: 2 }).systemId;
  stopTraffic(w.g, { target: "system", id: other });
  const out = await draw(w);
  assert.ok(out.done); assert.equal(voyage(w, out.voyageId).status, "docked");
  finish(w);
});

test("a done reported in the same instant as a stop counts as returned, never both", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* () { stopTraffic(w.g, { target: "system", id: w.systemId }); yield drawn(); });
  const start = maxId(w);
  const out = await draw(w, { recallPollMs: 5 });
  assert.ok(out.done); assert.equal(voyage(w, out.voyageId).status, "docked");
  const kinds = kindsSince(w, start);
  assert.ok(kinds.includes("voyage.returned") && !kinds.includes("voyage.recalled"));
  finish(w);
});

test("a wall hit ends the drawing out of fuel; a second in a row opens rate_limited on the system", async () => {
  const w = await world(); w.g.adapters.fake = adapterOf(async function* () { yield wall(); });
  const start = maxId(w);
  const first = await draw(w);
  assert.equal(first.parkReason, "out_of_fuel"); assert.equal(first.shipId, null);
  assert.deepEqual(kindsSince(w, start), ["voyage.launched", "fuel.exhausted", "voyage.out_of_fuel"]);
  const exhausted = since(w, start).find((e) => e.kind === "fuel.exhausted");
  assert.deepEqual([exhausted.system_id, exhausted.planet_id, exhausted.moon_id, exhausted.provider, exhausted.payload.voyage_id], [w.systemId, null, null, "fake", first.voyageId]);
  assert.equal(voyage(w, first.voyageId).status, "out_of_fuel");
  assert.equal(poolState(w.g, "fake").state, "dry"); assert.deepEqual(pending(w), []);

  // another system's first hit is not this system's second
  const other = createSystem(w.g, { slug: "other", title: "Other", brief: "fixture", seed: 2 }).systemId;
  const elsewhere = await draw(w, { systemId: other }); assert.equal(elsewhere.parkReason, "out_of_fuel"); assert.deepEqual(pending(w), []);

  const mark = maxId(w);
  const second = await draw(w, { job: mapJob(2) });
  assert.equal(second.parkReason, "rate_limited");
  assert.deepEqual(kindsSince(w, mark), ["voyage.launched", "fuel.exhausted", "voyage.adrift", "decision.opened"]);
  const tail = since(w, mark).slice(-2);
  assert.equal(tail[1].id, tail[0].id + 1, "the voyage and the decision are one transaction");
  assert.equal(voyage(w, second.voyageId).status, "adrift");
  const decisions = pending(w);
  assert.equal(decisions.length, 1);
  assert.deepEqual([decisions[0].kind, decisions[0].target_kind, decisions[0].target_id], ["rate_limited", "system", w.systemId]);
  assert.equal(decisions[0].reasoning, `the drawing of the map of Waterfall hit the fake wall twice in a row (${second.voyageId}). Drawing it again is the reply.`);
  noShip(w, start);
  finish(w);
});

test("a returned drawing between two wall hits breaks the row", async () => {
  const w = await world();
  const hit = adapterOf(async function* () { yield wall(); });
  w.g.adapters.fake = hit; await draw(w);
  w.g.adapters.fake = returning(); await draw(w, { job: mapJob(2) });
  w.g.adapters.fake = hit; const third = await draw(w, { job: mapJob(3) });
  assert.equal(third.parkReason, "out_of_fuel"); assert.deepEqual(pending(w), []);
  finish(w);
});

test("a crash, a timeout and an interrupt end the drawing with map_failed on the system", async () => {
  const cases = [
    ["backend_failure", () => adapterOf(async function* () { throw new Error("socket hang up"); }), {}, "socket hang up"],
    ["backend_failure", () => adapterOf(async function* () { /* the stream ends without a result */ }), {}, "the stream ended without a result"],
    ["capacity", () => adapterOf(async function* () { yield { kind: "error", ts: now(), data: { classification: "capacity", message: "overloaded" } }; }), {}, "overloaded"],
    ["timeout", waiting, { timeoutMs: 40 }, "no result within 40 ms"],
    ["interrupted", waiting, { signal: AbortSignal.timeout(40) }, "the dispatching process was interrupted"],
  ];
  for (const [reason, adapter, extra, details] of cases) {
    const w = await world(); w.g.adapters.fake = adapter();
    const systemBefore = JSON.stringify(w.g.db.get("systems.byId", { id: w.systemId }));
    const start = maxId(w);
    const out = await draw(w, extra);
    assert.equal(out.parkReason, reason); assert.equal(out.shipId, null);
    assert.deepEqual(kindsSince(w, start), ["voyage.launched", "voyage.adrift", "decision.opened"], reason);
    const tail = since(w, start).slice(-2);
    assert.equal(tail[1].id, tail[0].id + 1, "the voyage and the decision are consecutive");
    assert.deepEqual([tail[0].system_id, tail[1].system_id], [w.systemId, w.systemId]);
    const row = voyage(w, out.voyageId);
    assert.equal(row.status, "adrift"); assert.deepEqual(JSON.parse(row.report).adrift, { reason, details });
    const [decision] = pending(w);
    assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["map_failed", "system", w.systemId]);
    assert.equal(decision.reasoning, `the drawing of the map of Waterfall failed (${out.voyageId}): ${reason} — ${details}. Drawing it again is the reply.`);
    assert.equal(JSON.stringify(w.g.db.get("systems.byId", { id: w.systemId })), systemBefore, "the system's row is not touched");
    assert.deepEqual(w.g.db.all("voyages.inFlight"), [], "it keeps no flight slot");
    noShip(w, start);
    finish(w);
  }
});

test("systemFailEvents: a reason without details, and an unknown system", async () => {
  const w = await world(); w.g.adapters.fake = waiting();
  const flying = draw(w, { signal: AbortSignal.timeout(2000) }); await sleep(30);
  const id = `hq/${w.systemId}/map/1`;
  const events = systemFailEvents(w.g, { systemId: w.systemId, voyageId: id, reason: "stale" });
  assert.deepEqual(events.map((e) => [e.kind, e.system_id, e.voyage_id ?? null, e.ship_id ?? null]), [["voyage.adrift", w.systemId, id, null], ["decision.opened", w.systemId, null, null]]);
  assert.deepEqual(events[0].payload, { reason: "stale" });
  assert.deepEqual(events[1].payload, { kind: "map_failed", target_kind: "system", target_id: w.systemId, reasoning: `the drawing of the map of Waterfall failed (${id}): stale. Drawing it again is the reply.` });
  assert.throws(() => systemFailEvents(w.g, { systemId: "S-nope", voyageId: id, reason: "stale" }), (e) => e instanceof Refusal && /does not exist/.test(e.message));
  // ended by hand while it flies: the voyage that comes back afterwards is left as it is
  appendAll(w.g.db, () => events);
  const out = await flying;
  assert.equal(out.done, undefined); assert.equal(out.parkReason, "stale");
  assert.equal(voyage(w, id).status, "adrift"); assert.equal(pending(w).length, 1);
  finish(w);
});

test("a drawing someone else ended while it flew is left as it is, even when it brings a map back", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* (job) {
    appendAll(w.g.db, () => systemFailEvents(w.g, { systemId: w.systemId, voyageId: job.voyageId, reason: "stale", details: "ended by hand" }));
    yield drawn();
  });
  const out = await draw(w);
  assert.equal(out.done, undefined); assert.equal(out.parkReason, "stale");
  assert.equal(voyage(w, out.voyageId).status, "adrift");
  assert.ok(!w.g.db.all("events.byVoyage", { voyage_id: out.voyageId }).some((e) => e.kind === "voyage.returned"));
  assert.equal(pending(w).length, 1);
  finish(w);
});

test("a commit to the main tree during the drawing asks the system, and the voyage still docks", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* () {
    fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n"); w.git("add", "stray.txt"); w.git("commit", "-qm", "the owner commits mid-drawing");
    yield drawn();
  });
  const head = w.g.git.headSha();
  const start = maxId(w);
  const out = await draw(w);
  assert.ok(out.done); assert.equal(voyage(w, out.voyageId).status, "docked");
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["main_tree_changed", "system", w.systemId]);
  const why = JSON.parse(decision.reasoning);
  assert.equal(why.voyage_id, out.voyageId); assert.equal(why.head_before, head); assert.notEqual(why.head_after, head);
  const opened = since(w, start).find((e) => e.kind === "decision.opened");
  assert.deepEqual([opened.system_id, opened.planet_id, opened.moon_id, opened.task_id], [w.systemId, null, null, null]);
  assert.deepEqual(kindsSince(w, start), ["voyage.launched", "decision.opened", "voyage.returned"]);
  finish(w);
});

test("an uncommitted stray is asked about; a path the server recorded with tree.written is not", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* () {
    recordTreeWrite(w.g, ["docs/ours.md"]);
    fs.mkdirSync(path.join(w.dir, "docs"), { recursive: true }); fs.writeFileSync(path.join(w.dir, "docs", "ours.md"), "ours\n");
    yield drawn();
  });
  await draw(w);
  assert.deepEqual(pending(w), [], "the server's own write is excused");
  w.g.adapters.fake = adapterOf(async function* () { fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n"); yield drawn(); });
  await draw(w, { job: mapJob(2) });
  const [decision] = pending(w);
  assert.deepEqual([decision.target_kind, decision.target_id], ["system", w.systemId]); assert.deepEqual(JSON.parse(decision.reasoning).appeared, ["stray.txt"]);
  finish(w);
});

test("creating a system by hand succeeds when the default landing branch exists", async () => {
  const w = await world();
  const out = createSystem(w.g, { slug: "first", title: "T", brief: "b" });
  assert.ok(out.systemId);
  finish(w);
});

test("creating a system by hand refuses a missing merge branch before recording it", async () => {
  const w = await world(); w.git("branch", "-m", "master");
  const before = w.g.db.all("events.all").filter((event) => event.kind === "system.created").length;
  assert.throws(
    () => createSystem(w.g, { slug: "first", title: "T", brief: "b" }),
    (error) => error instanceof Refusal
      && error.message === "the galaxy's branch 'main' does not exist, so no system is created: rename your branch (git branch -m main) or set landing.branch to the branch systems land on",
  );
  assert.equal(w.g.db.all("events.all").filter((event) => event.kind === "system.created").length, before);
  finish(w);
});

test("creating a system by hand does not require a local pull-request landing branch", async () => {
  const w = await world((c) => { c.landing = { via: "pull_request" }; }); w.git("branch", "-m", "master");
  const out = createSystem(w.g, { slug: "first", title: "T", brief: "b" });
  assert.ok(out.systemId);
  finish(w);
});

test("creating a system by hand accepts the configured merge branch", async () => {
  const w = await makeGalaxy((c) => { c.roles = { implement: ["fake"], review: ["fake"] }; c.landing = { branch: "master" }; });
  w.git("branch", "-m", "master");
  const out = createSystem(w.g, { slug: "first", title: "T", brief: "b" });
  assert.ok(out.systemId);
  finish(w);
});

test("creating a system from a supplied base does not check the merge branch", async () => {
  const w = await world(); const baseSha = w.g.git.headSha(); w.git("branch", "-m", "master");
  const out = createSystem(w.g, { slug: "first", title: "T", brief: "b", baseSha });
  assert.equal(out.baseSha, baseSha);
  finish(w);
});
