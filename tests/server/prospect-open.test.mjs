// Opening a prospect as a system: the events, what may open and when, the base it is cut from, and what a crash leaves.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { landMoon, worldWithStreams } from "../fixtures/waterfall.mjs";
import { sentWorld, sight } from "../fixtures/frontier.mjs";
import { drawnWorld } from "../fixtures/map.mjs";
import { GREEN_SUITE } from "../fixtures/shakedown.mjs";
import { append, appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { nextToOpen, openProspect, openRefusal, putBackProspect, setOutExpedition } from "../../dist/server/commands/expedition.js";
import { dropProspect } from "../../dist/server/commands/frontier.js";
import { expeditionView, prospectState } from "../../dist/server/commands/frontier-state.js";
import { landSystem } from "../../dist/server/commands/landing.js";
import { approveMap, drawMap } from "../../dist/server/commands/map.js";
import { runShakedown } from "../../dist/server/commands/shakedown.js";
import { sendSurvey } from "../../dist/server/commands/survey.js";
import { createSystem, systemIdFor } from "../../dist/server/commands/system.js";
import { sendTransfer } from "../../dist/server/commands/transfer.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";

const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const system = (w, id) => w.g.db.get("systems.byId", { id });
const head = (w) => w.git("rev-parse", "HEAD");
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db);
  assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
function refused(w, id, message) {
  const start = maxId(w);
  assert.equal(openRefusal(w.g, id), message);
  assert.throws(() => openProspect(w.g, { id }), (error) => error instanceof Refusal && error.message === message);
  assert.equal(maxId(w), start, "a refusal writes nothing");
}
const landed = (w, systemId) => append(w.g.db, { kind: "system.landed", system_id: systemId,
  payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } });

test("opening the first prospect of an expedition: one system, cut from the main tree's head, with the prospect's words as its brief", async () => {
  const w = await sentWorld(["p1", "p2"]);
  assert.equal(nextToOpen(w.g), "p1");
  const start = maxId(w); const systemId = systemIdFor("p1");
  const r = openProspect(w.g, { id: "p1", via: "page" });
  assert.deepEqual(r, { id: "p1", systemId, baseSha: head(w), from: "main tree" });
  const written = since(w, start);
  assert.deepEqual(written.map((e) => [e.kind, e.system_id]), [["system.created", systemId], ["prospect.opened", systemId]]);
  assert.deepEqual(written[1].payload, { id: "p1", expedition_id: "E-1", via: "page" });
  const row = system(w, systemId);
  assert.deepEqual([row.prospect_id, row.title, row.brief, row.base_sha, row.map_from, row.status], ["p1", "Title p1", "Title p1\n\nPurpose of p1.", head(w), "orchestrator", "open"]);
  assert.equal(w.g.git.revParse(row.integration_branch), head(w));
  assert.equal(prospectState(w.g, "p1"), "opened");
  assert.equal(w.g.db.get("prospects.byId", { id: "p1" }).system_id, systemId);
  assert.equal(expeditionView(w.g).prospects[0].system_id, systemId);
  finish(w);
});

test("a prospect waits for what it builds on: refused until that has landed, then next to open", async () => {
  const w = await sentWorld(["p1", "p2"]);
  refused(w, "p2", "prospect 'p2' builds on 'p1', which has not landed");
  const { systemId } = openProspect(w.g, { id: "p1" });
  assert.equal(nextToOpen(w.g), null, "nothing to open while the first is open");
  refused(w, "p2", "prospect 'p2' builds on 'p1', which has not landed");
  refused(w, "p1", `prospect 'p1' is already open as ${systemId}`);
  landed(w, systemId);
  assert.equal(nextToOpen(w.g), "p2");
  assert.equal(openProspect(w.g, { id: "p2" }).systemId, systemIdFor("p2"));
  assert.deepEqual([prospectState(w.g, "p1"), prospectState(w.g, "p2")], ["landed", "opened"]);
  finish(w);
});

test("no more systems of an expedition are open at a time than the limit; one that was put back does not count", async () => {
  const w = await worldWithStreams([], (config) => { config.scheduler.max_concurrent_systems = 2; });
  for (const id of ["a", "b", "c"]) sight(w, id);
  setOutExpedition(w.g, { prospects: ["a", "b", "c"] });
  openProspect(w.g, { id: "a" });
  assert.equal(nextToOpen(w.g), "b");
  openProspect(w.g, { id: "b" });
  assert.equal(nextToOpen(w.g), null);
  refused(w, "c", "2 of 2 systems of expedition E-1 are open: land or put one back first");
  putBackProspect(w.g, { id: "a", note: "later" });
  assert.equal(nextToOpen(w.g), "c");
  assert.equal(openProspect(w.g, { id: "c" }).systemId, systemIdFor("c"));
  finish(w);
});

test("with no expedition out, opening a prospect from the frontier sends an expedition of one in the same transaction", async () => {
  const w = await worldWithStreams([]);
  sight(w, "solo"); sight(w, "other");
  assert.equal(nextToOpen(w.g), null, "no expedition is out");
  const start = maxId(w); const systemId = systemIdFor("solo");
  openProspect(w.g, { id: "solo" });
  const written = since(w, start);
  assert.deepEqual(written.map((e) => e.kind), ["system.created", "expedition.set_out", "prospect.opened"]);
  assert.deepEqual(written[1].payload, { id: "E-1", prospects: ["solo"], via: "command" });
  assert.deepEqual(written[2].payload, { id: "solo", expedition_id: "E-1", via: "command" });
  const view = expeditionView(w.g);
  assert.deepEqual([view.id, view.status, view.prospects.map((p) => [p.id, p.state, p.system_id])], ["E-1", "out", [["solo", "opened", systemId]]]);
  refused(w, "other", "expedition E-1 is out: open 'other' after it returns, or put it in the next one");
  finish(w);
});

