// Surveys end to end, through the server's HTTP surface and its own scheduler: a planet assigned with a mission and a
// territory is surveyed, its charted tasks are delivered, inspected, docked and carried to Fleet HQ. The rules are tested
// where they live (tests/server/survey*.test.mjs, scheduler-survey.test.mjs); these tests are about the whole thing
// holding together. Fake provider only (tests/fixtures/waterfall.mjs pins the roles).
// Every world starts at `manual`, so the survey scripts are written before any scheduler can send a survey ship.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { availableActions } from "../../dist/server/commands/query.js";
import { startStreams } from "../fixtures/waterfall.mjs";
import { chart, scriptSurvey, surveyReply } from "../fixtures/survey.mjs";

const FAST = { server: { pollMs: 20, schedulerTickMs: 200 } };
const A = { id: "a", survey: true, moons: [] };
const B = { id: "b", survey: true, dependsOn: ["a"], moons: [] };
async function until(fn, ms = 90000) {
  const end = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`); await delay(20); }
}
const events = (x) => x.w.g.db.all("events.all").map(rowToEvent);
const kind = (x, k, planetId) => events(x).filter((e) => e.kind === k && (planetId === undefined || e.planet_id === planetId));
const post = (x, name, body) => x.api(`/api/commands/${name}`, { method: "POST", body });
async function ok(x, name, body) {
  const response = await post(x, name, body);
  assert.ok(response.status === 200 || response.status === 202, `${name}: ${response.status} ${response.text}`);
  return response;
}
const rung = (x, level) => ok(x, "config.automation", { level });
const moon = (x, taskId) => x.w.g.db.get("moons.byTask", { task_id: taskId });
const planVoyages = (x, stream) => x.w.g.db.all("voyages.planByPlanet", { planet_id: x.w.planetOf(stream) });
const planLaunches = (x, stream) => kind(x, "voyage.launched", x.w.planetOf(stream)).filter((e) => e.payload.role === "plan");
const delivered = (x, stream) => kind(x, "planet.delivered", x.w.planetOf(stream)).length > 0;
const surveyed = (x, stream) => kind(x, "planet.surveyed", x.w.planetOf(stream)).length > 0;
const untracked = (x) => x.w.git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean);
const hqFile = (x, rel) => path.join(x.w.dir, ".nexus", "worktrees", x.w.systemId, "hq", rel);
async function planet(x, stream) {
  const response = await x.api("/api/snapshot"); assert.equal(response.status, 200);
  return response.json.systems.find((s) => s.id === x.w.systemId).planets.find((p) => p.stream_id === stream);
}
/** Delivery, customs and dock for one task, each asked for over HTTP as the owner's buttons do. */
async function landByHand(x, taskId) {
  assert.equal((await ok(x, "delivery.send", { taskId })).status, 202);
  await until(() => moon(x, taskId).status === "audited");
  assert.equal((await ok(x, "customs.send", { taskId })).status, 202);
  await until(() => availableActions(x.w.g, taskId, { ownPid: process.pid }).includes("dock"));
  assert.equal((await ok(x, "cargo.dock", { taskId })).status, 200);
  assert.equal(moon(x, taskId).status, "merged");
}
async function finish(x) {
  await x.srv.close();
  const before = dumpProjections(x.w.g.db); rebuild(x.w.g.db);
  assert.equal(dumpProjections(x.w.g.db), before, "rebuild byte-equal");
}

test("roundabout charts and lands two streams with no command after planet assign", async () => {
  const x = await startStreams([A, B], undefined, FAST);
  try {
    chart(x.w, "a", [{ id: "a.01" }, { id: "a.02", deps: ["a.01"] }]);
    chart(x.w, "b", [{ id: "b.01" }]);
    const head = x.w.g.git.headSha();
    await rung(x, "roundabout");   // the last command: everything below is the server's own doing
    await until(() => delivered(x, "b"), 180000);

    const all = events(x);
    const first = (pick) => all.find(pick)?.id;
    const aSurveyed = first((e) => e.kind === "planet.surveyed" && e.planet_id === x.w.planetOf("a"));
    const bSupplied = first((e) => e.kind === "planet.supplied" && e.planet_id === x.w.planetOf("b"));
    const bSurveyLaunched = first((e) => e.kind === "voyage.launched" && e.planet_id === x.w.planetOf("b") && e.payload.role === "plan");
    assert.ok(aSurveyed && bSupplied && bSurveyLaunched, "all three happened");
    assert.ok(aSurveyed < bSupplied && bSupplied < bSurveyLaunched, "a is surveyed, then b is supplied, then b is surveyed");

    for (const taskId of ["a.01", "a.02", "b.01"]) assert.equal(moon(x, taskId).status, "merged", taskId);
    for (const rel of ["src/a/a.01.js", "src/a/a.02.js", "src/b/b.01.js"]) assert.ok(fs.existsSync(hqFile(x, rel)), `Fleet HQ holds ${rel}`);

    assert.equal(x.w.g.git.headSha(), head, "the main tree's HEAD never moved");
    const loose = untracked(x);
    for (const taskId of ["a.01", "a.02", "b.01"]) assert.ok(loose.includes(`?? .nexus/specs/${taskId}.md`), `${taskId}'s spec is untracked`);
    assert.deepEqual(all.filter((e) => e.kind === "decision.opened"), [], "nobody was asked anything");
    assert.deepEqual([planLaunches(x, "a").length, planLaunches(x, "b").length], [1, 1], "one survey each");
    assert.equal((await planet(x, "a")).survey.status, "charted");
    await finish(x);
  } finally { await x.close(); }
});

