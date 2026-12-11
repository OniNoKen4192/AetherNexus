// The shakedown round: Fleet HQ takes in the galaxy, the server runs the suite once, the orchestrator reads, and the
// reply is checked and recorded. Every scenario ends with a rebuild that must leave the projections as they were.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { deliveredWorld, finding, scriptShakedown, shakedownReply, GREEN_SUITE, RED_SUITE } from "../fixtures/shakedown.mjs";
import { rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { answerQuestion } from "../../dist/server/commands/answer.js";
import { runShakedown, showShakedown, recordShakedown } from "../../dist/server/commands/shakedown.js";
import { shakedownView } from "../../dist/server/commands/shakedown-state.js";
import { hqWorktree } from "../../dist/server/commands/transfer.js";
import { stopTraffic, resumeTraffic } from "../../dist/server/commands/traffic.js";
import { suiteBusy, suiteWorktree } from "../../dist/server/suite.js";

const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const NOISE = new Set(["voyage.event", "fuel.reading"]);
const kindsSince = (w, id) => since(w, id).map((e) => e.kind).filter((k) => !NOISE.has(k));
const pending = (w) => w.g.db.all("decisions.pending");
const view = (w) => shakedownView(w.g, w.systemId);
const run = (w, extra = {}) => runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20, ...extra });
const refused = (re) => (e) => e instanceof Refusal && re.test(e.message);
const branch = (w) => `system/${w.systemId}/integration`;
const hqHead = (w) => w.g.git.revParse(branch(w));
const readings = (w) => w.g.db.all("voyages.shakedownBySystem", { system_id: w.systemId });
const ofKind = (w, kind, from = 0) => since(w, from).filter((e) => e.kind === kind);
function finish(w) {
  assert.equal(suiteBusy(w.g), null, "no suite lock is left");
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
/** The world's fake adapter, recording every shakedown prompt it is given. */
function capture(w) {
  const prompts = []; const real = w.g.adapters.fake;
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { if (job.role === "shakedown") prompts.push(job.prompt); return real.dispatch(job, ctx); } };
  return prompts;
}
/** A commit on the galaxy's branch (the main tree is checked out on it). */
function commitToGalaxy(w, file, content, message = `galaxy: ${file}`) {
  w.write(file, content); w.git("add", "-A"); w.git("commit", "-qm", message);
  return w.git("rev-parse", "HEAD");
}
const blocking = shakedownReply({ status: "PROBLEMS", overview: "One seam is open.", findings: [finding(1, { title: "the seam", where: ["src/a/a.01.js"], what: "a and b disagree", ways: ["change a", "change b"], recommended: "change a" })] });
const notes = shakedownReply({ status: "PASSED", overview: "Fits.", findings: [finding(1, { severity: "note", title: "a name", ways: [] })] });

/** Fleet HQ takes in the galaxy by hand: the fixture's galaxy is one commit (the specs) ahead of where the system was cut. */
function takeInByHand(w) { w.git("-C", hqWorktree(w.g, w.systemId), "merge", "-q", "--no-ff", "-m", "by hand", "main"); }

