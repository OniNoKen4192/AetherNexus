// runVoyage for a shakedown: the orchestrator's reading of a whole system is a voyage of role shakedown, scoped to the
// system and flown with no ship, as a drawing of its map is. And the main-tree check: a landing is the system's own move
// of HEAD, so a voyage that was flying across one is not asked about it.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { runVoyage, systemFailEvents } from "../../dist/server/dispatch.js";
import { poolState } from "../../dist/server/limiter/pool.js";

const now = () => new Date().toISOString();
const read = (raw = "SHAKEDOWN: PASSED\n") => ({ kind: "done", ts: now(), data: { report: { status: "PASSED", raw }, session_id: "s-1" } });
const drawn = () => ({ kind: "done", ts: now(), data: { report: { status: "DRAWN", raw: "MAP: DRAWN\n" } } });
const wall = () => ({ kind: "error", ts: now(), data: { classification: "rate_limited", message: "usage limit reached" } });
const adapterOf = (gen) => ({ id: "fake", roles: ["implement", "review", "plan", "map", "shakedown"], classify: () => "unknown", dispatch: gen });
const untilAborted = (signal) => new Promise((res) => (signal.aborted ? res() : signal.addEventListener("abort", res, { once: true })));
const waiting = () => adapterOf(async function* (_job, ctx) { await untilAborted(ctx.signal); });
const returning = () => adapterOf(async function* () { yield read(); });

const world = (patch) => worldWithStreams([], patch);
const job = (round = 1, role = "shakedown") => ({ role, specPath: "", specText: "", prompt: "", round });
const fly = (w, extra = {}) => runVoyage(w.g, { role: "shakedown", systemId: w.systemId, provider: "fake", worktree: w.dir, touch: [], recallPollMs: 20, job: job(), ...extra });
const draw = (w, extra = {}) => runVoyage(w.g, { role: "map", systemId: w.systemId, provider: "fake", worktree: w.dir, touch: [], recallPollMs: 20, job: job(1, "map"), ...extra });
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const kindsSince = (w, id) => since(w, id).map((e) => e.kind).filter((k) => k !== "voyage.event");
const voyage = (w, id) => w.g.db.get("voyages.byId", { id });
const pending = (w) => w.g.db.all("decisions.pending");
const noShip = (w, start) => {
  assert.deepEqual(w.g.db.all("ships.all"), [], "no ship exists");
  assert.ok(since(w, start).every((e) => !e.kind.startsWith("ship.") && e.ship_id === null), "no ship event, no ship named");
};
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}

test("a shakedown voyage launches for a system and returns, with no ship", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const start = maxId(w);
  const out = await fly(w);
  assert.equal(out.done.data.report.status, "PASSED"); assert.equal(out.parkReason, undefined);
  assert.equal(out.shipId, null); assert.equal(out.voyageId, `hq/${w.systemId}/shakedown/1`);
  assert.deepEqual(kindsSince(w, start), ["voyage.launched", "voyage.returned"]);
  const launched = since(w, start).find((e) => e.kind === "voyage.launched");
  assert.deepEqual([launched.system_id, launched.planet_id, launched.moon_id, launched.task_id, launched.ship_id, launched.provider], [w.systemId, null, null, null, null, "fake"]);
  assert.deepEqual(launched.payload, { role: "shakedown", round: 1, provider: "fake", worktree: w.dir, owner_pid: process.pid });
  const row = voyage(w, out.voyageId);
  assert.deepEqual([row.status, row.ship_id, row.system_id, row.planet_id, row.moon_id, row.role, row.round], ["docked", null, w.systemId, null, null, "shakedown", 1]);
  assert.equal(JSON.parse(row.report).raw, "SHAKEDOWN: PASSED\n");
  noShip(w, start);
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []); assert.deepEqual(pending(w), []);
  finish(w);
});

