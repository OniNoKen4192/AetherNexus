// A merge that keeps its conflicts: both sides end up in one commit, markers included, so a task can resolve them.
// And mergeNoFF, which still aborts, now says what kind of conflict each file had.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { Git } from "../../dist/core/git.js";
import { makeRepo } from "../helpers.mjs";

const NEXUS = { name: "nexus", email: "nexus@nexus.local" };
const X = { name: "x", email: "x@x" };
const at = (wt, rel) => path.join(wt, ...rel.split("/"));
const write = (wt, rel, text) => { fs.mkdirSync(path.dirname(at(wt, rel)), { recursive: true }); fs.writeFileSync(at(wt, rel), text); };
const parents = (g, wt) => g.run(["log", "-1", "--format=%P"], { cwd: wt }).split(" ").filter(Boolean);
const merging = (g, wt) => { try { g.run(["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: wt }); return true; } catch { return false; } };

/** Two worktrees cut from the same base, `planet` and `hq`, each changed by `ours(wt)` / `theirs(wt)` and committed. */
function twoSides(ours, theirs) {
  const repo = makeRepo(); const g = new Git(repo.dir); const base = g.headSha();
  const planet = path.join(repo.dir, ".nexus", "worktrees", "P1"); g.worktreeAdd(planet, "system/S1/P1", base);
  const hq = path.join(repo.dir, ".nexus", "worktrees", "hq"); g.worktreeAdd(hq, "system/S1/integration", base);
  ours(planet); g.commitAll(planet, "planet work", X);
  theirs(hq); g.commitAll(hq, "hq work", X);
  return { repo, g, planet, hq };
}

test("a clean merge commits with two parents under the given author", () => {
  const s = twoSides((wt) => write(wt, "src/lib/a.js", "a\n"), (wt) => write(wt, "src/lib/b.js", "b\n"));
  const r = s.g.mergeKeepingConflicts(s.planet, "system/S1/integration", "supplies", NEXUS);
  assert.deepEqual(r.conflicted, []);
  assert.equal(r.sha, s.g.headSha(s.planet));
  assert.equal(parents(s.g, s.planet).length, 2);
  assert.equal(s.g.run(["log", "-1", "--format=%an"], { cwd: s.planet }), "nexus");
  assert.equal(fs.readFileSync(at(s.planet, "src/lib/b.js"), "utf8"), "b\n");
  assert.deepEqual(s.g.statusPaths(s.planet), []);
  s.repo.cleanup();
});

test("a conflicted merge is committed with its markers and both parents", () => {
  const s = twoSides((wt) => write(wt, "src/lib/thing.js", "export const thing = 3;\n"), (wt) => write(wt, "src/lib/thing.js", "export const thing = 4;\n"));
  const r = s.g.mergeKeepingConflicts(s.planet, "system/S1/integration", "reconcile P1 with Fleet HQ", NEXUS);
  assert.deepEqual(r.conflicted, [{ path: "src/lib/thing.js", kind: "both_modified" }]);
  const text = fs.readFileSync(at(s.planet, "src/lib/thing.js"), "utf8");
  assert.match(text, /^<<<<<<< /m); assert.match(text, /^=======$/m); assert.match(text, /^>>>>>>> /m);
  assert.ok(text.includes("thing = 3") && text.includes("thing = 4"), "both sides are in the file");
  assert.deepEqual(s.g.statusPaths(s.planet), [], "nothing is left uncommitted");
  assert.equal(merging(s.g, s.planet), false, "no merge is left in progress");
  assert.equal(parents(s.g, s.planet).length, 2);
  assert.equal(s.g.run(["log", "-1", "--format=%an <%ae>"], { cwd: s.planet }), "nexus <nexus@nexus.local>");
  assert.equal(s.g.isAncestor(s.g.revParse("system/S1/integration"), "system/S1/P1"), true, "Fleet HQ's work is part of the planet's history");
  assert.deepEqual(s.g.conflictKinds(s.planet), [], "and nothing is unmerged any more");
  s.repo.cleanup();
});

test("a delete against a change is reported by kind, keeps the changed file and leaves no merge in progress", () => {
  // the planet deletes the file, Fleet HQ changes it
  const a = twoSides((wt) => fs.rmSync(at(wt, "src/lib/thing.js")), (wt) => write(wt, "src/lib/thing.js", "export const thing = 4;\n"));
  const r = a.g.mergeKeepingConflicts(a.planet, "system/S1/integration", "m", NEXUS);
  assert.deepEqual(r.conflicted, [{ path: "src/lib/thing.js", kind: "deleted_by_us" }]);
  assert.equal(fs.readFileSync(at(a.planet, "src/lib/thing.js"), "utf8"), "export const thing = 4;\n");
  assert.equal(merging(a.g, a.planet), false); assert.deepEqual(a.g.statusPaths(a.planet), []);
  a.repo.cleanup();
  // the other way round
  const b = twoSides((wt) => write(wt, "src/lib/thing.js", "export const thing = 3;\n"), (wt) => fs.rmSync(at(wt, "src/lib/thing.js")));
  const rb = b.g.mergeKeepingConflicts(b.planet, "system/S1/integration", "m", NEXUS);
  assert.deepEqual(rb.conflicted, [{ path: "src/lib/thing.js", kind: "deleted_by_them" }]);
  assert.equal(fs.readFileSync(at(b.planet, "src/lib/thing.js"), "utf8"), "export const thing = 3;\n");
  assert.equal(merging(b.g, b.planet), false); assert.deepEqual(b.g.statusPaths(b.planet), []);
  b.repo.cleanup();
});

test("both sides adding the same path, and a path with a space, are reported as they are", () => {
  const s = twoSides(
    (wt) => { write(wt, "src/lib/two words.js", "planet\n"); write(wt, "src/lib/thing.js", "export const thing = 3;\n"); },
    (wt) => { write(wt, "src/lib/two words.js", "hq\n"); write(wt, "src/lib/thing.js", "export const thing = 4;\n"); });
  const r = s.g.mergeKeepingConflicts(s.planet, "system/S1/integration", "m", NEXUS);
  assert.deepEqual(r.conflicted, [{ path: "src/lib/thing.js", kind: "both_modified" }, { path: "src/lib/two words.js", kind: "both_added" }]);
  s.repo.cleanup();
});

test("a failure that is not a conflict throws and changes nothing", () => {
  const s = twoSides((wt) => write(wt, "src/lib/a.js", "a\n"), (wt) => write(wt, "src/lib/b.js", "b\n"));
  const head = s.g.headSha(s.planet);
  assert.throws(() => s.g.mergeKeepingConflicts(s.planet, "system/S1/no-such-branch", "m", NEXUS), /not something we can merge/);
  assert.equal(s.g.headSha(s.planet), head); assert.equal(merging(s.g, s.planet), false);
  s.repo.cleanup();
});

test("mergeNoFF still aborts a conflict and now reports each file's kind", () => {
  const s = twoSides(
    (wt) => { write(wt, "src/lib/thing.js", "export const thing = 3;\n"); fs.rmSync(at(wt, "README.md")); },
    (wt) => { write(wt, "src/lib/thing.js", "export const thing = 4;\n"); write(wt, "README.md", "# changed\n"); });
  const head = s.g.headSha(s.hq);
  const r = s.g.mergeNoFF(s.hq, "system/S1/P1", "transfer P1 to Fleet HQ");
  assert.equal(r.ok, false);
  assert.deepEqual([...r.files].sort(), ["README.md", "src/lib/thing.js"]);
  assert.deepEqual(r.kinds, [{ path: "README.md", kind: "deleted_by_them" }, { path: "src/lib/thing.js", kind: "both_modified" }]);
  assert.equal(s.g.headSha(s.hq), head, "nothing was committed");
  assert.deepEqual(s.g.statusPaths(s.hq), [], "merge --abort left Fleet HQ clean");
  assert.equal(merging(s.g, s.hq), false);
  s.repo.cleanup();
});