test("a delivered system with the galaxy unchanged: the round's events, the result and the prompt", async () => {
  const w = await deliveredWorld(); const prompts = capture(w); takeInByHand(w);
  const galaxy = w.git("rev-parse", "main"); const hq = hqHead(w); const start = maxId(w);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, r.voyageId, r.findings, r.suite.passed, r.suite.command], ["passed", 1, `hq/${w.systemId}/shakedown/1`, [], true, GREEN_SUITE]);
  assert.match(r.suite.tail, /suite: all green/);
  assert.deepEqual(kindsSince(w, start), ["shakedown.started", "galaxy.taken_in", "suite.ran", "voyage.launched", "voyage.returned", "system.reviewed", "decision.opened"]);
  const [started] = ofKind(w, "shakedown.started"); const [taken] = ofKind(w, "galaxy.taken_in"); const [ran] = ofKind(w, "suite.ran"); const [reviewed] = ofKind(w, "system.reviewed");
  assert.deepEqual(started.payload, { round: 1, hq_sha: hq, owner_pid: process.pid });
  assert.deepEqual(taken.payload, { round: 1, galaxy_ref: "main", galaxy_sha: galaxy, hq_sha: hq, merged: false, commits: 0 });
  assert.deepEqual([ran.payload.round, ran.payload.passed, ran.payload.exit_code, ran.payload.timed_out, ran.payload.hq_sha], [1, true, 0, false, hq]);
  assert.deepEqual([reviewed.payload.round, reviewed.payload.hq_sha, reviewed.payload.galaxy_sha, reviewed.payload.suite_passed, reviewed.payload.status, reviewed.payload.result, reviewed.payload.voyage_id],
    [1, hq, galaxy, true, "PASSED", "passed", r.voyageId]);
  assert.equal(hqHead(w), hq, "nothing was merged");
  assert.deepEqual([view(w).status, view(w).stale, view(w).round, view(w).suite.passed], ["passed", false, 1, true]);
  assert.deepEqual(pending(w).map((p) => p.kind), ["land"]);
  // the reading flew in the suite's worktree, which holds exactly Fleet HQ's head
  const launched = ofKind(w, "voyage.launched", start)[0];
  assert.equal(path.resolve(launched.payload.worktree), path.resolve(suiteWorktree(w.g, w.systemId)));
  assert.equal(w.g.git.headSha(suiteWorktree(w.g, w.systemId)), hq);

  const [prompt] = prompts; assert.equal(prompts.length, 1);
  assert.equal(prompt.split("\n")[0], `SHAKEDOWN OF SYSTEM: ${w.systemId}`);
  assert.match(prompt, /### Stream a\nMission: a\n/); assert.match(prompt, /### Stream b\nMission: b\n/);
  assert.ok(prompt.includes(`\`${galaxy}..${hq}\``), "the range is the galaxy's sha to Fleet HQ's head");
  assert.match(prompt, /- a\.01 \(stream a\): docked, 1 round, customs said APPROVE/); assert.match(prompt, /- b\.01 \(stream b\): docked, 1 round, customs said APPROVE/);
  assert.ok(prompt.includes(`Command: ${GREEN_SUITE}`)); assert.match(prompt, /Result: passed/); assert.match(prompt, / {4}suite: all green/);
  assert.match(prompt, /The galaxy held nothing that Fleet HQ did not already have\./);
  assert.ok(!/\{\{[a-z_]+\}\}/.test(prompt), "every variable was filled");

  const shown = showShakedown(w.g, w.systemId);
  assert.match(shown, /^Shakedown of Waterfall, round 1: passed\nSuite: passed in \d+ s: /); assert.match(shown, /SHAKEDOWN: PASSED/);
  finish(w);
});

test("the galaxy moved without a conflict: Fleet HQ takes it in with a merge commit and the suite runs at the new head", async () => {
  const w = await deliveredWorld(); const prompts = capture(w);
  const before = hqHead(w);
  commitToGalaxy(w, "docs/one.md", "one\n"); const galaxy = commitToGalaxy(w, "docs/two.md", "two\n");
  const r = await run(w);
  assert.equal(r.outcome, "passed");
  const head = hqHead(w); assert.notEqual(head, before);
  assert.deepEqual(w.git("rev-list", "--parents", "-n", "1", head).split(" "), [head, before, galaxy], "a merge commit of Fleet HQ and the galaxy");
  assert.equal(w.git("log", "-1", "--format=%an|%s", head), "fixture|Take in the galaxy");
  const [taken] = ofKind(w, "galaxy.taken_in");
  assert.deepEqual(taken.payload, { round: 1, galaxy_ref: "main", galaxy_sha: galaxy, hq_sha: head, merged: true, commits: 3 });
  assert.equal(ofKind(w, "suite.ran")[0].payload.hq_sha, head);
  assert.deepEqual([view(w).hq_sha, view(w).galaxy_sha, view(w).stale], [head, galaxy, false]);
  assert.match(prompts[0], /Fleet HQ took in 3 commits of the galaxy in one merge commit/);
  assert.deepEqual(w.g.git.statusPaths(hqWorktree(w.g, w.systemId)), []);
  finish(w);
});

