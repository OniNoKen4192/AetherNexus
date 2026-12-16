import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { makeGalaxy, repoRoot } from "../helpers.mjs";
import { addGalaxy, listGalaxies, removeGalaxy } from "../../dist/home/list.js";
import { galaxyKey, userDir } from "../../dist/home/user-dir.js";
import { liveRecord } from "../../dist/home/records.js";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, read, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(50)) { const value = await read(); if (value) return value; }
  assert.fail(`timed out waiting for ${what}`);
}
async function isolated(fn) {
  const old = process.env.NEXUS_USER_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-user-list-"));
  process.env.NEXUS_USER_DIR = dir;
  try { await fn(dir); }
  finally {
    if (old === undefined) delete process.env.NEXUS_USER_DIR; else process.env.NEXUS_USER_DIR = old;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
function handmade(root, name) {
  const folder = path.join(root, name);
  fs.mkdirSync(path.join(folder, ".nexus"), { recursive: true });
  fs.writeFileSync(path.join(folder, ".nexus", "config.json"), "{}\n");
  return folder;
}

test("an absent list is empty and is not created", () => isolated((dir) => {
  assert.deepEqual(listGalaxies(), []);
  assert.equal(fs.existsSync(path.join(dir, "galaxies.json")), false);
}));

test("galaxies are recorded by real path and sorted by name", () => isolated((dir) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-galaxies-"));
  try {
    const beta = handmade(root, "beta"); const alpha = handmade(root, "Alpha");
    addGalaxy(beta); addGalaxy(alpha);
    const entries = listGalaxies();
    assert.deepEqual(entries.map((x) => x.name), ["Alpha", "beta"]);
    for (const entry of entries) {
      assert.equal(entry.path, fs.realpathSync.native(path.join(root, entry.name)));
      assert.equal(entry.key, galaxyKey(entry.path));
      assert.ok(!Number.isNaN(Date.parse(entry.added)));
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}));

test("invalid galaxy folders are refused without making a list", () => isolated((dir) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-invalid-"));
  try {
    const file = path.join(root, "file.txt"); fs.writeFileSync(file, "x");
    const plain = path.join(root, "plain"); fs.mkdirSync(plain);
    assert.throws(() => addGalaxy("relative"), { message: "give the full path of the galaxy's folder, not 'relative'" });
    assert.throws(() => addGalaxy(file), { message: `there is no folder ${file}` });
    assert.throws(() => addGalaxy(plain), { message: `${plain} is not a galaxy: it has no .nexus/config.json` });
    assert.equal(fs.existsSync(path.join(dir, "galaxies.json")), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}));

test("another spelling of a listed galaxy does not rewrite the list", () => isolated((dir) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-spelling-"));
  try {
    const folder = handmade(root, "galaxy"); fs.mkdirSync(path.join(folder, "src"));
    const first = addGalaxy(folder); const file = path.join(dir, "galaxies.json"); const before = fs.readFileSync(file);
    assert.deepEqual(addGalaxy(path.join(folder, "src", "..")), first);
    if (process.platform === "win32") assert.deepEqual(addGalaxy(folder.toUpperCase()), first);
    assert.deepEqual(fs.readFileSync(file), before);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}));

test("removing one galaxy leaves the other and its files alone", () => isolated((dir) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-remove-"));
  try {
    const one = handmade(root, "one"); const two = handmade(root, "two");
    const a = addGalaxy(one); const b = addGalaxy(two); removeGalaxy(a.key);
    assert.deepEqual(listGalaxies(), [b]);
    assert.equal(fs.existsSync(path.join(one, ".nexus", "config.json")), true);
    assert.throws(() => removeGalaxy("unknown"), { message: "that galaxy is not on the list" });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}));

test("an unreadable list is refused by every operation and never changed", () => isolated((dir) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-broken-list-"));
  try {
    const galaxy = handmade(root, "galaxy"); const file = path.join(dir, "galaxies.json");
    for (const content of ["{ half", '{"version":2,"galaxies":[]}', '{"version":1,"galaxies":[{"key":1}]}']) {
      fs.writeFileSync(file, content); const before = fs.readFileSync(file);
      for (const action of [() => listGalaxies(), () => addGalaxy(galaxy), () => removeGalaxy("x")]) {
        assert.throws(action, (error) => error.message.startsWith("the list of galaxies cannot be read: ") && error.message.includes(file));
        assert.deepEqual(fs.readFileSync(file), before);
      }
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}));

test("a list that links to itself is refused and left in place", (t) => isolated((dir) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-linked-list-"));
  try {
    const galaxy = handmade(root, "galaxy"); const file = path.join(dir, "galaxies.json");
    try { fs.symlinkSync(file, file, "file"); }
    catch (error) {
      if (error.code === "EPERM") { t.skip("making symbolic links is not permitted"); return; }
      throw error;
    }
    for (const action of [() => listGalaxies(), () => addGalaxy(galaxy), () => removeGalaxy("x")]) {
      assert.throws(action, (error) => error.message.startsWith("the list of galaxies cannot be read: ") && error.message.includes(file));
      assert.equal(fs.lstatSync(file).isSymbolicLink(), true);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}));

test("a false existence check cannot hide an existing list", (t) => isolated((dir) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-existence-list-"));
  try {
    const one = handmade(root, "one"); const two = handmade(root, "two");
    const first = addGalaxy(one);
    let second;
    t.mock.method(fs, "existsSync", () => false);
    try { second = addGalaxy(two); }
    finally { t.mock.restoreAll(); }
    assert.deepEqual(listGalaxies(), [first, second]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}));

test("an absolute missing galaxy is refused without making a list", () => isolated((dir) => {
  const missing = path.join(dir, "missing-galaxy");
  assert.throws(() => addGalaxy(missing), { message: `there is no folder ${missing}` });
  assert.equal(fs.existsSync(path.join(dir, "galaxies.json")), false);
}));

test("serve in the background lists its galaxy and survives a broken list", async () => isolated(async (dir) => {
  const run = async (galaxy) => {
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [path.join(repoRoot, "dist", "cli", "main.js"), "serve", "--background", "--port", "0"], { cwd: galaxy.dir, env, stdio: "ignore" });
    try { const record = await until("the server record", () => liveRecord(galaxy.dir)); return { child, record }; }
    catch (error) { child.kill(); throw error; }
  };
  const first = await makeGalaxy();
  try {
    const { child } = await run(first);
    try { await until("the galaxy list", () => listGalaxies().some((x) => x.key === galaxyKey(first.dir))); }
    finally { child.kill(); await once(child, "exit"); }
  } finally { first.cleanup(); }

  fs.writeFileSync(path.join(dir, "galaxies.json"), "{ broken");
  const second = await makeGalaxy();
  try {
    const { child, record } = await run(second);
    try {
      assert.equal(record.pid, child.pid);
      const log = path.join(userDir(), "logs", `${galaxyKey(second.dir)}.log`);
      await until("the list warning", () => fs.existsSync(log) && fs.readFileSync(log, "utf8").includes("could not add this galaxy to the list"));
    } finally { child.kill(); await once(child, "exit"); }
  } finally { second.cleanup(); }
}));
