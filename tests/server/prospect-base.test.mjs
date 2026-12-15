// The commit a prospect's system is cut from: the head of the galaxy's branch, and only once that branch holds the
// landing of everything the prospect builds on. "Landed" on record is not enough: a landing whose branch has not moved,
// or whose branch went another way, would give the new system a base without the work it builds on.
import test from "node:test";
import assert from "node:assert/strict";
import { sentWorld } from "../fixtures/frontier.mjs";
import { append } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { nextToOpen, openProspect, openRefusal } from "../../dist/server/commands/expedition.js";
import { expeditionView } from "../../dist/server/commands/frontier-state.js";
import { planWithHolds } from "../../dist/server/scheduler/plan.js";

const maxId = (w) => w.g.db.get("events.maxId").id;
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
/** A commit on top of `parent` with the same tree: what a landing would bring, without moving any branch. */
const commitOn = (w, parent, message) => w.git("commit-tree", w.git("rev-parse", `${parent}^{tree}`), "-p", parent, "-m", message);
/** The record of a landing by merge that would take `main` from where it is to `after`. The branch is not moved. */
function recordLanding(w, systemId, after) {
  const before = w.git("rev-parse", "main");
  append(w.g.db, { kind: "system.landed", system_id: systemId,
    payload: { via: "merge", branch: "main", hq_sha: after, head_before: before, head_after: after, overruled: [], removed: [] } });
  return before;
}

test("a landing on record whose branch has not moved does not open what builds on it; once the branch holds it, it does", async () => {
  const w = await sentWorld(["p1", "p2"]);
  const { systemId } = openProspect(w.g, { id: "p1" });
  const after = commitOn(w, w.git("rev-parse", "main"), "the first landing");
  recordLanding(w, systemId, after);

  const message = `prospect 'p2' builds on 'p1', whose landing is on record but main has not moved: land ${systemId} again`;
  refused(w, "p2", message);
  assert.equal(nextToOpen(w.g), null);
  assert.deepEqual(planWithHolds(w.g, { ownPid: process.pid, rung: "highways" }).actions.filter((a) => a.action === "open_prospect"), [],
    "highways does not open it either");
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, ["land Title p1 again"], "and the expedition says what waits for the owner");

  w.git("update-ref", "refs/heads/main", after);   // the landing is finished
  assert.equal(openRefusal(w.g, "p2"), null);
  assert.equal(nextToOpen(w.g), "p2");
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, []);
  const r = openProspect(w.g, { id: "p2" });
  assert.deepEqual([r.baseSha, r.from], [after, "main tree"]);
  assert.ok(w.g.git.isAncestor(after, w.g.db.get("systems.byId", { id: r.systemId }).integration_branch), "the new system holds the first landing");
  finish(w);
});

test("a galaxy's branch that went another way after the record does not open what builds on the landing", async () => {
  const w = await sentWorld(["p1", "p2"]);
  const { systemId } = openProspect(w.g, { id: "p1" });
  const before = w.git("rev-parse", "main");
  recordLanding(w, systemId, commitOn(w, before, "the first landing"));
  w.git("update-ref", "refs/heads/main", commitOn(w, before, "something else"));
  refused(w, "p2", `prospect 'p2' builds on 'p1', but main does not hold its landing: merge system/${systemId}/integration into main yourself`);
  assert.equal(nextToOpen(w.g), null);
  finish(w);
});

test("a system is cut from the galaxy's branch, also when the owner's folder is on another branch", async () => {
  const w = await sentWorld(["p1"]);
  const main = w.git("rev-parse", "main");
  w.git("checkout", "-q", "-b", "side");
  w.git("commit", "-q", "--allow-empty", "-m", "work of the owner's own");
  assert.notEqual(w.git("rev-parse", "HEAD"), main);
  const r = openProspect(w.g, { id: "p1" });
  assert.deepEqual([r.baseSha, r.from], [main, "main"]);
  assert.equal(w.g.db.get("systems.byId", { id: r.systemId }).base_sha, main);
  finish(w);
});

test("no system is opened when the galaxy's branch does not exist", async () => {
  const w = await sentWorld(["p1"]); w.g.config.landing = { branch: "nowhere" };   // after the world is built: creating its system would be refused too
  const start = maxId(w);
  assert.throws(() => openProspect(w.g, { id: "p1" }), (error) => error instanceof Refusal
    && error.message === "the galaxy's branch 'nowhere' does not exist, so no system is opened: set landing.branch to the branch systems land on");
  assert.equal(maxId(w), start, "a refusal writes nothing");
  finish(w);
});