test("at verdicts nothing is surveyed until the owner sends it; the first deliveries wait for the owner too", async () => {
  const x = await startStreams([A], undefined, FAST);
  try {
    chart(x.w, "a", [{ id: "a.01" }, { id: "a.02" }]);
    await rung(x, "verdicts");
    await delay(700);   // three scheduler ticks
    assert.equal(planLaunches(x, "a").length, 0, "no survey by itself at verdicts");
    assert.deepEqual((await planet(x, "a")).actions, ["survey"]);

    assert.equal((await ok(x, "survey.send", { planetId: x.w.planetOf("a") })).status, 202);
    await until(() => surveyed(x, "a"));
    await delay(700);
    assert.deepEqual([moon(x, "a.01").status, moon(x, "a.02").status], ["emitted", "emitted"], "the first deliveries wait for the owner");

    for (const taskId of ["a.01", "a.02"]) assert.equal((await ok(x, "delivery.send", { taskId })).status, 202);
    await until(() => delivered(x, "a"), 120000);   // customs, docks and the transfer are the server's at verdicts
    assert.deepEqual([moon(x, "a.01").status, moon(x, "a.02").status], ["merged", "merged"]);
    assert.equal(planLaunches(x, "a").length, 1);
    await finish(x);
  } finally { await x.close(); }
});

test("a rejected first survey is flown again at roundabout and charts on the second try", async () => {
  const x = await startStreams([A], undefined, FAST);
  try {
    chart(x.w, "a", [{ id: "a.01" }], "survey-a-good");
    scriptSurvey(x.w, "a", surveyReply({ status: null }), "survey-a", { rounds: { 2: "survey-a-good" } });
    await rung(x, "roundabout");
    await until(() => delivered(x, "a"), 120000);

    const rejected = kind(x, "survey.rejected", x.w.planetOf("a"));
    assert.equal(rejected.length, 1); assert.equal(rejected[0].payload.kind, "check");
    assert.equal(planLaunches(x, "a").length, 2, "the second survey was the server's own");
    assert.ok(rejected[0].id < kind(x, "planet.surveyed", x.w.planetOf("a"))[0].id);
    assert.deepEqual(events(x).filter((e) => e.kind === "decision.opened"), [], "one rejection asks nobody");
    assert.equal(moon(x, "a.01").status, "merged");
    await finish(x);
  } finally { await x.close(); }
});

test("a ground stop on the planet recalls a survey in flight; after the lift it is surveyed", async () => {
  const x = await startStreams([A], undefined, FAST);
  try {
    const reply = chart(x.w, "a", [{ id: "a.01" }], "survey-a-fast");
    // The first survey outlasts the recall poll (1 s); the one after the lift answers at once.
    fs.writeFileSync(path.join(x.w.scriptsDir, "survey-a.json"), JSON.stringify({
      name: "survey-a", role: "plan", rounds: { 2: "survey-a-fast" },
      steps: [{ delay_ms: 8000, usage: { input_tokens: 1, output_tokens: 1 } }, { done: { survey: reply } }],
    }));
    await rung(x, "roundabout");
    const first = await until(() => planVoyages(x, "a").find((v) => v.status === "launched" || v.status === "working"));

    await ok(x, "traffic.stop", { target: "planet", id: x.w.planetOf("a") });
    await until(() => x.w.g.db.get("voyages.byId", { id: first.id }).status === "recalled", 20000);
    await delay(700);
    assert.equal(planLaunches(x, "a").length, 1, "nothing is sent to a stopped planet");
    assert.equal(surveyed(x, "a"), false);
    assert.equal(x.w.g.db.get("ships.byId", { id: first.ship_id }).status, "idle");
    assert.equal((await planet(x, "a")).state.line, "ground stop");
    assert.deepEqual(events(x).filter((e) => e.kind === "decision.opened"), [], "a recall asks nobody");

    await ok(x, "traffic.resume", { target: "planet", id: x.w.planetOf("a") });
    await until(() => delivered(x, "a"), 120000);
    assert.equal(planLaunches(x, "a").length, 2);
    assert.equal(moon(x, "a.01").status, "merged");
    await finish(x);
  } finally { await x.close(); }
});

test("the owner cancels a charted task before any delivery at manual, and the rest of the stream lands", async () => {
  const x = await startStreams([A], undefined, FAST);
  try {
    chart(x.w, "a", [{ id: "a.01" }, { id: "a.02" }]);
    assert.equal((await ok(x, "survey.send", { planetId: x.w.planetOf("a") })).status, 202);
    await until(() => surveyed(x, "a"));
    assert.equal((await planet(x, "a")).state.line, "0 of 2 moons settled");

    assert.equal((await ok(x, "delivery.cancel", { taskId: "a.02" })).status, 200);
    assert.equal(moon(x, "a.02"), undefined, "the moon is free again");
    assert.equal((await planet(x, "a")).state.line, "0 of 1 moons settled");

    await landByHand(x, "a.01");
    const sent = await ok(x, "transfer.send", { planetId: x.w.planetOf("a") });
    assert.equal(sent.json.result.outcome, "docked");
    assert.ok(delivered(x, "a"));
    assert.ok(fs.existsSync(hqFile(x, "src/a/a.01.js"))); assert.ok(!fs.existsSync(hqFile(x, "src/a/a.02.js")));

    // surveyed once: the cancelled task does not make the planet ready for another survey
    const p = await planet(x, "a");
    assert.equal(p.survey.status, "charted"); assert.ok(!p.actions.includes("survey"));
    const again = await post(x, "survey.send", { planetId: x.w.planetOf("a") });
    assert.equal(again.status, 409); assert.match(again.text, /has been surveyed/);
    assert.equal(planLaunches(x, "a").length, 1);
    await finish(x);
  } finally { await x.close(); }
});
