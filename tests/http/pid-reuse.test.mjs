import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { startWorld } from "./helpers.mjs";
import { idleShip } from "../fixtures/world.mjs";
import { append } from "../../dist/db/events.js";
import { pidAlive, processStartedAt, acquireServerLock } from "../../dist/server/lock.js";
import { availableActions } from "../../dist/server/commands/query.js";
import { loadMoon, moonScope } from "../../dist/server/dispatch.js";

// After a reboot the system hands an old pid to another program (seen 2026-12-09: a server's pid went to the
// virus scanner). A live child of this test stands in for that program: it is alive, and it is not the owner.
//
// Every test here needs the system's answer to "when did this process start". On Windows that answer comes from
// PowerShell, whose first start on a loaded machine can outlast processStartedAt's 10 s limit (seen on CI,
// 2026-12-11: no answer after 10.0 s, then answers within seconds). No answer is remembered per pid and means
// "fall back to the pid alone", which is right for the server and proves nothing here. So a stranger is one the
// system has answered for: with no answer, a new child (a new pid) is asked, a few times.
async function stranger() {
  for (let attempt = 1; ; attempt++) {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    await once(child, "spawn");
    if (processStartedAt(child.pid) !== null || attempt === 4) return child;
    child.kill();
  }
}
// Four children and still no answer (seen on a loaded Windows CI runner, 2026-12-12: 41 s without one): the system
// is too busy to say when a process started, so nothing about a stranger can be shown here. The test is skipped with
// that reason; it never passes on the fallback, and an answer that is wrong still fails it. Only on Windows, where the
// answer comes from a PowerShell start: anywhere else no answer means the question itself is broken, and that fails.
function unanswered(t, child) {
  if (processStartedAt(child.pid) !== null) return false;
  assert.equal(process.platform, "win32", "the system gave no answer about when a process started");
  t.skip("the system gave no answer about when a process started");
  return true;
}
const AN_HOUR_AGO = () => new Date(Date.now() - 3_600_000).toISOString();

test("a pid recorded before the process that now holds it started is not alive", async (t) => {
  const child = await stranger();
  try {
    if (unanswered(t, child)) return;
    assert.equal(pidAlive(child.pid), true, "with no record time, a process with this pid exists");
    const started = processStartedAt(child.pid);
    assert.ok(started !== null && Math.abs(started - Date.now()) < 60_000, `the system reports when the process started (${started})`);
    assert.equal(pidAlive(child.pid, new Date().toISOString()), true, "recorded after the process started: it may be the owner");
    assert.equal(pidAlive(child.pid, AN_HOUR_AGO()), false, "recorded an hour before the process started: the owner is gone");
    assert.equal(pidAlive(child.pid, "not a date"), true, "an unreadable record time falls back to the pid alone");
    assert.equal(pidAlive(process.pid, AN_HOUR_AGO()), true, "this process is always its own");
  } finally { child.kill(); }
});

test("no answer about a process is asked again after a minute; an answer is kept", () => {
  const pid = 2_000_000_001, T = Date.parse("2026-12-11T12:00:00Z");   // no such process: only the memory is tried
  const answers = [null, 1234, 9999], asked = [];
  const ask = (p) => { asked.push(p); return answers.shift(); };
  assert.equal(processStartedAt(pid, ask, T), null, "the system gave no answer");
  assert.equal(processStartedAt(pid, ask, T + 59_000), null, "within the minute the system is not asked again");
  assert.equal(asked.length, 1);
  assert.equal(processStartedAt(pid, ask, T + 60_000), 1234, "after a minute it is asked again");
  assert.equal(processStartedAt(pid, ask, T + 3_600_000), 1234, "an answer stays");
  assert.deepEqual(asked, [pid, pid]);
});

test("a server lock whose pid went to another program is replaced; a lock a live server wrote still refuses", async (t) => {
  const x = await startWorld();
  const child = await stranger();
  try {
    if (unanswered(t, child)) return;
    await x.srv.close();
    const lockFile = path.join(x.w.g.paths.nexusDir, "server.json");
    fs.writeFileSync(lockFile, JSON.stringify({ pid: child.pid, port: 7341, started: AN_HOUR_AGO() }));
    const lock = acquireServerLock(x.w.g, { port: 1 });
    assert.equal(JSON.parse(fs.readFileSync(lockFile, "utf8")).pid, process.pid);
    lock.release();
    fs.writeFileSync(lockFile, JSON.stringify({ pid: child.pid, port: 7341, started: new Date().toISOString() }));
    assert.throws(() => acquireServerLock(x.w.g, { port: 1 }), /already running/);
    fs.rmSync(lockFile);
  } finally { child.kill(); await x.close(); }
});

test("a ship whose pid went to another program reads as stale and can be set adrift", async (t) => {
  const x = await startWorld();
  const child = await stranger();
  try {
    if (unanswered(t, child)) return;
    const moon = loadMoon(x.w.g, "T1"), scope = moonScope(x.w.g, moon);
    const ship = idleShip(x.w.g.db);
    append(x.w.g.db, { kind: "moon.gated", ...scope, payload: { baseline_sha: "x" } });
    append(x.w.g.db, { kind: "voyage.launched", ts: AN_HOUR_AGO(), ...scope, voyage_id: "lost-v", ship_id: ship.id, provider: "fake",
      payload: { role: "implement", round: 0, provider: "fake", ship_id: ship.id, worktree: "x", owner_pid: child.pid } });
    const r = await x.api("/api/snapshot");
    assert.equal(r.json.voyages.find((v) => v.id === "lost-v").owner, "stale");
    assert.deepEqual(availableActions(x.w.g, "T1", { ownPid: process.pid }), ["park_stale"]);
  } finally { child.kill(); await x.close(); }
});
