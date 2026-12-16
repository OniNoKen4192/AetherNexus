// A ground stop and a voyage: a launch to a stopped place is refused, a ship in flight is recalled, and after the lift
// the work carries on with nothing to answer.
import { test } from "node:test"; import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithMoon } from "../fixtures/world.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { openGalaxy } from "../../dist/server/galaxy.js";
import { Refusal } from "../../dist/server/errors.js";
import { audit } from "../../dist/validate/audit.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { sendCustoms } from "../../dist/server/commands/customs.js";
import { cancelDelivery, replyMoon } from "../../dist/server/commands/park.js";
import { availableActions } from "../../dist/server/commands/query.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";
import { RECALL_POLL_MS, loadMoon, moonScope, runVoyage } from "../../dist/server/dispatch.js";

const now = () => new Date().toISOString();
const done = () => ({ kind: "done", ts: now(), data: { report: { status: "IMPLEMENTED", raw: "STATUS: IMPLEMENTED" } } });
const wallError = () => ({ kind: "error", ts: now(), data: { classification: "rate_limited", message: "usage limit reached" } });
const adapterOf = (gen) => ({ id: "fake", roles: ["implement", "review"], classify: () => "unknown", dispatch: gen });
const untilAborted = (signal) => new Promise((res) => (signal.aborted ? res() : signal.addEventListener("abort", res, { once: true })));
/** A ship that flies until it is called back and then comes down with nothing. */
const waiting = () => adapterOf(async function* (_job, ctx) { await untilAborted(ctx.signal); });

const moonEvents = (w, kind) => w.g.db.all("events.byMoon", { moon_id: w.moonId }).map(rowToEvent).filter((e) => e.kind === kind);
const kinds = (w) => new Set(w.g.db.all("events.byMoon", { moon_id: w.moonId }).map((r) => r.kind));
const maxId = (w) => w.g.db.get("events.maxId").id;
const voyage = (w, id) => w.g.db.get("voyages.byId", { id });
const moon = (w) => w.g.db.get("moons.byTask", { task_id: "T1" });
function gate(w) {
  const m = loadMoon(w.g, "T1");
  append(w.g.db, { kind: "moon.gated", ...moonScope(w.g, m), payload: { base_sha: w.g.git.headSha(), state_path: "x", round: 1 } });
  return m;
}
/** runVoyage on a freshly gated moon, straight at the dispatcher (no audit afterwards). */
function fly(w, extra = {}) {
  const m = gate(w);
  return runVoyage(w.g, { role: "implement", taskId: "T1", provider: "fake", worktree: w.dir, touch: ["src/**"], recallPollMs: 20, job: { role: "implement", specPath: m.spec_path, specText: "", prompt: "", round: 1 }, ...extra });
}
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
const within = (promise, ms) => Promise.race([promise, sleep(ms).then(() => { throw new Error(`not over within ${ms} ms`); })]);

test("the default poll is one second", () => { assert.equal(RECALL_POLL_MS, 1000); });

test("a launch to a stopped moon is refused and commissions no ship", async () => {
  const w = await worldWithMoon("happy");
  stopTraffic(w.g, { target: "planet", id: w.planetId });
  gate(w);
  const before = maxId(w), ships = w.g.db.all("ships.all").length;
  let dispatched = false; w.g.adapters.fake = adapterOf(async function* () { dispatched = true; yield done(); });
  const m = loadMoon(w.g, "T1");
  await assert.rejects(
    runVoyage(w.g, { role: "implement", taskId: "T1", provider: "fake", worktree: w.dir, touch: ["src/**"], job: { role: "implement", specPath: m.spec_path, specText: "", prompt: "", round: 1 } }),
    (e) => e instanceof Refusal && e.message.startsWith("ground stop on planet") && e.details.stop.target_kind === "planet");
  assert.equal(maxId(w), before, "nothing was appended");
  assert.equal(w.g.db.all("ships.all").length, ships, "no ship was commissioned");
  assert.equal(dispatched, false);
  assert.equal(moon(w).status, "gated");
  finish(w);
});

