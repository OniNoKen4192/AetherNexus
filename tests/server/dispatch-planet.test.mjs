// runVoyage for a planet: a survey ship (role plan) is launched, flown and ended with the planet standing where a moon
// stands for a delivery. No moon event is ever written for it.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { planetParkEvents, recordTreeWrite, runVoyage } from "../../dist/server/dispatch.js";
import { poolState } from "../../dist/server/limiter/pool.js";

const now = () => new Date().toISOString();
const charted = (raw = "SURVEY: CHARTED\n") => ({ kind: "done", ts: now(), data: { report: { status: "CHARTED", raw }, session_id: "s-1" } });
const wall = () => ({ kind: "error", ts: now(), data: { classification: "rate_limited", message: "usage limit reached" } });
const adapterOf = (gen) => ({ id: "fake", roles: ["implement", "review", "plan"], classify: () => "unknown", dispatch: gen });
const untilAborted = (signal) => new Promise((res) => (signal.aborted ? res() : signal.addEventListener("abort", res, { once: true })));
const waiting = () => adapterOf(async function* (_job, ctx) { await untilAborted(ctx.signal); });
const returning = () => adapterOf(async function* () { yield { kind: "text", ts: now(), data: { text: "reading" } }; yield charted(); });

const world = (patch) => worldWithStreams([{ id: "a", moons: [] }, { id: "b", moons: [] }], patch);
const survey = (w, stream, extra = {}) => runVoyage(w.g, {
  role: "plan", planetId: w.planetOf(stream), provider: "fake", worktree: w.dir, touch: [], recallPollMs: 20,
  job: { role: "plan", specPath: "", specText: "", prompt: "", round: 1 }, ...extra,
});
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const kindsSince = (w, id) => since(w, id).map((e) => e.kind).filter((k) => k !== "voyage.event");
const voyage = (w, id) => w.g.db.get("voyages.byId", { id });
const ship = (w, id) => w.g.db.get("ships.byId", { id });
const pending = (w) => w.g.db.all("decisions.pending");
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}

test("a survey voyage launches for a planet and docks when it returns", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const start = maxId(w);
  const out = await survey(w, "a");
  assert.equal(out.done.data.report.status, "CHARTED"); assert.equal(out.parkReason, undefined);
  assert.deepEqual(kindsSince(w, start), ["ship.commissioned", "voyage.launched", "voyage.returned", "ship.released"]);
  const events = since(w, start);
  const commissioned = events.find((e) => e.kind === "ship.commissioned").payload.ship;
  assert.deepEqual([commissioned.job, commissioned.fleet], ["survey", "fake"]);
  const launched = events.find((e) => e.kind === "voyage.launched");
  assert.deepEqual([launched.planet_id, launched.moon_id, launched.task_id, launched.assignment_id], [w.planetOf("a"), null, null, null]);
  assert.deepEqual([launched.payload.role, launched.payload.round, launched.payload.owner_pid, launched.payload.cargo], ["plan", 1, process.pid, undefined]);
  const returned = events.find((e) => e.kind === "voyage.returned"), released = events.find((e) => e.kind === "ship.released");
  assert.equal(released.id, returned.id + 1, "the release is written with the return");
  assert.deepEqual([returned.payload.role, returned.payload.session_id, released.payload.outcome], ["plan", "s-1", "docked"]);
  assert.equal(out.voyageId, `${out.shipId}/a/plan/1`);
  const row = voyage(w, out.voyageId);
  assert.deepEqual([row.status, row.moon_id, row.role], ["docked", null, "plan"]);
  assert.equal(JSON.parse(row.report).raw, "SURVEY: CHARTED\n");
  assert.equal(ship(w, out.shipId).status, "idle");
  assert.ok(!events.some((e) => e.kind.startsWith("moon.")), "no moon event");
  assert.deepEqual(pending(w), []);
  finish(w);
});

test("a second survey reuses the idle survey ship, and a repeated id gets a suffix", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const one = await survey(w, "a"); const two = await survey(w, "a"); const three = await survey(w, "a", { job: { role: "plan", specPath: "", specText: "", prompt: "", round: 2 } });
  assert.equal(two.shipId, one.shipId); assert.equal(two.voyageId, `${one.voyageId}#2`); assert.equal(three.voyageId, `${one.shipId}/a/plan/2`);
  assert.equal(w.g.db.all("ships.all").filter((s) => s.job === "survey").length, 1);
  finish(w);
});