test("what cannot be opened says why, and nothing is written", async () => {
  const w = await worldWithStreams([]);
  refused(w, "nobody", "unknown prospect 'nobody'");
  sight(w, "gone"); dropProspect(w.g, { id: "gone" });
  refused(w, "gone", "prospect 'gone' has been dropped");
  // the id its system would get is taken (a system created by hand today from the same slug)
  createSystem(w.g, { slug: "taken", title: "Taken", brief: "by hand", byHand: true });
  sight(w, "taken");
  refused(w, "taken", `system '${systemIdFor("taken")}' already exists: prospect 'taken' cannot be opened under that id today`);
  sight(w, "ready");
  const { stop } = stopTraffic(w.g, { target: "galaxy", note: "audit" });
  refused(w, "ready", `ground stop on all traffic since ${stop.since}: audit`);
  finish(w);
});

test("a crash between the record and the branch: the next call creates the branch and opens nothing twice", async () => {
  const w = await sentWorld(["p1"]);
  const systemId = systemIdFor("p1"); const branch = `system/${systemId}/integration`;
  // what a process that died after its transaction left: the system and the opening on record, no branch
  appendAll(w.g.db, () => [
    { kind: "system.created", system_id: systemId, payload: { kind: "feature", title: "Title p1", brief: "b", base_sha: head(w), integration_branch: branch, seed: 1, theme: "test", planets: [], map_from: "orchestrator", prospect_id: "p1" } },
    { kind: "prospect.opened", system_id: systemId, payload: { id: "p1", expedition_id: "E-1" } },
  ]);
  assert.equal(w.g.git.branchExists(branch), false);
  const start = maxId(w);
  const r = openProspect(w.g, { id: "p1" });
  assert.deepEqual(r, { id: "p1", systemId, baseSha: head(w), from: "main tree" });
  assert.equal(w.g.git.revParse(branch), head(w));
  assert.equal(maxId(w), start, "no second system, no second opening");
  refused(w, "p1", `prospect 'p1' is already open as ${systemId}`);
  finish(w);
});

test("landing by pull request: a system is cut from the remote's branch after a fetch; a fetch that fails opens nothing", async () => {
  const w = await worldWithStreams([], (config) => { config.landing = { via: "pull_request" }; });
  const bare = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nexus-remote-")));
  const other = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nexus-other-")));
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  try {
    git(bare, "init", "-q", "--bare");
    w.git("remote", "add", "origin", bare); w.git("push", "-q", "origin", "main");
    // the remote's branch gets one commit the owner's folder does not have (a pull request merged there)
    git(other, "clone", "-q", "-b", "main", bare, ".");
    git(other, "-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "--allow-empty", "-m", "merged on the remote");
    git(other, "push", "-q", "origin", "HEAD:main");
    const ahead = git(other, "rev-parse", "HEAD");
    assert.notEqual(ahead, head(w));
    sight(w, "one"); sight(w, "two");
    setOutExpedition(w.g, { prospects: ["one", "two"] });
    const r = openProspect(w.g, { id: "one" });
    assert.deepEqual(r, { id: "one", systemId: systemIdFor("one"), baseSha: ahead, from: "origin/main" });
    assert.equal(system(w, r.systemId).base_sha, ahead);
    assert.equal(w.g.git.revParse(`system/${r.systemId}/integration`), ahead);
    // the remote is gone: git's own message, and nothing on record
    landed(w, r.systemId);
    fs.rmSync(bare, { recursive: true, force: true });
    const start = maxId(w);
    assert.equal(openRefusal(w.g, "two"), null, "nothing but the fetch stands in the way");
    assert.throws(() => openProspect(w.g, { id: "two" }), (error) => error instanceof Refusal && /^origin\/main could not be fetched, so no system is opened: \S/.test(error.message));
    assert.equal(maxId(w), start);
    assert.equal(prospectState(w.g, "two"), "in_expedition");
    finish(w);
  } finally {
    fs.rmSync(bare, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true });
  }
});

test("the whole way once: opened, mapped, surveyed, delivered, tried and landed; the expedition counts it and the next prospect is due", async () => {
  const w = await sentWorld(["p1", "p2"], (config) => {
    config.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["fake"], shakedown: ["fake"] };
    config.shakedown = { suite_command: GREEN_SUITE };
  });
  const { systemId } = openProspect(w.g, { id: "p1" });
  drawnWorld(w, systemId, [{ id: "a" }]);
  assert.equal((await drawMap(w.g, { systemId })).outcome, "drawn");
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, ["approve the map of Title p1"]);
  await approveMap(w.g, { systemId });
  const planetId = w.g.db.all("planets.bySystem", { system_id: systemId }).find((planet) => planet.stream_id === "a").id;
  await sendSurvey(w.g, { planetId });
  await landMoon(w, "a.01");
  sendTransfer(w.g, { planetId });
  assert.equal((await runShakedown(w.g, { systemId, recallPollMs: 20 })).outcome, "passed");
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, ["land Title p1"]);
  assert.equal((await landSystem(w.g, { systemId })).outcome, "landed");
  const view = expeditionView(w.g);
  assert.deepEqual([view.status, view.landed, view.line, view.waiting_on_owner], ["out", 1, "expedition E-1: 1 of 2 landed", []]);
  assert.equal(prospectState(w.g, "p1"), "landed");
  assert.equal(nextToOpen(w.g), "p2");
  const second = openProspect(w.g, { id: "p2" });
  assert.equal(second.baseSha, head(w), "the second system is cut from the galaxy as the first left it");
  assert.notEqual(system(w, systemId).base_sha, second.baseSha);
  finish(w);
});