test("the galaxy conflicts: nothing is merged, a decision opens, and a run after a hand merge is the reply", async () => {
  const w = await deliveredWorld();
  const before = hqHead(w); commitToGalaxy(w, "src/a/a.01.js", "export const v = \"the galaxy's\";\n");
  const start = maxId(w);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, r.files], ["galaxy_conflict", 1, [{ path: "src/a/a.01.js", kind: "both_added" }]]);
  assert.equal(hqHead(w), before, "Fleet HQ's branch is where it was");
  const hq = hqWorktree(w.g, w.systemId);
  assert.deepEqual(w.g.git.statusPaths(hq), [], "no merge is in progress");
  assert.deepEqual(kindsSince(w, start), ["shakedown.started", "shakedown.stopped", "decision.opened"]);
  const [d] = pending(w);
  assert.deepEqual([pending(w).length, d.id, d.kind, d.target_kind, d.target_id], [1, r.decisionId, "galaxy_conflict", "system", w.systemId]);
  assert.match(d.reasoning, /Merge main into system\/.*\/integration by hand in Fleet HQ's worktree/);
  assert.deepEqual([view(w).status, view(w).conflict.length, view(w).refusal], ["galaxy_conflict", 1, null]);

  // the owner merges by hand at Fleet HQ
  const git = (...args) => w.git("-C", hq, ...args);
  assert.throws(() => git("merge", "--no-ff", "-m", "by hand", "main"));
  fs.writeFileSync(path.join(hq, "src", "a", "a.01.js"), "export const v = \"both\";\n"); git("add", "-A"); git("commit", "-qm", "merge the galaxy by hand");
  const again = await run(w);
  assert.deepEqual([again.outcome, again.round], ["passed", 2]);
  assert.deepEqual(pending(w).map((p) => p.kind), ["land"]);
  assert.equal(w.g.db.get("decisions.byId", { id: d.id }).outcome, "rerun");
  assert.deepEqual(ofKind(w, "galaxy.taken_in").map((e) => [e.payload.round, e.payload.merged]), [[2, false]]);
  finish(w);
});

test("Fleet HQ's worktree with uncommitted changes: refused, nothing written", async () => {
  const w = await deliveredWorld(); commitToGalaxy(w, "docs/one.md", "one\n");
  const hq = hqWorktree(w.g, w.systemId); fs.writeFileSync(path.join(hq, "stray.txt"), "x\n");
  const start = maxId(w); const before = hqHead(w);
  await assert.rejects(run(w), refused(/has uncommitted changes .* nothing was merged/));
  assert.equal(maxId(w), start); assert.equal(hqHead(w), before);
  finish(w);
});

test("a red suite: the orchestrator still reads, and the result is suite_failed whatever the reply said", async () => {
  const w = await deliveredWorld(); const prompts = capture(w);
  w.g.config.shakedown = { suite_command: RED_SUITE };
  const r = await run(w);
  assert.deepEqual([r.outcome, r.suite.passed, r.suite.exit_code], ["suite_failed", false, 1]);
  assert.match(prompts[0], /Result: FAILED \(exit code 1\)/); assert.match(prompts[0], / {4}not ok 3 - the seam/);
  const [reviewed] = ofKind(w, "system.reviewed");
  assert.deepEqual([reviewed.payload.status, reviewed.payload.result, reviewed.payload.suite_passed], ["PASSED", "suite_failed", false]);
  assert.equal(view(w).status, "suite_failed");
  assert.match(showShakedown(w.g, w.systemId), /round 1: the suite failed\nSuite: failed \(exit code 1\)/);
  // a reply that names blocking problems changes nothing about that
  scriptShakedown(w, w.systemId, blocking);
  const again = await run(w);
  assert.deepEqual([again.outcome, again.round, again.findings.length], ["suite_failed", 2, 1]);
  assert.deepEqual([ofKind(w, "system.reviewed")[1].payload.status, ofKind(w, "system.reviewed")[1].payload.result], ["PROBLEMS", "suite_failed"]);
  finish(w);
});