test("a second reading in the round gets a suffix, and the map's voyages are not counted with it", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const one = await fly(w); const two = await fly(w); const next = await fly(w, { job: job(2) });
  assert.deepEqual([one.voyageId, two.voyageId, next.voyageId], [`hq/${w.systemId}/shakedown/1`, `hq/${w.systemId}/shakedown/1#2`, `hq/${w.systemId}/shakedown/2`]);
  assert.deepEqual(w.g.db.all("voyages.shakedownBySystem", { system_id: w.systemId }).map((v) => v.id), [one.voyageId, two.voyageId, next.voyageId]);
  assert.deepEqual(w.g.db.all("voyages.mapBySystem", { system_id: w.systemId }), []);
  finish(w);
});

test("a shakedown flies for a system and nothing else", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [] }]); w.g.adapters.fake = returning();
  const start = maxId(w);
  const base = { provider: "fake", worktree: w.dir, touch: [], role: "shakedown", job: job() };
  await assert.rejects(runVoyage(w.g, { ...base, planetId: w.planetOf("a") }), /a 'shakedown' voyage cannot fly for a planet/);
  await assert.rejects(runVoyage(w.g, { ...base, taskId: "T1" }), /a 'shakedown' voyage cannot fly for a moon/);
  await assert.rejects(runVoyage(w.g, base), /a 'shakedown' voyage cannot fly for nothing/);
  await assert.rejects(fly(w, { systemId: "S-nope" }), (e) => e instanceof Refusal && /system 'S-nope' does not exist/.test(e.message));
  assert.equal(maxId(w), start, "nothing was appended");
  finish(w);
});

test("it takes a flight slot", async () => {
  const w = await world((c) => { c.scheduler.max_concurrent_ships = 1; }); w.g.adapters.fake = waiting();
  const ac = new AbortController();
  const first = fly(w, { signal: ac.signal }); await sleep(30);
  assert.deepEqual(w.g.db.all("voyages.inFlight").map((v) => v.role), ["shakedown"]);
  await assert.rejects(draw(w), (e) => e instanceof Refusal && /1 voyage in flight/.test(e.message));
  ac.abort(); await first;
  finish(w);
});

test("beforeLaunch events are appended ahead of the launch, in one transaction", async () => {
  const w = await world(); w.g.adapters.fake = returning();
  const start = maxId(w);
  await fly(w, { beforeLaunch: () => [{ kind: "shakedown.started", system_id: w.systemId, payload: { round: 1 } }] });
  const first = since(w, start).filter((e) => e.kind !== "voyage.event").slice(0, 2);
  assert.deepEqual(first.map((e) => e.kind), ["shakedown.started", "voyage.launched"]);
  assert.equal(first[1].id, first[0].id + 1);
  const before = maxId(w);
  await assert.rejects(fly(w, { job: job(2), beforeLaunch: () => { throw new Refusal("not now"); } }), /not now/);
  assert.equal(maxId(w), before);
  finish(w);
});

test("a wall hit ends it out of fuel with no decision; a second in a row opens rate_limited on the system", async () => {
  const w = await world(); w.g.adapters.fake = adapterOf(async function* () { yield wall(); });
  const start = maxId(w);
  const first = await fly(w);
  assert.equal(first.parkReason, "out_of_fuel"); assert.equal(first.shipId, null);
  assert.deepEqual(kindsSince(w, start), ["voyage.launched", "fuel.exhausted", "voyage.out_of_fuel"]);
  assert.equal(voyage(w, first.voyageId).status, "out_of_fuel");
  assert.equal(poolState(w.g, "fake").state, "dry"); assert.deepEqual(pending(w), []);

  const mark = maxId(w);
  const second = await fly(w, { job: job(2) });
  assert.equal(second.parkReason, "rate_limited");
  assert.deepEqual(kindsSince(w, mark), ["voyage.launched", "fuel.exhausted", "voyage.adrift", "decision.opened"]);
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["rate_limited", "system", w.systemId]);
  assert.equal(decision.reasoning, `the shakedown of Waterfall hit the fake wall twice in a row (${second.voyageId}). Running it again is the reply.`);
  noShip(w, start);
  finish(w);
});

