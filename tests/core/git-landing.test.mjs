// Git for the shakedown and the landing: take in the galaxy under an identity, bring a worktree back to a commit, find and
// remove the files that would block a landing, fast-forward the galaxy's branch, push one branch. The last two are the
// only ways this module writes to the human's tree or to a remote.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync } from "node:child_process";
import { Git, GitRefusal } from "../../dist/core/git.js";
import { makeRepo } from "../helpers.mjs";

const trackedTmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const WHO = { name: "Fleet HQ", email: "hq@nexus.invalid" };
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), "utf8");
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));

/** A repo with Fleet HQ's branch one commit ahead of main, checked out in a nexus worktree. */
function world() {
  const repo = makeRepo(); const g = new Git(repo.dir); const base = g.headSha();
  const wt = path.join(repo.dir, ".nexus", "worktrees", "S1", "hq");
  g.worktreeAdd(wt, "system/S1/integration", base);
  fs.mkdirSync(path.join(wt, "src", "a"), { recursive: true });
  fs.writeFileSync(path.join(wt, "src", "a", "one.js"), "export const one = 1;\n");
  fs.mkdirSync(path.join(wt, "docs", "tasks"), { recursive: true });
  fs.writeFileSync(path.join(wt, "docs", "tasks", "a.01.md"), "# a.01\nline two\n");
  const hq = g.commitAll(wt, "stream a", WHO);
  return { ...repo, g, base, wt, hq };
}

