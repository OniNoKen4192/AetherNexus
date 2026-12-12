// The course, end to end, through the server's HTTP surface and its own scheduler. From an empty frontier the owner asks
// for a course with a line about the product; the orchestrator's course sights two prospects and names an expedition of
// them; the owner sets it. At `highways` the fleet then opens, maps, delivers and tries each (the owner approves each map
// and lands each system), the expedition returns, and the scheduler has a second course plotted by itself: it carries
// the debrief and the server's own facts about the expedition. The owner sets that one too. The rules are tested where
// they live (tests/server/course*.test.mjs, scheduler-course.test.mjs, tests/http/course-commands.test.mjs); this is
// about the whole thing holding together. Fake provider only; the world starts at `manual`, so the scripts are written
// before any scheduler can act.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { systemIdFor } from "../../dist/server/commands/system.js";
import { startStreams } from "../fixtures/waterfall.mjs";
import { drawnWorld } from "../fixtures/map.mjs";
import { GREEN_SUITE, scriptShakedown, shakedownReply } from "../fixtures/shakedown.mjs";
import { courseProspect, courseReply, scriptCourse } from "../fixtures/course.mjs";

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
/** Wait until course round `round` is the one waiting for the owner; the snapshot. */
async function courseReady(x, round) {
  return until(async () => {
    const shot = await snapshot(x);
    return shot.course.status === "ready" && shot.course.round === round ? shot : null;
  });
}

