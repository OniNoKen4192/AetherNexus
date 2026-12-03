import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { worldWithStreams, landMoon } from "../fixtures/waterfall.mjs";
import { idleShip } from "../fixtures/world.mjs";
import { append } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { planetState, planetActions } from "../../dist/server/commands/planets.js";
import { surveyView, pendingPlanetTree } from "../../dist/server/commands/survey-state.js";
import { showSystem } from "../../dist/server/commands/system.js";
import { planWithHolds } from "../../dist/server/scheduler/plan.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";

function stable(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); }
function launch(w, stream, ownerPid = process.pid) {
  const planetId = w.planetOf(stream); const ship = idleShip(w.g.db, "fake", "survey", "standard");
  const n = w.g.db.all("voyages.planByPlanet", { planet_id: planetId }).length + 1; const voyageId = `${ship.id}/${stream}/plan/${n}`;
  append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, planet_id: planetId, voyage_id: voyageId, ship_id: ship.id, provider: "fake",
    payload: { role: "plan", round: n, provider: "fake", ship_id: ship.id, worktree: w.dir, owner_pid: ownerPid } });
  return { planetId, shipId: ship.id, shipName: ship.name, voyageId };
}
function returned(w, run) {
  append(w.g.db, { kind: "voyage.returned", system_id: w.systemId, planet_id: run.planetId, voyage_id: run.voyageId, ship_id: run.shipId,
    payload: { role: "plan", report: { status: "CHARTED", raw: "ok" } } });
  append(w.g.db, { kind: "ship.released", system_id: w.systemId, planet_id: run.planetId, voyage_id: run.voyageId, ship_id: run.shipId,
    payload: { voyage_id: run.voyageId, outcome: "docked" } });
}
function reject(w, run, kind, findings) { returned(w, run); append(w.g.db, { kind: "survey.rejected", system_id: w.systemId, planet_id: run.planetId,
  payload: { voyage_id: run.voyageId, kind, findings } }); }
function delivered(w, stream) { append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf(stream),
  payload: { planet_sha: "d".repeat(40), hq_sha: "h".repeat(40), voyage_id: null } }); }

test("survey planet is ready for survey", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  const state = planetState(w.g, w.planetOf("a")); assert.equal(state.line, "ready for survey"); assert.deepEqual(planetActions(w.g, w.planetOf("a")), ["survey"]);
  assert.equal(state.survey.status, "none"); assert.equal(state.survey.unrecorded, false); stable(w);
} finally { w.cleanup(); } });

test("survey action respects assignment source, territory, and moons", async () => { const w = await worldWithStreams([
  { id: "hand", territory: ["src/hand/**"], moons: [] }, { id: "empty", territory: [], moons: [] }, { id: "busy", territory: ["src/busy/**"], moons: [{ id: "B1" }] },
]); try {
  assert.equal(planetState(w.g, w.planetOf("hand")).line, "no moons assigned"); assert.deepEqual(planetActions(w.g, w.planetOf("hand")), ["survey"]);
  assert.deepEqual(planetActions(w.g, w.planetOf("empty")), []); assert.deepEqual(planetActions(w.g, w.planetOf("busy")), []);
  assert.equal(planetState(w.g, w.planetOf("busy")).line, "0 of 1 moons settled"); stable(w);
} finally { w.cleanup(); } });

test("survey waits for dependencies and supplies", async () => { const w = await worldWithStreams([
  { id: "a", moons: [{ id: "A1" }] }, { id: "b", survey: true, dependsOn: ["a"], moons: [] },
]); try {
  assert.match(planetState(w.g, w.planetOf("b")).line, /^waiting on stream a/); assert.deepEqual(planetActions(w.g, w.planetOf("b")), []);
  await landMoon(w, "A1"); delivered(w, "a"); assert.equal(planetState(w.g, w.planetOf("b")).line, "waiting for supplies from Fleet HQ");
  assert.equal(planetActions(w.g, w.planetOf("b")).includes("survey"), false);
  append(w.g.db, { kind: "planet.supplied", system_id: w.systemId, planet_id: w.planetOf("b"), payload: { hq_sha: "h".repeat(40), voyage_id: null } });
  assert.equal(planetState(w.g, w.planetOf("b")).line, "ready for survey"); assert.deepEqual(planetActions(w.g, w.planetOf("b")), ["survey"]); stable(w);
} finally { w.cleanup(); } });

