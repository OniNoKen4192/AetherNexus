// A shakedown that passed asks the owner to land the system: the decision `land` on the system. The landing answers it,
// a new shakedown answers it, a pull request closed unmerged opens it again, and it never stops anything.
import { test } from "node:test"; import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { deliveredWorld, finding, scriptShakedown, shakedownReply } from "../fixtures/shakedown.mjs";
import { rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { reasonWord } from "../../dist/core/words.js";
import { checkLanding, landSystem } from "../../dist/server/commands/landing.js";
import { runShakedown } from "../../dist/server/commands/shakedown.js";
import { pendingLand, shakedownView } from "../../dist/server/commands/shakedown-state.js";
import { planWithHolds } from "../../dist/server/scheduler/plan.js";

const URL7 = "https://example.test/owner/repo/pull/7";
const shake = (w, extra = {}) => runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20, ...extra });
const land = (w, extra = {}) => landSystem(w.g, { systemId: w.systemId, ...extra });
const pending = (w) => w.g.db.all("decisions.pendingByTarget", { target_id: w.systemId });
const lands = (w) => w.g.db.raw.prepare("SELECT * FROM decisions WHERE kind = 'land' ORDER BY id").all();
const hqHead = (w) => w.g.git.revParse(`system/${w.systemId}/integration`);
const events = (w) => w.g.db.all("events.all").map(rowToEvent);
const planned = (w, rung = "highways") => planWithHolds(w.g, { ownPid: process.pid, rung }).actions.filter((a) => a.systemId === w.systemId);
function finish(w) {
  assert.ok(lands(w).filter((d) => d.status === "pending").length <= 1, "at most one request to land is ever pending");
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup(); if (w.bare) fs.rmSync(w.bare, { recursive: true, force: true });
}
/** A delivered world that lands by pull request: a bare repository as `origin` and a stand-in hosting service. */
async function prWorld() {
  const w = await deliveredWorld(undefined, (config) => { config.landing = { via: "pull_request" }; });
  w.bare = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nexus-remote-")));
  execFileSync("git", ["init", "-q", "--bare", w.bare]);
  w.git("remote", "add", "origin", w.bare); w.git("push", "-q", "origin", "main");
  const state = { pr: "open", mergeCommit: null };
  w.g.hosting = { state, available: () => null, findPullRequest: () => null, openPullRequest: () => ({ number: 7, url: URL7 }),
    pullRequest: () => ({ state: state.pr, mergeCommit: state.mergeCommit }) };
  return w;
}

test("a shakedown that passed opens one request to land on the system", async () => {
  const w = await deliveredWorld();
  const r = await shake(w);
  assert.equal(r.outcome, "passed");
  const [d, ...rest] = pending(w);
  assert.deepEqual(rest, []);
  assert.deepEqual([d.kind, d.target_kind, d.target_id, d.status], ["land", "system", w.systemId, "pending"]);
  assert.deepEqual(JSON.parse(d.reasoning), { round: 1, hq_sha: hqHead(w), galaxy_sha: w.g.git.revParse("main") });
  assert.equal(pendingLand(w.g, w.systemId).id, d.id);
  // written in the transaction of the record: the two events are neighbours
  const all = events(w); const at = all.findIndex((e) => e.kind === "system.reviewed");
  assert.deepEqual([all[at + 1].kind, all[at + 1].payload.kind], ["decision.opened", "land"]);
  assert.equal(reasonWord("land"), "ready to land");
  finish(w);
});

test("a shakedown that found problems, or whose suite failed, opens nothing", async () => {
  const w = await deliveredWorld();
  scriptShakedown(w, w.systemId, shakedownReply({ status: "PROBLEMS", findings: [finding(1)] }));
  assert.equal((await shake(w)).outcome, "problems");
  assert.deepEqual(pending(w), []);
  // landing over the findings has no request to answer and writes none
  const r = await land(w, { overrule: true, note: "known and accepted" });
  assert.equal(r.outcome, "landed");
  assert.deepEqual(lands(w), []);
  assert.deepEqual(events(w).filter((e) => e.kind === "decision.resolved" && e.payload.outcome === "landed"), []);
  finish(w);

  const red = await deliveredWorld(undefined, (c) => { c.shakedown = { suite_command: `node -e "process.exit(1)"` }; });
  assert.equal((await shake(red)).outcome, "suite_failed");
  assert.deepEqual(pending(red), []);
  finish(red);
});

for (const via of [undefined, "page"]) test(`landing by merge answers the request (${via ?? "not said"})`, async () => {
  const w = await deliveredWorld();
  await shake(w); const [d] = pending(w);
  const r = await land(w, via ? { via } : {});
  assert.equal(r.outcome, "landed");
  const row = w.g.db.get("decisions.byId", { id: d.id });
  assert.deepEqual([row.status, row.outcome, row.via], ["resolved", "landed", via ?? "command"]);
  assert.deepEqual(pending(w), []);
  // in the landing's own transaction
  const all = events(w); const at = all.findIndex((e) => e.kind === "system.landed");
  assert.deepEqual([all[at + 1].kind, all[at + 1].payload.decision_id], ["decision.resolved", d.id]);
  finish(w);
});

