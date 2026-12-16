// Spawns dist/cli/main.js against a fixture repo with the fake adapter's scripts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeRepo, writeSpec, read, repoRoot } from "../helpers.mjs";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
const ENV = { ...process.env, NEXUS_FAKE_SCRIPTS: path.join(repoRoot, "tests", "fixtures", "scripts") };
function nexus(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8", env: ENV });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const nexusFull = nexus;

test("init uses real roles unless --with-fake is given", () => {
  const realRepo = makeRepo();
  const realResult = nexus(realRepo.dir, "init");
  assert.equal(realResult.code, 0, realResult.err);
  const realConfig = JSON.parse(fs.readFileSync(path.join(realRepo.dir, ".nexus", "config.json"), "utf8"));
  for (const providers of Object.values(realConfig.roles)) assert.doesNotMatch(providers.join(","), /(?:^|,)fake(?:,|$)/);
  realRepo.cleanup();

  const fakeRepo = makeRepo();
  const fakeResult = nexus(fakeRepo.dir, "init", "--with-fake");
  assert.equal(fakeResult.code, 0, fakeResult.err);
  const fakeConfig = JSON.parse(fs.readFileSync(path.join(fakeRepo.dir, ".nexus", "config.json"), "utf8"));
  assert.deepEqual(fakeConfig.roles.implement, ["codex", "fake"]);
  fakeRepo.cleanup();
});

test("system create in a repository with no commit says so, and does not say to rename the branch", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-unborn-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir }).status, 0);
    const init = nexus(dir, "init");
    assert.equal(init.code, 0, init.err);
    assert.equal(init.out.trimEnd().split(/\r?\n/).length, 1, "no warning: the branch is the landing branch, in name");
    const created = nexus(dir, "system", "create", "first", "--title", "T", "--brief-text", "b");
    assert.equal(created.code, 2);
    assert.match(created.err, /the galaxy's branch 'main' has no commit yet, so no system is created: make the first commit/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("init prints a missing landing branch warning and includes it in JSON", () => {
  const { dir, git, cleanup } = makeRepo();
  git("branch", "-m", "master");
  const human = nexus(dir, "init");
  assert.equal(human.code, 0, human.err);
  const lines = human.out.trimEnd().split(/\r?\n/);
  assert.match(lines[0], /^initialized /);
  assert.match(lines[1], /^systems land on 'main'/);
  const json = nexus(dir, "init", "--force", "--json");
  assert.equal(json.code, 0, json.err);
  assert.equal(JSON.parse(json.out).warnings.length, 1);
  cleanup();
});