test("survey in flight reports ship and stale owner", async () => { const live = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  const run = launch(live, "a"); let state = planetState(live.g, run.planetId); assert.equal(state.survey.status, "in_flight");
  assert.equal(state.line, `survey in flight (${run.shipName})`); assert.equal(state.survey.stale, false); assert.deepEqual(planetActions(live.g, run.planetId), []); stable(live);
} finally { live.cleanup(); }
  const dead = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try { const run = launch(dead, "a", 2147483647);
    assert.equal(surveyView(dead.g, run.planetId).stale, true); stable(dead); } finally { dead.cleanup(); }
});

test("adrift survey reports reason and can retry", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  const run = launch(w, "a"); append(w.g.db, { kind: "voyage.adrift", system_id: w.systemId, planet_id: run.planetId, voyage_id: run.voyageId, ship_id: run.shipId,
    payload: { reason: "lost_signal", details: "far away" } }); append(w.g.db, { kind: "ship.adrift", system_id: w.systemId, planet_id: run.planetId,
      voyage_id: run.voyageId, ship_id: run.shipId, payload: { voyage_id: run.voyageId, outcome: "adrift" } });
  const state = planetState(w.g, run.planetId); assert.equal(state.survey.status, "adrift"); assert.equal(state.survey.reason, "lost_signal");
  assert.equal(state.line, "survey adrift: lost_signal"); assert.deepEqual(planetActions(w.g, run.planetId), ["survey"]); stable(w);
} finally { w.cleanup(); } });

test("check and concerns rejections report findings and streak", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  reject(w, launch(w, "a"), "check", ["bad one"]); let state = planetState(w.g, w.planetOf("a")); assert.equal(state.line, "survey rejected: bad one");
  assert.equal(state.survey.status, "rejected"); assert.equal(state.survey.kind, "check"); assert.deepEqual(state.survey.findings, ["bad one"]);
  assert.equal(state.survey.rejectionsInARow, 1); assert.deepEqual(planetActions(w.g, w.planetOf("a")), ["survey"]);
  reject(w, launch(w, "a"), "check", ["bad two"]); assert.equal(surveyView(w.g, w.planetOf("a")).rejectionsInARow, 2);
  reject(w, launch(w, "a"), "concerns", ["ask first"]); state = planetState(w.g, w.planetOf("a")); assert.equal(state.line, "survey raised concerns: ask first");
  assert.equal(state.survey.kind, "concerns"); assert.deepEqual(state.survey.findings, ["ask first"]); assert.equal(state.survey.rejectionsInARow, 0);
  assert.deepEqual(planetActions(w.g, w.planetOf("a")), ["survey"]); stable(w);
} finally { w.cleanup(); } });

test("out of fuel and recalled surveys preserve prior state", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  for (const kind of ["voyage.out_of_fuel", "voyage.recalled"]) { const run = launch(w, "a"); append(w.g.db, { kind, system_id: w.systemId, planet_id: run.planetId,
    voyage_id: run.voyageId, ship_id: run.shipId, payload: { reason: "test", details: "test" } }); append(w.g.db, { kind: "ship.released", system_id: w.systemId,
      planet_id: run.planetId, voyage_id: run.voyageId, ship_id: run.shipId, payload: { voyage_id: run.voyageId, outcome: kind.slice(7) } });
    assert.equal(surveyView(w.g, run.planetId).status, "none"); assert.equal(planetState(w.g, run.planetId).line, "ready for survey");
    assert.deepEqual(planetActions(w.g, run.planetId), ["survey"]); }
  reject(w, launch(w, "a"), "check", ["still bad"]); const run = launch(w, "a"); append(w.g.db, { kind: "voyage.recalled", system_id: w.systemId,
    planet_id: run.planetId, voyage_id: run.voyageId, ship_id: run.shipId, payload: { reason: "test" } }); append(w.g.db, { kind: "ship.released", system_id: w.systemId,
      planet_id: run.planetId, voyage_id: run.voyageId, ship_id: run.shipId, payload: { voyage_id: run.voyageId, outcome: "recalled" } });
  assert.equal(surveyView(w.g, run.planetId).status, "rejected"); assert.equal(planetState(w.g, run.planetId).line, "survey rejected: still bad"); stable(w);
} finally { w.cleanup(); } });