test("a blocking finding is problems; notes alone pass", async () => {
  const w = await deliveredWorld();
  scriptShakedown(w, w.systemId, blocking);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.findings.length, r.findings[0].severity, r.findings[0].waysForward], ["problems", 1, "blocking", ["change a", "change b"]]);
  assert.equal(view(w).status, "problems");
  const shown = showShakedown(w.g, w.systemId);
  assert.match(shown, /round 1: found blocking problems/); assert.match(shown, /=== FINDING 1 ===\nSeverity: blocking\nTitle: the seam/);

  scriptShakedown(w, w.systemId, notes);
  const again = await run(w);
  assert.deepEqual([again.outcome, again.round, again.findings.map((f) => f.severity)], ["passed", 2, ["note"]]);
  assert.equal(ofKind(w, "suite.ran").length, 2, "a recorded round is not carried on: the next run is a whole round");
  finish(w);
});

test("a reply that fails the check is rejected; the next run flies only the reading; a second rejection opens a decision", async () => {
  const w = await deliveredWorld(); const prompts = capture(w);
  scriptShakedown(w, w.systemId, shakedownReply({ status: "PROBLEMS", overview: "Nothing blocks." }));
  const start = maxId(w);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, r.findings, r.decision], ["rejected", 1, ["the status is PROBLEMS but no finding is blocking"], false]);
  assert.deepEqual(pending(w), []);
  assert.deepEqual(kindsSince(w, start), ["shakedown.started", "galaxy.taken_in", "suite.ran", "voyage.launched", "voyage.returned", "shakedown.rejected"]);
  assert.deepEqual([view(w).status, view(w).check_findings, view(w).suite.passed], ["rejected", r.findings, true]);
  await assert.rejects(async () => showShakedown(w.g, w.systemId), refused(/no recorded shakedown to show/));

  const second = maxId(w);
  const again = await run(w);
  assert.deepEqual([again.outcome, again.round, again.voyageId, again.decision], ["rejected", 1, `hq/${w.systemId}/shakedown/1#2`, true]);
  assert.deepEqual(kindsSince(w, second), ["shakedown.started", "voyage.launched", "voyage.returned", "shakedown.rejected", "decision.opened"]);
  assert.equal(ofKind(w, "suite.ran").length, 1, "the suite did not run again");
  assert.deepEqual(ofKind(w, "shakedown.started", second)[0].payload, { round: 1, hq_sha: hqHead(w), owner_pid: process.pid, reading_only: true });
  assert.match(prompts[1], /## Your last reply was turned away/); assert.match(prompts[1], /- the status is PROBLEMS but no finding is blocking/);
  assert.ok(!prompts[0].includes("Your last reply was turned away"));
  const [d] = pending(w); assert.deepEqual([d.kind, d.target_kind, d.target_id], ["shakedown_rejected", "system", w.systemId]);

  // a good reply is the reply to the decision, still without a second suite run
  scriptShakedown(w, w.systemId, shakedownReply());
  const third = await run(w);
  assert.deepEqual([third.outcome, third.round, third.suite.passed], ["passed", 1, true]);
  assert.deepEqual(pending(w).map((p) => p.kind), ["land"]); assert.equal(w.g.db.get("decisions.byId", { id: d.id }).outcome, "rerun");
  assert.equal(ofKind(w, "suite.ran").length, 1);
  assert.deepEqual([view(w).status, view(w).round, view(w).suite.passed], ["passed", 1, true]);
  finish(w);
});

test("an empty reply is a check rejection; a rejected round whose commits moved is run whole again", async () => {
  const w = await deliveredWorld();
  scriptShakedown(w, w.systemId, "");
  const r = await run(w);
  assert.deepEqual([r.outcome, r.findings, r.decision], ["rejected", ["the reading came back empty"], false]);
  commitToGalaxy(w, "docs/one.md", "one\n");
  scriptShakedown(w, w.systemId, shakedownReply());
  const again = await run(w);
  assert.deepEqual([again.outcome, again.round], ["passed", 2]);
  assert.equal(ofKind(w, "suite.ran").length, 2);
  finish(w);
});

