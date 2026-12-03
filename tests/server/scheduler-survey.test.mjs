import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams, landMoon } from "../fixtures/waterfall.mjs";
import { chart, scriptSurvey, surveyReply, surveySpec } from "../fixtures/survey.mjs";
import { idleShip } from "../fixtures/world.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { amendPlanet } from "../../dist/server/commands/assign.js";
import { sendSurvey } from "../../dist/server/commands/survey.js";
import { sendSupplies, sendTransfer } from "../../dist/server/commands/transfer.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { setAutomationLevel } from "../../dist/server/commands/config.js";
import { planWithHolds } from "../../dist/server/scheduler/plan.js";
import { createScheduler } from "../../dist/server/scheduler/loop.js";
import { createVoyageRunner } from "../../dist/server/http/runner.js";

const ready = (id, extra = {}) => ({ id, survey: true, moons: [], ...extra });
const ctx = (rung, extra = {}) => ({ ownPid: process.pid, rung, ...extra });
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
function stable(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); }
function finish(w) { stable(w); w.cleanup(); }
async function until(fn, ms = 20_000) { const end = Date.now() + ms; for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`); await sleep(10); } }
const DEAD_PID = 2 ** 22 + 23456;
function strand(w, stream = "a") {
  const planetId = w.planetOf(stream); const ship = idleShip(w.g.db, "fake", "survey", "standard");
  const voyageId = `${ship.id}/${stream}/plan/1`;
  append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, planet_id: planetId, voyage_id: voyageId, ship_id: ship.id, provider: "fake",
    payload: { role: "plan", round: 1, provider: "fake", ship_id: ship.id, worktree: w.dir, owner_pid: DEAD_PID } });
  return { planetId, shipId: ship.id, voyageId };
}
async function onePass(w) {
  const runner = createVoyageRunner({ onFailure() {} }); const scheduler = createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 });
  scheduler.wake(); await scheduler.settled(); return { runner, scheduler };
}
async function closePass(x) { await x.scheduler.stop(); await x.runner.abortAll(); }

test("nothing is surveyed at manual or verdicts", async () => {
  const w = await worldWithStreams([ready("a")]); try {
    for (const rung of ["manual", "verdicts"]) assert.equal(planWithHolds(w.g, ctx(rung)).actions.some((a) => a.action === "survey"), false);
    stable(w);
  } finally { w.cleanup(); }
});

test("at roundabout a ready survey planet is planned, a hand planet is not", async () => {
  const w = await worldWithStreams([ready("a"), { id: "h", territory: ["src/h/**"], moons: [] }]); try {
    assert.deepEqual(planWithHolds(w.g, ctx("roundabout")).actions.filter((a) => a.action === "survey"),
      [{ action: "survey", taskId: "", first: false, planetId: w.planetOf("a") }]); stable(w);
  } finally { w.cleanup(); }
});

test("a planet in busy is not planned for a survey", async () => {
  const w = await worldWithStreams([ready("a"), ready("b")]); try {
    const a = w.planetOf("a"), b = w.planetOf("b");
    assert.deepEqual(planWithHolds(w.g, ctx("roundabout")).actions.map((x) => x.planetId), [a, b]);
    assert.deepEqual(planWithHolds(w.g, ctx("roundabout", { busy: new Set([a]) })).actions.map((x) => x.planetId), [b]);
    const ship = idleShip(w.g.db, "fake", "survey", "standard"), voyageId = `${ship.id}/b/plan/1`;
    const raw = surveyReply({ specs: [{ taskId: "b.01", text: surveySpec("b.01") }] });
    append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, planet_id: b, voyage_id: voyageId, ship_id: ship.id, provider: "fake", payload: { role: "plan", round: 1, provider: "fake", ship_id: ship.id, worktree: w.dir, owner_pid: process.pid } });
    append(w.g.db, { kind: "voyage.returned", system_id: w.systemId, planet_id: b, voyage_id: voyageId, ship_id: ship.id, payload: { role: "plan", report: { status: "CHARTED", raw } } });
    append(w.g.db, { kind: "ship.released", system_id: w.systemId, planet_id: b, voyage_id: voyageId, ship_id: ship.id, payload: { voyage_id: voyageId, outcome: "docked" } });
    assert.deepEqual(planWithHolds(w.g, ctx("roundabout", { busy: new Set([b]) })).actions.map((x) => x.planetId), [a]);
    assert.deepEqual(planWithHolds(w.g, ctx("roundabout")).actions.map((x) => x.planetId), [a, b]); stable(w);
  } finally { w.cleanup(); }
});

test("a dependent planet is planned only after its supply run", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [{ id: "A1" }] }, ready("b", { dependsOn: ["a"] })]); try {
    const surveyed = () => planWithHolds(w.g, ctx("roundabout")).actions.some((a) => a.action === "survey" && a.planetId === w.planetOf("b"));
    assert.equal(surveyed(), false); await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("a") }); assert.equal(surveyed(), false);
    sendSupplies(w.g, { planetId: w.planetOf("b") }); assert.equal(surveyed(), true); stable(w);
  } finally { w.cleanup(); }
});

test("surveys take capacity ahead of first deliveries", async () => {
  const w = await worldWithStreams([ready("a"), { id: "b", moons: [{ id: "B1" }] }], (c) => { c.scheduler.max_concurrent_ships = 1; }); try {
    const p = planWithHolds(w.g, ctx("roundabout")); assert.ok(p.actions.some((a) => a.action === "survey")); assert.equal(p.actions.some((a) => a.action === "send"), false); stable(w);
  } finally { w.cleanup(); }
});

test("a survey held for fuel is a hold, written once, and flies after the reset", async () => {
  const reset = new Date(Date.now() + 3_600_000).toISOString();
  const w = await worldWithStreams([ready("a")], (c) => { c.providers.fake.pool = { kind: "window", reserve_floor: 0.2 }; }); let pass;
  try {
    append(w.g.db, { kind: "fuel.reading", provider: "fake", payload: { window: "window", used: 0.95, resets_at: reset, source: "reported" } });
    const p = planWithHolds(w.g, ctx("roundabout")); assert.deepEqual(p.actions, []); assert.deepEqual(p.holds, [{ taskId: "", role: "plan", planetId: w.planetOf("a"), provider: "fake", reason: "low", until: reset }]);
    setAutomationLevel(w.g, { level: "roundabout" }); pass = await onePass(w); await sleep(100); await pass.scheduler.settled();
    const held = events(w).filter((e) => e.kind === "limiter.held" && e.planet_id === w.planetOf("a")); assert.equal(held.length, 1);
    assert.deepEqual([held[0].system_id, held[0].planet_id, held[0].payload], [w.systemId, w.planetOf("a"), { planet_id: w.planetOf("a"), role: "plan", provider: "fake", reason: "low", until: reset }]);
    w.g.now = () => Date.parse(reset) + 1; assert.ok(planWithHolds(w.g, ctx("roundabout")).actions.some((a) => a.action === "survey")); stable(w);
  } finally { if (pass) await closePass(pass); w.cleanup(); }
});

test("a survey held on a dry pool is a hold and is written again only when the reset time changes", async () => {
  const w = await worldWithStreams([ready("a")], (c) => { c.providers.fake.pool = { kind: "window", reserve_floor: 0.2 }; }); let pass;
  try {
    const planetId = w.planetOf("a"), until1 = new Date(w.g.now() + 600_000).toISOString();
    append(w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: until1, voyage_id: "x" } });
    assert.deepEqual(planWithHolds(w.g, ctx("roundabout")), { actions: [], holds: [{ taskId: "", role: "plan", planetId, provider: "fake", reason: "dry", until: until1 }] });
    assert.deepEqual(planWithHolds(w.g, ctx("verdicts")), { actions: [], holds: [] });
    setAutomationLevel(w.g, { level: "roundabout" }); pass = await onePass(w); await sleep(100); await pass.scheduler.settled();
    let held = events(w).filter((e) => e.kind === "limiter.held"); assert.equal(held.length, 1);
    assert.deepEqual([held[0].system_id, held[0].planet_id, held[0].payload], [w.systemId, planetId, { planet_id: planetId, role: "plan", provider: "fake", reason: "dry", until: until1 }]);
    const until2 = new Date(w.g.now() + 1_200_000).toISOString();
    append(w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: until2, voyage_id: "x" } });
    await sleep(100); await pass.scheduler.settled(); held = events(w).filter((e) => e.kind === "limiter.held"); assert.equal(held.length, 2);
    assert.equal(held[1].payload.until, until2); assert.equal(events(w).filter((e) => e.kind === "voyage.launched").length, 0); stable(w);
  } finally { if (pass) await closePass(pass); w.cleanup(); }
});

test("after one check rejection the scheduler sends a second survey; after two it sends none", async () => {
  const w = await worldWithStreams([ready("a")]); try {
    scriptSurvey(w, "a", surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01", { touch: ["outside.txt"] }) }] }));
    const planetId = w.planetOf("a");
    await sendSurvey(w.g, { planetId }); assert.deepEqual(w.g.db.all("decisions.pendingByTarget", { target_id: planetId }).map((d) => d.kind), []); assert.ok(planWithHolds(w.g, ctx("roundabout")).actions.some((a) => a.action === "survey"));
    await sendSurvey(w.g, { planetId }); assert.deepEqual(w.g.db.all("decisions.pendingByTarget", { target_id: planetId }).map((d) => d.kind), ["survey_rejected"]); assert.equal(planWithHolds(w.g, ctx("roundabout")).actions.some((a) => a.action === "survey"), false); stable(w);
  } finally { w.cleanup(); }
});

test("concerns: none", async () => {
  const w = await worldWithStreams([ready("a")]); try {
    append(w.g.db, { kind: "decision.opened", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { kind: "territory_concern", target_kind: "planet", target_id: w.planetOf("a"), prompt: "review", reasoning: "review" } });
    assert.equal(planWithHolds(w.g, ctx("roundabout")).actions.some((a) => a.action === "survey"), false); stable(w);
  } finally { w.cleanup(); }
});

test("a rate_limited decision: none", async () => {
  const w = await worldWithStreams([ready("a")]); try {
    append(w.g.db, { kind: "decision.opened", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { kind: "rate_limited", target_kind: "planet", target_id: w.planetOf("a"), prompt: "wait", reasoning: "wait" } });
    assert.equal(planWithHolds(w.g, ctx("roundabout")).actions.some((a) => a.action === "survey"), false); stable(w);
  } finally { w.cleanup(); }
});

test("an unrecorded survey is finished at roundabout with every pool dry, on a hand planet too", async () => {
  for (const byHand of [false, true]) {
    const w = await worldWithStreams([byHand ? { id: "a", territory: ["src/a/**"], moons: [] } : ready("a")], (c) => { c.providers.fake.pool = { kind: "window", reserve_floor: 0.2 }; }); let pass;
    try {
      const planetId = w.planetOf("a"), ship = idleShip(w.g.db, "fake", "survey", "standard"), voyageId = `${ship.id}/a/plan/1`;
      const raw = surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01") }] });
      append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, planet_id: planetId, voyage_id: voyageId, ship_id: ship.id, provider: "fake", payload: { role: "plan", round: 1, provider: "fake", ship_id: ship.id, worktree: w.dir, owner_pid: process.pid } });
      append(w.g.db, { kind: "voyage.returned", system_id: w.systemId, planet_id: planetId, voyage_id: voyageId, ship_id: ship.id, payload: { role: "plan", report: { status: "CHARTED", raw } } });
      append(w.g.db, { kind: "ship.released", system_id: w.systemId, planet_id: planetId, voyage_id: voyageId, ship_id: ship.id, payload: { voyage_id: voyageId, outcome: "docked" } });
      append(w.g.db, { kind: "fuel.reading", provider: "fake", payload: { window: "window", used: 1, resets_at: "2099-01-01T00:00:00.000Z", source: "reported" } });
      const p = planWithHolds(w.g, ctx("roundabout")); assert.equal(p.holds.length, 0); assert.ok(p.actions.some((a) => a.action === "survey" && a.planetId === planetId));
      setAutomationLevel(w.g, { level: "roundabout" }); pass = await onePass(w); await until(() => events(w).some((e) => e.kind === "planet.surveyed"));
      await sleep(100); await pass.scheduler.settled(); assert.equal(events(w).filter((e) => e.kind === "planet.surveyed").length, 1);
      assert.equal(w.g.db.all("voyages.planByPlanet", { planet_id: planetId }).length, 1);
      assert.equal(events(w).some((e) => e.kind.startsWith("limiter.") && e.payload.role === "plan"), false); stable(w);
    } finally { if (pass) await closePass(pass); w.cleanup(); }
  }
});

test("a refused survey is reported once and tried again when the planet changes", async () => {
  const w = await worldWithStreams([ready("a")]); let pass; const stray = path.join(w.dir, ".nexus", "specs", "a.99.md");
  try {
    fs.mkdirSync(path.dirname(stray), { recursive: true }); fs.writeFileSync(stray, "left over\n"); chart(w, "a", [{ id: "a.01" }]); setAutomationLevel(w.g, { level: "roundabout" });
    pass = await onePass(w); await sleep(100); await pass.scheduler.settled(); assert.equal(pass.runner.failures().filter((f) => f.message.startsWith("the scheduler could not send the survey for")).length, 1);
    fs.rmSync(stray); amendPlanet(w.g, { planetId: w.planetOf("a"), mission: "Changed." }); pass.scheduler.wake(); await until(() => events(w).some((e) => e.kind === "planet.surveyed"));
    assert.equal(events(w).some((e) => e.kind === "moon.adrift"), false); assert.equal(w.g.db.all("decisions.pending").length, 0); stable(w);
  } finally { if (pass) await closePass(pass); if (fs.existsSync(stray)) fs.rmSync(stray); w.cleanup(); }
});

test("a dead survey ship is set adrift at verdicts and roundabout, recalled under a stop, and left alone at manual", async () => {
  for (const rung of ["manual", "verdicts", "roundabout"]) {
    const w = await worldWithStreams([ready("a")]); let pass; try { const dead = strand(w); const planned = planWithHolds(w.g, ctx(rung)).actions;
      if (rung === "manual") assert.deepEqual(planned, []); else assert.deepEqual(planned, [{ action: "park_stale_survey", taskId: "", first: false, planetId: dead.planetId }]);
      if (rung !== "manual") { setAutomationLevel(w.g, { level: rung }); pass = await onePass(w); await until(() => w.g.db.get("voyages.byId", { id: dead.voyageId }).status === "adrift"); assert.equal(w.g.db.get("ships.byId", { id: dead.shipId }).status, "adrift"); assert.equal(w.g.db.all("decisions.pendingByTarget", { target_id: dead.planetId }).length, 1); }
      stable(w);
    } finally { if (pass) await closePass(pass); w.cleanup(); }
  }
  const w = await worldWithStreams([ready("a")]); let pass; try { const dead = strand(w); stopTraffic(w.g, { target: "planet", id: dead.planetId });
    assert.deepEqual(planWithHolds(w.g, ctx("verdicts")).actions, [{ action: "recall_stale_survey", taskId: "", first: false, planetId: dead.planetId }]);
    assert.deepEqual(planWithHolds(w.g, ctx("roundabout")).actions, [{ action: "recall_stale_survey", taskId: "", first: false, planetId: dead.planetId }]);
    setAutomationLevel(w.g, { level: "verdicts" }); pass = await onePass(w); await until(() => w.g.db.get("voyages.byId", { id: dead.voyageId }).status === "recalled");
    assert.equal(events(w).filter((e) => e.kind === "voyage.recalled").length, 1); assert.equal(events(w).filter((e) => e.kind === "ship.released" && e.payload.outcome === "recalled").length, 1);
    assert.equal(w.g.db.all("decisions.pendingByTarget", { target_id: dead.planetId }).length, 0); stable(w);
  } finally { if (pass) await closePass(pass); w.cleanup(); }
});

test("a survey in flight in this process is neither planned again nor parked", async () => {
  const w = await worldWithStreams([ready("a")]); let pass; try {
    scriptSurvey(w, "a", surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01") }] }), "survey-a", { steps: [{ delay_ms: 500 }, { done: { survey: surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01") }] }) } }] });
    setAutomationLevel(w.g, { level: "roundabout" }); pass = await onePass(w); await until(() => w.g.db.all("voyages.planByPlanet", { planet_id: w.planetOf("a") }).length === 1);
    assert.deepEqual(planWithHolds(w.g, ctx("roundabout", { tracks: (id) => pass.runner.tracks(id), busy: new Set([w.planetOf("a")]) })).actions.filter((a) => a.planetId === w.planetOf("a")), []); stable(w);
  } finally { if (pass) await closePass(pass); w.cleanup(); }
});

test("a pass at roundabout surveys the planet and then sends its first deliveries", async () => {
  const w = await worldWithStreams([ready("a")]); let pass; try { chart(w, "a", [{ id: "a.01" }]); setAutomationLevel(w.g, { level: "roundabout" }); pass = await onePass(w);
    await until(() => w.g.db.get("moons.byTask", { task_id: "a.01" })?.status === "merged"); const log = events(w), acted = log.find((e) => e.kind === "scheduler.acted" && e.payload.action === "survey"), launched = log.find((e) => e.kind === "voyage.launched" && e.payload.role === "plan");
    assert.ok(acted.id < launched.id); assert.deepEqual([acted.system_id, acted.planet_id, acted.payload.rung], [w.systemId, w.planetOf("a"), "roundabout"]); assert.deepEqual(acted.payload, { action: "survey", planet_id: w.planetOf("a"), rung: "roundabout" }); stable(w);
  } finally { if (pass) await closePass(pass); w.cleanup(); }
});

test("planet actions are ordered: transfers and supply runs, then stale-survey actions, then surveys, all ahead of moon actions", async () => {
  const w = await worldWithStreams([{ id: "cargo", moons: [{ id: "C1" }] }, ready("dead"), ready("survey"), { id: "moon", moons: [{ id: "M1" }] }]); try {
    await landMoon(w, "C1"); strand(w, "dead"); const actions = planWithHolds(w.g, ctx("roundabout")).actions;
    const transfer = actions.findIndex((a) => a.action === "transfer"), stale = actions.findIndex((a) => a.action === "park_stale_survey"), survey = actions.findIndex((a) => a.action === "survey"), moon = actions.findIndex((a) => a.taskId === "M1");
    assert.ok(transfer >= 0 && transfer < stale && stale < survey && survey < moon); stable(w);
  } finally { w.cleanup(); }
});

test("planet actions are grouped by kind whatever the planet order", async () => {
  const w = await worldWithStreams([ready("s1"), ready("dead1"), { id: "moon", moons: [{ id: "M1" }] }, { id: "cargo", moons: [{ id: "C1" }] }, ready("dead2"), ready("s2")]); try {
    await landMoon(w, "C1"); strand(w, "dead1"); strand(w, "dead2");
    assert.deepEqual(planWithHolds(w.g, ctx("roundabout")).actions.map((x) => [x.action, x.planetId ?? x.taskId]), [
      ["transfer", w.planetOf("cargo")], ["park_stale_survey", w.planetOf("dead1")], ["park_stale_survey", w.planetOf("dead2")],
      ["survey", w.planetOf("s1")], ["survey", w.planetOf("s2")], ["send", "M1"],
    ]); stable(w);
  } finally { w.cleanup(); }
});
