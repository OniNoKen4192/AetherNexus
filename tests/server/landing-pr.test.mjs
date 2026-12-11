// Landing a system by pull request: Fleet HQ's branch is pushed, one pull request is opened (or adopted), the system
// awaits its merge, and what the hosting service says later is recorded. The remote is a local bare repository and the
// hosting service a stand-in that records its calls; no test reaches a real one.
import { test } from "node:test"; import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { deliveredWorld, finding, scriptShakedown, shakedownReply } from "../fixtures/shakedown.mjs";
import "../helpers.mjs";
import { rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { ghHosting } from "../../dist/server/hosting.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { checkLanding, landSystem } from "../../dist/server/commands/landing.js";
import { runShakedown } from "../../dist/server/commands/shakedown.js";
import { landingView, shakedownView } from "../../dist/server/commands/shakedown-state.js";
import { sendSurvey } from "../../dist/server/commands/survey.js";
import { showSystem } from "../../dist/server/commands/system.js";
import { sendSupplies, sendTransfer } from "../../dist/server/commands/transfer.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";

const URL7 = "https://example.test/owner/repo/pull/7";
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const ofKind = (w, kind) => since(w, 0).filter((e) => e.kind === kind);
const refused = (re) => (e) => e instanceof Refusal && re.test(e.message);
const shake = (w) => runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20 });
const land = (w, extra = {}) => landSystem(w.g, { systemId: w.systemId, ...extra });
const hqBranch = (w) => `system/${w.systemId}/integration`;
const hqHead = (w) => w.g.git.revParse(hqBranch(w));
const system = (w) => w.g.db.get("systems.byId", { id: w.systemId });
const remote = (w, ...args) => execFileSync("git", ["--git-dir", w.bare, ...args], { encoding: "utf8" }).trim();
const onRemote = (w, branch) => { try { return remote(w, "rev-parse", `refs/heads/${branch}`); } catch { return null; } };

/** A hosting service that records what it was asked and answers from `state`. */
function standIn() {
  const calls = []; const state = { available: null, found: null, failOpen: null, pr: "open", mergeCommit: null };
  return { calls, state,
    available() { calls.push(["available"]); return state.available; },
    findPullRequest(p) { calls.push(["find", p]); return state.found; },
    openPullRequest(p) { calls.push(["open", p]); if (state.failOpen) throw new Error(state.failOpen); return { number: 7, url: URL7 }; },
    pullRequest(p) { calls.push(["view", p]); return { state: state.pr, mergeCommit: state.mergeCommit }; } };
}
const called = (w, name) => w.g.hosting.calls.filter((call) => call[0] === name);

/** A delivered world that lands by pull request, with a bare repository as `origin` and the galaxy's branch on it. */
async function prWorld(opts = {}) {
  const w = await deliveredWorld(undefined, (config) => { config.landing = { via: "pull_request" }; });
  w.bare = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nexus-remote-")));
  execFileSync("git", ["init", "-q", "--bare", w.bare]);
  if (opts.remote !== false) { w.git("remote", "add", "origin", w.bare); w.git("push", "-q", "origin", "main"); }
  w.g.hosting = standIn();
  if (opts.reply) scriptShakedown(w, w.systemId, opts.reply);
  if (opts.shake !== false) assert.equal((await shake(w)).outcome, opts.reply ? "problems" : "passed");
  return w;
}
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup(); fs.rmSync(w.bare, { recursive: true, force: true });
}
const blocking = shakedownReply({ status: "PROBLEMS", overview: "One seam is open.", findings: [
  finding(1, { title: "the seam", where: ["src/a/a.01.js"], what: "a and b disagree", ways: ["change a"], recommended: "change a" }),
  finding(2, { severity: "note", title: "a name", ways: [] }),
] });

