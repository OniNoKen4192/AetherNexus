import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { makeGalaxy } from "../helpers.mjs";
import { worldWithMoon } from "../fixtures/world.mjs";
import { rawRequest } from "../http/helpers.mjs";
import { startHome } from "../../dist/home/server.js";
import { addGalaxy, listGalaxies, removeGalaxy } from "../../dist/home/list.js";
import { liveRecord } from "../../dist/home/records.js";
import { stopGalaxyServer } from "../../dist/home/galaxies.js";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, read, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(50)) { const value = await read(); if (value) return value; }
  assert.fail(`timed out waiting for ${what}`);
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const remove = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });

/** A start program on a free port, with a page of its own and a machine check that runs no program. */
async function home(body, opts = {}) {
  const webRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-home-web-"));
  fs.writeFileSync(path.join(webRoot, "home.html"), "<!doctype html><title>start page</title>");
  fs.writeFileSync(path.join(webRoot, "index.html"), "<!doctype html><title>bridge</title>");
  const closes = [];
  const srv = await startHome({ port: 0, webRoot, machine: async () => [{ id: "git", name: "Git", state: "ready", detail: "2.48.1" }], onClose: () => closes.push(1), ...opts });
  const origin = `http://127.0.0.1:${srv.port}`;
  const cookie = `nexus_token_${srv.port}=${srv.token}`;
  const get = (p) => rawRequest(srv.port, { path: p, headers: { cookie } });
  const post = (p, value = {}, headers = {}) => rawRequest(srv.port, { method: "POST", path: p, headers: { cookie, origin, "content-type": "application/json", ...headers }, body: JSON.stringify(value) });
  try { await body({ srv, origin, cookie, get, post, closes }); }
  finally { await srv.close(); remove(webRoot); }
}
/** A galaxy folder that child processes can use; its server is gone afterwards, whatever happened. */
async function withGalaxy(body, make = makeGalaxy) {
  const { g, dir } = await make();
  g.close();
  try { await body(dir); }
  finally {
    const left = liveRecord(dir);
    if (left !== null) { try { process.kill(left.pid); } catch { /* gone */ } await until("the server's end", () => !alive(left.pid)); }
    for (const galaxy of listGalaxies()) removeGalaxy(galaxy.key);
    remove(dir);
  }
}

const POSTS = ["/api/galaxies/add", "/api/galaxies/remove", "/api/galaxies/open", "/api/galaxies/stop", "/api/home/close"];
const GETS = ["/api/home", "/api/galaxies", "/api/machine", "/api/folders"];

test("every route refuses a request without the token, and every POST one from another origin", async () => {
  await home(async ({ srv, origin, post, closes }) => {
    for (const p of GETS) assert.equal((await rawRequest(srv.port, { path: p })).status, 401, p);
    for (const p of POSTS) {
      assert.equal((await rawRequest(srv.port, { method: "POST", path: p, headers: { origin, "content-type": "application/json" }, body: "{}" })).status, 401, p);
      assert.equal((await post(p, {}, { origin: "http://evil.example" })).status, 403, p);
      assert.equal((await post(p, {}, { origin: "" })).status, 403, p);
    }
    assert.equal((await rawRequest(srv.port, { path: "/", headers: { host: "evil.example" } })).status, 403);
    assert.deepEqual(closes, []);
  });
});

test("the URL signs a browser in and / is the start page", async () => {
  await home(async ({ srv, get }) => {
    const signedIn = await rawRequest(srv.port, { path: new URL(srv.url).pathname + new URL(srv.url).search });
    assert.equal(signedIn.status, 302);
    assert.equal(signedIn.headers.location, "/");
    assert.match(signedIn.headers["set-cookie"][0], new RegExp(`^nexus_token_${srv.port}=${srv.token}; HttpOnly; SameSite=Strict; Path=/$`));
    const wrong = await rawRequest(srv.port, { path: "/?token=wrong" });
    assert.equal(wrong.status, 403);
    assert.ok(!wrong.text.includes(srv.token));
    assert.match((await get("/")).text, /start page/);
    assert.equal((await get("/api/nothing")).status, 404);
    assert.deepEqual((await get("/api/home")).json, { pid: process.pid });
  });
});

test("the machine check is asked afresh each time, and a failure inside is a plain 500", async () => {
  let asked = 0;
  await home(async ({ get }) => {
    assert.deepEqual((await get("/api/machine")).json, { machine: [{ n: 1 }] });
    assert.deepEqual((await get("/api/machine")).json, { machine: [{ n: 2 }] });
    const write = process.stderr.write; process.stderr.write = () => true;
    let broken;
    try { broken = await get("/api/machine"); } finally { process.stderr.write = write; }
    assert.equal(broken.status, 500);
    assert.deepEqual(broken.json, { error: "internal error" });
  }, { machine: async () => { asked += 1; if (asked === 3) throw new Error("secret detail"); return [{ n: asked }]; } });
});

