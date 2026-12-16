import { test } from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync } from "node:child_process";
import { makeRepo } from "../helpers.mjs";
import { initGalaxy } from "../../dist/server/commands/init.js"; import { openGalaxy } from "../../dist/server/galaxy.js";
test("init writes config, gitignore and db and registers no ships; refuses second init without force", () => {
  const { dir, cleanup } = makeRepo(); const r = initGalaxy(dir);
  assert.ok(fs.existsSync(path.join(dir, ".nexus", "config.json"))); assert.ok(fs.existsSync(r.dbFile));
  assert.match(fs.readFileSync(path.join(dir, ".nexus", ".gitignore"), "utf8"), /nexus\.db/);
  assert.match(fs.readFileSync(path.join(dir, ".git", "info", "exclude"), "utf8"), /\.nexus\/worktrees\//);
  assert.equal(r.ships, 0, "no fleet is registered up front: a ship is commissioned when a job needs one");
  assert.throws(() => initGalaxy(dir), /already initialized/);
  const g = openGalaxy(dir); assert.equal(g.db.all("ships.all").length, r.ships);
  assert.deepEqual(g.db.all("events.all").filter((e) => e.kind.startsWith("ship.")), [], "init writes no ship event"); g.close(); cleanup();
});
test("openGalaxy refuses without config", () => { const { dir, cleanup } = makeRepo(); assert.throws(() => openGalaxy(dir), /nexus init/); cleanup(); });

test("init can remove fake from real roles without removing the provider, and applies config patches last", () => {
  const first = makeRepo();
  const expected = { implement: ["codex"], review: ["claude"], plan: ["claude"], map: ["claude"], shakedown: ["claude"], course: ["claude"] };
  initGalaxy(first.dir, { realRoles: true });
  const real = JSON.parse(fs.readFileSync(path.join(first.dir, ".nexus", "config.json"), "utf8"));
  assert.deepEqual(real.roles, expected);
  assert.deepEqual(real.providers.fake, { adapter: "fake" });
  first.cleanup();

  const second = makeRepo();
  initGalaxy(second.dir);
  const unchanged = JSON.parse(fs.readFileSync(path.join(second.dir, ".nexus", "config.json"), "utf8"));
  assert.deepEqual(unchanged.roles.implement, ["codex", "fake"]);
  second.cleanup();

  const third = makeRepo();
  initGalaxy(third.dir, { realRoles: true, patchConfig: (c) => { c.roles.implement = ["fake"]; } });
  const patched = JSON.parse(fs.readFileSync(path.join(third.dir, ".nexus", "config.json"), "utf8"));
  assert.deepEqual(patched.roles.implement, ["fake"]);
  third.cleanup();
});

test("init adds repository-local build ignores once and a forced init is byte-identical", () => {
  const { dir, cleanup } = makeRepo();
  const expected = [".nexus/worktrees/", "__pycache__/", "*.py[cod]", ".pytest_cache/", ".mypy_cache/", ".ruff_cache/", "*.egg-info/", "node_modules/", ".DS_Store", "Thumbs.db"];
  initGalaxy(dir);
  const exclude = path.join(dir, ".git", "info", "exclude");
  const before = fs.readFileSync(exclude);
  const lines = before.toString("utf8").split(/\r?\n/);
  for (const line of expected) assert.equal(lines.filter((candidate) => candidate === line).length, 1, `${line} occurs once`);
  initGalaxy(dir, { force: true });
  assert.deepEqual(fs.readFileSync(exclude), before);
  cleanup();
});

test("init preserves an exclude file's CRLF bytes and uses its line ending for additions", () => {
  const { dir, cleanup } = makeRepo();
  const exclude = path.join(dir, ".git", "info", "exclude");
  fs.writeFileSync(exclude, "__pycache__/\r\nmine\r\n");
  initGalaxy(dir);
  const text = fs.readFileSync(exclude, "utf8");
  assert.ok(text.startsWith("__pycache__/\r\nmine\r\n"));
  assert.equal(text.split(/\r?\n/).filter((line) => line === "__pycache__/").length, 1);
  assert.doesNotMatch(text, /(?<!\r)\n/);
  cleanup();
});

test("init warns when a merge landing branch is missing, except for matching or pull-request settings", () => {
  const { dir, git, cleanup } = makeRepo();
  assert.deepEqual(initGalaxy(dir).warnings, []);
  git("branch", "-m", "master");
  assert.deepEqual(initGalaxy(dir, { force: true }).warnings, ["systems land on 'main', and this repository has no such branch (it is on 'master'): rename the branch (git branch -m main) or set landing.branch in .nexus/config.json before the first system"]);
  assert.deepEqual(initGalaxy(dir, { force: true, patchConfig: (c) => { c.landing = { via: "pull_request" }; } }).warnings, []);
  assert.deepEqual(initGalaxy(dir, { force: true, patchConfig: (c) => { c.landing = { branch: "master" }; } }).warnings, []);
  cleanup();
});

test("init handles unborn branches and directories without git", () => {
  const makeUnborn = (branch) => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nexus-init-")));
    execFileSync("git", ["init", "-q", "-b", branch], { cwd: dir });
    return dir;
  };
  const trunk = makeUnborn("trunk");
  assert.match(initGalaxy(trunk).warnings[0], /it is on 'trunk'/);
  fs.rmSync(trunk, { recursive: true, force: true });
  const main = makeUnborn("main");
  assert.deepEqual(initGalaxy(main).warnings, []);
  fs.rmSync(main, { recursive: true, force: true });
  const plain = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nexus-init-")));
  assert.deepEqual(initGalaxy(plain).warnings, []);
  assert.equal(fs.existsSync(path.join(plain, ".git")), false);
  fs.rmSync(plain, { recursive: true, force: true });
});