test("a flying delivery is recalled", async () => {
  const w = await worldWithMoon("happy");
  w.g.adapters.fake = waiting();
  const flight = fly(w);
  await sleep(50);
  const { inFlight } = stopTraffic(w.g, { target: "system", id: w.systemId, note: "wrong auth model" });
  assert.equal(inFlight, 1);
  const out = await within(flight, 2000);
  assert.equal(out.parkReason, "recalled"); assert.equal(out.done, undefined);
  assert.equal(voyage(w, out.voyageId).status, "recalled");
  const ship = w.g.db.get("ships.byId", { id: out.shipId });
  assert.deepEqual([ship.status, ship.voyage_count], ["idle", 0], "the ship is free and a recalled trip is not a flown trip");
  assert.equal(moon(w).status, "awaiting_pickup");
  assert.deepEqual(w.g.db.all("decisions.pending"), []);
  const seen = kinds(w);
  for (const k of ["voyage.adrift", "moon.adrift", "ship.adrift", "fuel.exhausted", "limiter.held", "voyage.out_of_fuel", "decision.opened"]) assert.ok(!seen.has(k), `no ${k}`);
  const [recalled] = moonEvents(w, "voyage.recalled"); const [released] = moonEvents(w, "ship.released"); const [waits] = moonEvents(w, "moon.awaiting_pickup");
  assert.deepEqual(recalled.payload, { stop: { target_kind: "system", target_id: w.systemId } });
  assert.deepEqual([released.id, waits.id], [recalled.id + 1, recalled.id + 2], "one transaction: the voyage ends, the ship is free, the moon knows what it waits for");
  assert.deepEqual(released.payload, { voyage_id: out.voyageId, outcome: "recalled" });
  assert.deepEqual(w.g.db.all("ships.stranded"), []);
  finish(w);
});

test("a flying customs voyage is recalled and the moon is audited again", async () => {
  const w = await worldWithMoon("happy", (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; });
  const delivery = await sendDelivery(w.g, { taskId: "T1" });
  assert.equal(moon(w).status, "audited");
  const real = w.g.adapters.fake;
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => (job.role === "review" ? waiting().dispatch(job, ctx) : real.dispatch(job, ctx)) };
  const inspection = sendCustoms(w.g, { taskId: "T1" });   // the default poll: recalled within a second
  await sleep(50);
  stopTraffic(w.g, { target: "moon", id: "T1" });
  const r = await within(inspection, 3000);
  assert.equal(r.verdict, null); assert.equal(r.moonStatus, "audited");
  assert.equal(voyage(w, r.voyageId).status, "recalled");
  assert.equal(voyage(w, delivery.voyageId).status, "holding", "the delivery still holds its cargo");
  assert.equal(moonEvents(w, "moon.review_abandoned").length, 1);
  assert.deepEqual(w.g.db.all("verdicts.byTask", { task_id: "T1" }), []);
  assert.deepEqual(w.g.db.all("decisions.pending"), []);
  assert.deepEqual(w.g.db.all("ships.stranded"), []);
  finish(w);
});

test("a stop issued from another handle on the same galaxy recalls the ship", async () => {
  const w = await worldWithMoon("happy");
  w.g.adapters.fake = waiting();
  const flight = fly(w);
  await sleep(50);
  const other = openGalaxy(w.dir);
  try { stopTraffic(other, { target: "galaxy" }); } finally { other.close(); }
  const out = await within(flight, 2000);
  assert.equal(out.parkReason, "recalled");
  assert.deepEqual(moonEvents(w, "voyage.recalled")[0].payload, { stop: { target_kind: "galaxy", target_id: "" } });
  finish(w);
});

test("a ship that reported done before the recall landed has returned, not been recalled", async () => {
  const w = await worldWithMoon("happy");
  w.g.adapters.fake = adapterOf(async function* () { yield done(); await sleep(150); });
  const flight = fly(w, { recallPollMs: 10 });
  await sleep(40);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const out = await within(flight, 2000);
  assert.ok(out.done); assert.equal(out.parkReason, undefined);
  assert.equal(moonEvents(w, "voyage.returned").length, 1);
  assert.equal(moonEvents(w, "voyage.recalled").length, 0);
  assert.equal(voyage(w, out.voyageId).status, "holding");
  finish(w);
});