test("bad bodies are refused before anything happens", async () => {
  await home(async ({ post }) => {
    assert.equal((await post("/api/galaxies/add", {}, { "content-type": "text/plain" })).status, 415);
    assert.equal((await post("/api/galaxies/add", [])).status, 400);
    assert.deepEqual((await post("/api/galaxies/add", {})).json, { error: "'path' must be a string" });
    for (const p of ["remove", "open", "stop"]) assert.deepEqual((await post(`/api/galaxies/${p}`, { key: 1 })).json, { error: "'key' must be a string" });
    assert.deepEqual((await post("/api/galaxies/stop", { key: "x", abortFlights: "yes" })).json, { error: "'abortFlights' must be a boolean" });
    const unknown = await post("/api/galaxies/open", { key: "x" });
    assert.equal(unknown.status, 409);
    assert.deepEqual(unknown.json, { error: "that galaxy is not on the list" });
  });
});

test("folders are listed with the drives; a folder that is no galaxy is refused with its reason", async () => {
  await withGalaxy(async (dir) => {
    await home(async ({ get, post }) => {
      const listed = await get(`/api/folders?path=${encodeURIComponent(path.dirname(dir))}`);
      assert.equal(listed.status, 200);
      assert.equal(listed.json.folders.find((f) => f.name === path.basename(dir)).galaxy, true);
      assert.ok(listed.json.drives.length > 0);
      assert.equal((await get("/api/folders")).json.path, path.resolve(os.homedir()));
      assert.equal((await get("/api/folders?path=")).json.path, path.resolve(os.homedir()));
      assert.equal((await get(`/api/folders?path=${encodeURIComponent(path.join(dir, "nowhere"))}`)).status, 409);
      const refused = await post("/api/galaxies/add", { path: path.dirname(dir) });
      assert.equal(refused.status, 409);
      assert.match(refused.json.error, /is not a galaxy/);
    });
  });
});

test("a galaxy is added, opened, not removed while it runs, stopped and removed", async () => {
  await withGalaxy(async (dir) => {
    await home(async ({ get, post }) => {
      const { galaxy } = (await post("/api/galaxies/add", { path: dir })).json;
      assert.equal((await get("/api/galaxies")).json.galaxies[0].state, "stopped");
      const opened = await post("/api/galaxies/open", { key: galaxy.key });
      assert.equal(opened.status, 200);
      const record = liveRecord(dir);
      assert.equal(opened.json.url, `http://127.0.0.1:${record.port}/?token=${record.token}`);
      const row = await get("/api/galaxies");
      assert.equal(row.json.galaxies[0].state, "running");
      assert.ok(!row.text.includes(record.token), "the list does not carry a galaxy's token");
      const refused = await post("/api/galaxies/remove", { key: galaxy.key });
      assert.equal(refused.status, 409);
      assert.deepEqual(refused.json, { error: `${galaxy.name} is running: stop it first` });
      assert.deepEqual((await post("/api/galaxies/stop", { key: galaxy.key })).json, { stopped: true });
      assert.deepEqual((await post("/api/galaxies/remove", { key: galaxy.key })).json, { removed: true });
      assert.deepEqual((await get("/api/galaxies")).json, { galaxies: [] });
      assert.ok(fs.existsSync(path.join(dir, ".nexus", "config.json")), "its files stay");
    });
  });
});

test("with a ship in flight a stop is refused with the count, and goes through when accepted", async () => {
  await withGalaxy(async (dir) => {
    const { key } = addGalaxy(dir);
    await home(async ({ post }) => {
      await post("/api/galaxies/open", { key });
      const r = liveRecord(dir);
      const sent = await rawRequest(r.port, { method: "POST", path: "/api/commands/delivery.send", headers: { cookie: `nexus_token_${r.port}=${r.token}`, origin: `http://127.0.0.1:${r.port}`, "content-type": "application/json" }, body: JSON.stringify({ taskId: "T1" }) });
      assert.equal(sent.status, 202);
      const refused = await post("/api/galaxies/stop", { key });
      assert.equal(refused.status, 409);
      assert.deepEqual(refused.json, { error: "1 ship is in flight: stopping ends its flight", inFlight: 1 });
      assert.deepEqual((await post("/api/galaxies/stop", { key, abortFlights: true })).json, { stopped: true });
      await until("the process to end", () => !alive(r.pid));   // it still holds its folder while it ends: the cleanup would meet EBUSY
    });
  }, () => worldWithMoon("slow"));
});

test("closing is answered first, and a running galaxy keeps running", async () => {
  await withGalaxy(async (dir) => {
    const { key } = addGalaxy(dir);
    await home(async ({ srv, post, closes }) => {
      await post("/api/galaxies/open", { key });
      const closed = await post("/api/home/close");
      assert.equal(closed.status, 202);
      assert.deepEqual(closed.json, { closing: true });
      await until("onClose", () => closes.length === 1);
      await srv.close();
      await assert.rejects(rawRequest(srv.port, { path: "/" }));
    });
    const r = liveRecord(dir);
    assert.equal((await rawRequest(r.port, { path: "/api/ping", headers: { cookie: `nexus_token_${r.port}=${r.token}` } })).status, 200);
    assert.deepEqual(await stopGalaxyServer(key, { abortFlights: false }), { stopped: true });
  });
});

test("a taken port is replaced by a free one", async () => {
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  try { await home(async ({ srv, get }) => { assert.notEqual(srv.port, blocker.address().port); assert.equal((await get("/api/home")).status, 200); }, { port: blocker.address().port }); }
  finally { await new Promise((resolve) => blocker.close(resolve)); }
});
