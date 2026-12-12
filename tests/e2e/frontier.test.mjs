// An expedition of two prospects, the second building on the first, through the server's HTTP surface and its own
// scheduler at `highways`: the fleet opens each prospect as a system in turn, maps, surveys, delivers and tries it, and
// the only things the owner does are the two the fleet never does: approve each map and land each system, taken from
// the expedition's waiting list as it appears. The rules are tested where they live (tests/server/frontier.test.mjs,
// expedition.test.mjs, prospect-open.test.mjs, scheduler-frontier.test.mjs); this is about the whole thing holding
// together. Fake provider only. The world starts at `manual`, so the scripts are written before any scheduler can act.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { systemIdFor } from "../../dist/server/commands/system.js";
import { startStreams } from "../fixtures/waterfall.mjs";
import { drawnWorld } from "../fixtures/map.mjs";
import { GREEN_SUITE, scriptShakedown, shakedownReply } from "../fixtures/shakedown.mjs";
import { courseReply, scriptCourse } from "../fixtures/course.mjs";

const FAST = { server: { pollMs: 20, schedulerTickMs: 200 } };
const fakeRoles = (c) => {
  c.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["fake"], shakedown: ["fake"], course: ["fake"] };
  c.shakedown = { suite_command: GREEN_SUITE };
};
async function until(fn, ms = 300000) {
  const end = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`); await delay(20); }
}
const events = (x) => x.w.g.db.all("events.all").map(rowToEvent);
const kind = (x, k) => events(x).filter((e) => e.kind === k);
const post = (x, name, body) => x.api(`/api/commands/${name}`, { method: "POST", body: { ...body, via: "page" } });
async function ok(x, name, body) {
  const response = await post(x, name, body);
  assert.ok(response.status === 200 || response.status === 202, `${name}: ${response.status} ${response.text}`);
  return response;
}
async function snapshot(x) { const response = await x.api("/api/snapshot"); assert.equal(response.status, 200); return response.json; }
/** Wait until the expedition's first waiting entry starts with `words`; the system it is about. */
async function waitingFor(x, words, prospectId) {
  return until(async () => {
    const expedition = (await snapshot(x)).expedition;
    if (!expedition || !(expedition.waiting_on_owner[0] ?? "").startsWith(words)) return null;
    return expedition.prospects.find((p) => p.id === prospectId)?.system_id ?? null;
  });
}

test("highways: an expedition of two prospects is opened, worked and returned; the owner only approves each map and lands each system", async () => {
  const x = await startStreams([], fakeRoles, FAST);
  try {
    const w = x.w;
    const first = systemIdFor("first"); const second = systemIdFor("second");
    drawnWorld(w, first, [{ id: "a" }]); drawnWorld(w, second, [{ id: "b" }]);
    scriptShakedown(w, first, shakedownReply({ overview: "The first holds." }));
    scriptShakedown(w, second, shakedownReply({ overview: "The second holds." }));
    scriptCourse(w, courseReply({ debrief: "Both landed.", overview: "Nothing more for now." }));

    await ok(x, "prospect.sight", { id: "first", title: "First", purpose: "Lay the ground." });
    await ok(x, "prospect.sight", { id: "second", title: "Second", purpose: "Build on the ground.", buildsOn: ["first"] });
    const sent = await ok(x, "expedition.set_out", { prospects: ["first", "second"] });
    assert.deepEqual(sent.json.result, { id: "E-1", prospects: ["first", "second"] });
    assert.equal(kind(x, "system.created").length, 1, "only the fixture's own system exists: nothing opens at manual");
    await ok(x, "config.automation", { level: "highways" });

    // The first prospect: the fleet opens it and draws its map; the owner approves, then lands.
    assert.equal(await waitingFor(x, "approve the map of First", "first"), first);
    await ok(x, "map.approve", { systemId: first });
    assert.equal(await waitingFor(x, "land First", "first"), first);
    assert.equal(kind(x, "prospect.opened").length, 1, "the second waits for the first to land");
    assert.equal((await ok(x, "system.land", { systemId: first })).json.result.outcome, "landed");
    const afterFirst = w.git("rev-parse", "main");

    // The second: opened by the fleet only now, cut from what the first landing left.
    assert.equal(await waitingFor(x, "approve the map of Second", "second"), second);
    const [, openedSecond] = kind(x, "prospect.opened"); const [landedFirst] = kind(x, "system.landed");
    assert.equal(openedSecond.payload.id, "second");
    assert.ok(openedSecond.id > landedFirst.id, "the second prospect was opened after the first system landed");
    assert.equal(w.g.db.get("systems.byId", { id: second }).base_sha, afterFirst);
    await ok(x, "map.approve", { systemId: second });
    assert.equal(await waitingFor(x, "land Second", "second"), second);
    assert.equal(kind(x, "expedition.returned").length, 0);
    assert.equal((await ok(x, "system.land", { systemId: second })).json.result.outcome, "landed");

    // The expedition returns by itself, once.
    await until(() => kind(x, "expedition.returned").length > 0);
    await delay(1000);   // five scheduler ticks
    assert.equal(kind(x, "expedition.returned").length, 1);
    const shot = await snapshot(x);
    assert.deepEqual([shot.expedition.id, shot.expedition.status, shot.expedition.landed, shot.expedition.waiting_on_owner], ["E-1", "returned", 2, []]);
    assert.deepEqual(shot.expedition.prospects.map((p) => [p.id, p.state]), [["first", "landed"], ["second", "landed"]]);
    assert.deepEqual(shot.frontier.frontier, []);
    for (const rel of ["src/a/a.01.js", "src/b/b.01.js"]) assert.ok(fs.existsSync(path.join(w.dir, rel)), `the owner's folder holds ${rel}`);
    assert.equal(w.git("rev-parse", "main"), w.g.git.revParse(`system/${second}/integration`), "the galaxy's branch is at the second Fleet HQ's head");

    // What the owner answered is on record as answered from the page; the fleet's own answers are not.
    const decided = kind(x, "decision.resolved").map((e) => ({ ...w.g.db.get("decisions.byId", { id: e.payload.decision_id }) }));
    const owners = decided.filter((d) => d.kind === "approve_map" || d.kind === "land");
    assert.deepEqual(owners.map((d) => [d.kind, d.target_id, d.via]).sort(), [
      ["approve_map", first, "page"], ["approve_map", second, "page"], ["land", first, "page"], ["land", second, "page"]].sort());
    // At `highways` the return has a course plotted unasked (tests/e2e/course.test.mjs follows it); setting it is the owner's.
    await until(() => w.g.db.all("decisions.pending").length > 0);
    await delay(1000);   // five scheduler ticks: one course per return
    assert.deepEqual(w.g.db.all("decisions.pending").map((d) => [d.kind, d.target_kind]), [["set_course", "galaxy"]], "the only open question is the course the return brought");
    assert.equal(kind(x, "course.requested").length, 1);
    assert.deepEqual(kind(x, "scheduler.acted").filter((e) => e.payload.action === "open_prospect").map((e) => e.payload.prospect_id), ["first", "second"]);

    await x.srv.close();
    const dump = dumpProjections(w.g.db); rebuild(w.g.db);
    assert.equal(dumpProjections(w.g.db), dump, "rebuild byte-equal");
  } finally { await x.close(); }
});

