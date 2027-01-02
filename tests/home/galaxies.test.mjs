// Real servers, started hidden the way the start page does it. Each test ends every server it started.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { makeGalaxy, repoRoot } from "../helpers.mjs";
import { worldWithMoon } from "../fixtures/world.mjs";
import { rawRequest } from "../http/helpers.mjs";
import { addGalaxy, listGalaxies, removeGalaxy } from "../../dist/home/list.js";
import { liveRecord, writeRecord } from "../../dist/home/records.js";
import { galaxyRows, openGalaxyServer, stopGalaxyServer, unlistGalaxy } from "../../dist/home/galaxies.js";
import { galaxyKey, readPrivate, userDir, writePrivate } from "../../dist/home/user-dir.js";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, read, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(50)) { const value = await read(); if (value) return value; }
  assert.fail(`timed out waiting for ${what}`);
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const rowOf = async (key) => (await galaxyRows()).find((row) => row.key === key);
/** Runs `body` with the galaxy on the list; afterwards its server is gone, whatever happened. */
async function withListed(galaxy, body) {
  const listed = addGalaxy(galaxy.dir);
  try { await body(listed); }
  finally {
    const left = liveRecord(galaxy.dir);
    if (left !== null && left.pid !== process.pid) { try { process.kill(left.pid); } catch { /* gone */ } await until("the server's end", () => !alive(left.pid)); }
    try { removeGalaxy(listed.key); } catch { /* the test removed it */ }
    galaxy.g?.close(); galaxy.cleanup();
  }
}
async function galaxyForChild() { const galaxy = await makeGalaxy(); galaxy.g.close(); return { dir: galaxy.dir, cleanup: () => fs.rmSync(galaxy.dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) }; }

async function opensAndStops(listed) {
  assert.equal((await rowOf(listed.key)).state, "stopped");
  const { url } = await openGalaxyServer(listed.key);
  const record = liveRecord(listed.path);
  assert.equal((await rowOf(listed.key)).state, "running");
  const signedIn = await rawRequest(record.port, { path: new URL(url).pathname + new URL(url).search });
  assert.equal(signedIn.status, 302);
  const cookie = signedIn.headers["set-cookie"][0].split(";")[0];
  assert.equal(galaxyKey((await rawRequest(record.port, { path: "/api/server", headers: { cookie } })).json.repoRoot), listed.key);
  assert.deepEqual(await openGalaxyServer(listed.key), { url }, "a running galaxy is opened, not started again");
  assert.deepEqual(await stopGalaxyServer(listed.key, { abortFlights: false }), { stopped: true });
  await until("the process to end", () => !alive(record.pid));
  assert.equal((await rowOf(listed.key)).state, "stopped");
}

test("a stopped galaxy opens, reads as running, and stops", async () => {
  await withListed(await galaxyForChild(), opensAndStops);
});

test("a galaxy in a folder with a space, an apostrophe and brackets in its name opens and stops", async () => {
  const galaxy = await galaxyForChild();
  const outer = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nexus-odd-")));
  const dir = path.join(outer, "it's a [test] galaxy");
  fs.cpSync(galaxy.dir, dir, { recursive: true });
  galaxy.cleanup();
  await withListed({ dir, cleanup: () => fs.rmSync(outer, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) }, opensAndStops);
});

test("a server outlives the process that started it, and another process finds and stops it", async () => {
  await withListed(await galaxyForChild(), async (listed) => {
    const script = `const { openGalaxyServer } = await import(${JSON.stringify(pathToFileURL(path.join(repoRoot, "dist", "home", "galaxies.js")).href)}); await openGalaxyServer(${JSON.stringify(listed.key)}); process.exit(0);`;
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const starter = spawn(process.execPath, ["--input-type=module", "-e", script], { env, stdio: "inherit" });
    assert.equal((await once(starter, "exit"))[0], 0);
    await pause(500);
    assert.equal((await rowOf(listed.key)).state, "running");
    assert.deepEqual(await stopGalaxyServer(listed.key, { abortFlights: false }), { stopped: true });
  });
});

test("a server started with plain nexus serve reads as running and can be stopped", async () => {
  await withListed(await galaxyForChild(), async (listed) => {
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [path.join(repoRoot, "dist", "cli", "main.js"), "serve", "--port", "0"], { cwd: listed.path, env, stdio: "ignore" });
    const exited = once(child, "exit");
    try {
      await until("running", async () => (await rowOf(listed.key)).state === "running");
      assert.deepEqual(await stopGalaxyServer(listed.key, { abortFlights: false }), { stopped: true });
      assert.equal((await exited)[0], 0);
    } finally { child.kill(); }
  });
});

