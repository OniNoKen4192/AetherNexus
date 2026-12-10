// A system from its brief to the galaxy, through the server's HTTP surface and its own scheduler: the orchestrator
// draws the map, the owner approves it, the streams are surveyed, delivered and carried to Fleet HQ, the scheduler runs
// the shakedown by itself at `highways`, and the owner lands the system. The rules are tested where they live
// (tests/server/shakedown*.test.mjs, landing*.test.mjs, scheduler-shakedown.test.mjs); this is about the whole thing
// holding together, and about the one thing no rung does: landing. Fake provider only.
// The world starts at `manual`, so the scripts are written before any scheduler can act.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { startStreams } from "../fixtures/waterfall.mjs";
import { drawnWorld } from "../fixtures/map.mjs";
import { scriptShakedown, shakedownReply } from "../fixtures/shakedown.mjs";

const FAST = { server: { pollMs: 20, schedulerTickMs: 200 } };
// The suite stands in for the project's own: green only when both streams' work is in the tree it runs in.
const SUITE = `node -e "const fs=require('fs');for(const f of ['src/a/a.01.js','src/b/b.01.js']){if(!fs.existsSync(f)){console.log('not ok - '+f+' is missing');process.exit(1)}}console.log('ok - both streams are here')"`;
async function until(fn, ms = 240000) {
  const end = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`); await delay(20); }
}
const events = (x) => x.w.g.db.all("events.all").map(rowToEvent);
const kind = (x, k) => events(x).filter((e) => e.kind === k);
const post = (x, name, body) => x.api(`/api/commands/${name}`, { method: "POST", body });
async function ok(x, name, body) {
  const response = await post(x, name, body);
  assert.ok(response.status === 200 || response.status === 202, `${name}: ${response.status} ${response.text}`);
  return response;
}
async function system(x) {
  const response = await x.api("/api/snapshot"); assert.equal(response.status, 200);
  return response.json.systems.find((s) => s.id === x.w.systemId);
}

test("highways: the scheduler runs the shakedown by itself and never lands; the owner lands the system", async () => {
  const x = await startStreams([], { map: true, patch: (c) => { c.roles.shakedown = ["fake"]; c.shakedown = { suite_command: SUITE }; } }, FAST);
  try {
    const w = x.w;
    drawnWorld(w, w.systemId, [{ id: "a" }, { id: "b", deps: ["a"] }]);
    scriptShakedown(w, w.systemId, shakedownReply({ overview: "Both streams fit together." }));
    const before = w.git("rev-parse", "main");
    await ok(x, "config.automation", { level: "highways" });

    await until(async () => (await system(x)).map.status === "ready");
    await ok(x, "map.approve", { systemId: w.systemId });

    // No command is sent from here to the result: surveys, deliveries, customs, docks, transfers, the shakedown.
    const reviewed = await until(() => kind(x, "system.reviewed")[0]);
    assert.equal(reviewed.payload.result, "passed");
    assert.equal(kind(x, "suite.ran").at(-1).payload.passed, true);
    assert.ok(kind(x, "scheduler.acted").some((e) => e.payload.action === "shakedown"), "the scheduler ran it");
    const ready = await until(async () => { const s = await system(x); return s.shakedown.status === "passed" ? s : null; });
    assert.deepEqual([ready.hq_line, ready.system_actions, ready.shakedown.stale], ["shakedown passed: ready to land", ["shakedown", "land"], false]);

    // A passed system waits for its owner, at every rung.
    await delay(1000);   // five scheduler ticks
    assert.equal(kind(x, "system.landed").length, 0, "no rung lands a system");
    assert.equal(kind(x, "landing.opened").length, 0);
    assert.equal(kind(x, "system.reviewed").length, 1, "one shakedown for one pair of commits");
    assert.equal(w.git("rev-parse", "main"), before, "the galaxy has not moved");

    const landed = await ok(x, "system.land", { systemId: w.systemId });
    assert.equal(landed.status, 200);
    const hq = w.g.git.revParse(`system/${w.systemId}/integration`);
    assert.deepEqual([landed.json.result.outcome, landed.json.result.via, landed.json.result.branch, landed.json.result.sha], ["landed", "merge", "main", hq]);
    assert.equal(w.git("rev-parse", "main"), hq, "the galaxy's branch is at Fleet HQ's head");
    for (const rel of ["src/a/a.01.js", "src/b/b.01.js"]) assert.ok(fs.existsSync(path.join(w.dir, rel)), `the owner's folder holds ${rel}`);
    const [record] = kind(x, "system.landed");
    const after = await system(x);
    assert.deepEqual([after.status, after.landing.status, after.hq_line, after.system_actions], ["landed", "landed", `landed ${record.ts.slice(0, 10)}`, []]);

    // A landed system is finished: nothing more is planned or accepted there.
    const count = events(x).length;
    await delay(700);
    assert.equal(events(x).length, count, "the scheduler leaves a landed system alone");
    assert.equal((await post(x, "shakedown.run", { systemId: w.systemId })).status, 409);
    assert.equal((await post(x, "system.land", { systemId: w.systemId })).status, 409);
    assert.deepEqual(w.g.db.all("decisions.pending"), [], "no question is left open");

    await x.srv.close();
    const dump = dumpProjections(w.g.db); rebuild(w.g.db);
    assert.equal(dumpProjections(w.g.db), dump, "rebuild byte-equal");
  } finally { await x.close(); }
});
