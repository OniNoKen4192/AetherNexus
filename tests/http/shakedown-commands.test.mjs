import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { append } from "../../dist/db/events.js";
import { startServer } from "../../dist/server/http/server.js";
import { runShakedown } from "../../dist/server/commands/shakedown.js";
import { landSystem } from "../../dist/server/commands/landing.js";
import { showSystem } from "../../dist/server/commands/system.js";
import { deliveredWorld, finding, scriptShakedown, shakedownReply } from "../fixtures/shakedown.mjs";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { rawRequest } from "./helpers.mjs";

async function serve(w) {
  const webRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-shake-http-"));
  const srv = await startServer(w.g, { port: 0, webRoot });
  const origin = `http://127.0.0.1:${srv.port}`;
  const api = (name, body) => rawRequest(srv.port, { method: "POST", path: `/api/commands/${name}`, headers: { cookie: `nexus_token_${srv.port}=${srv.token}`, origin, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { api, snapshot: () => rawRequest(srv.port, { path: "/api/snapshot", headers: { cookie: `nexus_token_${srv.port}=${srv.token}` } }), close: async () => { await srv.close(); fs.rmSync(webRoot, { recursive: true, force: true }); } };
}
const waitFor = async (fn) => { const end = Date.now() + 60000; for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error("timed out"); await new Promise((resolve) => setTimeout(resolve, 20)); } };

test("1 and 2 HTTP shakedown run launch, recording, refusals, validation and show", async () => {
  const w = await deliveredWorld(); scriptShakedown(w, w.systemId, shakedownReply()); const x = await serve(w);
  try {
    assert.equal((await x.api("shakedown.show", { systemId: w.systemId })).status, 409);
    assert.equal((await x.api("shakedown.run", {})).status, 400);
    assert.equal((await x.api("shakedown.run", { systemId: w.systemId, extra: true })).status, 400);
    const launched = await x.api("shakedown.run", { systemId: w.systemId }); assert.equal(launched.status, 202); assert.equal(launched.json.voyageId, `${w.systemId}/shakedown/1`);
    await waitFor(() => w.g.db.all("events.shakedownBySystem", { system_id: w.systemId }).some((row) => row.kind === "system.reviewed"));
    const shown = await x.api("shakedown.show", { systemId: w.systemId }); assert.equal(shown.status, 200); assert.match(shown.json.result.text, /^Shakedown of /);
  } finally { await x.close(); w.cleanup(); }
  const u = await worldWithStreams([{ id: "a", moons: [{ id: "a.01" }] }]); const ux = await serve(u); try { const r = await ux.api("shakedown.run", { systemId: u.systemId }); assert.equal(r.status, 409); assert.equal(r.json.error, "0 of 1 streams delivered: every stream delivers before the shakedown"); } finally { await ux.close(); u.cleanup(); }
});

test("3 HTTP landing passes, blocks, requires an overrule note, lands and refuses twice", async () => {
  const w = await deliveredWorld(); scriptShakedown(w, w.systemId, shakedownReply()); await runShakedown(w.g, { systemId: w.systemId }); const x = await serve(w);
  try { const r = await x.api("system.land", { systemId: w.systemId }); assert.equal(r.status, 200); assert.equal(r.json.result.outcome, "landed"); assert.equal(w.git("rev-parse", "main"), w.git("rev-parse", `system/${w.systemId}/integration`)); const again = await x.api("system.land", { systemId: w.systemId }); assert.equal(again.status, 409); assert.equal(again.json.error, `system ${w.systemId} has landed`); } finally { await x.close(); w.cleanup(); }
  const b = await deliveredWorld(); scriptShakedown(b, b.systemId, shakedownReply({ status: "PROBLEMS", findings: [finding(1)] })); await runShakedown(b.g, { systemId: b.systemId }); const bx = await serve(b);
  try { const blocked = await bx.api("system.land", { systemId: b.systemId }); assert.equal(blocked.status, 409); assert.equal(blocked.json.error, "the shakedown of Waterfall found 1 blocking problem: fix them and run the shakedown again, or land anyway with an overrule and a note"); const noNote = await bx.api("system.land", { systemId: b.systemId, overrule: true }); assert.equal(noNote.status, 409); assert.equal(noNote.json.error, "an overrule needs a note: say why the findings do not stop the landing"); const r = await bx.api("system.land", { systemId: b.systemId, overrule: true, note: "accepted risk" }); assert.equal(r.status, 200); assert.equal(r.json.result.outcome, "landed"); assert.equal(b.git("rev-parse", "main"), b.git("rev-parse", `system/${b.systemId}/integration`)); } finally { await bx.close(); b.cleanup(); }
});

test("4 snapshot exposes exact system views, landing config and shakedown role for ready, passed, awaiting merge and landed", async () => {
  for (const state of ["ready", "passed", "landed"]) {
    const w = await deliveredWorld(undefined, (c) => { c.roles.shakedown = ["fake"]; c.landing = { via: "merge", branch: "main", remote: "origin" }; });
    try {
      if (state !== "ready") { scriptShakedown(w, w.systemId, shakedownReply()); await runShakedown(w.g, { systemId: w.systemId }); }
      if (state === "landed") await landSystem(w.g, { systemId: w.systemId });
      const x = await serve(w); try { const snap = (await x.snapshot()).json; const actual = snap.systems.find((s) => s.id === w.systemId); const shown = showSystem(w.g, w.systemId); assert.deepEqual(actual.shakedown, shown.shakedown); assert.deepEqual(actual.landing, shown.landing); assert.deepEqual(actual.system_actions, shown.system_actions); assert.deepEqual(snap.landing, { via: "merge", branch: "main", remote: "origin" }); assert.deepEqual(snap.roles.shakedown, ["fake"]); } finally { await x.close(); }
    } finally { w.cleanup(); }
  }
  const w = await deliveredWorld(undefined, (c) => { c.landing = { via: "pull_request", branch: "main", remote: "origin" }; });
  const bare = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nexus-shake-origin-")));
  try {
    execFileSync("git", ["init", "-q", "--bare", bare]); w.git("remote", "add", "origin", bare); w.git("push", "-q", "origin", "main");
    w.g.hosting = { available: () => null, findPullRequest: () => null, openPullRequest: () => ({ number: 7, url: "https://example.test/pull/7" }), pullRequest: () => ({ state: "open", mergeCommit: null }) };
    scriptShakedown(w, w.systemId, shakedownReply()); await runShakedown(w.g, { systemId: w.systemId }); assert.equal((await landSystem(w.g, { systemId: w.systemId })).outcome, "awaiting_merge");
    const x = await serve(w); try { const actual = (await x.snapshot()).json.systems.find((s) => s.id === w.systemId); const shown = showSystem(w.g, w.systemId); assert.deepEqual(actual.shakedown, shown.shakedown); assert.deepEqual(actual.landing, shown.landing); assert.deepEqual(actual.system_actions, shown.system_actions); assert.equal(actual.landing.status, "awaiting_merge"); } finally { await x.close(); }
  } finally { w.cleanup(); fs.rmSync(bare, { recursive: true, force: true }); }
});

test("5 shakedown fuel wait appears only at highways while ready and disappears after passing", async () => {
  const w = await deliveredWorld(undefined, (c) => { c.automation.level = "highways"; c.providers.fake.pool = { kind: "window", reserve_floor: 0.1 }; });
  try {
    append(w.g.db, { kind: "fuel.reading", provider: "fake", payload: { window: "5h", used: 0.95, resets_at: new Date(Date.now() + 3600000).toISOString(), source: "reported" } });
    let x = await serve(w); let system; try { system = (await x.snapshot()).json.systems.find((s) => s.id === w.systemId); } finally { await x.close(); } assert.equal(system.waiting_on_fuel.provider, "fake"); assert.equal(system.hq_line, "waiting on fake fuel");
    w.g.config.automation.level = "roundabout"; assert.equal(w.g.config.automation.level, "roundabout"); x = await serve(w); try { system = (await x.snapshot()).json.systems.find((s) => s.id === w.systemId); } finally { await x.close(); } assert.equal(system.waiting_on_fuel, null);
    w.g.config.automation.level = "highways"; assert.equal(w.g.config.automation.level, "highways"); scriptShakedown(w, w.systemId, shakedownReply()); await runShakedown(w.g, { systemId: w.systemId, override: true }); x = await serve(w); try { system = (await x.snapshot()).json.systems.find((s) => s.id === w.systemId); } finally { await x.close(); } assert.equal(system.waiting_on_fuel, null);
  } finally { w.cleanup(); }
});