test("charted survey uses its event and remains charted with or without moons", async () => { const w = await worldWithStreams([
  { id: "busy", survey: true, moons: [{ id: "T1" }, { id: "T2" }] }, { id: "gone", survey: true, moons: [] },
]); try {
  for (const stream of ["busy", "gone"]) { const run = launch(w, stream); returned(w, run); append(w.g.db, { kind: "planet.surveyed", system_id: w.systemId,
    planet_id: run.planetId, payload: { voyage_id: run.voyageId, tasks: ["T1", "T2"], overview_path: `.nexus/${stream}.md` } });
    const state = planetState(w.g, run.planetId); assert.equal(state.survey.status, "charted"); assert.equal(state.survey.voyage_id, run.voyageId);
    assert.deepEqual(state.survey.tasks, ["T1", "T2"]); assert.equal(state.survey.overview_path, `.nexus/${stream}.md`);
    assert.equal(state.line, stream === "busy" ? "0 of 2 moons settled" : "no moons assigned"); assert.deepEqual(planetActions(w.g, run.planetId), []); }
  stable(w);
} finally { w.cleanup(); } });

test("system view reads chart overview only for assigned planets", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  const run = launch(w, "a"); returned(w, run); const relative = ".nexus/overview.md"; fs.writeFileSync(path.join(w.dir, relative), "overview text");
  append(w.g.db, { kind: "planet.surveyed", system_id: w.systemId, planet_id: run.planetId, payload: { voyage_id: run.voyageId, tasks: [], overview_path: relative } });
  let shown = showSystem(w.g, w.systemId); assert.equal(shown.planets.find((p) => p.id === run.planetId).survey.overview, "overview text");
  assert.equal(shown.planets.filter((p) => p.stage !== undefined).every((p) => p.survey), true); assert.equal(shown.planets.find((p) => p.stage === undefined).survey, undefined);
  fs.rmSync(path.join(w.dir, relative)); shown = showSystem(w.g, w.systemId); assert.equal(shown.planets.find((p) => p.id === run.planetId).survey.overview, null); stable(w);
} finally { w.cleanup(); } });

test("unrecorded return waits for a planet main-tree decision", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  const run = launch(w, "a"); returned(w, run); assert.equal(surveyView(w.g, run.planetId).status, "none"); assert.equal(surveyView(w.g, run.planetId).unrecorded, true);
  assert.deepEqual(planetActions(w.g, run.planetId), ["survey"]);
  append(w.g.db, { kind: "decision.opened", system_id: w.systemId, planet_id: run.planetId,
    payload: { kind: "main_tree_changed", target_kind: "planet", target_id: run.planetId, reasoning: "{}" } });
  assert.deepEqual(planetActions(w.g, run.planetId), []); assert.equal(planetState(w.g, run.planetId).line, "survey returned: answer the main-tree question first");
  assert.equal(pendingPlanetTree(w.g, run.planetId).id, w.g.db.all("decisions.pendingByTarget", { target_id: run.planetId })[0].id); stable(w);
} finally { w.cleanup(); } });

test("ground stop overrides survey state and actions", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  stopTraffic(w.g, { target: "planet", id: w.planetOf("a") }); assert.equal(planetState(w.g, w.planetOf("a")).line, "ground stop");
  assert.deepEqual(planetActions(w.g, w.planetOf("a")), []); stable(w);
} finally { w.cleanup(); } });

test("transfer and supply actions remain available", async () => { const w = await worldWithStreams([
  { id: "up", moons: [{ id: "U1" }] }, { id: "cargo", moons: [{ id: "C1" }] }, { id: "down", dependsOn: ["up"], moons: [{ id: "D1" }] },
]); try { await landMoon(w, "C1"); assert.deepEqual(planetActions(w.g, w.planetOf("cargo")), ["transfer"]);
  await landMoon(w, "U1"); delivered(w, "up"); assert.deepEqual(planetActions(w.g, w.planetOf("down")), ["supply"]); stable(w);
} finally { w.cleanup(); } });

