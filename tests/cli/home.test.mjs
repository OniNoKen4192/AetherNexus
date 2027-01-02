// The real start program, started hidden by `nexus home`. Each test ends the one it started.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { repoRoot } from "../helpers.mjs";
import { rawRequest } from "../http/helpers.mjs";
import { readPrivate, userDir, writePrivate } from "../../dist/home/user-dir.js";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, read, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(50)) { const value = await read(); if (value) return value; }
  assert.fail(`timed out waiting for ${what}`);
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const record = () => readPrivate("home.json");
const main = path.join(repoRoot, "dist", "cli", "main.js");
const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
function nexus(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [main, ...args], { cwd: os.tmpdir(), env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => { stdout += d; }); child.stderr.on("data", (d) => { stderr += d; });
    child.once("close", (status) => resolve({ status, stdout, stderr }));
  });
}
const close = (r) => rawRequest(r.port, { method: "POST", path: "/api/home/close", headers: { cookie: `nexus_token_${r.port}=${r.token}`, origin: `http://127.0.0.1:${r.port}`, "content-type": "application/json" }, body: "{}" });
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;

afterEach(async () => {
  const left = record();
  if (left && left.pid !== process.pid && alive(left.pid)) { process.kill(left.pid); await until("its end", () => !alive(left.pid)); }
  fs.rmSync(path.join(userDir(), "home.json"), { force: true });
});

test("nexus home starts one start program and finds it again; closing ends it and its record", async () => {
  const first = await nexus(["home"]);
  assert.equal(first.status, 0, first.stderr);
  const r = record();
  assert.equal(first.stdout.trim(), `Aether Nexus: http://127.0.0.1:${r.port}/?token=${r.token}`);
  const second = await nexus(["home"]);
  assert.equal(second.stdout, first.stdout);
  assert.equal(record().pid, r.pid);
  const log = fs.readFileSync(path.join(userDir(), "logs", "home.log"), "utf8");
  assert.match(log, new RegExp(`port ${r.port}`));
  assert.ok(!log.includes(r.token), "the token is not in the log");
  assert.equal((await close(r)).status, 202);
  await until("the start program's end", () => !alive(r.pid));
  assert.equal(record(), null);
});

test("two at the same moment, over a leftover record of a dead process, leave one start program", async () => {
  writePrivate("home.json", { pid: deadPid(), port: 1, started: new Date().toISOString(), token: "old" });
  const runs = await Promise.all([nexus(["home"]), nexus(["home"]), nexus(["home"])]);
  for (const run of runs) assert.equal(run.status, 0, run.stderr);
  const r = record();
  assert.notEqual(r.token, "old");
  assert.deepEqual(new Set(runs.map((run) => run.stdout.trim())), new Set([`Aether Nexus: http://127.0.0.1:${r.port}/?token=${r.token}`]));
  // A start program that lost may still be giving way when the three commands have answered: its own file is there until it has.
  const beside = () => fs.readdirSync(userDir()).filter((name) => name.startsWith("home.json"));
  await until("the ones that lost to give way", () => beside().length === 1);
  assert.deepEqual(beside(), ["home.json"], "nothing is left beside the record");
});

test("a second start program gives way: it exits 0 and leaves the first one's record and log", async () => {
  await nexus(["home"]);
  const r = record();
  const log = fs.readFileSync(path.join(userDir(), "logs", "home.log"), "utf8");
  assert.equal((await nexus(["home", "--background"])).status, 0);
  assert.deepEqual(record(), r);
  assert.equal(fs.readFileSync(path.join(userDir(), "logs", "home.log"), "utf8"), log);
});

test("a record whose pid now belongs to another program is replaced", async () => {
  writePrivate("home.json", { pid: process.pid, port: 1, started: "2020-01-01T00:00:00.000Z", token: "old" });
  assert.equal((await nexus(["home"])).status, 0);
  assert.notEqual(record().pid, process.pid);
});