test("opened: the branch is on the remote, the pull request is on record, the system awaits its merge", async () => {
  const w = await prWorld();
  const hq = hqHead(w); const start = maxId(w); const main = w.git("rev-parse", "main");
  const r = await land(w);
  assert.deepEqual(r, { outcome: "awaiting_merge", systemId: w.systemId, url: URL7, number: 7 });
  assert.equal(onRemote(w, hqBranch(w)), hq);
  assert.deepEqual(since(w, start).map((e) => e.kind), ["landing.opened", "decision.resolved"]);
  assert.deepEqual(ofKind(w, "landing.opened")[0].payload, { number: 7, url: URL7, remote: "origin", branch: "main", head: hqBranch(w), head_sha: hq, overruled: [] });
  const [open] = called(w, "open");
  assert.deepEqual([open[1].base, open[1].head, open[1].title, open[1].cwd, open[1].repo], ["main", hqBranch(w), system(w).title || w.systemId, w.g.repoRoot, w.bare]);
  assert.match(open[1].body, /^```text\n/); assert.match(open[1].body, /Suite: passed in \d+ s/); assert.match(open[1].body, /Findings: none/); assert.ok(open[1].body.includes(hq.slice(0, 12)));
  assert.equal(system(w).status, "open");
  const view = landingView(w.g, w.systemId);
  assert.deepEqual([view.status, view.via, view.url, view.number], ["awaiting_merge", "pull_request", URL7, 7]);
  const shown = showSystem(w.g, w.systemId);
  assert.deepEqual([shown.hq_line, shown.system_actions], [`awaiting merge: ${URL7}`, ["check_landing"]]);
  assert.equal(w.git("rev-parse", "main"), main, "the owner's branch is never touched");
  // again while it is open: asked after, nothing opened, nothing pushed, nothing written
  const before = maxId(w);
  assert.deepEqual(await land(w), r);
  assert.equal(called(w, "open").length, 1); assert.deepEqual(called(w, "view").at(-1)[1], { cwd: w.g.repoRoot, repo: w.bare, number: 7 });
  assert.equal(maxId(w), before);
  finish(w);
});

test("merged: the system has landed by pull request and the owner is told what to pull", async () => {
  const w = await prWorld();
  const hq = hqHead(w); const main = w.git("rev-parse", "main");
  await land(w);
  w.write("src/a/a.01.js", "export const v = \"a.01\";\n");   // an untracked copy in the owner's folder
  w.g.hosting.state.pr = "merged"; w.g.hosting.state.mergeCommit = "ab".repeat(20);
  const start = maxId(w);
  const r = await land(w);
  assert.deepEqual(r, { outcome: "landed", systemId: w.systemId, via: "pull_request", branch: "main", sha: "ab".repeat(20), overruled: 0, removed: [], pull: ["src/a/a.01.js"] });
  assert.deepEqual(since(w, start).map((e) => e.kind), ["system.landed"]);
  const [landed] = ofKind(w, "system.landed");
  assert.deepEqual(landed.payload, { via: "pull_request", branch: "main", number: 7, url: URL7, merge_commit: "ab".repeat(20), hq_sha: hq, overruled: [] });
  assert.deepEqual([system(w).status, system(w).landed_ts], ["landed", landed.ts]);
  const view = landingView(w.g, w.systemId);
  assert.deepEqual([view.status, view.via, view.url], ["landed", "pull_request", URL7]);
  assert.equal(w.git("rev-parse", "main"), main); assert.ok(fs.existsSync(path.join(w.dir, "src/a/a.01.js")), "the owner's folder is left as it is");
  await assert.rejects(land(w), refused(/has landed$/));
  assert.equal(checkLanding(w.g, w.systemId), null);
  finish(w);
});

test("closed without a merge: the system is open again with its shakedown as it was", async () => {
  const w = await prWorld();
  await land(w);
  w.g.hosting.state.pr = "closed";
  const start = maxId(w);
  assert.deepEqual(await land(w), { outcome: "closed", systemId: w.systemId, url: URL7 });
  assert.deepEqual(since(w, start).map((e) => [e.kind, e.payload.kind ?? e.payload]), [["landing.closed", { number: 7, url: URL7 }], ["decision.opened", "land"]]);
  assert.deepEqual([system(w).status, system(w).landing_event_id], ["open", null]);
  assert.equal(landingView(w.g, w.systemId).status, "none");
  const view = shakedownView(w.g, w.systemId);
  assert.deepEqual([view.status, view.stale, view.refusal], ["passed", false, null]);
  assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown", "land"]);
  // and it can be opened again
  assert.equal((await land(w)).outcome, "awaiting_merge");
  assert.equal(ofKind(w, "landing.opened").length, 2);
  finish(w);
});

test("an overrule carries its note into the pull request and the event", async () => {
  const w = await prWorld({ reply: blocking });
  await assert.rejects(land(w), refused(/found 1 blocking problem/));
  assert.equal(w.g.hosting.calls.length, 0); assert.equal(onRemote(w, hqBranch(w)), null);
  await land(w, { overrule: true, note: "the seam is closed in the next system" });
  const body = called(w, "open")[0][1].body;
  assert.match(body, /One seam is open\./); assert.match(body, /- 1\. \[blocking\] the seam \(src\/a\/a\.01\.js\)/); assert.match(body, /a and b disagree/); assert.match(body, /- 2\. \[note\] a name/);
  assert.match(body, /Overruled by the owner: 1\. the seam\nNote: the seam is closed in the next system/);
  const p = ofKind(w, "landing.opened")[0].payload;
  assert.deepEqual([p.overruled.map((f) => f.n), p.note], [[1], "the seam is closed in the next system"]);
  w.g.hosting.state.pr = "merged";
  const r = await land(w);
  assert.deepEqual([r.outcome, r.overruled, r.sha], ["landed", 1, p.head_sha]);
  const landed = ofKind(w, "system.landed")[0].payload;
  assert.deepEqual([landed.overruled.map((f) => f.n), landed.note, landed.merge_commit], [[1], "the seam is closed in the next system", null]);
  finish(w);
});

test("no remote, or no way to open a pull request: refused before anything is pushed or written", async () => {
  const w = await prWorld({ remote: false, shake: false });
  // without the remote there is no galaxy to take in: the passed shakedown is made with the remote, which is then removed
  w.git("remote", "add", "origin", w.bare); w.git("push", "-q", "origin", "main");
  assert.equal((await shake(w)).outcome, "passed");
  const start = maxId(w);
  w.g.hosting.state.available = "You are not logged into any GitHub hosts. To log in, run: gh auth login";
  await assert.rejects(land(w), refused(/^a pull request cannot be opened from here: You are not logged into any GitHub hosts/));
  assert.equal(onRemote(w, hqBranch(w)), null, "nothing was pushed"); assert.equal(maxId(w), start);
  assert.deepEqual(w.g.hosting.calls.map((c) => c[0]), ["available"]);
  finish(w);
});

test("a repository without the remote is refused naming it", async () => {
  const w = await prWorld();
  w.g.config.landing = { via: "pull_request", remote: "upstream" };
  // the galaxy is now upstream/main, which does not resolve: the record reads stale, and running it again says why
  await assert.rejects(land(w), refused(/is stale/));
  w.g.config.landing = { via: "pull_request" };
  w.g.git.remoteUrl = () => null;
  const start = maxId(w);
  await assert.rejects(land(w), refused(/^this repository has no remote 'origin': a landing by pull request needs one$/));
  assert.equal(maxId(w), start); assert.equal(w.g.hosting.calls.length, 0);
  finish(w);
});

test("the pull request fails to open after the push: no event, and the next landing opens or adopts one", async () => {
  const w = await prWorld();
  const real = w.g.git.pushBranch.bind(w.g.git); let pushes = 0;
  w.g.git.pushBranch = (...args) => { pushes += 1; return real(...args); };
  w.g.hosting.state.failOpen = "GraphQL: was submitted too quickly";
  const start = maxId(w);
  await assert.rejects(land(w), refused(/^Fleet HQ's branch is on origin, but the pull request could not be opened: GraphQL: was submitted too quickly/));
  assert.equal(maxId(w), start); assert.equal(onRemote(w, hqBranch(w)), hqHead(w));
  assert.equal(landingView(w.g, w.systemId).status, "none");
  // a pull request a crash left open is adopted, never opened twice
  w.g.hosting.state.found = { number: 9, url: "https://example.test/owner/repo/pull/9" };
  const r = await land(w);
  assert.deepEqual([r.outcome, r.number], ["awaiting_merge", 9]);
  assert.equal(called(w, "open").length, 1, "only the failed attempt asked to open one");
  assert.deepEqual(called(w, "find").at(-1)[1], { cwd: w.g.repoRoot, repo: w.bare, head: hqBranch(w) });
  assert.equal(ofKind(w, "landing.opened")[0].payload.number, 9);
  assert.equal(pushes, 2);
  finish(w);
});

test("an open pull request that cannot be adopted, and a refusal after one was opened", async () => {
  const w = await prWorld();
  const start = maxId(w);
  w.g.hosting.state.found = { number: 9, url: "https://example.test/owner/repo/pull/9", base: "develop" };
  await assert.rejects(land(w), refused(/targets develop, not main \(https:\/\/example\.test\/owner\/repo\/pull\/9\): close it first/));
  for (const found of [{ number: 0, url: URL7 }, { number: 7, url: "javascript:alert(1)" }, { number: 7, url: "https://example.test/pull/7\u001b[2J" }]) {
    w.g.hosting.state.found = found;
    await assert.rejects(land(w), refused(/named a pull request this server cannot read/));
  }
  assert.equal(maxId(w), start);
  // a ground stop issued while the pull request was being opened: the refusal says where the pull request is
  w.g.hosting.state.found = null;
  const real = w.g.hosting.openPullRequest;
  w.g.hosting.openPullRequest = (p) => { stopTraffic(w.g, { target: "system", id: w.systemId }); return real(p); };
  const before = maxId(w);
  await assert.rejects(land(w), refused(/^a pull request is open \(https:\/\/example\.test\/owner\/repo\/pull\/7\) but the landing is not on record: ground stop on system/));
  assert.deepEqual(since(w, before).map((e) => e.kind), ["traffic.stopped"]);
  finish(w);
});

test("Fleet HQ moved since the shakedown: nothing is pushed and nothing opened", async () => {
  const w = await prWorld();
  const real = w.g.git.revParse.bind(w.g.git); let asked = 0;
  // the view still reads fresh; the branch moves just before the push
  w.g.git.pushBranch = () => { throw new Error("pushed"); };
  w.g.git.revParse = (ref) => (ref === hqBranch(w) && ++asked > 1 && w.g.hosting.calls.length > 0 ? "f".repeat(40) : real(ref));
  await assert.rejects(land(w), refused(/is stale/));
  assert.equal(called(w, "open").length, 0); assert.equal(onRemote(w, hqBranch(w)), null);
  finish(w);
});

test("while a system awaits a merge nothing is started there, and each refusal gives the URL", async () => {
  const w = await prWorld();
  await land(w);
  const start = maxId(w); const awaiting = refused(new RegExp(`^system ${w.systemId} is awaiting a merge: ${URL7.replace(/[.]/g, "\\.")}$`));
  await assert.rejects(shake(w), awaiting);
  assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("a") }), awaiting);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), awaiting);
  await assert.rejects(sendDelivery(w.g, { taskId: "a.01" }), awaiting);
  assert.throws(() => sendSupplies(w.g, { planetId: w.planetOf("a") }), refused(/needs no supplies/));
  assert.equal(maxId(w), start);
  finish(w);
});

test("a ground stop does not stop a merge from being recorded; the service failing is a refusal", async () => {
  const w = await prWorld();
  await land(w);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  w.g.hosting.pullRequest = () => { throw new Error("HTTP 502\nbad gateway"); };
  const start = maxId(w);
  await assert.rejects(land(w), refused(/^the pull request https:\/\/example\.test\/owner\/repo\/pull\/7 could not be read: HTTP 502 bad gateway$/));
  assert.equal(maxId(w), start);
  delete w.g.hosting.pullRequest; Object.assign(w.g.hosting, standIn(), { calls: w.g.hosting.calls });
  w.g.hosting.state.pr = "merged";
  const r = checkLanding(w.g, w.systemId);
  assert.deepEqual([r.outcome, r.via], ["landed", "pull_request"]);
  assert.equal(system(w).status, "landed");
  finish(w);
});

test("ghHosting: the arguments it gives gh and what it reads back", () => {
  const runs = []; const answers = [];
  const hosting = ghHosting((args, cwd, input) => { runs.push({ args, cwd, input }); const next = answers.shift(); if (next instanceof Error) throw next; return next; });
  answers.push("");
  assert.equal(hosting.available(), null);
  answers.push(new Error("You are not logged into any GitHub hosts."));
  assert.equal(hosting.available(), "You are not logged into any GitHub hosts.");
  const repo = "https://github.com/owner/repo.git";
  assert.throws(() => hosting.openPullRequest({ cwd: "C:/repo", repo: "--web", base: "main", head: "h", title: "t", body: "b" }), /does not point at a hosted repository/);
  assert.throws(() => hosting.pullRequest({ cwd: "C:/repo", repo: "C:/some/folder", number: 1 }), /does not point at a hosted repository/);
  answers.push("Creating pull request for system/S1/integration into main in owner/repo\n\nhttps://github.com/owner/repo/pull/12\n");
  assert.deepEqual(hosting.openPullRequest({ cwd: "C:/repo", repo, base: "main", head: "system/S1/integration", title: "A title; $(rm) `x`", body: "the body\n" }), { number: 12, url: "https://github.com/owner/repo/pull/12" });
  answers.push("no url here");
  assert.throws(() => hosting.openPullRequest({ cwd: "C:/repo", repo, base: "main", head: "h", title: "t", body: "b" }), /did not name a pull request/);
  answers.push(JSON.stringify({ state: "MERGED", mergeCommit: { oid: "ab".repeat(20) } }));
  assert.deepEqual(hosting.pullRequest({ cwd: "C:/repo", repo, number: 12 }), { state: "merged", mergeCommit: "ab".repeat(20) });
  answers.push(JSON.stringify({ state: "CLOSED", mergeCommit: null }));
  assert.deepEqual(hosting.pullRequest({ cwd: "C:/repo", repo, number: 12 }), { state: "closed", mergeCommit: null });
  answers.push(JSON.stringify({ state: "OPEN", mergeCommit: { oid: "not a sha; rm" } }));
  assert.deepEqual(hosting.pullRequest({ cwd: "C:/repo", repo, number: 12 }), { state: "open", mergeCommit: null });
  answers.push(JSON.stringify({ state: "DRAFT" }));
  assert.throws(() => hosting.pullRequest({ cwd: "C:/repo", repo, number: 12 }), /unknown state/);
  answers.push(JSON.stringify([{ number: 3, url: "https://github.com/owner/repo/pull/3", baseRefName: "main" }]));
  assert.deepEqual(hosting.findPullRequest({ cwd: "C:/repo", repo, head: "system/S1/integration" }), { number: 3, url: "https://github.com/owner/repo/pull/3", base: "main" });
  answers.push("[]");
  assert.equal(hosting.findPullRequest({ cwd: "C:/repo", repo, head: "h" }), null);
  answers.push(JSON.stringify([{ number: 4, url: "https://github.com/owner/repo/pull/3" }]));
  assert.throws(() => hosting.findPullRequest({ cwd: "C:/repo", repo, head: "h" }), /cannot read/);
  assert.deepEqual(runs.map((r) => r.args), [
    ["auth", "status"], ["auth", "status"],
    ["pr", "create", "--repo", repo, "--base", "main", "--head", "system/S1/integration", "--title", "A title; $(rm) `x`", "--body-file", "-"],
    ["pr", "create", "--repo", repo, "--base", "main", "--head", "h", "--title", "t", "--body-file", "-"],
    ...[1, 2, 3, 4].map(() => ["pr", "view", "12", "--repo", repo, "--json", "state,mergeCommit"]),
    ["pr", "list", "--repo", repo, "--head", "system/S1/integration", "--state", "open", "--json", "number,url,baseRefName", "--limit", "1"],
    ["pr", "list", "--repo", repo, "--head", "h", "--state", "open", "--json", "number,url,baseRefName", "--limit", "1"],
    ["pr", "list", "--repo", repo, "--head", "h", "--state", "open", "--json", "number,url,baseRefName", "--limit", "1"],
  ]);
  assert.deepEqual([runs[2].cwd, runs[2].input], ["C:/repo", "the body\n"]);
});

test("a test's own galaxy reaches no real hosting service", async () => {
  const w = await deliveredWorld();
  assert.match(w.g.hosting.available(), /NEXUS_NO_REAL_ADAPTERS/);
  assert.throws(() => w.g.hosting.openPullRequest({ cwd: w.dir, repo: "https://example.test/o/r", base: "main", head: "x", title: "t", body: "b" }), /NEXUS_NO_REAL_ADAPTERS/);
  w.cleanup();
});