test("manual: nothing opens by itself; opening a prospect by hand sends an expedition of one", async () => {
  const x = await startStreams([], fakeRoles, FAST);
  try {
    const w = x.w;
    await ok(x, "prospect.sight", { id: "solo", title: "Solo", purpose: "One thing." });
    await delay(1000);   // five scheduler ticks
    assert.equal(kind(x, "system.created").length, 1, "only the fixture's own system");
    assert.deepEqual((await snapshot(x)).frontier_actions, ["set_out"]);
    const opened = await ok(x, "prospect.open", { id: "solo" });
    assert.deepEqual([opened.json.result.id, opened.json.result.systemId, opened.json.result.from], ["solo", systemIdFor("solo"), "main tree"]);
    const shot = await snapshot(x);
    assert.deepEqual([shot.expedition.id, shot.expedition.status, shot.expedition.prospects.map((p) => [p.id, p.state, p.system_id])],
      ["E-1", "out", [["solo", "opened", systemIdFor("solo")]]]);
    assert.equal(kind(x, "expedition.set_out")[0].payload.via, "page");
    await delay(600);
    assert.equal(kind(x, "voyage.launched").length, 0, "at manual no map is drawn unasked");
    await x.srv.close();
    const dump = dumpProjections(w.g.db); rebuild(w.g.db);
    assert.equal(dumpProjections(w.g.db), dump, "rebuild byte-equal");
  } finally { await x.close(); }
});
