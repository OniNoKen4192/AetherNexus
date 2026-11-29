// The audit can be asked to look for merge conflict markers in named files: a reconciliation task that leaves one behind
// has not reconciled anything.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { Git } from "../../dist/core/git.js";
import { gate } from "../../dist/validate/gate.js";
import { audit } from "../../dist/validate/audit.js";
import { makeRepo, read } from "../helpers.mjs";

const routing = { security_routed: ["src/auth.ts"], do_not_touch: [".env"], attention: {} };
const pipeline = { plans_dir: ".nexus/plans", tasks_dir: ".nexus/specs", ledger: "docs/nexus/manifest.md" };
const CONFLICT = "<<<<<<< HEAD\nexport const thing = 3;\n=======\nexport const thing = 4;\n>>>>>>> system/S1/integration\n";
function setup() {
  const repo = makeRepo(); const g = new Git(repo.dir); const base = g.headSha();
  const wt = path.join(repo.dir, ".nexus", "worktrees", "T1"); g.worktreeAdd(wt, "nexus/T1", base);
  fs.mkdirSync(path.join(wt, ".nexus", "specs"), { recursive: true });
  fs.writeFileSync(path.join(wt, ".nexus", "specs", "T1.md"), read("tests/fixtures/specs/good-basic.md"));
  const stateDir = path.join(repo.dir, ".nexus", "state");
  assert.equal(gate({ git: g, worktree: wt, specPath: ".nexus/specs/T1.md", routing, pipeline, stateDir }).ok, true);
  const file = path.join(wt, "src", "lib", "thing.js");
  return { repo, wt, file, run: (o = {}) => audit({ git: g, worktree: wt, taskId: "T1", routing, pipeline, stateDir, ...o }) };
}

test("markers left in a listed file are a violation", () => {
  const s = setup(); fs.writeFileSync(s.file, CONFLICT);
  const r = s.run({ noMarkersIn: ["src/lib/thing.js"] });
  assert.deepEqual(r.conflict_markers, ["src/lib/thing.js"]);
  assert.equal(r.verdict, "violations");
  assert.deepEqual(r.out_of_scope, [], "the file itself is in scope: the marker is the only thing wrong");
  s.repo.cleanup();
});

test("each kind of marker line is enough, with Windows line endings too", () => {
  for (const text of ["a\n<<<<<<< HEAD\nb\n", "a\n=======\nb\n", "a\n>>>>>>> other\nb\n", "a\r\n=======\r\nb\r\n", "<<<<<<< HEAD\r\nb\r\n"]) {
    const s = setup(); fs.writeFileSync(s.file, text);
    assert.deepEqual(s.run({ noMarkersIn: ["src/lib/thing.js"] }).conflict_markers, ["src/lib/thing.js"], JSON.stringify(text));
    s.repo.cleanup();
  }
});

test("a resolved file is clean; look-alike lines are not markers", () => {
  const s = setup();
  fs.writeFileSync(s.file, "export const thing = 34;\n// ======== a ruler of eight\nconst s = '<<<<<<<';\n  =======\n========\n");
  const r = s.run({ noMarkersIn: ["src/lib/thing.js"] });
  assert.deepEqual(r.conflict_markers, []); assert.equal(r.verdict, "clean");
  s.repo.cleanup();
});

test("only the listed files are looked at, a missing one is skipped, and a path listed twice is reported once", () => {
  const s = setup(); fs.writeFileSync(s.file, CONFLICT); fs.writeFileSync(path.join(s.wt, "src", "lib", "thing.test.js"), CONFLICT);
  const r = s.run({ noMarkersIn: ["src/lib/thing.test.js", "src/lib/thing.test.js", "src/lib/gone.js"] });
  assert.deepEqual(r.conflict_markers, ["src/lib/thing.test.js"]);
  s.repo.cleanup();
});

test("without noMarkersIn nobody looks: the report has an empty list and markers do not change the verdict", () => {
  const s = setup(); fs.writeFileSync(s.file, CONFLICT);
  const r = s.run();
  assert.deepEqual(r.conflict_markers, []); assert.equal(r.verdict, "clean");
  s.repo.cleanup();
});

test("an error report carries the empty list too", () => {
  const s = setup();
  const r = audit({ git: new Git(s.repo.dir), worktree: s.wt, taskId: "NOPE", routing, pipeline, stateDir: path.join(s.repo.dir, ".nexus", "state"), noMarkersIn: ["src/lib/thing.js"] });
  assert.equal(r.verdict, "violations"); assert.ok(r.error); assert.deepEqual(r.conflict_markers, []);
  s.repo.cleanup();
});