test("a recall with a changed main tree still opens main_tree_changed, and with an unchanged tree opens nothing", async () => {
  const changed = await worldWithMoon("happy");
  changed.g.adapters.fake = adapterOf(async function* (_job, ctx) { changed.git("commit", "--allow-empty", "-qm", "someone else's commit"); await untilAborted(ctx.signal); });
  const flight = fly(changed);
  await sleep(200);
  stopTraffic(changed.g, { target: "system", id: changed.systemId });
  const out = await within(flight, 3000);
  assert.equal(out.parkReason, "recalled");
  assert.deepEqual(changed.g.db.all("decisions.pending").map((d) => d.kind), ["main_tree_changed"]);
  assert.equal(moon(changed).status, "awaiting_pickup", "the question is about the tree; the moon is not parked");
  finish(changed);

  const same = await worldWithMoon("happy");
  same.g.adapters.fake = waiting();
  const quiet = fly(same);
  await sleep(50);
  stopTraffic(same.g, { target: "system", id: same.systemId });
  await within(quiet, 2000);
  assert.deepEqual(same.g.db.all("decisions.pending"), []);
  finish(same);
});

test("a recall beats an error the adapter reported on the way down", async () => {
  const w = await worldWithMoon("happy");
  w.g.adapters.fake = adapterOf(async function* (_job, ctx) { await untilAborted(ctx.signal); yield wallError(); });
  const flight = fly(w);
  await sleep(50);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const out = await within(flight, 2000);
  assert.equal(out.parkReason, "recalled");
  assert.equal(voyage(w, out.voyageId).status, "recalled");
  const seen = kinds(w);
  for (const k of ["fuel.exhausted", "voyage.out_of_fuel", "voyage.adrift"]) assert.ok(!seen.has(k), `no ${k}`);

  // and one that threw on the way down
  const t = await worldWithMoon("happy");
  t.g.adapters.fake = adapterOf(async function* (_job, ctx) { await untilAborted(ctx.signal); throw new Error("stream torn down"); });
  const second = fly(t);
  await sleep(50);
  stopTraffic(t.g, { target: "system", id: t.systemId });
  assert.equal((await within(second, 2000)).parkReason, "recalled");
  assert.deepEqual(t.g.db.all("decisions.pending"), []);
  finish(w); finish(t);
});

test("a timeout or an interrupt is not a recall", async () => {
  const w = await worldWithMoon("happy");
  w.g.adapters.fake = waiting();
  const out = await within(fly(w, { timeoutMs: 60 }), 2000);
  assert.equal(out.parkReason, "timeout");
  assert.equal(moonEvents(w, "voyage.recalled").length, 0);
  assert.equal(voyage(w, out.voyageId).status, "adrift");
  finish(w);
});

test("after the lift the pickup carries the work on: new round, no fix round used", async () => {
  const w = await worldWithMoon("happy", (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; });
  const real = w.g.adapters.fake; let flights = 0;
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => (job.role === "implement" && ++flights === 1 ? waiting().dispatch(job, ctx) : real.dispatch(job, ctx)) };
  const first = sendDelivery(w.g, { taskId: "T1" });   // the default poll
  await sleep(100);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const recalled = await within(first, 3000);
  assert.deepEqual([recalled.audit, recalled.moonStatus], [null, "awaiting_pickup"]);
  assert.equal(voyage(w, recalled.voyageId).status, "recalled");

  await assert.rejects(sendDelivery(w.g, { taskId: "T1" }), /^Refusal: ground stop on system|ground stop on system/);
  resumeTraffic(w.g, { target: "system", id: w.systemId });

  const pickup = await sendDelivery(w.g, { taskId: "T1" });
  assert.equal(pickup.moonStatus, "audited"); assert.equal(pickup.audit.verdict, "clean");
  assert.notEqual(pickup.voyageId, recalled.voyageId);
  assert.equal(voyage(w, pickup.voyageId).round, 2, "a new round number");
  assert.equal(voyage(w, recalled.voyageId).status, "recalled", "as with a voyage that ran out of fuel, the pickup leaves the ended voyage as it ended");
  assert.equal(moonEvents(w, "ship.released").filter((e) => e.voyage_id === recalled.voyageId).length, 1, "the recalled ship was released once, at the recall");
  assert.deepEqual(w.g.db.all("verdicts.byTask", { task_id: "T1" }), [], "no verdict, so no fix round was used");
  assert.deepEqual(w.g.db.all("decisions.pending"), []);
  assert.deepEqual(w.g.db.all("ships.stranded"), []);
  finish(w);
});