test("mergeNoFF with an author commits under that identity; without one it is as before", () => {
  const w = world();
  w.write("galaxy.txt", "moved on\n"); w.git("add", "-A"); w.git("commit", "-qm", "the galaxy moved");
  const merged = w.g.mergeNoFF(w.wt, "main", "Take in the galaxy", WHO);
  assert.equal(merged.ok, true);
  assert.equal(execFileSync("git", ["-C", w.wt, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s|%P"], { encoding: "utf8" }).trim().split("|").slice(0, 3).join("|"),
    "Fleet HQ <hq@nexus.invalid>|Fleet HQ <hq@nexus.invalid>|Take in the galaxy");
  assert.equal(execFileSync("git", ["-C", w.wt, "log", "-1", "--format=%P"], { encoding: "utf8" }).trim().split(" ").length, 2, "a merge commit");
  assert.equal(w.g.commitsBetween(w.hq, merged.sha), 2, "the galaxy's commit and the merge");
  assert.equal(w.g.commitsBetween(merged.sha, merged.sha), 0);
  // no author: the repository's own identity
  w.write("more.txt", "more\n"); w.git("add", "-A"); w.git("commit", "-qm", "more");
  assert.equal(w.g.mergeNoFF(w.wt, "main", "again").ok, true);
  assert.equal(execFileSync("git", ["-C", w.wt, "log", "-1", "--format=%an"], { encoding: "utf8" }).trim(), "fixture");
  w.cleanup();
});

test("mergeNoFF with an author still reports a conflict and leaves no merge in progress", () => {
  const w = world();
  w.write("src/a/one.js", "export const one = 'main';\n"); w.git("add", "-A"); w.git("commit", "-qm", "main writes it too");
  const merged = w.g.mergeNoFF(w.wt, "main", "Take in the galaxy", WHO);
  assert.deepEqual([merged.ok, merged.files], [false, ["src/a/one.js"]]);
  assert.equal(w.g.headSha(w.wt), w.hq, "Fleet HQ's head has not moved");
  assert.deepEqual(w.g.statusPaths(w.wt), []);
  w.cleanup();
});

test("currentBranch names the branch, and is null when detached", () => {
  const w = world();
  assert.equal(w.g.currentBranch(), "main");
  assert.equal(w.g.currentBranch(w.wt), "system/S1/integration");
  w.g.resetWorktreeTo(w.wt, w.base);
  assert.equal(w.g.currentBranch(w.wt), null);
  w.cleanup();
});

test("resetWorktreeTo: detached at the sha, tracked files restored, untracked removed, ignored kept", () => {
  const w = world();
  const wt = path.join(w.dir, ".nexus", "worktrees", "S1", "shakedown");
  w.g.worktreeAddDetached(wt, w.base);
  assert.equal(w.g.headSha(wt), w.base);
  fs.writeFileSync(path.join(wt, ".gitignore"), "node_modules/\n*.log\n"); w.g.commitAll(wt, "ignore", WHO);
  const withIgnore = w.g.headSha(wt);
  // what a suite leaves behind
  fs.writeFileSync(path.join(wt, "README.md"), "scribbled\n");
  fs.rmSync(path.join(wt, "src", "auth.ts"));
  fs.writeFileSync(path.join(wt, "left-over.txt"), "x\n");
  fs.mkdirSync(path.join(wt, "tmp", "deep"), { recursive: true }); fs.writeFileSync(path.join(wt, "tmp", "deep", "f.txt"), "x\n");
  fs.writeFileSync(path.join(wt, "staged.txt"), "x\n"); execFileSync("git", ["-C", wt, "add", "staged.txt"]);
  fs.mkdirSync(path.join(wt, "node_modules", "dep"), { recursive: true }); fs.writeFileSync(path.join(wt, "node_modules", "dep", "index.js"), "x\n");
  fs.writeFileSync(path.join(wt, "run.log"), "x\n");
  w.g.resetWorktreeTo(wt, withIgnore);
  assert.deepEqual(w.g.statusPaths(wt), []);
  assert.equal(read(wt, "README.md"), "# fixture\n"); assert.ok(exists(wt, "src/auth.ts"));
  for (const gone of ["left-over.txt", "tmp", "staged.txt"]) assert.equal(exists(wt, gone), false, gone);
  assert.ok(exists(wt, "node_modules/dep/index.js"), "an ignored folder is kept"); assert.ok(exists(wt, "run.log"));
  // to another commit: the files are that commit's
  w.g.resetWorktreeTo(wt, w.hq);
  assert.equal(w.g.headSha(wt), w.hq); assert.equal(w.g.currentBranch(wt), null);
  assert.equal(read(wt, "src/a/one.js"), "export const one = 1;\n");
  assert.equal(w.g.revParse("system/S1/integration"), w.hq, "no branch moved");
  w.cleanup();
});

test("resetWorktreeTo is refused in the main tree and outside a registered worktree", () => {
  const w = world();
  w.write("mine.txt", "the owner's\n");
  assert.throws(() => w.g.resetWorktreeTo(w.dir, w.base), GitRefusal);
  assert.throws(() => w.g.resetWorktreeTo(path.join(w.dir, "src"), w.base), GitRefusal);
  const plain = path.join(w.dir, ".nexus", "worktrees", "S1", "not-one"); fs.mkdirSync(plain, { recursive: true });
  assert.throws(() => w.g.resetWorktreeTo(plain, w.base), GitRefusal);
  assert.equal(read(w.dir, "mine.txt"), "the owner's\n");
  w.cleanup();
});

test("landingBlockers: untracked main-tree files the landing commit tracks, same or different", () => {
  const w = world();
  assert.deepEqual(w.g.landingBlockers(w.hq), { same: [], different: [] });
  w.write("docs/tasks/a.01.md", "# a.01\nline two\n");
  w.write("notes.txt", "not in the landing\n");
  assert.deepEqual(w.g.landingBlockers(w.hq), { same: ["docs/tasks/a.01.md"], different: [] });
  w.write("src/a/one.js", "export const one = 'edited';\n");
  assert.deepEqual(w.g.landingBlockers(w.hq), { same: ["docs/tasks/a.01.md"], different: ["src/a/one.js"] });
  w.write("docs/tasks/a.01.md", "# a.01\nline two, edited\n");
  assert.deepEqual(w.g.landingBlockers(w.hq), { same: [], different: ["docs/tasks/a.01.md", "src/a/one.js"] });
  // a tracked file is no blocker, whatever it holds: git judges that itself
  w.write("README.md", "changed\n");
  assert.deepEqual(w.g.landingBlockers(w.hq).different, ["docs/tasks/a.01.md", "src/a/one.js"]);
  w.cleanup();
});

test("landingBlockers: a copy that differs only by the line endings git normalises is the same", () => {
  const w = world();
  w.git("config", "core.autocrlf", "true");
  w.write("docs/tasks/a.01.md", "# a.01\r\nline two\r\n");
  assert.deepEqual(w.g.landingBlockers(w.hq), { same: ["docs/tasks/a.01.md"], different: [] });
  w.write("docs/tasks/a.01.md", "# a.01\r\nline 2\r\n");
  assert.deepEqual(w.g.landingBlockers(w.hq), { same: [], different: ["docs/tasks/a.01.md"] });
  // with no normalising, CRLF is a different file
  w.git("config", "core.autocrlf", "false");
  w.write("docs/tasks/a.01.md", "# a.01\r\nline two\r\n");
  assert.deepEqual(w.g.landingBlockers(w.hq), { same: [], different: ["docs/tasks/a.01.md"] });
  w.cleanup();
});

test("removeLandingFiles deletes exactly the named untracked files", () => {
  const w = world();
  w.write("docs/tasks/a.01.md", "# a.01\nline two\n"); w.write("docs/tasks/keep.md", "keep\n");
  w.g.removeLandingFiles(["docs/tasks/a.01.md"]);
  assert.equal(exists(w.dir, "docs/tasks/a.01.md"), false); assert.ok(exists(w.dir, "docs/tasks/keep.md"));
  w.g.removeLandingFiles([]);
  w.cleanup();
});

test("removeLandingFiles refuses a tracked file, a path outside the repository, a folder and the nexus folders, and then removes nothing", () => {
  const w = world();
  w.write("spare.txt", "spare\n");
  const outside = path.join(path.dirname(w.dir), `outside-${path.basename(w.dir)}.txt`); fs.writeFileSync(outside, "x\n");
  try {
    for (const bad of ["README.md", `../${path.basename(outside)}`, outside, "src", ".git/config", ".nexus/worktrees/S1/hq/README.md", "", "no/such/file.txt"]) {
      assert.throws(() => w.g.removeLandingFiles(["spare.txt", bad]), GitRefusal, JSON.stringify(bad));
      assert.ok(exists(w.dir, "spare.txt"), `nothing removed when one path is refused (${JSON.stringify(bad)})`);
    }
    assert.ok(exists(w.dir, "README.md")); assert.ok(fs.existsSync(outside)); assert.ok(exists(w.wt, "README.md"));
  } finally { fs.rmSync(outside, { force: true }); }
  w.cleanup();
});

test("landFastForward with the branch checked out in the main tree brings the files into the folder", () => {
  const w = world();
  w.write("mine.txt", "the owner's own untracked file\n");
  const out = w.g.landFastForward("main", w.hq);
  assert.deepEqual(out, { before: w.base, after: w.hq, inMainTree: true });
  assert.equal(w.g.revParse("main"), w.hq); assert.equal(w.g.currentBranch(), "main");
  assert.equal(read(w.dir, "src/a/one.js"), "export const one = 1;\n");
  assert.equal(read(w.dir, "mine.txt"), "the owner's own untracked file\n");
  assert.deepEqual(w.g.statusPaths(w.dir), ["mine.txt"]);
  // landing what is already there changes nothing
  assert.deepEqual(w.g.landFastForward("main", w.hq), { before: w.hq, after: w.hq, inMainTree: true });
  w.cleanup();
});

test("landFastForward refuses over the owner's untracked file and passes on git's refusal for their uncommitted change; the branch has not moved", () => {
  const w = world();
  w.write("src/a/one.js", "the owner's untracked file where the landing puts one\n");
  assert.throws(() => w.g.landFastForward("main", w.hq), (err) => err instanceof GitRefusal && /src\/a\/one\.js/.test(err.message));
  assert.equal(w.g.revParse("main"), w.base);
  assert.equal(read(w.dir, "src/a/one.js"), "the owner's untracked file where the landing puts one\n");
  // a tracked file changed and not committed
  fs.rmSync(path.join(w.dir, "src", "a"), { recursive: true });
  execFileSync("git", ["-C", w.wt, "rm", "-q", "README.md"]); const next = w.g.commitAll(w.wt, "drop the readme", WHO);
  w.write("README.md", "# the owner is editing this\n");
  assert.throws(() => w.g.landFastForward("main", next), /README\.md/);
  assert.equal(w.g.revParse("main"), w.base); assert.equal(read(w.dir, "README.md"), "# the owner is editing this\n");
  w.cleanup();
});

test("landFastForward with the branch not checked out moves the ref and touches no folder", () => {
  const w = world();
  w.git("checkout", "-q", "-b", "other");
  w.write("mine.txt", "x\n");
  const out = w.g.landFastForward("main", w.hq);
  assert.deepEqual(out, { before: w.base, after: w.hq, inMainTree: false });
  assert.equal(w.g.revParse("main"), w.hq);
  assert.equal(w.g.currentBranch(), "other"); assert.equal(w.g.headSha(), w.base);
  assert.equal(exists(w.dir, "src/a/one.js"), false); assert.deepEqual(w.g.statusPaths(w.dir), ["mine.txt"]);
  w.cleanup();
});

test("landFastForward refuses a commit that does not contain the branch, an unknown branch, a branch checked out elsewhere and an unsafe name", () => {
  const w = world();
  w.write("galaxy.txt", "moved on\n"); w.git("add", "-A"); w.git("commit", "-qm", "the galaxy moved"); const moved = w.g.headSha();
  assert.throws(() => w.g.landFastForward("main", w.hq), GitRefusal, "main has a commit the landing does not");
  assert.equal(w.g.revParse("main"), moved);
  assert.throws(() => w.g.landFastForward("nope", w.hq), GitRefusal);
  for (const bad of ["-f", "--force", "a b", "main..x", "+main", "refs/heads/main:x", ""]) assert.throws(() => w.g.landFastForward(bad, w.hq), GitRefusal, bad);
  // the branch is checked out in another worktree: moving its ref would leave that folder behind its own branch
  w.g.createBranch("system/S2/integration", w.base);
  const other = path.join(w.dir, ".nexus", "worktrees", "S2", "hq"); w.g.worktreeAdd(other, "system/S2/hold", w.base);
  execFileSync("git", ["-C", other, "checkout", "-q", "system/S2/integration"]);
  assert.throws(() => w.g.landFastForward("system/S2/integration", w.hq), GitRefusal);
  assert.equal(w.g.revParse("system/S2/integration"), w.base);
  w.cleanup();
});

test("pushBranch lands exactly that branch on the remote, never with force", () => {
  const w = world();
  const bare = fs.realpathSync.native(trackedTmp("nexus-remote-")); execFileSync("git", ["init", "-q", "--bare", bare]);
  w.git("remote", "add", "origin", bare);
  w.g.pushBranch("origin", "system/S1/integration");
  const remote = (...args) => execFileSync("git", ["--git-dir", bare, ...args], { encoding: "utf8" }).trim();
  assert.equal(remote("rev-parse", "refs/heads/system/S1/integration"), w.hq);
  assert.equal(remote("for-each-ref", "--format=%(refname)"), "refs/heads/system/S1/integration", "and no other branch");
  w.g.pushBranch("origin", "system/S1/integration");   // again: nothing to do, no error
  // the remote moved on: a push that would need force fails, and the remote keeps its own
  const clone = fs.realpathSync.native(trackedTmp("nexus-clone-")); execFileSync("git", ["clone", "-q", "--branch", "system/S1/integration", bare, clone]);
  fs.writeFileSync(path.join(clone, "theirs.txt"), "x\n");
  for (const args of [["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "theirs"], ["push", "-q"]]) execFileSync("git", ["-C", clone, ...args]);
  const theirs = remote("rev-parse", "refs/heads/system/S1/integration");
  fs.writeFileSync(path.join(w.wt, "ours.txt"), "x\n"); w.g.commitAll(w.wt, "ours", WHO);
  assert.throws(() => w.g.pushBranch("origin", "system/S1/integration"), (err) => !(err instanceof GitRefusal));
  assert.equal(remote("rev-parse", "refs/heads/system/S1/integration"), theirs);
  // fetchRemote brings the remote's branch in, and says so when the remote is unknown
  w.g.fetchRemote("origin");
  assert.equal(w.g.revParse("origin/system/S1/integration"), theirs);
  assert.throws(() => w.g.fetchRemote("nowhere"), /nowhere/);
  for (const fn of [() => w.g.pushBranch("-f", "main"), () => w.g.pushBranch("origin", "+main"), () => w.g.pushBranch("origin", "--all"), () => w.g.pushBranch("origin", "main:other"), () => w.g.pushBranch("--upload-pack=x", "main"), () => w.g.fetchRemote("--upload-pack=x"), () => w.g.fetchRemote("")]) assert.throws(fn, GitRefusal);
  for (const dir of [bare, clone]) fs.rmSync(dir, { recursive: true, force: true });
  w.cleanup();
});

test("by any other route a push and a write to the main tree are still refused", () => {
  const w = world();
  for (const args of [["push", "origin", "main"], ["push", "origin", "refs/heads/main:refs/heads/main"], ["-c", "a=b", "push", "origin", "main"]]) assert.throws(() => w.g.run(args), /nothing is ever pushed/, args.join(" "));
  for (const args of [["merge", "--ff-only", w.hq], ["merge", w.hq], ["checkout", w.hq], ["reset", "--hard", w.hq], ["clean", "-fd"], ["-c", "a=b", "merge", "--ff-only", w.hq]]) assert.throws(() => w.g.run(args), /never written to/, args.join(" "));
  assert.throws(() => w.g.runRaw(["merge", "--ff-only", w.hq]), GitRefusal);
  assert.equal(w.g.revParse("main"), w.base);
  w.cleanup();
});

// What a fresh reviewer broke the first version with.
test("removeLandingFiles: a survey's own files under .nexus/specs and .nexus/plans may go; the rest of .nexus may not", () => {
  const w = world();
  for (const rel of [".nexus/specs/a.01.md", ".nexus/plans/S1-a.md", ".nexus/specs/deep/b.01.md", ".nexus/state/suite.json", ".nexus/config.json", ".nexus/specs/.git/x", ".nexus/specs/.nexus/x", ".nexus/plans.md"]) w.write(rel, "x\n");
  for (const bad of [".nexus/state/suite.json", ".nexus/config.json", ".nexus/specs/.git/x", ".nexus/specs/.nexus/x", ".nexus/plans.md", ".NEXUS/specs/a.01.md", ".nexus/SPECS/a.01.md", ".nexus/specs/../config.json"]) {
    assert.throws(() => w.g.checkLandingFiles([bad]), GitRefusal, JSON.stringify(bad));
    assert.throws(() => w.g.removeLandingFiles([".nexus/specs/a.01.md", bad]), GitRefusal, JSON.stringify(bad));
  }
  assert.ok(exists(w.dir, ".nexus/specs/a.01.md"), "a refused call removes nothing");
  w.g.checkLandingFiles([".nexus/specs/a.01.md", ".nexus/plans/S1-a.md", ".nexus/specs/deep/b.01.md"]);
  assert.ok(exists(w.dir, ".nexus/specs/a.01.md"), "asking removes nothing");
  w.g.removeLandingFiles([".nexus/specs/a.01.md", ".nexus/plans/S1-a.md", ".nexus/specs/deep/b.01.md"]);
  for (const gone of [".nexus/specs/a.01.md", ".nexus/plans/S1-a.md", ".nexus/specs/deep/b.01.md"]) assert.ok(!exists(w.dir, gone), gone);
  for (const kept of [".nexus/state/suite.json", ".nexus/config.json", ".nexus/specs/.git/x", ".nexus/plans.md"]) assert.ok(exists(w.dir, kept), kept);
  w.cleanup();
});

test("removeLandingFiles: a tracked file under another spelling, .git, .nexus, a short name and a nested repository are all refused", () => {
  const w = world();
  w.write("spare.txt", "spare\n");
  fs.writeFileSync(path.join(w.dir, ".git", "victim"), "x\n");
  fs.mkdirSync(path.join(w.dir, "nested")); execFileSync("git", ["init", "-q", path.join(w.dir, "nested")]);
  fs.writeFileSync(path.join(w.dir, "nested", "tracked.txt"), "theirs\n");
  for (const args of [["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "nested"]]) execFileSync("git", ["-C", path.join(w.dir, "nested"), ...args]);
  fs.writeFileSync(path.join(w.dir, ".nexus", "galaxy.db"), "x\n");
  for (const bad of ["readme.md", "README.MD", "SRC/auth.ts", "src/AUTH.ts", "././.git/victim", ".git/victim", "GIT~1/victim", ".GIT/victim", "././.nexus/galaxy.db", ".nexus/galaxy.db", "NEXUS~1/galaxy.db",
    "nested/tracked.txt", "nested/.git/HEAD", "./spare.txt", "spare.txt ", " spare.txt", "SPARE.txt", "src/../spare.txt"]) {
    assert.throws(() => w.g.removeLandingFiles(["spare.txt", bad]), GitRefusal, JSON.stringify(bad));
  }
  for (const kept of ["spare.txt", "README.md", "src/auth.ts", ".git/victim", ".git/HEAD", ".nexus/galaxy.db", "nested/tracked.txt", "nested/.git/HEAD"]) assert.ok(exists(w.dir, kept), kept);
  assert.equal(w.git("status", "--porcelain", "--", "README.md", "src"), "", "no tracked file was touched");
  w.cleanup();
});

test("removeLandingFiles refuses a file reached through a linked folder", { skip: process.platform !== "win32" && "junctions are a Windows matter; a symlinked folder is listed by git as one entry" }, () => {
  const w = world();
  fs.writeFileSync(path.join(w.dir, ".git", "victim"), "x\n");
  fs.symlinkSync(path.join(w.dir, ".git"), path.join(w.dir, "jl"), "junction");
  assert.throws(() => w.g.removeLandingFiles(["jl/victim"]), GitRefusal);
  assert.ok(exists(w.dir, ".git/victim"));
  fs.rmSync(path.join(w.dir, "jl"), { recursive: false, force: true });
  w.cleanup();
});

test("removeLandingFiles removes what landingBlockers calls the same, however it is spelled on disk", () => {
  const w = world();
  w.write("docs/tasks/a.01.md", "# a.01\nline two\n");
  const { same } = w.g.landingBlockers(w.hq);
  w.g.removeLandingFiles(same);
  assert.equal(exists(w.dir, "docs/tasks/a.01.md"), false);
  assert.deepEqual(w.g.landFastForward("main", w.hq), { before: w.base, after: w.hq, inMainTree: true });
  assert.equal(read(w.dir, "docs/tasks/a.01.md"), "# a.01\nline two\n");
  w.cleanup();
});

test("landingBlockers: a name that differs only by case blocks on Windows; a leading space and odd names are read as they are", () => {
  const w = world();
  fs.writeFileSync(path.join(w.wt, " lead.txt"), "lead\n"); fs.writeFileSync(path.join(w.wt, "-dash.txt"), "dash\n"); fs.writeFileSync(path.join(w.wt, "sp ace é.txt"), "odd\n");
  const hq = w.g.commitAll(w.wt, "odd names", WHO);
  w.write("-dash.txt", "dash\n"); w.write("sp ace é.txt", "changed\n");
  fs.writeFileSync(path.join(w.dir, " lead.txt"), "lead\n");
  assert.deepEqual(w.g.landingBlockers(hq), { same: [" lead.txt", "-dash.txt"], different: ["sp ace é.txt"] });
  w.g.removeLandingFiles([" lead.txt", "-dash.txt"]);
  assert.equal(fs.existsSync(path.join(w.dir, " lead.txt")), false);
  if (process.platform === "win32") {
    w.write("Docs/Tasks/A.01.md", "# a.01\nline two\n");
    const found = w.g.landingBlockers(hq);
    assert.equal(found.same.length, 1); assert.equal(found.same[0].toLowerCase(), "docs/tasks/a.01.md");
  }
  w.cleanup();
});

test("landingBlockers reads a commit of many files", () => {
  const w = world();
  const dir = path.join(w.wt, "many"); fs.mkdirSync(dir);
  for (let i = 0; i < 12000; i++) fs.writeFileSync(path.join(dir, `file-with-a-rather-long-name-to-fill-the-listing-${String(i).padStart(6, "0")}.txt`), "x");
  const hq = w.g.commitAll(w.wt, "many files", WHO);
  w.write("docs/tasks/a.01.md", "# a.01\nline two\n");
  assert.deepEqual(w.g.landingBlockers(hq), { same: ["docs/tasks/a.01.md"], different: [] });
  w.cleanup();
});

test("landFastForward never stashes the owner's changes out of its way", () => {
  const w = world();
  w.git("config", "merge.autoStash", "true");
  fs.writeFileSync(path.join(w.wt, "README.md"), "# fleet hq's readme\n"); const hq = w.g.commitAll(w.wt, "readme", WHO);
  w.write("README.md", "# the owner is editing this\n");
  assert.throws(() => w.g.landFastForward("main", hq), /README\.md/);
  assert.equal(w.g.revParse("main"), w.base); assert.equal(read(w.dir, "README.md"), "# the owner is editing this\n");
  assert.equal(w.git("stash", "list"), "");
  w.cleanup();
});

test("landFastForward refuses while the main tree is in the middle of a rebase", () => {
  const w = world();
  w.git("checkout", "-q", "-b", "side"); w.write("README.md", "# side\n"); w.git("commit", "-qam", "side");
  w.git("checkout", "-q", "main"); w.write("README.md", "# main\n"); w.git("commit", "-qam", "main"); const tip = w.g.headSha();
  assert.throws(() => w.git("rebase", "side"));   // stops on the conflict: HEAD is detached, main is mid-rebase
  assert.equal(w.g.currentBranch(), null);
  execFileSync("git", ["-C", w.wt, "merge", "-q", "--no-ff", "-m", "take in", tip]); const hq = w.g.headSha(w.wt);
  assert.throws(() => w.g.landFastForward("main", hq), GitRefusal);
  assert.equal(w.g.revParse("main"), tip);
  w.cleanup();
});

test("pushBranch pushes no tag along and only to a remote the repository names; fetchRemote likewise", () => {
  const w = world();
  const bare = fs.realpathSync.native(trackedTmp("nexus-remote-")); execFileSync("git", ["init", "-q", "--bare", bare]);
  fs.mkdirSync(path.join(w.dir, "sub")); execFileSync("git", ["init", "-q", "--bare", path.join(w.dir, "sub", "bare.git")]);
  w.git("remote", "add", "origin", bare); w.git("config", "push.followTags", "true");
  execFileSync("git", ["-C", w.wt, "-c", "user.name=t", "-c", "user.email=t@example.com", "tag", "-a", "v1", "-m", "v1"]);
  w.g.pushBranch("origin", "system/S1/integration");
  assert.equal(execFileSync("git", ["--git-dir", bare, "for-each-ref", "--format=%(refname)"], { encoding: "utf8" }).trim(), "refs/heads/system/S1/integration");
  assert.throws(() => w.g.pushBranch("sub/bare.git", "main"), GitRefusal);
  assert.throws(() => w.g.fetchRemote("sub/bare.git"), GitRefusal);
  assert.equal(execFileSync("git", ["--git-dir", path.join(w.dir, "sub", "bare.git"), "for-each-ref"], { encoding: "utf8" }).trim(), "");
  fs.rmSync(bare, { recursive: true, force: true });
  w.cleanup();
});

test("resetWorktreeTo: an ignore file left behind cannot hide what else was left, a nested repository goes, and the sha is a commit", () => {
  const w = world();
  const wt = path.join(w.dir, ".nexus", "worktrees", "S1", "shakedown");
  assert.throws(() => w.g.worktreeAddDetached(wt, "-f"));
  w.g.worktreeAddDetached(wt, w.hq);
  fs.writeFileSync(path.join(wt, ".gitignore"), "*\n"); fs.writeFileSync(path.join(wt, "junk.txt"), "x\n");
  fs.mkdirSync(path.join(wt, "junkdir")); fs.writeFileSync(path.join(wt, "junkdir", "f"), "x\n"); fs.writeFileSync(path.join(wt, "junkdir", ".gitignore"), "*\n");
  execFileSync("git", ["init", "-q", path.join(wt, "left-repo")]); fs.writeFileSync(path.join(wt, "left-repo", "f"), "x\n");
  assert.throws(() => w.g.resetWorktreeTo(wt, "--no-detach"));
  w.g.resetWorktreeTo(wt, w.hq);
  for (const gone of [".gitignore", "junk.txt", "junkdir", "left-repo"]) assert.equal(exists(wt, gone), false, gone);
  assert.deepEqual(w.g.statusPaths(wt), []); assert.equal(w.g.headSha(wt), w.hq);
  w.cleanup();
});

test("the exceptions cannot be named from outside the class", () => {
  const w = world();
  assert.equal(typeof w.g.exec, "undefined");
  assert.throws(() => w.g.run(["merge", "--ff-only", "--no-autostash", w.hq]), /never written to/);
  assert.throws(() => w.g.run(["push", "--no-follow-tags", "origin", "refs/heads/main:refs/heads/main"]), /nothing is ever pushed/);
  w.cleanup();
});

// What the second reviewer broke the reworked version with.
test("resetWorktreeTo never follows a tracked folder that became a link", () => {
  const w = world();
  fs.mkdirSync(path.join(w.dir, "src", "a"), { recursive: true });
  w.write("src/a/one.js", "the owner's own, untracked\n"); w.write("src/a/owner.js", "the owner's\n");
  fs.rmSync(path.join(w.wt, "src"), { recursive: true });
  fs.symlinkSync(path.join(w.dir, "src"), path.join(w.wt, "src"), "junction");
  w.g.resetWorktreeTo(w.wt, w.hq);
  assert.equal(read(w.dir, "src/a/one.js"), "the owner's own, untracked\n"); assert.equal(read(w.dir, "src/a/owner.js"), "the owner's\n");
  assert.equal(read(w.wt, "src/a/one.js"), "export const one = 1;\n"); assert.equal(exists(w.wt, "src/a/owner.js"), false);
  assert.equal(fs.lstatSync(path.join(w.wt, "src")).isSymbolicLink(), false);
  // and back to a commit that does not track the folder at all
  fs.rmSync(path.join(w.wt, "src", "a"), { recursive: true });
  fs.symlinkSync(path.join(w.dir, "src", "a"), path.join(w.wt, "src", "a"), "junction");
  w.g.resetWorktreeTo(w.wt, w.base);
  assert.equal(read(w.dir, "src/a/one.js"), "the owner's own, untracked\n"); assert.equal(read(w.dir, "src/a/owner.js"), "the owner's\n");
  assert.deepEqual(w.g.statusPaths(w.wt), []);
  w.cleanup();
});

test("a landing never replaces a file the owner has ignored", () => {
  const w = world();
  fs.writeFileSync(path.join(w.dir, ".git", "info", "exclude"), "local.json\nnotes/\n", { flag: "a" });
  fs.writeFileSync(path.join(w.wt, "local.json"), "{ \"ship\": true }\n"); fs.writeFileSync(path.join(w.wt, "notes"), "a file where the owner has a folder\n");
  execFileSync("git", ["-C", w.wt, "add", "-f", "local.json", "notes"]);
  const hq = w.g.commitAll(w.wt, "tracks what the owner ignores", WHO);
  w.write("local.json", "{ \"mine\": true }\n"); fs.mkdirSync(path.join(w.dir, "notes")); w.write("notes/private.md", "mine\n");
  assert.deepEqual(w.g.landingBlockers(hq), { same: [], different: ["local.json", "notes"] });
  assert.throws(() => w.g.landFastForward("main", hq), (e) => e instanceof GitRefusal && /local\.json, notes/.test(e.message));
  assert.equal(w.g.revParse("main"), w.base); assert.equal(read(w.dir, "local.json"), "{ \"mine\": true }\n"); assert.equal(read(w.dir, "notes/private.md"), "mine\n");
  w.cleanup();
});

test("landFastForward refuses a branch a linked worktree is rebasing", () => {
  const w = world();
  w.git("checkout", "-q", "-b", "side"); w.write("README.md", "# side\n"); w.git("commit", "-qam", "side");
  w.git("checkout", "-q", "main"); w.write("README.md", "# main\n"); w.git("commit", "-qam", "main"); const tip = w.g.headSha();
  w.git("checkout", "-q", "--detach");
  const other = fs.realpathSync.native(trackedTmp("nexus-owner-wt-")); fs.rmSync(other, { recursive: true });
  w.git("worktree", "add", "-q", other, "main");
  assert.throws(() => execFileSync("git", ["-C", other, "rebase", "side"], { stdio: "pipe" }));
  execFileSync("git", ["-C", w.wt, "merge", "-q", "--no-ff", "-m", "take in", tip]); const hq = w.g.headSha(w.wt);
  assert.throws(() => w.g.landFastForward("main", hq), (e) => e instanceof GitRefusal && /rebase/.test(e.message));
  assert.equal(w.g.revParse("main"), tip);
  execFileSync("git", ["-C", other, "rebase", "--abort"]); w.git("worktree", "remove", "--force", other);
  w.cleanup();
});

test("commitsBetween takes commits, never an option", () => {
  const w = world();
  assert.throws(() => w.g.commitsBetween("--output=evil", "txt"));
  assert.equal(exists(w.dir, "evil..txt"), false);
  assert.equal(w.g.commitsBetween(w.base, w.hq), 1);
  w.cleanup();
});

test("a tracked file the owner renamed by case is not something to remove", { skip: process.platform !== "win32" && "a case-only rename is another file elsewhere" }, () => {
  const w = world();
  w.git("config", "core.ignorecase", "false");
  fs.renameSync(path.join(w.dir, "README.md"), path.join(w.dir, "readme.md"));
  fs.writeFileSync(path.join(w.wt, "README.md"), "# hq's readme\n"); const hq = w.g.commitAll(w.wt, "readme", WHO);
  const found = w.g.landingBlockers(hq);
  assert.deepEqual(found.same, []); assert.deepEqual(found.different, ["readme.md"]);
  w.cleanup();
});

test("the landing's one command has one shape", () => {
  const w = world();
  assert.throws(() => w.g.run(["merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", w.hq]), /never written to/);
  w.cleanup();
});