test("a wall hit of the map's drawing is not the shakedown's first, nor the other way round", async () => {
  const hit = () => adapterOf(async function* () { yield wall(); });
  const w = await world(); w.g.adapters.fake = hit();
  assert.equal((await draw(w)).parkReason, "out_of_fuel");
  assert.equal((await fly(w)).parkReason, "out_of_fuel", "the drawing's hit is not the shakedown's first");
  assert.deepEqual(pending(w), []);
  const v = await world(); v.g.adapters.fake = hit();
  assert.equal((await fly(v)).parkReason, "out_of_fuel");
  assert.equal((await draw(v)).parkReason, "out_of_fuel", "the shakedown's hit is not the drawing's first");
  assert.deepEqual(pending(v), []);
  assert.equal((await fly(v, { job: job(2) })).parkReason, "rate_limited");
  finish(w); finish(v);
});

test("a crash, a timeout and an interrupt end the reading with shakedown_failed on the system", async () => {
  const cases = [
    ["backend_failure", () => adapterOf(async function* () { throw new Error("socket hang up"); }), {}, "socket hang up"],
    ["timeout", waiting, { timeoutMs: 40 }, "no result within 40 ms"],
    ["interrupted", waiting, { signal: AbortSignal.timeout(40) }, "the dispatching process was interrupted"],
  ];
  for (const [reason, adapter, extra, details] of cases) {
    const w = await world(); w.g.adapters.fake = adapter();
    const systemBefore = JSON.stringify(w.g.db.get("systems.byId", { id: w.systemId }));
    const start = maxId(w);
    const out = await fly(w, extra);
    assert.equal(out.parkReason, reason); assert.equal(out.shipId, null);
    assert.deepEqual(kindsSince(w, start), ["voyage.launched", "voyage.adrift", "decision.opened"], reason);
    const tail = since(w, start).slice(-2);
    assert.equal(tail[1].id, tail[0].id + 1, "the voyage and the decision are consecutive");
    assert.equal(voyage(w, out.voyageId).status, "adrift");
    const [decision] = pending(w);
    assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["shakedown_failed", "system", w.systemId]);
    assert.equal(decision.reasoning, `the shakedown of Waterfall failed (${out.voyageId}): ${reason} — ${details}. Running it again is the reply.`);
    assert.equal(JSON.stringify(w.g.db.get("systems.byId", { id: w.systemId })), systemBefore, "the system's row is not touched");
    assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
    noShip(w, start);
    finish(w);
  }
});

test("systemFailEvents: the kind follows the voyage's role, and can be named for a round that never flew", async () => {
  const w = await world(); w.g.adapters.fake = waiting();
  const flying = fly(w, { signal: AbortSignal.timeout(2000) }); await sleep(30);
  const id = `hq/${w.systemId}/shakedown/1`;
  const events = systemFailEvents(w.g, { systemId: w.systemId, voyageId: id, reason: "stale" });
  assert.deepEqual(events[1].payload, { kind: "shakedown_failed", target_kind: "system", target_id: w.systemId, reasoning: `the shakedown of Waterfall failed (${id}): stale. Running it again is the reply.` });
  const named = systemFailEvents(w.g, { systemId: w.systemId, voyageId: "hq/none", reason: "error", details: "no galaxy branch", decisionKind: "shakedown_failed" });
  assert.equal(named[1].payload.reasoning, "the shakedown of Waterfall failed (hq/none): error — no galaxy branch. Running it again is the reply.");
  const map = systemFailEvents(w.g, { systemId: w.systemId, voyageId: "hq/none", reason: "stale" });
  assert.equal(map[1].payload.kind, "map_failed");
  await flying;
  finish(w);
});

test("a ground stop refuses the launch, and one issued mid-flight recalls the reading", async () => {
  const w = await world(); w.g.adapters.fake = waiting();
  const start = maxId(w);
  const flying = fly(w); await sleep(30);
  const mark = maxId(w);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const out = await flying;
  assert.equal(out.parkReason, "recalled"); assert.equal(out.done, undefined);
  assert.deepEqual(kindsSince(w, mark), ["traffic.stopped", "voyage.recalled"]);
  assert.equal(voyage(w, out.voyageId).status, "recalled");
  assert.deepEqual(pending(w), [], "a recall asks nobody");
  const before = maxId(w);
  await assert.rejects(fly(w, { job: job(2) }), (e) => e instanceof Refusal && e.message.startsWith("ground stop on"));
  assert.equal(maxId(w), before);
  noShip(w, start);
  finish(w);
});