test("cancelling the delivery of a recalled voyage supersedes it without releasing its ship a second time", async () => {
  const w = await worldWithMoon("happy");
  w.g.adapters.fake = waiting();
  const flight = fly(w);
  await sleep(50);
  stopTraffic(w.g, { target: "moon", id: "T1" });
  const out = await within(flight, 2000);
  assert.equal(moon(w).status, "awaiting_pickup");
  cancelDelivery(w.g, { taskId: "T1" });   // allowed under a stop, and it lifts the moon's own stop
  assert.equal(voyage(w, out.voyageId).status, "superseded");
  assert.equal(w.g.db.all("events.all").map(rowToEvent).filter((e) => e.kind === "ship.released" && e.voyage_id === out.voyageId).length, 1);
  assert.equal(w.g.db.get("ships.byId", { id: out.shipId }).status, "idle");
  assert.deepEqual(w.g.db.all("stops.standing"), []);
  finish(w);
});

test("a recalled ship's moon takes new instructions before the next ship is sent, also while the stop stands", async () => {
  const w = await worldWithMoon("happy", (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; });
  const real = w.g.adapters.fake; let flights = 0; const specs = [];
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { if (job.role === "implement") specs.push(job.specText); return job.role === "implement" && ++flights === 1 ? waiting().dispatch(job, ctx) : real.dispatch(job, ctx); } };
  const first = sendDelivery(w.g, { taskId: "T1" });
  await sleep(100);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const recalled = await within(first, 3000);
  assert.equal(recalled.moonStatus, "awaiting_pickup");
  assert.deepEqual(availableActions(w.g, "T1", { ownPid: process.pid }), ["reply", "cancel_delivery"], "under the stop: no send, but a reply");

  const replied = replyMoon(w.g, { taskId: "T1", note: "use the other parser", via: "conversation" });
  assert.equal(replied.round, 2);
  assert.equal(moon(w).status, "awaiting_pickup", "a reply does not move the moon");
  assert.equal(voyage(w, recalled.voyageId).status, "recalled", "the recalled voyage stays as it ended");
  assert.equal(replyMoon(w.g, { taskId: "T1", note: "and keep the old tests" }).round, 2, "a second reply before the pickup is the same round");
  assert.equal(moonEvents(w, "ship.released").filter((e) => e.voyage_id === recalled.voyageId).length, 1, "its ship was released once, at the recall");
  assert.deepEqual(w.g.db.all("decisions.pending"), []);

  resumeTraffic(w.g, { target: "system", id: w.systemId });
  assert.deepEqual(availableActions(w.g, "T1", { ownPid: process.pid }), ["send", "reply", "cancel_delivery"]);
  const pickup = await sendDelivery(w.g, { taskId: "T1" });
  assert.equal(pickup.moonStatus, "audited");
  assert.equal(voyage(w, pickup.voyageId).round, 2);
  assert.match(specs.at(-1), /use the other parser/, "the next ship flies with the new instructions");
  assert.doesNotMatch(specs[0], /use the other parser/);
  assert.deepEqual(w.g.db.all("ships.stranded"), []);
  finish(w);
});