test("the owner asks for a course and sets it; the fleet works the expedition; at highways the next course is plotted by itself, with the debrief", async () => {
  const x = await startStreams([], fakeRoles, FAST);
  try {
    const w = x.w;
    const first = systemIdFor("first"); const second = systemIdFor("second");
    drawnWorld(w, first, [{ id: "a" }]); drawnWorld(w, second, [{ id: "b" }]);
    scriptShakedown(w, first, shakedownReply({ overview: "The first holds." }));
    scriptShakedown(w, second, shakedownReply({ overview: "The second holds." }));
    scriptCourse(w, courseReply({
      overview: "Lay the ground, then build on it.",
      prospects: [courseProspect("first", { title: "First", purpose: "Lay the ground.", buildsOn: [] }),
        courseProspect("second", { title: "Second", purpose: "Build on the ground.", buildsOn: ["first"] })],
      expedition: { prospects: ["first", "second"], why: "the second needs the first" },
    }), { round: 1 });
    scriptCourse(w, courseReply({
      debrief: "Both landed; the ground held and the second built on it without rework.",
      overview: "One more step on what landed.",
      prospects: [courseProspect("third", { title: "Third", purpose: "The next step.", buildsOn: ["second"] })],
      expedition: { prospects: ["third"], why: "it is the only one waiting" },
    }), { round: 2 });

    // An empty frontier: the owner asks for a course with a line about the product.
    const empty = await snapshot(x);
    assert.deepEqual([empty.course.status, empty.course_actions, empty.course_line, empty.frontier.frontier], ["none", ["plot_course"], "", []]);
    const plot = await ok(x, "course.plot", { text: "A ledger for a goblin market." });
    assert.equal(plot.status, 202);
    assert.equal(plot.json.voyageId, "galaxy/course/1");
    const ready = await courseReady(x, 1);
    assert.equal(ready.course_line, "a course is ready for you: 2 new prospects, an expedition of 2 (nexus course show)");
    assert.deepEqual(ready.course_actions, ["replot_course", "set_course", "discard_course"]);
    assert.equal(kind(x, "course.requested")[0].payload.text, "A ledger for a goblin market.");
    assert.equal(kind(x, "course.requested")[0].payload.asked_by, "owner");
    assert.deepEqual(ready.frontier.frontier, [], "a plotted course changes nothing until it is set");

    // The owner sets it: two prospects sighted and the expedition sent, in one go.
    const set = await ok(x, "course.set", {});
    assert.deepEqual(set.json.result, { edited: false, sectors: [], sighted: ["first", "second"], amended: [], dropped: [], ordered: false,
      expedition: { id: "E-1", prospects: ["first", "second"] } });
    assert.equal(kind(x, "system.created").length, 1, "only the fixture's own system exists: nothing opens at manual");
    await ok(x, "config.automation", { level: "highways" });

    // The fleet works the expedition; the owner approves each map and lands each system.
    assert.equal(await waitingFor(x, "approve the map of First", "first"), first);
    await ok(x, "map.approve", { systemId: first });
    assert.equal(await waitingFor(x, "land First", "first"), first);
    assert.equal((await ok(x, "system.land", { systemId: first })).json.result.outcome, "landed");
    assert.equal(await waitingFor(x, "approve the map of Second", "second"), second);
    await ok(x, "map.approve", { systemId: second });
    assert.equal(await waitingFor(x, "land Second", "second"), second);
    assert.equal(kind(x, "course.requested").length, 1, "no course is plotted while the expedition is out");
    assert.equal((await ok(x, "system.land", { systemId: second })).json.result.outcome, "landed");

    // The expedition returns, and the scheduler has the next course plotted by itself, once.
    await until(() => kind(x, "expedition.returned").length > 0);
    const next = await courseReady(x, 2);
    await delay(1000);   // five scheduler ticks
    assert.equal(kind(x, "expedition.returned").length, 1);
    const requests = kind(x, "course.requested");
    assert.equal(requests.length, 2, "one course per return");
    assert.deepEqual([requests[1].payload.asked_by, requests[1].payload.expedition_id], ["return", "E-1"]);
    const [, plotted] = kind(x, "course.plotted");
    assert.equal(plotted.payload.debrief, "Both landed; the ground held and the second built on it without rework.");
    assert.equal(plotted.payload.expedition_id, "E-1");
    assert.equal(plotted.payload.facts.expedition_id, "E-1");
    assert.deepEqual(plotted.payload.facts.prospects.map((p) => [p.id, p.outcome, p.shakedown]), [["first", "landed", "passed"], ["second", "landed", "passed"]]);
    assert.deepEqual(next.course.facts, plotted.payload.facts, "the page is given the server's own facts");
    assert.equal(next.course_line, "a course is ready for you: 1 new prospect, an expedition of 1 (nexus course show)");
    assert.ok(kind(x, "scheduler.acted").some((e) => e.payload.action === "plot_course"), "the scheduler plotted it");
    const shown = await ok(x, "course.show", {});
    assert.ok(shown.json.result.text.includes("The expedition, as recorded:"), "the facts come before the account");
    assert.ok(shown.json.result.text.indexOf("The expedition, as recorded:") < shown.json.result.text.indexOf("=== DEBRIEF ==="));

    // Setting is always the owner's. Back at manual, so the fleet leaves the new expedition alone and the test ends still.
    assert.equal(kind(x, "course.set").length, 1, "no rung sets a course");
    await ok(x, "config.automation", { level: "manual" });
    const again = await ok(x, "course.set", {});
    assert.deepEqual(again.json.result, { edited: false, sectors: [], sighted: ["third"], amended: [], dropped: [], ordered: false,
      expedition: { id: "E-2", prospects: ["third"] } });
    const last = await snapshot(x);
    assert.deepEqual([last.course.status, last.course.debrief_due, last.course_line], ["set", null, ""]);
    assert.deepEqual([last.expedition.id, last.expedition.status, last.expedition.prospects.map((p) => p.id)], ["E-2", "out", ["third"]]);

    // What the owner answered is on record as answered from the page.
    const decided = kind(x, "decision.resolved").map((e) => ({ ...w.g.db.get("decisions.byId", { id: e.payload.decision_id }) }));
    const owners = decided.filter((d) => d.kind === "set_course" || d.kind === "approve_map" || d.kind === "land");
    assert.deepEqual(owners.map((d) => [d.kind, d.target_id, d.outcome, d.via]).sort(), [
      ["approve_map", first, "approved", "page"], ["approve_map", second, "approved", "page"],
      ["land", first, "landed", "page"], ["land", second, "landed", "page"],
      ["set_course", "", "set", "page"], ["set_course", "", "set", "page"]].sort());
    assert.deepEqual(w.g.db.all("decisions.pending"), [], "no question is left open");

    await x.srv.close();
    const dump = dumpProjections(w.g.db); rebuild(w.g.db);
    assert.equal(dumpProjections(w.g.db), dump, "rebuild byte-equal");
  } finally { await x.close(); }
});