test("a backend failure opens shakedown_failed and the next run is the reply; a wall hit opens nothing", async () => {
  const w = await deliveredWorld();
  scriptShakedown(w, w.systemId, "", undefined, { steps: [{ crash: "socket hang up" }] });
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, r.reason], ["failed", 1, "backend_failure"]);
  const [d] = pending(w); assert.deepEqual([pending(w).length, d.kind, d.target_kind], [1, "shakedown_failed", "system"]);
  assert.match(d.reasoning, /^the shakedown of Waterfall failed \(hq\/.*\/shakedown\/1\): backend_failure/);
  assert.deepEqual([view(w).status, view(w).reason, view(w).refusal], ["failed", "backend failure", null]);
  assert.deepEqual(readings(w).map((v) => v.status), ["adrift"]);

  scriptShakedown(w, w.systemId, "", undefined, { steps: [{ error: { classification: "rate_limited", message: "usage limit reached", resets_in_ms: 200 } }] });
  const dry = await run(w);
  assert.deepEqual([dry.outcome, dry.round, dry.reason], ["out_of_fuel", 1, "out_of_fuel"]);
  assert.deepEqual(pending(w), [], "the failure was answered by the run, and a wall hit opens nothing");
  assert.equal(w.g.db.get("decisions.byId", { id: d.id }).outcome, "rerun");
  assert.deepEqual(readings(w).map((v) => v.status), ["superseded", "out_of_fuel"]);
  assert.deepEqual(ofKind(w, "shakedown.stopped").map((e) => e.payload.kind), ["error", "deferred"]);
  assert.equal(view(w).status, "failed", "what stood before the wall hit still stands");

  w.g.now = () => Date.now() + 120_000;
  scriptShakedown(w, w.systemId, shakedownReply());
  const good = await run(w);
  assert.deepEqual([good.outcome, good.round], ["passed", 1]);
  assert.equal(ofKind(w, "suite.ran").length, 1, "one suite run served all three readings");
  finish(w);
});

/** The world's fake adapter, with a stray file dropped into the main tree during every reading. */
function strayDuringReading(w) {
  const real = w.g.adapters.fake;
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { if (job.role === "shakedown") fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n"); return real.dispatch(job, ctx); } };
}

test("a change to the main tree during the reading keeps the reply back; mine records it", async () => {
  const w = await deliveredWorld(); strayDuringReading(w);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round], ["tree_question", 1]);
  const [d] = pending(w); assert.deepEqual([pending(w).length, d.id, d.kind, d.target_kind], [1, r.decisionId, "main_tree_changed", "system"]);
  assert.equal(ofKind(w, "system.reviewed").length, 0);
  await assert.rejects(run(w), refused(new RegExp(`unanswered main-tree question \\(decision ${d.id}\\)`)));
  assert.equal(readings(w).length, 1);
  const answered = answerQuestion(w.g, { decisionId: d.id, answer: "mine" });
  assert.deepEqual([answered.moonStatus, answered.parked, answered.map, answered.shakedown.outcome, answered.shakedown.round], [null, false, undefined, "passed", 1]);
  assert.deepEqual(pending(w).map((p) => p.kind), ["land"]); assert.equal(view(w).status, "passed");
  finish(w);
});

test("not mine discards the reply as a check rejection, in one transaction with the answer", async () => {
  const w = await deliveredWorld(); strayDuringReading(w);
  const r = await run(w);
  const start = maxId(w);
  const answered = answerQuestion(w.g, { decisionId: r.decisionId, answer: "not_mine" });
  assert.deepEqual([answered.shakedown.outcome, answered.shakedown.findings], ["rejected", ["the main tree changed while the orchestrator was reading"]]);
  assert.deepEqual(kindsSince(w, start), ["shakedown.rejected", "decision.resolved"]);
  assert.deepEqual(pending(w), []); assert.equal(view(w).status, "rejected");
  finish(w);
});

/** A bare repository as the world's remote `origin`, holding the galaxy's branch as it stands. */
function withRemote(w) {
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-remote-"));
  w.git("init", "-q", "--bare", remote); w.git("remote", "add", "origin", remote); w.git("push", "-q", "origin", "main");
  const cleanup = w.cleanup; w.cleanup = () => { cleanup(); fs.rmSync(remote, { recursive: true, force: true }); };
  w.g.config.landing = { via: "pull_request" };
  return remote;
}