test("opening a pull request answers the request; closing it unmerged asks again; a merge then needs no second answer", async () => {
  const w = await prWorld();
  await shake(w); const [first] = pending(w);
  const opened = await land(w, { via: "page" });
  assert.equal(opened.outcome, "awaiting_merge");
  let row = w.g.db.get("decisions.byId", { id: first.id });
  assert.deepEqual([row.status, row.outcome, row.via], ["resolved", "landed", "page"]);
  assert.deepEqual(pending(w), []);

  w.g.hosting.state.pr = "closed";
  assert.equal(checkLanding(w.g, w.systemId).outcome, "closed");
  const [again] = pending(w);
  assert.deepEqual([again.kind, again.id !== first.id, shakedownView(w.g, w.systemId).status], ["land", true, "passed"]);
  assert.deepEqual(JSON.parse(again.reasoning), JSON.parse(first.reasoning));

  // landed a second time: a new pull request, merged
  w.g.hosting.state.pr = "open";
  assert.equal((await land(w)).outcome, "awaiting_merge");
  assert.equal(w.g.db.get("decisions.byId", { id: again.id }).outcome, "landed");
  w.g.hosting.state.pr = "merged"; w.g.hosting.state.mergeCommit = hqHead(w);
  assert.equal(checkLanding(w.g, w.systemId).outcome, "landed");
  assert.deepEqual(pending(w), []);
  assert.equal(lands(w).length, 2);
  finish(w);
});

test("a pull request closed after Fleet HQ moved on does not ask again: the shakedown is stale", async () => {
  const w = await prWorld();
  await shake(w); await land(w);
  const wt = path.join(w.g.paths.worktrees, w.systemId, "hq");
  fs.writeFileSync(path.join(wt, "late.txt"), "late\n");
  execFileSync("git", ["-C", wt, "add", "late.txt"]); execFileSync("git", ["-C", wt, "-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-qm", "late"]);
  w.g.hosting.state.pr = "closed";
  assert.equal(checkLanding(w.g, w.systemId).outcome, "closed");
  assert.deepEqual(pending(w), []);
  assert.equal(shakedownView(w.g, w.systemId).stale, true);
  finish(w);
});

test("the request stops no shakedown: running it again answers the request and a pass opens a new one", async () => {
  const w = await deliveredWorld();
  await shake(w); const [first] = pending(w);
  assert.equal(shakedownView(w.g, w.systemId).refusal, null, "the request is not a reason to refuse");
  const r = await shake(w, { via: "page" });
  assert.equal(r.outcome, "passed");
  const row = w.g.db.get("decisions.byId", { id: first.id });
  assert.deepEqual([row.status, row.outcome, row.via], ["resolved", "rerun", "page"]);
  const [second, ...rest] = pending(w);
  assert.deepEqual([second.kind, second.id !== first.id, rest.length], ["land", true, 0]);
  assert.deepEqual(JSON.parse(second.reasoning).round, 2);
  finish(w);
});

test("with the request pending the scheduler plans nothing on the system, and a shakedown once the result is stale", async () => {
  const w = await deliveredWorld();
  await shake(w);
  assert.equal(pending(w).length, 1);
  for (const rung of ["manual", "verdicts", "roundabout", "highways"]) assert.deepEqual(planned(w, rung), [], rung);
  // the galaxy moves: the recorded result is stale, and the request does not keep the scheduler away
  w.write("elsewhere.txt", "moved\n"); w.git("add", "elsewhere.txt"); w.git("commit", "-qm", "the galaxy moved");
  assert.equal(shakedownView(w.g, w.systemId).stale, true);
  assert.deepEqual(planned(w, "highways").map((a) => a.action), ["shakedown"]);
  assert.deepEqual(planned(w, "roundabout"), []);
  finish(w);
});

test("a new run that ends with nothing for the owner leaves the passed shakedown standing, and its request to land with it", async () => {
  const w = await deliveredWorld();
  assert.equal((await shake(w)).outcome, "passed");
  const first = pendingLand(w.g, w.systemId).id;
  // The owner runs it again and the run is interrupted while the suite runs: the claim has answered the request.
  const again = await shake(w, { signal: AbortSignal.abort() });
  assert.equal(again.outcome, "recalled");
  const view = shakedownView(w.g, w.systemId);
  assert.deepEqual([view.status, view.stale ?? false], ["passed", false]);
  assert.deepEqual(lands(w).map((d) => [d.status, d.outcome]), [["resolved", "rerun"], ["pending", null]]);
  assert.notEqual(pendingLand(w.g, w.systemId).id, first);
  assert.equal((await land(w)).outcome, "landed");
  finish(w);
});