// The landing's own move of HEAD. The check is the same code for every voyage; a drawing for another system is the
// voyage that is flying here.
const landedEvent = (systemId, before, after, removed = [], via = "merge") => ({
  kind: "system.landed", system_id: systemId,
  payload: { via, branch: "main", hq_sha: after, head_before: before, head_after: after, overruled: [], ...(removed.length ? { removed } : {}) },
});
/** A commit on the main tree's branch, as a fast-forward leaves it: the files tracked, HEAD moved. */
function commit(w, files, message = "what the landing brought") {
  const before = w.g.git.headSha();
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(w.dir, rel)), { recursive: true }); fs.writeFileSync(path.join(w.dir, rel), text); w.git("add", "--", rel); }
  w.git("commit", "-qm", message);
  return { before, after: w.g.git.headSha() };
}
const untracked = (w, rel, text) => { fs.mkdirSync(path.dirname(path.join(w.dir, rel)), { recursive: true }); fs.writeFileSync(path.join(w.dir, rel), text); };
const otherSystem = (w) => createSystem(w.g, { slug: "other", title: "Other", brief: "fixture", seed: 2 }).systemId;
const during = (w, act) => { w.g.adapters.fake = adapterOf(async function* () { await act(); yield drawn(); }); return draw(w); };
const question = (w) => { const [d] = pending(w); return d ? { kind: d.kind, ...JSON.parse(d.reasoning) } : null; };

test("a voyage flying while a system lands is not asked about the landing's move of HEAD", async () => {
  const w = await world(); const other = otherSystem(w);
  const out = await during(w, () => { const moved = commit(w, { "src/landed.js": "export const landed = 1;\n" }); append(w.g.db, landedEvent(other, moved.before, moved.after)); });
  assert.ok(out.done); assert.equal(question(w), null, "the landing is the system's own");
  finish(w);
});

test("the untracked copies a landing took out of the way are not asked about, whenever it was recorded", async () => {
  // recorded and carried out during the flight
  const w = await world(); const other = otherSystem(w);
  untracked(w, "docs/spec.md", "a spec\n");
  await during(w, () => { fs.rmSync(path.join(w.dir, "docs", "spec.md")); const moved = commit(w, { "docs/spec.md": "a spec\n" }); append(w.g.db, landedEvent(other, moved.before, moved.after, ["docs/spec.md"])); });
  assert.equal(question(w), null);
  // recorded before the launch, carried out during the flight
  const v = await world(); const other2 = otherSystem(v);
  untracked(v, "docs/spec.md", "a spec\n");
  const before = v.g.git.headSha();
  v.git("checkout", "-q", "-b", "ahead"); v.git("add", "docs/spec.md"); v.git("commit", "-qm", "ahead"); const after = v.g.git.headSha();
  v.git("checkout", "-q", "main"); untracked(v, "docs/spec.md", "a spec\n");
  append(v.g.db, landedEvent(other2, before, after, ["docs/spec.md"]));
  await during(v, () => { fs.rmSync(path.join(v.dir, "docs", "spec.md")); v.git("merge", "-q", "--ff-only", after); });
  assert.equal(question(v), null);
  // recorded before the launch, the copies gone and the branch not moved yet when the voyage returns
  const u = await world(); const other3 = otherSystem(u);
  untracked(u, "docs/spec.md", "a spec\n");
  append(u.g.db, landedEvent(other3, u.g.git.headSha(), "f".repeat(40), ["docs/spec.md"]));
  await during(u, () => { fs.rmSync(path.join(u.dir, "docs", "spec.md")); });
  assert.equal(question(u), null);
  finish(w); finish(v); finish(u);
});