test("landing by pull request: the remote is fetched first and the galaxy is origin/main", async () => {
  const w = await deliveredWorld(); withRemote(w);
  // the remote moves on without this repository's tracking ref knowing
  const seen = w.git("rev-parse", "origin/main");
  w.git("checkout", "-q", "-b", "elsewhere"); const ahead = commitToGalaxy(w, "docs/remote.md", "remote\n");
  w.git("push", "-q", "origin", "elsewhere:main"); w.git("checkout", "-q", "main"); w.git("update-ref", "refs/remotes/origin/main", seen);
  assert.equal(w.git("rev-parse", "origin/main"), seen);
  const before = hqHead(w);
  const r = await run(w);
  assert.equal(r.outcome, "passed");
  assert.equal(w.git("rev-parse", "origin/main"), ahead, "the fetch moved the tracking ref");
  const [taken] = ofKind(w, "galaxy.taken_in");
  assert.deepEqual([taken.payload.galaxy_ref, taken.payload.galaxy_sha, taken.payload.merged, taken.payload.commits], ["origin/main", ahead, true, 2]);
  assert.deepEqual(w.git("rev-list", "--parents", "-n", "1", hqHead(w)).split(" ").slice(1), [before, ahead]);
  assert.equal(w.git("rev-parse", "main"), seen, "the local branch is not what was taken in");
  finish(w);
});

test("a fetch that fails ends the round failed, with the reason and a decision", async () => {
  const w = await deliveredWorld(); const remote = withRemote(w);
  fs.rmSync(remote, { recursive: true, force: true });
  const start = maxId(w);
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round], ["failed", 1]); assert.match(r.reason, /^fetching 'origin' failed: /);
  assert.deepEqual(kindsSince(w, start), ["shakedown.started", "shakedown.stopped", "decision.opened"]);
  assert.deepEqual([ofKind(w, "shakedown.stopped")[0].payload.kind, pending(w)[0].kind], ["error", "shakedown_failed"]);
  assert.equal(view(w).status, "failed");
  finish(w);
});

test("a missing galaxy branch ends the round failed with the reason", async () => {
  const w = await deliveredWorld(); w.g.config.landing = { branch: "trunk" };
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, r.reason], ["failed", 1, "the galaxy's branch 'trunk' does not exist"]);
  assert.deepEqual(pending(w).map((d) => d.kind), ["shakedown_failed"]);
  assert.match(pending(w)[0].reasoning, /could not be carried out: the galaxy's branch 'trunk' does not exist\. Running it again is the reply\./);
  finish(w);
});

test("what refuses a shakedown writes nothing", async () => {
  const w = await deliveredWorld([{ id: "a", moons: [{ id: "a.01" }] }]);
  const start = maxId(w);
  await assert.rejects(runShakedown(w.g, { systemId: "S-nope" }), refused(/system 'S-nope' does not exist/));
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const stoppedAt = maxId(w);
  await assert.rejects(run(w), (e) => e instanceof Refusal && /ground stop/.test(e.message) && e.details?.stop !== undefined);
  assert.equal(maxId(w), stoppedAt, "the refusal under a stop wrote nothing");
  resumeTraffic(w.g, { target: "system", id: w.systemId });
  const mark = maxId(w);
  w.g.config.roles.shakedown = [];
  await assert.rejects(run(w), refused(/no provider is configured for the shakedown role/));
  w.g.config.roles.shakedown = ["fake"]; w.g.config.scheduler.max_concurrent_ships = 0;
  await assert.rejects(run(w), refused(/in flight/));
  assert.equal(maxId(w), mark); assert.equal(start + 2, mark, "only the stop and its lift were written");
  assert.equal(ofKind(w, "shakedown.started").length, 0);
  finish(w);
});