test("roundabout scheduler plans the survey for a ready planet", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  assert.deepEqual(planWithHolds(w.g, { ownPid: process.pid, rung: "roundabout" }).actions.filter((action) => action.planetId === w.planetOf("a")),
    [{ action: "survey", taskId: "", first: false, planetId: w.planetOf("a") }]); stable(w);
} finally { w.cleanup(); } });

test("out of fuel after a rejection leaves the survey rejected", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  const first = launch(w, "a"); reject(w, first, "check", ["still bad"]); const second = launch(w, "a");
  append(w.g.db, { kind: "voyage.out_of_fuel", system_id: w.systemId, planet_id: second.planetId, voyage_id: second.voyageId, ship_id: second.shipId,
    payload: { reason: "test", details: "test" } });
  append(w.g.db, { kind: "ship.released", system_id: w.systemId, planet_id: second.planetId, voyage_id: second.voyageId, ship_id: second.shipId,
    payload: { voyage_id: second.voyageId, outcome: "out_of_fuel" } });
  const survey = surveyView(w.g, second.planetId); assert.equal(survey.status, "rejected"); assert.equal(survey.voyage_id, first.voyageId);
  assert.equal(survey.kind, "check"); assert.deepEqual(survey.findings, ["still bad"]); assert.equal(survey.rejectionsInARow, 1);
  assert.equal(planetState(w.g, second.planetId).line, "survey rejected: still bad"); assert.deepEqual(planetActions(w.g, second.planetId), ["survey"]); stable(w);
} finally { w.cleanup(); } });

test("ground stop overrides an adrift, a rejected, an in-flight and a charted survey", async () => { const w = await worldWithStreams([
  { id: "a", survey: true, moons: [] }, { id: "b", survey: true, moons: [] }, { id: "c", survey: true, moons: [] }, { id: "d", survey: true, moons: [] },
]); try {
  const a = launch(w, "a"); append(w.g.db, { kind: "voyage.adrift", system_id: w.systemId, planet_id: a.planetId, voyage_id: a.voyageId, ship_id: a.shipId,
    payload: { reason: "lost_signal", details: "far away" } }); append(w.g.db, { kind: "ship.adrift", system_id: w.systemId, planet_id: a.planetId,
      voyage_id: a.voyageId, ship_id: a.shipId, payload: { voyage_id: a.voyageId, outcome: "adrift" } });
  const b = launch(w, "b"); reject(w, b, "check", ["bad"]); const c = launch(w, "c"); const d = launch(w, "d"); returned(w, d);
  append(w.g.db, { kind: "planet.surveyed", system_id: w.systemId, planet_id: d.planetId,
    payload: { voyage_id: d.voyageId, tasks: [], overview_path: ".nexus/d.md" } });
  const expected = [
    [a, "adrift", "survey adrift: lost_signal", ["survey"]], [b, "rejected", "survey rejected: bad", ["survey"]],
    [c, "in_flight", `survey in flight (${c.shipName})`, []], [d, "charted", "no moons assigned", []],
  ];
  for (const [run, status, line, actions] of expected) { assert.equal(surveyView(w.g, run.planetId).status, status);
    assert.equal(planetState(w.g, run.planetId).line, line); assert.deepEqual(planetActions(w.g, run.planetId), actions); }
  for (const [run, status] of expected) { stopTraffic(w.g, { target: "planet", id: run.planetId });
    assert.equal(surveyView(w.g, run.planetId).status, status); assert.equal(planetState(w.g, run.planetId).line, "ground stop");
    assert.deepEqual(planetActions(w.g, run.planetId), []); }
  stable(w);
} finally { w.cleanup(); } });

test("pendingPlanetTree gives an empty reasoning when the decision stores none", async () => { const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); try {
  const planetId = w.planetOf("a"); append(w.g.db, { kind: "decision.opened", system_id: w.systemId, planet_id: planetId,
    payload: { kind: "main_tree_changed", target_kind: "planet", target_id: planetId } });
  const decision = w.g.db.all("decisions.pendingByTarget", { target_id: planetId })[0];
  assert.deepEqual(pendingPlanetTree(w.g, planetId), { id: decision.id, reasoning: "" }); stable(w);
} finally { w.cleanup(); } });
