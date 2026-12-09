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
async function stranger() {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  await once(child, "spawn");
  return child;
}
const AN_HOUR_AGO = () => new Date(Date.now() - 3_600_000).toISOString();

test("a pid recorded before the process that now holds it started is not alive", async () => {
  const child = await stranger();
  try {
    assert.equal(pidAlive(child.pid), true, "with no record time, a process with this pid exists");
    const started = processStartedAt(child.pid);
    assert.ok(started !== null && Math.abs(started - Date.now()) < 60_000, `the system reports when the process started (${started})`);
    assert.equal(pidAlive(child.pid, new Date().toISOString()), true, "recorded after the process started: it may be the owner");
    assert.equal(pidAlive(child.pid, AN_HOUR_AGO()), false, "recorded an hour before the process started: the owner is gone");
    assert.equal(pidAlive(child.pid, "not a date"), true, "an unreadable record time falls back to the pid alone");
    assert.equal(pidAlive(process.pid, AN_HOUR_AGO()), true, "this process is always its own");
  } finally { child.kill(); }
});

test("a server lock whose pid went to another program is replaced; a lock a live server wrote still refuses", async () => {
  const x = await startWorld();
  const child = await stranger();
  try {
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

test("a ship whose pid went to another program reads as stale and can be set adrift", async () => {
  const x = await startWorld();
  const child = await stranger();
  try {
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