test("a ground stop issued during the suite recalls the round", async () => {
  const w = await deliveredWorld();
  w.g.config.shakedown = { suite_command: `node -e "setTimeout(()=>{},60000)"` };
  const began = Date.now(); const start = maxId(w);
  const flying = run(w);
  while (view(w).status !== "suite") { await sleep(20); assert.ok(Date.now() - began < 20_000, "the suite started"); }
  await sleep(300);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const r = await flying;
  assert.deepEqual([r.outcome, r.round], ["recalled", 1]); assert.match(r.reason, /ground stop was issued while the suite ran/);
  assert.ok(Date.now() - began < 30_000, "the suite's process was ended, not waited for");
  assert.deepEqual(kindsSince(w, start), ["shakedown.started", "galaxy.taken_in", "traffic.stopped", "shakedown.stopped"]);
  assert.equal(ofKind(w, "shakedown.stopped")[0].payload.kind, "recalled");
  assert.deepEqual(pending(w), []); assert.deepEqual(readings(w), []);
  resumeTraffic(w.g, { target: "system", id: w.systemId });
  assert.deepEqual([view(w).status, view(w).refusal], ["ready", null]);
  w.g.config.shakedown = { suite_command: GREEN_SUITE };
  const again = await run(w);
  assert.deepEqual([again.outcome, again.round], ["passed", 2]);
  finish(w);
});

test("a ground stop issued during the reading recalls the voyage and the round; the next run flies only the reading", async () => {
  const w = await deliveredWorld();
  const real = w.g.adapters.fake; let waiting = true;
  const untilAborted = (signal) => new Promise((res) => (signal.aborted ? res() : signal.addEventListener("abort", res, { once: true })));
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => (waiting && job.role === "shakedown" ? (async function* () { await untilAborted(ctx.signal); })() : real.dispatch(job, ctx)) };
  const began = Date.now();
  const flying = run(w);
  while (readings(w).length === 0) { await sleep(20); assert.ok(Date.now() - began < 20_000, "the reading launched"); }
  assert.deepEqual([view(w).status, view(w).provider], ["reading", "fake"]);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const r = await flying;
  assert.deepEqual([r.outcome, r.round, r.reason], ["recalled", 1, "recalled"]);
  assert.deepEqual(readings(w).map((v) => v.status), ["recalled"]);
  assert.equal(ofKind(w, "shakedown.stopped")[0].payload.kind, "recalled");
  assert.deepEqual(pending(w), []);
  resumeTraffic(w.g, { target: "system", id: w.systemId }); waiting = false;
  const again = await run(w);
  assert.deepEqual([again.outcome, again.round, again.voyageId], ["passed", 1, `hq/${w.systemId}/shakedown/1#2`]);
  assert.equal(ofKind(w, "suite.ran").length, 1);
  finish(w);
});

test("a recorded shakedown goes stale when Fleet HQ or the galaxy moves, and recording is safe to repeat", async () => {
  const w = await deliveredWorld();
  const r = await run(w);
  assert.deepEqual(recordShakedown(w.g, w.systemId, r.voyageId), r, "recording again answers with what was recorded");
  assert.equal(ofKind(w, "system.reviewed").length, 1);
  commitToGalaxy(w, "docs/one.md", "one\n");
  assert.deepEqual([view(w).status, view(w).stale], ["passed", true]);
  assert.match(showShakedown(w.g, w.systemId), /round 1: passed \(stale: /);
  finish(w);
});

test("a later suite run that was not recorded makes the recorded pass stale; a changed suite command is run, not reused", async () => {
  const w = await deliveredWorld();
  assert.equal((await run(w)).outcome, "passed");
  // the owner runs again: the suite is red this time and the reading hits the wall
  w.g.config.shakedown = { suite_command: RED_SUITE };
  scriptShakedown(w, w.systemId, "", undefined, { steps: [{ error: { classification: "rate_limited", message: "usage limit reached", resets_in_ms: 200 } }] });
  assert.deepEqual([(await run(w)).outcome, ofKind(w, "suite.ran").map((e) => e.payload.passed)], ["out_of_fuel", [true, false]]);
  assert.deepEqual([view(w).status, view(w).round, view(w).stale], ["passed", 1, true]);
  // the command is put right: the red result is not carried on
  w.g.now = () => Date.now() + 120_000; w.g.config.shakedown = { suite_command: GREEN_SUITE };
  scriptShakedown(w, w.systemId, shakedownReply());
  const r = await run(w);
  assert.deepEqual([r.outcome, r.round, ofKind(w, "suite.ran").length], ["passed", 3, 3]);
  assert.deepEqual([view(w).status, view(w).stale], ["passed", false]);
  finish(w);
});
