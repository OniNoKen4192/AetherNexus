import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { makeRepo } from "../helpers.mjs";
import { galaxyKey, readPrivate, removePrivate, userDir, writePrivate } from "../../dist/home/user-dir.js";
import { liveRecord, removeRecord, writeRecord } from "../../dist/home/records.js";
import { processStartedAt } from "../../dist/server/lock.js";

const record = (repoRoot, over = {}) => ({ repoRoot, pid: process.pid, port: 4321, started: new Date().toISOString(), token: "t0ken", ...over });
const fileOf = (repoRoot) => path.join(userDir(), "servers", `${galaxyKey(repoRoot)}.json`);

test("the per-user folder follows the system's custom, and NEXUS_USER_DIR overrides it", () => {
  assert.equal(userDir({ LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" }, "win32"), path.win32.join("C:\\Users\\a\\AppData\\Local", "AetherNexus"));
  assert.equal(userDir({ HOME: "/Users/a" }, "darwin"), "/Users/a/Library/Application Support/AetherNexus");
  assert.equal(userDir({ HOME: "/home/a" }, "linux"), "/home/a/.local/share/aether-nexus");
  assert.equal(userDir({ HOME: "/home/a", XDG_DATA_HOME: "/data" }, "linux"), "/data/aether-nexus");
  assert.equal(userDir({ NEXUS_USER_DIR: path.resolve("somewhere"), HOME: "/home/a" }, "linux"), path.resolve("somewhere"));
});

test("the tests never use the owner's own folder", () => {
  assert.ok(process.env.NEXUS_USER_DIR, "tests/guard.mjs sets it");
  assert.equal(userDir(), process.env.NEXUS_USER_DIR);
});

test("a private file round-trips, and a missing or broken one reads as null", () => {
  writePrivate("probe.json", { a: 1 });
  assert.deepEqual(readPrivate("probe.json"), { a: 1 });
  fs.writeFileSync(path.join(userDir(), "probe.json"), "{ half");
  assert.equal(readPrivate("probe.json"), null);
  removePrivate("probe.json");
  assert.equal(readPrivate("probe.json"), null);
  removePrivate("probe.json"); // a second removal is not an error
});

test("a record round-trips and only its own process removes it", () => {
  const { dir, cleanup } = makeRepo();
  try {
    assert.equal(liveRecord(dir), null);
    const r = record(dir);
    writeRecord(r);
    assert.deepEqual(liveRecord(dir), r);
    if (process.platform !== "win32") assert.equal(fs.statSync(fileOf(dir)).mode & 0o777, 0o600);
    removeRecord(dir, process.pid + 1);
    assert.deepEqual(liveRecord(dir), r, "another process's removal leaves it");
    removeRecord(dir, process.pid);
    assert.equal(liveRecord(dir), null);
  } finally { cleanup(); }
});

test("one galaxy has one key however its path is spelled", () => {
  const { dir, cleanup } = makeRepo();
  try {
    assert.match(galaxyKey(dir), /^[0-9a-f]{16}$/);
    assert.equal(galaxyKey(path.join(dir, "src", "..")), galaxyKey(dir));
    if (process.platform === "win32") assert.equal(galaxyKey(dir.toUpperCase()), galaxyKey(dir));
  } finally { cleanup(); }
});

test("a record left by a dead process, or one that is not a record, is not live", () => {
  const { dir, cleanup } = makeRepo();
  try {
    const dead = Number(spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout);
    writeRecord(record(dir, { pid: dead }));
    assert.equal(liveRecord(dir), null);
    fs.writeFileSync(fileOf(dir), "not json");
    assert.equal(liveRecord(dir), null);
    fs.writeFileSync(fileOf(dir), JSON.stringify({ pid: process.pid }));
    assert.equal(liveRecord(dir), null, "no port and no token");
  } finally { cleanup(); }
});

test("after a reboot a record whose pid went to another program is not live", async (t) => {
  const { dir, cleanup } = makeRepo();
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  await once(child, "spawn");
  try {
    if (processStartedAt(child.pid) === null) return t.skip("the system gave no answer about when a process started");
    writeRecord(record(dir, { pid: child.pid, started: new Date(Date.now() - 3_600_000).toISOString() }));
    assert.equal(liveRecord(dir), null);
    writeRecord(record(dir, { pid: child.pid }));
    assert.equal(liveRecord(dir)?.pid, child.pid, "recorded after that process started: it may be the server");
  } finally { child.kill(); cleanup(); }
});
