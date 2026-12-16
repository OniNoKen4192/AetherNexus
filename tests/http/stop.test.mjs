import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { makeGalaxy, repoRoot } from "../helpers.mjs";
import { rawRequest, startWorld } from "./helpers.mjs";
import { galaxyKey, userDir } from "../../dist/home/user-dir.js";
import { liveRecord } from "../../dist/home/records.js";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, read, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(50)) { const value = await read(); if (value) return value; }
  assert.fail(`timed out waiting for ${what}`);
}
/** A world whose server counts the stops it is asked for. */
async function stoppable(script) {
  const calls = [];
  const x = await startWorld(script, undefined, { server: { onStop: () => calls.push(1) } });
  return { ...x, calls, stop: (body = {}, headers) => x.api("/api/server/stop", { method: "POST", body, ...(headers ? { headers } : {}) }) };
}

test("a stop is refused without the token and from another origin", async () => {
  const x = await stoppable();
  try {
    const bare = await rawRequest(x.srv.port, { method: "POST", path: "/api/server/stop", headers: { origin: x.origin, "content-type": "application/json" }, body: "{}" });
    assert.equal(bare.status, 401);
    assert.equal((await x.stop({}, { origin: "http://evil.example" })).status, 403);
    assert.equal((await x.stop({}, { "content-type": "text/plain" })).status, 415);
    assert.deepEqual(x.calls, []);
    assert.equal((await x.api("/api/ping")).status, 200);
  } finally { await x.close(); }
});

test("the server says which galaxy it is, and a stop with nothing in flight calls onStop once", async () => {
  const x = await stoppable();
  try {
    assert.deepEqual((await x.api("/api/server")).json, { repoRoot: x.w.g.repoRoot, pid: process.pid, inFlight: 0 });
    const r = await x.stop();
    assert.equal(r.status, 202);
    assert.deepEqual(r.json, { stopping: true });
    await until("onStop", () => x.calls.length === 1);
  } finally { await x.close(); }
});

test("a server that cannot be stopped from outside answers 404", async () => {
  const x = await startWorld();
  try { assert.equal((await x.api("/api/server/stop", { method: "POST", body: {} })).status, 404); }
  finally { await x.close(); }
});

test("a stop with a ship in flight is refused with the count; accepting it ends the flight and records it", async () => {
  const x = await stoppable("slow");
  try {
    assert.equal((await x.api("/api/commands/delivery.send", { method: "POST", body: { taskId: "T1" } })).status, 202);
    const refused = await x.stop();
    assert.equal(refused.status, 409);
    assert.deepEqual(refused.json, { error: "1 ship is in flight: stopping ends its flight", inFlight: 1 });
    assert.deepEqual(x.calls, []);
    assert.equal((await x.api("/api/server")).json.inFlight, 1, "the flight goes on");
    assert.equal((await x.stop({ abortFlights: "yes" })).status, 400);
    assert.equal((await x.stop({ abortFlights: true })).status, 202);
    await until("onStop", () => x.calls.length === 1);
    await x.srv.close();
    assert.equal(x.w.g.db.get("moons.byId", { id: x.w.moonId }).park_reason, "interrupted");
  } finally { await x.close(); }
});

test("a taken port refuses, and anyPort takes a free one", async () => {
  const x = await startWorld();
  const { startServer } = await import("../../dist/server/http/server.js");
  await x.srv.close();
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const port = blocker.address().port;
  try {
    await assert.rejects(startServer(x.w.g, { port, webRoot: x.webRoot }), /is in use/);
    const srv = await startServer(x.w.g, { port, anyPort: true, webRoot: x.webRoot });
    try {
      assert.notEqual(srv.port, port);
      assert.equal(JSON.parse(fs.readFileSync(path.join(x.w.g.paths.nexusDir, "server.json"), "utf8")).port, srv.port);
    } finally { await srv.close(); }
  } finally { await new Promise((resolve) => blocker.close(resolve)); await x.close(); }
});

test("only a server told to publish leaves a record", async () => {
  const x = await startWorld();
  try { assert.equal(liveRecord(x.w.g.repoRoot), null); } finally { await x.close(); }
});

test("serve --background leaves a record, keeps the token out of its log, and stops when asked", async () => {
  const galaxy = await makeGalaxy();
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [path.join(repoRoot, "dist", "cli", "main.js"), "serve", "--background", "--port", "0"], { cwd: galaxy.dir, env, stdio: ["ignore", "pipe", "pipe"] });
  let printed = "";
  child.stdout.on("data", (d) => { printed += d; }); child.stderr.on("data", (d) => { printed += d; });
  const exited = once(child, "exit");
  try {
    const r = await until("the record", () => liveRecord(galaxy.dir));
    assert.equal(r.pid, child.pid);
    const headers = { cookie: `nexus_token_${r.port}=${r.token}`, origin: `http://127.0.0.1:${r.port}`, "content-type": "application/json" };
    assert.equal((await rawRequest(r.port, { path: "/api/server", headers })).json.pid, child.pid);
    assert.equal((await rawRequest(r.port, { method: "POST", path: "/api/server/stop", headers, body: "{}" })).status, 202);
    assert.equal((await exited)[0], 0);
    assert.equal(liveRecord(galaxy.dir), null);
    assert.equal(fs.existsSync(path.join(userDir(), "servers", `${galaxyKey(galaxy.dir)}.json`)), false);
    const log = fs.readFileSync(path.join(userDir(), "logs", `${galaxyKey(galaxy.dir)}.log`), "utf8");
    assert.match(log, new RegExp(`port ${r.port}`));
    assert.ok(!log.includes(r.token) && !printed.includes(r.token), "the token is not written anywhere but the record");
  } finally { child.kill(); galaxy.cleanup(); }
});

test("serve --background writes why it could not start to its log", async () => {
  const galaxy = await makeGalaxy();
  fs.writeFileSync(path.join(galaxy.dir, ".nexus", "config.json"), "{ broken");
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [path.join(repoRoot, "dist", "cli", "main.js"), "serve", "--background"], { cwd: galaxy.dir, env, stdio: "ignore" });
  try {
    assert.equal((await once(child, "exit"))[0], 2);
    assert.match(fs.readFileSync(path.join(userDir(), "logs", `${galaxyKey(galaxy.dir)}.log`), "utf8"), /config\.json/);
  } finally { galaxy.cleanup(); }
});