test("a reply that arrives while the pickup is being prepared still flies with that ship", async () => {
  const w = await worldWithMoon("happy", (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; });
  const real = w.g.adapters.fake; let flights = 0; const jobs = [];
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { if (job.role === "implement") jobs.push(job); return job.role === "implement" && ++flights === 1 ? waiting().dispatch(job, ctx) : real.dispatch(job, ctx); } };
  const first = sendDelivery(w.g, { taskId: "T1" });
  await sleep(100);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.equal((await within(first, 3000)).moonStatus, "awaiting_pickup");
  resumeTraffic(w.g, { target: "system", id: w.systemId });

  // The carry-over audit takes a while; another process (the owner's command line) replies during it.
  let audits = 0;
  const auditAndReply = (...args) => { if (++audits === 1) replyMoon(w.g, { taskId: "T1", note: "use the other parser" }); return audit(...args); };
  const pickup = await sendDelivery(w.g, { taskId: "T1" }, { audit: auditAndReply });
  assert.equal(pickup.moonStatus, "audited");
  assert.equal(audits, 2, "the carry-over audit, then the delivery's own");
  assert.match(jobs.at(-1).specText, /use the other parser/, "the spec the ship carries");
  assert.match(jobs.at(-1).prompt, /use the other parser/, "and the prompt it reads");
  finish(w);
});

test("a reply checks, writes and records in one transaction: a pickup in another process cannot cross it", async () => {
  const w = await worldWithMoon("happy", (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; });
  const real = w.g.adapters.fake; let flights = 0;
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => (job.role === "implement" && ++flights === 1 ? waiting().dispatch(job, ctx) : real.dispatch(job, ctx)) };
  const first = sendDelivery(w.g, { taskId: "T1" });
  await sleep(100);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.equal((await within(first, 3000)).moonStatus, "awaiting_pickup");
  resumeTraffic(w.g, { target: "system", id: w.systemId });

  // Another process (the scheduler, a second terminal) tries to write at the moment the reply checks whose ship it was.
  // A raw connection has no busy timeout: it is refused at once where the server's own connection would wait.
  const get = w.g.db.get; const tries = [];
  w.g.db.get = (name, params) => {
    if (name === "voyages.latestByAssignmentRole") {
      const other = new DatabaseSync(w.g.paths.dbFile);
      try { other.exec("BEGIN IMMEDIATE"); other.exec("ROLLBACK"); tries.push("wrote"); } catch (e) { tries.push(/locked|busy/i.test(String(e.message)) ? "locked out" : String(e.message)); } finally { other.close(); }
    }
    return get(name, params);
  };
  const before = maxId(w);
  try { assert.equal(replyMoon(w.g, { taskId: "T1", note: "use the other parser" }).round, 2); } finally { w.g.db.get = get; }
  assert.deepEqual(tries, ["wrote", "locked out"], "checked once before the tree record, and again inside the reply's transaction, where it counts");
  assert.deepEqual(w.g.db.all("events.all").map(rowToEvent).filter((e) => e.id > before).map((e) => e.kind), ["tree.written", "moon.amended", "human.message"], "the same events, in the same order");

  // A reply that is refused inside the transaction records nothing.
  const pickup = await sendDelivery(w.g, { taskId: "T1" });
  assert.equal(pickup.moonStatus, "audited");
  const after = maxId(w);
  assert.throws(() => replyMoon(w.g, { taskId: "T1", note: "too late" }), (e) => e instanceof Refusal && /only an adrift or quarantined moon can be replied to/.test(e.message));
  assert.equal(maxId(w), after);
  finish(w);
});

test("cargo that awaits pickup because the ship ran out of fuel takes no reply", async () => {
  const w = await worldWithMoon("wall", (c) => { c.roles = { implement: ["fake"], review: ["fake"] }; });
  try {
    assert.equal((await sendDelivery(w.g, { taskId: "T1" })).moonStatus, "awaiting_pickup");
    assert.deepEqual(availableActions(w.g, "T1", { ownPid: process.pid }), ["send", "cancel_delivery"]);
    assert.throws(() => replyMoon(w.g, { taskId: "T1", note: "x" }), (e) => e instanceof Refusal && /only an adrift or quarantined moon, or one whose ship was recalled, can be replied to/.test(e.message));
  } finally { w.cleanup(); }
});