test("init → system create → planet assign → moon assign → launch → inspect → dock, via the CLI, with --json", () => {
  const { dir, git, cleanup } = makeRepo();
  assert.equal(nexus(dir, "init").code, 0); git("add", "-A"); git("commit", "-qm", "init");
  const sys = JSON.parse(nexus(dir, "system", "create", "demo", "--title", "Demo", "--brief-text", "b", "--seed", "1", "--json").out);
  const planet = JSON.parse(nexus(dir, "planet", "assign", sys.systemId, "--stream", "P1", "--territory", "src/**", "--json").out);
  const spec = writeSpec(dir, "T1"); git("add", "-A"); git("commit", "-qm", "spec");
  const moon = JSON.parse(nexus(dir, "moon", "assign", planet.planetId, spec, "--json").out); assert.equal(moon.taskId, "T1");
  const l = nexusFull(dir, "delivery", "send", "T1", "--provider", "fake", "--json"); assert.equal(l.code, 0, l.err); assert.equal(JSON.parse(l.out).moonStatus, "audited");
  assert.match(l.err, /\[file_changed\] src\/lib\/thing\.js/, "events streamed to stderr");
  const q = nexusFull(dir, "customs", "send", "T1", "--provider", "fake", "--json", "--quiet");
  assert.equal(JSON.parse(q.out).verdict.verdict, "APPROVE"); assert.ok(!/^\[\w+\]/m.test(q.err), "--quiet suppresses the stream");
  assert.ok(!/ExperimentalWarning/.test(q.err), "no node:sqlite ExperimentalWarning on stderr");
  assert.equal(JSON.parse(nexus(dir, "cargo", "dock", "T1", "--json").out).moonStatus, "merged");
  const st = nexus(dir, "status"); assert.match(st.out, /T1/);
  assert.match(st.out, /\bdocked\b/, "a moon whose cargo is docked reads 'docked'"); assert.doesNotMatch(st.out, /merged/, "the stored word 'merged' is not shown");
  assert.match(st.out, /returned \(/, "a customs ship that is back reads 'returned', not 'docked'");
  assert.match(nexus(dir, "fleet").out, /in port/);
  assert.match(nexus(dir, "events").out, /system\.created/);
  assert.match(nexus(dir, "db", "stats").out, /name|no stats recorded/);
  assert.match(nexus(dir, "db", "explain", "moons.byTask").out, /SEARCH|SCAN/);
  assert.equal(nexus(dir, "db", "rebuild").code, 0);
  cleanup();
});
test("refusals exit 2 with a one-line message; unknown command exits 1 with usage", () => {
  const { dir, cleanup } = makeRepo(); const r = nexus(dir, "status"); assert.equal(r.code, 2); assert.match(r.err, /nexus init/); assert.ok(!/at .*\.js:\d+/.test(r.err), "no stack on a refusal");
  const u = nexus(dir, "frobnicate"); assert.equal(u.code, 1); assert.match(u.err, /usage/i); cleanup();
});
test("validate --selftest", () => { const { dir, cleanup } = makeRepo(); const r = nexus(dir, "validate", "--selftest"); assert.equal(r.code, 0); assert.match(r.out, /selftest OK/); cleanup(); });
test("status <unknown-system> is a refusal", () => {
  const { dir, git, cleanup } = makeRepo(); nexus(dir, "init"); git("add", "-A"); git("commit", "-qm", "init");
  const r = nexus(dir, "status", "nope"); assert.equal(r.code, 2); assert.match(r.err, /unknown system 'nope'/); cleanup();
});

test("planet assign --planet <name> puts the stream on that planet; moon park is documented and refuses a moon with nothing in flight", () => {
  const { dir, git, cleanup } = makeRepo();
  nexus(dir, "init"); git("add", "-A"); git("commit", "-qm", "init");
  const sys = JSON.parse(nexus(dir, "system", "create", "demo", "--title", "Demo", "--brief-text", "b", "--seed", "1", "--json").out);
  const shown = JSON.parse(nexus(dir, "system", "show", sys.systemId, "--json").out);
  const second = shown.planets[1].name;
  const p = nexus(dir, "planet", "assign", sys.systemId, "--stream", "P1", "--territory", "src/**", "--planet", second, "--json");
  assert.equal(p.code, 0, p.err); assert.equal(JSON.parse(p.out).planetId, `${sys.systemId}/${second}`);
  const spec = writeSpec(dir, "T1"); git("add", "-A"); git("commit", "-qm", "spec");
  nexus(dir, "moon", "assign", JSON.parse(p.out).planetId, spec);
  const help = nexus(dir, "--help"); assert.match(help.out, /moon park <task-id> --reason <text>/); assert.match(help.out, /process died/);
  const r = nexus(dir, "moon", "park", "T1", "--reason", "gone"); assert.equal(r.code, 2); assert.match(r.err, /only a moon in flight or in customs/);
  cleanup();
});

test("decision answer: a stray write in the main tree opens a question; --mine exits 0, both flags exit 2", () => {
  const { dir, git, cleanup } = makeRepo();
  assert.equal(nexus(dir, "init").code, 0); git("add", "-A"); git("commit", "-qm", "init");
  const sys = JSON.parse(nexus(dir, "system", "create", "demo", "--title", "Demo", "--brief-text", "b", "--seed", "1", "--json").out);
  const planet = JSON.parse(nexus(dir, "planet", "assign", sys.systemId, "--stream", "P1", "--territory", "src/**", "--json").out);
  const spec = writeSpec(dir, "T1", read("tests/fixtures/specs/good-basic.md").replace("# TASK: thing-add-x", "# TASK: thing-add-x\n<!-- FAKE-SCRIPT: escapes-worktree -->"));
  git("add", "-A"); git("commit", "-qm", "spec");
  nexus(dir, "moon", "assign", planet.planetId, spec, "--json");
  const l = nexus(dir, "delivery", "send", "T1", "--provider", "fake", "--json", "--quiet");
  assert.equal(l.code, 0, l.err); assert.equal(JSON.parse(l.out).moonStatus, "audited");
  assert.deepEqual(JSON.parse(nexus(dir, "status", "--json").out).decisions.map((d) => [d.id, d.kind]), [[1, "main_tree_changed"]]);
  const blocked = nexus(dir, "customs", "send", "T1", "--provider", "fake", "--quiet"); assert.equal(blocked.code, 2); assert.match(blocked.err, /unanswered main-tree question \(decision 1\)/);
  const both = nexus(dir, "decision", "answer", "1", "--mine", "--not-mine"); assert.equal(both.code, 2); assert.match(both.err, /exactly one/);
  assert.equal(nexus(dir, "decision", "answer", "1").code, 2);
  const ok = nexus(dir, "decision", "answer", "1", "--mine", "--json"); assert.equal(ok.code, 0, ok.err); assert.deepEqual(JSON.parse(ok.out), { moonStatus: "audited", parked: false });
  assert.equal(nexus(dir, "customs", "send", "T1", "--provider", "fake", "--quiet").code, 0);
  cleanup();
});
