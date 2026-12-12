// The brief and the split end to end, through the server's HTTP surface and its own scheduler at `highways`: a prospect is
// opened by the fleet, the orchestrator's first map holds four streams in two groups, the owner splits it (keep a and b),
// approves the smaller map, and the rest is sighted as a prospect of its own, first on the frontier. The fleet then works
// and tries the smaller system, the owner lands it and the expedition returns, while the rest waits on the frontier:
// no rung splits a map and no rung opens a prospect outside an expedition. The rules are tested where they live
// (tests/validate/map-check.test.mjs, tests/server/map-brief.test.mjs, map-split.test.mjs, map-split-approve.test.mjs,
// scheduler-map.test.mjs); this is about the whole thing holding together. Fake provider only. The world starts at
// `manual`, so the scripts are written before any scheduler can act.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { systemIdFor } from "../../dist/server/commands/system.js";
import { startStreams } from "../fixtures/waterfall.mjs";
import { drawnWorld, mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";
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
const waitingOn = (x, words) => until(async () => ((await snapshot(x)).expedition?.waiting_on_owner[0] ?? "").startsWith(words));
const stream = (id, deps = []) => mapStream(id, { deps, provides: `src/${id}/ and what it exports` });

test("highways: the owner splits a prospect's map, approves the smaller one, and the rest waits first on the frontier", async () => {
  const x = await startStreams([], fakeRoles, FAST);
  try {
    const w = x.w;
    const one = systemIdFor("one");
    // Surveys and deliveries for the two streams that will be kept; then the first drawing's reply: all four streams.
    drawnWorld(w, one, [{ id: "a" }, { id: "b", deps: ["a"] }]);
    scriptMap(w, one, mapReply({ brief: "Build all four.", overview: "4 streams.",
      streams: [stream("a"), stream("b", ["a"]), stream("c"), stream("d", ["c"])] }));
    scriptShakedown(w, one, shakedownReply({ overview: "The smaller system holds." }));
    scriptCourse(w, courseReply({ debrief: "One landed, smaller than sighted.", overview: "Nothing more for now." }));

    await ok(x, "prospect.sight", { id: "later", title: "Later", purpose: "Something for another day." });
    await ok(x, "prospect.sight", { id: "one", title: "One", purpose: "Build four things." });
    await ok(x, "expedition.set_out", { prospects: ["one"] });
    await ok(x, "config.automation", { level: "highways" });

    // The fleet opens the prospect and draws; the map could be split, and the fleet leaves that to the owner.
    await waitingOn(x, "approve or split the map of One");
    const waiting = (await snapshot(x)).systems.find((s) => s.id === one);
    assert.equal(waiting.hq_line, "map ready for approval (could be split)");
    assert.equal(waiting.map.brief, "Build all four.");
    assert.deepEqual(waiting.map.split_choices.map((c) => c.keep), [["a", "b"], ["c", "d"]]);
    assert.ok(waiting.map_actions.includes("split_map"));
    await delay(1000);   // five scheduler ticks: nothing splits, approves or draws again by itself
    assert.equal(kind(x, "map.set_aside").length, 0);
    assert.equal(kind(x, "map.drawn").length, 1);

    // The owner splits: keep a and b. The drawing comes back smaller and names the prospect for the rest.
    scriptMap(w, one, mapReply({ brief: "Build a and b.", overview: "2 streams.", streams: [stream("a"), stream("b", ["a"])],
      prospect: { id: "one-rest", title: "The rest of One", purpose: "Build c and d.", buildsOn: "this" } }));
    assert.equal((await ok(x, "map.split", { systemId: one, keep: ["a", "b"], note: "ship a and b first" })).status, 202);
    await waitingOn(x, "approve the map of One");
    const smaller = (await snapshot(x)).systems.find((s) => s.id === one);
    assert.equal(smaller.hq_line, "map ready for approval (split: one-rest goes to the frontier)");
    assert.equal(smaller.map.brief, "Build a and b.");
    assert.deepEqual(smaller.map.split.kept, ["a", "b"]);
    assert.equal(smaller.map.split.note, "ship a and b first");
    assert.equal(smaller.map.split.prospect.id, "one-rest");
    assert.equal(smaller.map_actions.includes("split_map"), false, "a split map is not split again");
    assert.equal(kind(x, "prospect.sighted").some((e) => e.payload.id === "one-rest"), false, "nothing is sighted before the approval");
    const shown = (await ok(x, "map.show", { systemId: one })).json.result;
    const text = typeof shown === "string" ? shown : shown.text;
    assert.match(text, /=== BRIEF ===\r?\nBuild a and b\./);
    assert.match(text, /=== PROSPECT one-rest ===/);

    // The approval: the brief becomes the system's, the two planets are assigned, the rest is sighted first on the frontier.
    const approved = (await ok(x, "map.approve", { systemId: one })).json.result;
    assert.deepEqual([approved.assigned, approved.sighted], [["a", "b"], "one-rest"]);
    assert.equal(w.g.db.get("systems.byId", { id: one }).brief, "Build a and b.");
    const sighted = kind(x, "prospect.sighted").find((e) => e.payload.id === "one-rest");
    assert.deepEqual([sighted.payload.title, sighted.payload.purpose, sighted.payload.builds_on, sighted.payload.split_from],
      ["The rest of One", "Build c and d.", ["one"], "one"]);
    const after = await snapshot(x);
    assert.deepEqual(after.frontier.frontier.map((p) => p.id), ["one-rest", "later"]);
    assert.deepEqual(after.expedition.prospects.map((p) => p.id), ["one"]);
    assert.deepEqual(after.systems.find((s) => s.id === one).planets.filter((p) => p.body_status === "assigned").map((p) => p.stream_id).sort(), ["a", "b"]);

    // The fleet does the rest of the smaller system; the owner lands it and the expedition returns.
    await waitingOn(x, "land One");
    assert.equal((await ok(x, "system.land", { systemId: one })).json.result.outcome, "landed");
    await until(() => kind(x, "expedition.returned").length > 0);
    await delay(1000);   // five scheduler ticks: the rest stays where it is
    const end = await snapshot(x);
    assert.deepEqual([end.expedition.status, end.expedition.landed, end.expedition.waiting_on_owner], ["returned", 1, []]);
    assert.deepEqual(end.frontier.frontier.map((p) => [p.id, p.state]), [["one-rest", "sighted"], ["later", "sighted"]]);
    assert.equal(kind(x, "prospect.opened").length, 1, "the fleet opens nothing outside an expedition");
    for (const rel of ["src/a/a.01.js", "src/b/b.01.js"]) assert.ok(fs.existsSync(path.join(w.dir, rel)), `the owner's folder holds ${rel}`);
    for (const rel of ["src/c", "src/d"]) assert.equal(fs.existsSync(path.join(w.dir, rel)), false, `${rel} was not built`);

    // The split and the approval are on record as the owner's, answered from the page.
    const decided = kind(x, "decision.resolved").map((e) => ({ ...w.g.db.get("decisions.byId", { id: e.payload.decision_id }) }));
    assert.deepEqual(decided.filter((d) => d.kind === "approve_map").map((d) => [d.outcome, d.via]), [["redrawn", "page"], ["approved", "page"]]);
    // At `highways` the return has a course plotted unasked (tests/e2e/course.test.mjs follows it); setting it is the owner's.
    await until(() => w.g.db.all("decisions.pending").length > 0);
    assert.deepEqual(w.g.db.all("decisions.pending").map((d) => [d.kind, d.target_kind]), [["set_course", "galaxy"]], "the only open question is the course the return brought");

    await x.srv.close();
    const dump = dumpProjections(w.g.db); rebuild(w.g.db);
    assert.equal(dumpProjections(w.g.db), dump, "rebuild byte-equal");
  } finally { await x.close(); }
});