test("the model it is told to fly reaches the adapter, the launch record and the ship's weight", async () => {
  const w = await world((c) => { c.providers.fake.weights = { "m-frontier": "heavy", default: "light" }; });
  let seen; w.g.adapters.fake = adapterOf(async function* (job, ctx) { seen = { model: job.model, role: job.role, cwd: ctx.cwd, touch: ctx.touch }; yield charted(); });
  const out = await survey(w, "a", { model: "m-frontier" });
  assert.deepEqual(seen, { model: "m-frontier", role: "plan", cwd: w.dir, touch: [] });
  assert.equal(voyage(w, out.voyageId).model, "m-frontier"); assert.equal(ship(w, out.shipId).weight, "heavy");
  const plain = await survey(w, "b");
  assert.equal(voyage(w, plain.voyageId).model, null); assert.equal(ship(w, plain.shipId).weight, "light");
  finish(w);
});

test("a plan voyage flies for a planet and nothing else does", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const start = maxId(w);
  await assert.rejects(runVoyage(w.g, { role: "implement", planetId: w.planetOf("a"), provider: "fake", worktree: w.dir, touch: [], job: { role: "implement", specPath: "", specText: "", prompt: "", round: 1 } }), /cannot fly for a planet/);
  await assert.rejects(runVoyage(w.g, { role: "plan", taskId: "T1", provider: "fake", worktree: w.dir, touch: [], job: { role: "plan", specPath: "", specText: "", prompt: "", round: 1 } }), /cannot fly for a moon/);
  await assert.rejects(survey(w, "a", { planetId: "nope" }), (e) => e instanceof Refusal && /does not exist/.test(e.message));
  const barren = w.g.db.all("planets.bySystem", { system_id: w.systemId }).find((p) => p.body_status === "barren");
  await assert.rejects(survey(w, "a", { planetId: barren.id }), (e) => e instanceof Refusal && /has no stream assigned/.test(e.message));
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
    const first = survey(w, "a", { signal: ac.signal, onLaunched: () => {} });
    await sleep(30);
    assert.equal(w.g.db.all("voyages.inFlight").length, 1);
    const before = maxId(w), ships = w.g.db.all("ships.all").length;
    await assert.rejects(survey(w, "b"), (e) => e instanceof Refusal && message.test(e.message));
    assert.equal(maxId(w), before, "a refused launch appends nothing"); assert.equal(w.g.db.all("ships.all").length, ships);
    ac.abort(); await first;
    finish(w);
  }
});

test("beforeLaunch events are written with the launch, and a throw refuses it", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const scope = { system_id: w.systemId, planet_id: w.planetOf("a") };
  const start = maxId(w);
  await survey(w, "a", { beforeLaunch: () => [{ kind: "decision.opened", ...scope, payload: { kind: "note", target_kind: "planet", target_id: w.planetOf("a"), reasoning: "written with the launch" } }] });
  assert.deepEqual(kindsSince(w, start).slice(0, 3), ["decision.opened", "ship.commissioned", "voyage.launched"]);
  const before = maxId(w); let dispatched = false;
  w.g.adapters.fake = adapterOf(async function* () { dispatched = true; yield charted(); });
  await assert.rejects(survey(w, "a", { beforeLaunch: () => { throw new Refusal("not now"); } }), /not now/);
  assert.equal(maxId(w), before); assert.equal(dispatched, false);
  finish(w);
});