test("two landings in one flight are both the system's own", async () => {
  const w = await world(); const other = otherSystem(w);
  await during(w, () => {
    const one = commit(w, { "src/one.js": "1\n" }); append(w.g.db, landedEvent(other, one.before, one.after));
    const two = commit(w, { "src/two.js": "2\n" }); append(w.g.db, landedEvent(w.systemId, two.before, two.after));
  });
  assert.equal(question(w), null);
  finish(w);
});

test("a move of HEAD no landing accounts for still asks", async () => {
  // the owner commits on top of a landing
  const w = await world(); const other = otherSystem(w);
  await during(w, () => { const moved = commit(w, { "src/landed.js": "x\n" }); append(w.g.db, landedEvent(other, moved.before, moved.after)); commit(w, { "src/after.js": "on top\n" }, "the owner commits on top"); });
  assert.equal(question(w).kind, "main_tree_changed");
  // a return to an old landing's commit: the branch reset over the owner's later work
  const v = await world(); const other2 = otherSystem(v);
  const landed = commit(v, { "src/landed.js": "x\n" }); append(v.g.db, landedEvent(other2, landed.before, landed.after));
  commit(v, { "src/owner.js": "the owner's later work\n" }, "the owner's commit");
  const tip = v.g.git.headSha();
  await during(v, () => { v.git("reset", "-q", "--hard", landed.after); });
  assert.deepEqual([question(v).kind, question(v).head_before, question(v).head_after], ["main_tree_changed", tip, landed.after]);
  // the same commit reached by checking it out from elsewhere
  const u = await world(); const other3 = otherSystem(u);
  const l3 = commit(u, { "src/landed.js": "x\n" }); append(u.g.db, landedEvent(other3, l3.before, l3.after));
  commit(u, { "src/owner.js": "later\n" }, "later");
  await during(u, () => { u.git("checkout", "-q", "--detach", l3.after); });
  assert.equal(question(u).kind, "main_tree_changed");
  // a landing made on the hosting service: the owner's pull is theirs to answer for
  const t = await world(); const other4 = otherSystem(t);
  await during(t, () => { const moved = commit(t, { "src/landed.js": "x\n" }); append(t.g.db, landedEvent(other4, moved.before, moved.after, [], "pull_request")); });
  assert.equal(question(t).kind, "main_tree_changed");
  finish(w); finish(v); finish(u); finish(t);
});

test("a landing excuses its own move and nothing written beside or over it", async () => {
  // a stray file beside the landing
  const w = await world(); const other = otherSystem(w);
  await during(w, () => { const moved = commit(w, { "src/landed.js": "x\n" }); append(w.g.db, landedEvent(other, moved.before, moved.after)); untracked(w, "stray.txt", "x\n"); });
  assert.deepEqual(question(w).appeared, ["stray.txt"]);
  // a landed file written over after the landing, not committed
  const v = await world(); const other2 = otherSystem(v);
  await during(v, () => { const moved = commit(v, { "src/landed.js": "x\n" }); append(v.g.db, landedEvent(other2, moved.before, moved.after)); fs.writeFileSync(path.join(v.dir, "src", "landed.js"), "written over\n"); });
  assert.deepEqual(question(v).appeared, ["src/landed.js"]);
  // a copy the landing took away that is back, changed
  const u = await world(); const other3 = otherSystem(u);
  await during(u, () => { const moved = commit(u, { "src/landed.js": "x\n" }); append(u.g.db, landedEvent(other3, moved.before, moved.after, ["notes.md"])); untracked(u, "notes.md", "not the landing's\n"); });
  assert.deepEqual(question(u).appeared, ["notes.md"]);
  // a file that was untracked before and is gone, which no landing names
  const t = await world(); const other4 = otherSystem(t);
  untracked(t, "mine.txt", "the owner's\n");
  await during(t, () => { const moved = commit(t, { "src/landed.js": "x\n" }); append(t.g.db, landedEvent(other4, moved.before, moved.after, ["docs/spec.md"])); fs.rmSync(path.join(t.dir, "mine.txt")); });
  assert.deepEqual(question(t).vanished, ["mine.txt"]);
  finish(w); finish(v); finish(u); finish(t);
});