test("a missing folder has its note, the other rows still load, and the list is left alone", async () => {
  const gone = await galaxyForChild();
  await withListed(await galaxyForChild(), async (listed) => {
    const lost = addGalaxy(gone.dir);
    gone.cleanup();
    try {
      const before = fs.readFileSync(path.join(userDir(), "galaxies.json"), "utf8");
      const row = await rowOf(lost.key);
      assert.equal(row.state, "missing");
      assert.equal(row.note, `folder not found: ${lost.path}`);
      assert.equal((await rowOf(listed.key)).state, "stopped");
      assert.equal(fs.readFileSync(path.join(userDir(), "galaxies.json"), "utf8"), before);
      await assert.rejects(openGalaxyServer(lost.key), /folder not found/);
    } finally { removeGalaxy(lost.key); }
  });
});

// Seen on the owner's PC, 2027-01-01: a temp cleanup took a trial galaxy's config while its server ran, and the page
// offered only "Remove from list" for a server nobody could then stop.
test("a running server whose folder lost its config still reads as running, is not taken off the list, and stops", async () => {
  await withListed(await galaxyForChild(), async (listed) => {
    await openGalaxyServer(listed.key);
    const record = liveRecord(listed.path);
    fs.rmSync(path.join(listed.path, ".nexus", "config.json"));
    assert.equal((await rowOf(listed.key)).state, "running");
    await assert.rejects(unlistGalaxy(listed.key), /is running: stop it first/);
    assert.deepEqual(await stopGalaxyServer(listed.key, { abortFlights: false }), { stopped: true });
    await until("the process to end", () => !alive(record.pid));
    assert.equal((await rowOf(listed.key)).state, "missing");
  });
});

test("a server without a record, or one that does not answer, is unreachable and is not started again", async () => {
  await withListed(await galaxyForChild(), async (listed) => {
    const lock = path.join(listed.path, ".nexus", "server.json");
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, port: 1, started: new Date(Date.now() - 3_600_000).toISOString() }));
    assert.deepEqual((({ state, note }) => ({ state, note }))(await rowOf(listed.key)), { state: "unreachable", note: "running, but not reachable from here: stop it where it was started" });
    await assert.rejects(openGalaxyServer(listed.key), /not reachable from here/);
    fs.rmSync(lock);
    writeRecord({ repoRoot: listed.path, pid: process.pid, port: 1, started: new Date().toISOString(), token: "x" });
    assert.equal((await rowOf(listed.key)).note, "running, but not answering");
    await assert.rejects(stopGalaxyServer(listed.key, { abortFlights: true }), /not answering/);
    fs.rmSync(path.join(userDir(), "servers", `${listed.key}.json`));
    await assert.rejects(stopGalaxyServer(listed.key, { abortFlights: true }), /is not running/);
  });
});

test("two opens at the same moment start one server", async () => {
  await withListed(await galaxyForChild(), async (listed) => {
    const [a, b] = await Promise.all([openGalaxyServer(listed.key), openGalaxyServer(listed.key)]);
    assert.deepEqual(a, b);
    assert.deepEqual(await stopGalaxyServer(listed.key, { abortFlights: false }), { stopped: true });
  });
});

test("a galaxy whose config is broken says why it did not start, without waiting out the limit", async () => {
  await withListed(await galaxyForChild(), async (listed) => {
    fs.writeFileSync(path.join(listed.path, ".nexus", "config.json"), '{ "schema_version": 2, "surprise": 1 }');
    const began = Date.now();
    await assert.rejects(openGalaxyServer(listed.key), /did not start: [^]*surprise/);
    assert.ok(Date.now() - began < 25_000, `took ${Date.now() - began} ms`);
  });
});

test("with a ship in flight a stop answers the count and the flight goes on; accepting it stops", async () => {
  const world = await worldWithMoon("slow");
  world.g.close();
  await withListed({ dir: world.dir, cleanup: () => fs.rmSync(world.dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) }, async (listed) => {
    await openGalaxyServer(listed.key);
    const r = liveRecord(listed.path);
    const sent = await rawRequest(r.port, { method: "POST", path: "/api/commands/delivery.send", headers: { cookie: `nexus_token_${r.port}=${r.token}`, origin: `http://127.0.0.1:${r.port}`, "content-type": "application/json" }, body: JSON.stringify({ taskId: "T1" }) });
    assert.equal(sent.status, 202);
    assert.deepEqual(await stopGalaxyServer(listed.key, { abortFlights: false }), { stopped: false, inFlight: 1 });
    assert.equal((await rowOf(listed.key)).inFlight, 1);
    assert.deepEqual(await stopGalaxyServer(listed.key, { abortFlights: true }), { stopped: true });
    await until("the process to end", () => !alive(r.pid));   // it still holds its folder while it ends: the cleanup would meet EBUSY
  });
});

test("a private file is replaced while another process keeps reading it", async () => {
  writePrivate("busy.json", { n: -1 });
  const reader = spawn(process.execPath, ["-e", "const fs=require('fs');process.stdout.write('go');for(;;){try{fs.readFileSync(process.argv[1])}catch{}}", path.join(userDir(), "busy.json")], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    await once(reader.stdout, "data");
    for (let n = 0; n < 300; n++) writePrivate("busy.json", { n });
    assert.deepEqual(readPrivate("busy.json"), { n: 299 });
  } finally { reader.kill(); }
  assert.deepEqual(listGalaxies(), []);
});