test("a ground stop on the planet refuses the launch; one issued mid-flight recalls the ship", async () => {
  const w = await world(); w.g.adapters.fake = waiting();
  stopTraffic(w.g, { target: "planet", id: w.planetOf("b") });
  const before = maxId(w);
  await assert.rejects(survey(w, "b"), (e) => e instanceof Refusal && e.message.startsWith("ground stop on planet") && e.details.stop.target_kind === "planet");
  assert.equal(maxId(w), before);

  const flying = survey(w, "a"); await sleep(30);
  const mark = maxId(w);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const out = await flying;
  assert.equal(out.parkReason, "recalled"); assert.equal(out.done, undefined);
  assert.deepEqual(kindsSince(w, mark), ["traffic.stopped", "voyage.recalled", "ship.released"]);
  const recalled = since(w, mark).find((e) => e.kind === "voyage.recalled");
  assert.deepEqual(recalled.payload.stop, { target_kind: "system", target_id: w.systemId });
  assert.equal(voyage(w, out.voyageId).status, "recalled"); assert.equal(ship(w, out.shipId).status, "idle");
  assert.deepEqual(pending(w), [], "a recall asks nobody");
  finish(w);
});

test("a done reported in the same instant as a stop counts as returned, never both", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* () { stopTraffic(w.g, { target: "planet", id: w.planetOf("a") }); yield charted(); });
  const start = maxId(w);
  const out = await survey(w, "a", { recallPollMs: 5 });
  assert.ok(out.done); assert.equal(voyage(w, out.voyageId).status, "docked");
  const kinds = kindsSince(w, start);
  assert.ok(kinds.includes("voyage.returned") && !kinds.includes("voyage.recalled"));
  finish(w);
});

test("a wall hit ends the voyage out of fuel; a second in a row opens rate_limited on the planet", async () => {
  const w = await world(); w.g.adapters.fake = adapterOf(async function* () { yield wall(); });
  const start = maxId(w);
  const first = await survey(w, "a");
  assert.equal(first.parkReason, "out_of_fuel");
  assert.deepEqual(kindsSince(w, start), ["ship.commissioned", "voyage.launched", "fuel.exhausted", "voyage.out_of_fuel", "ship.released"]);
  const exhausted = since(w, start).find((e) => e.kind === "fuel.exhausted");
  assert.deepEqual([exhausted.planet_id, exhausted.moon_id, exhausted.provider], [w.planetOf("a"), null, "fake"]);
  assert.equal(voyage(w, first.voyageId).status, "out_of_fuel"); assert.equal(ship(w, first.shipId).status, "idle");
  assert.equal(poolState(w.g, "fake").state, "dry"); assert.deepEqual(pending(w), []);

  // another planet's first hit is not this planet's second
  const other = await survey(w, "b"); assert.equal(other.parkReason, "out_of_fuel"); assert.deepEqual(pending(w), []);

  const mark = maxId(w);
  const second = await survey(w, "a", { job: { role: "plan", specPath: "", specText: "", prompt: "", round: 2 } });
  assert.equal(second.parkReason, "rate_limited");
  assert.deepEqual(kindsSince(w, mark).slice(-4), ["fuel.exhausted", "voyage.adrift", "ship.adrift", "decision.opened"]);
  assert.equal(voyage(w, second.voyageId).status, "adrift"); assert.equal(ship(w, second.shipId).status, "adrift");
  const decisions = pending(w);
  assert.equal(decisions.length, 1);
  assert.deepEqual([decisions[0].kind, decisions[0].target_kind, decisions[0].target_id], ["rate_limited", "planet", w.planetOf("a")]);
  assert.match(decisions[0].reasoning, /hit the fake wall twice in a row .*Sending a survey again is the reply\./);
  finish(w);
});

test("a returned survey between two wall hits breaks the row", async () => {
  const w = await world();
  const hit = adapterOf(async function* () { yield wall(); });
  w.g.adapters.fake = hit; await survey(w, "a");
  w.g.adapters.fake = returning(); await survey(w, "a", { job: { role: "plan", specPath: "", specText: "", prompt: "", round: 2 } });
  w.g.adapters.fake = hit; const third = await survey(w, "a", { job: { role: "plan", specPath: "", specText: "", prompt: "", round: 3 } });
  assert.equal(third.parkReason, "out_of_fuel"); assert.deepEqual(pending(w), []);
  finish(w);
});

test("a crash, a timeout and an interrupt set the ship adrift with a decision on the planet", async () => {
  const cases = [
    ["backend_failure", adapterOf(async function* () { throw new Error("socket hang up"); }), {}, /socket hang up/],
    ["backend_failure", adapterOf(async function* () { /* the stream ends without a result */ }), {}, /the stream ended without a result/],
    ["timeout", waiting(), { timeoutMs: 40 }, /no result within 40 ms/],
    ["interrupted", waiting(), { signal: AbortSignal.timeout(40) }, /the dispatching process was interrupted/],
  ];
  for (const [reason, adapter, extra, details] of cases) {
    const w = await world(); w.g.adapters.fake = adapter;
    const start = maxId(w);
    const out = await survey(w, "a", extra);
    assert.equal(out.parkReason, reason);
    assert.deepEqual(kindsSince(w, start), ["ship.commissioned", "voyage.launched", "voyage.adrift", "ship.adrift", "decision.opened"], reason);
    const tail = since(w, start).slice(-3);
    assert.deepEqual(tail.map((e) => e.id), [tail[0].id, tail[0].id + 1, tail[0].id + 2], "one transaction");
    assert.equal(voyage(w, out.voyageId).status, "adrift"); assert.equal(JSON.parse(voyage(w, out.voyageId).report).adrift.reason, reason);
    assert.equal(ship(w, out.shipId).status, "adrift");
    const [decision] = pending(w);
    assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["adrift", "planet", w.planetOf("a")]);
    assert.match(decision.reasoning, details); assert.match(decision.reasoning, /^the survey ship for planet \S+ is adrift \(.+\): /); assert.match(decision.reasoning, /Sending a survey again is the reply\.$/);
    const planet = w.g.db.get("planets.byId", { id: w.planetOf("a") });
    assert.equal(planet.body_status, "assigned", "the place is not adrift; its ship is");
    finish(w);
  }
});

test("a survey voyage someone else ended while it flew is left as it is", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* (job) {
    const v = w.g.db.all("voyages.planByPlanet", { planet_id: w.planetOf("a") }).at(-1);
    appendAll(w.g.db, () => planetParkEvents(w.g, { planetId: w.planetOf("a"), voyageId: v.id, shipId: v.ship_id, reason: "stale", details: "parked by hand" }));
    assert.equal(job.voyageId, v.id);
    yield charted();
  });
  const out = await survey(w, "a");
  assert.equal(out.done, undefined); assert.equal(out.parkReason, "stale");
  assert.equal(voyage(w, out.voyageId).status, "adrift");
  assert.ok(!w.g.db.all("events.byVoyage", { voyage_id: out.voyageId }).some((e) => e.kind === "voyage.returned"));
  assert.equal(pending(w).length, 1);
  finish(w);
});

test("a commit to the main tree during the flight asks the planet, and the voyage still docks", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* () {
    fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n"); w.git("add", "stray.txt"); w.git("commit", "-qm", "the owner commits mid-survey");
    yield charted();
  });
  const head = w.g.git.headSha();
  const out = await survey(w, "a");
  assert.ok(out.done); assert.equal(voyage(w, out.voyageId).status, "docked");
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["main_tree_changed", "planet", w.planetOf("a")]);
  const why = JSON.parse(decision.reasoning);
  assert.equal(why.voyage_id, out.voyageId); assert.equal(why.head_before, head); assert.notEqual(why.head_after, head);
  const opened = w.g.db.all("events.kindByPlanet", { kind: "decision.opened", planet_id: w.planetOf("a") }).map(rowToEvent).at(-1);
  assert.deepEqual([opened.moon_id, opened.task_id], [null, null]);
  finish(w);
});

test("an uncommitted stray is asked about; a path the server recorded with tree.written is not", async () => {
  const w = await world();
  w.g.adapters.fake = adapterOf(async function* () {
    recordTreeWrite(w.g, ["docs/ours.md"]);
    fs.mkdirSync(path.join(w.dir, "docs"), { recursive: true }); fs.writeFileSync(path.join(w.dir, "docs", "ours.md"), "ours\n");
    yield charted();
  });
  await survey(w, "a");
  assert.deepEqual(pending(w), [], "the server's own write is excused");
  w.g.adapters.fake = adapterOf(async function* () { fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n"); yield charted(); });
  await survey(w, "b");
  const [decision] = pending(w);
  assert.equal(decision.target_id, w.planetOf("b")); assert.deepEqual(JSON.parse(decision.reasoning).appeared, ["stray.txt"]);
  finish(w);
});
