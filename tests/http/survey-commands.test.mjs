import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startStreams, worldWithStreams } from "../fixtures/waterfall.mjs";
import { chart } from "../fixtures/survey.mjs";
import { append } from "../../dist/db/events.js";
import { sendSurvey } from "../../dist/server/commands/survey.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";

const tasks = [{ id: "a.01" }, { id: "a.02", deps: ["a.01"] }];
async function waitFor(x, predicate) {
  const deadline = Date.now() + 60000;
  for (;;) {
    const response = await x.api("/api/snapshot");
    if (predicate(response.json)) return response.json;
    if (Date.now() >= deadline) throw new Error("timed out waiting for snapshot");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("survey.send launches a survey and the snapshot shows what it charted", async () => {
  const x = await startStreams([{ id: "a", survey: true, moons: [] }]);
  try {
    chart(x.w, "a", tasks);
    const response = await x.api("/api/commands/survey.send", { method: "POST", body: { planetId: x.w.planetOf("a") } });
    assert.equal(response.status, 202); assert.equal(typeof response.json.voyageId, "string");
    const snapshot = await waitFor(x, (s) => s.systems[0].planets[0].survey.status === "charted");
    const planet = snapshot.systems[0].planets[0];
    assert.deepEqual(planet.survey.tasks, ["a.01", "a.02"]); assert.match(planet.survey.overview, /2 tasks for stream a/);
    const voyage = snapshot.voyages.find((v) => v.id === response.json.voyageId);
    assert.equal(voyage.role, "plan"); assert.ok(voyage.ship); assert.equal(voyage.cargo, null); assert.equal(voyage.direction, null);
    assert.ok(snapshot.fleet.some((ship) => ship.job === "survey"));
  } finally { await x.close(); }
});

test("a survey that cannot be sent is a 409 with the plain reason", async () => {
  const x = await startStreams([{ id: "a", moons: [] }]);
  try {
    const planetId = x.w.planetOf("a");
    const refused = await x.api("/api/commands/survey.send", { method: "POST", body: { planetId } });
    assert.equal(refused.status, 409); assert.match(refused.json.error, /has no territory/);
    assert.equal((await x.api("/api/commands/survey.send", { method: "POST", body: { planetId, extra: true } })).status, 400);
    assert.equal((await x.api("/api/commands/survey.send", { method: "POST", body: {} })).status, 400);
  } finally { await x.close(); }
});

test("a fuel hold is a 409 with details.provider", async () => {
  const x = await startStreams([{ id: "a", survey: true, moons: [] }]);
  try {
    append(x.w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: new Date(x.w.g.now() + 600000).toISOString(), voyage_id: "old" } });
    const response = await x.api("/api/commands/survey.send", { method: "POST", body: { planetId: x.w.planetOf("a") } });
    assert.equal(response.status, 409); assert.equal(response.json.details.provider, "fake");
  } finally { await x.close(); }
});

test("survey.send answers 200 with the result when nothing flew", async () => {
  const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]);
  chart(w, "a", tasks);
  const run = w.g.db.run.bind(w.g.db); let cut = true;
  w.g.db.run = (name, params) => { if (cut && name === "events.insert" && params.kind === "planet.surveyed") throw new Error("cut"); return run(name, params); };
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), /cut/); cut = false; w.g.db.run = run;
  const { startServer } = await import("../../dist/server/http/server.js");
  const server = await startServer(w.g, { port: 0 });
  const { rawRequest } = await import("./helpers.mjs");
  const origin = `http://127.0.0.1:${server.port}`;
  try {
    const response = await rawRequest(server.port, { method: "POST", path: "/api/commands/survey.send", headers: { cookie: `nexus_token_${server.port}=${server.token}`, origin, "content-type": "application/json" }, body: JSON.stringify({ planetId: w.planetOf("a") }) });
    assert.equal(response.status, 200); assert.equal(response.json.result.outcome, "charted"); assert.equal(response.json.result.flew, false);
  } finally { await server.close(); w.cleanup(); }
});

test("planet.amend changes the territory and where tasks come from", async () => {
  const x = await startStreams([{ id: "a", survey: true, moons: [] }]);
  try {
    const planetId = x.w.planetOf("a");
    let response = await x.api("/api/commands/planet.amend", { method: "POST", body: { planetId, territory: ["src/new/**"], tasksFrom: "hand" } });
    assert.equal(response.status, 200); assert.deepEqual(response.json.result.territory, ["src/new/**"]); assert.equal(response.json.result.tasksFrom, "hand");
    let planet = (await x.api("/api/snapshot")).json.systems[0].planets[0]; assert.deepEqual(planet.state.territory, ["src/new/**"]); assert.equal(planet.state.tasksFrom, "hand");
    response = await x.api("/api/commands/planet.amend", { method: "POST", body: { planetId, territory: [] } }); assert.equal(response.status, 200);
    planet = (await x.api("/api/snapshot")).json.systems[0].planets[0]; assert.deepEqual(planet.state.territory, []); assert.equal(planet.state.tasksFrom, "hand");
    assert.equal((await x.api("/api/commands/planet.amend", { method: "POST", body: { planetId, tasksFrom: "other" } })).status, 400);
  } finally { await x.close(); }
});

test("planet.amend with an empty territory turns a survey planet into a hand planet", async () => {
  const x = await startStreams([{ id: "a", survey: true, moons: [] }]);
  try {
    const planetId = x.w.planetOf("a");
    let planet = (await x.api("/api/snapshot")).json.systems[0].planets[0];
    assert.equal(planet.state.tasksFrom, "survey"); assert.deepEqual(planet.actions, ["survey"]);
    const response = await x.api("/api/commands/planet.amend", { method: "POST", body: { planetId, territory: [] } });
    assert.equal(response.status, 200); assert.deepEqual(response.json.result.territory, []); assert.equal(response.json.result.tasksFrom, "hand");
    planet = (await x.api("/api/snapshot")).json.systems[0].planets[0];
    assert.deepEqual(planet.state.territory, []); assert.equal(planet.state.tasksFrom, "hand"); assert.deepEqual(planet.actions, []);
    const refused = await x.api("/api/commands/planet.amend", { method: "POST", body: { planetId, tasksFrom: "survey" } });
    assert.equal(refused.status, 409); assert.match(refused.json.error, /a planet with no territory gets its tasks by hand/);
  } finally { await x.close(); }
});

test("planet.assign with byHand assigns a hand planet", async () => {
  const x = await startStreams([]);
  try {
    const response = await x.api("/api/commands/planet.assign", { method: "POST", body: { systemId: x.w.systemId, streamId: "a", mission: "a", territory: ["src/a/**"], byHand: true } });
    assert.equal(response.status, 200);
    const planet = (await x.api("/api/snapshot")).json.systems[0].planets.find((p) => p.id === response.json.result.planetId);
    assert.equal(planet.state.tasksFrom, "hand");
  } finally { await x.close(); }
});

test("config.roles reorders plan", async () => {
  const x = await startStreams([{ id: "a", survey: true, moons: [] }]);
  try {
    const response = await x.api("/api/commands/config.roles", { method: "POST", body: { role: "plan", order: ["fake"] } });
    assert.equal(response.status, 200); assert.deepEqual((await x.api("/api/snapshot")).json.roles.plan, ["fake"]);
    assert.equal((await x.api("/api/commands/config.roles", { method: "POST", body: { role: "plan", order: ["missing"] } })).status, 409);
  } finally { await x.close(); }
});

test("config.roles writes a new plan order to a file whose roles block names no plan", async () => {
  const x = await startStreams([], (config) => {
    config.providers.planner = structuredClone(config.providers.fake);
    config.roles = { implement: ["fake"], review: ["fake", "planner"] };
  });
  try {
    const file = path.join(x.w.dir, ".nexus", "config.json");
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).roles.plan, undefined);
    assert.deepEqual((await x.api("/api/snapshot")).json.roles.plan, ["fake", "planner"]);
    const response = await x.api("/api/commands/config.roles", { method: "POST", body: { role: "plan", order: ["planner", "fake"] } });
    const roles = { implement: ["fake"], review: ["fake", "planner"], plan: ["planner", "fake"], map: ["fake", "planner"], shakedown: ["fake", "planner"], course: ["fake", "planner"] };
    assert.equal(response.status, 200); assert.deepEqual(response.json.result.roles, roles);
    assert.deepEqual((await x.api("/api/snapshot")).json.roles, roles);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).roles, { implement: ["fake"], review: ["fake", "planner"], plan: ["planner", "fake"] });
    const refused = await x.api("/api/commands/config.roles", { method: "POST", body: { role: "plan", order: ["planner"] } });
    assert.equal(refused.status, 409); assert.match(refused.json.error, /order must contain exactly the providers listed for 'plan': planner, fake/);
  } finally { await x.close(); }
});

test("decision.answer with mine on a planet's tree question records the survey; decision.answer still answers a moon's question", async () => {
  const x = await startStreams([{ id: "a", survey: true, moons: [] }, { id: "b", moons: [{ id: "B1" }] }]);
  try {
    chart(x.w, "a", tasks); const real = x.w.g.adapters.fake;
    x.w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { fs.writeFileSync(path.join(x.w.dir, "stray.txt"), "x\n"); return real.dispatch(job, ctx); } };
    const launched = await x.api("/api/commands/survey.send", { method: "POST", body: { planetId: x.w.planetOf("a") } }); assert.equal(launched.status, 202);
    const held = await waitFor(x, (s) => s.decisions.some((d) => d.target_kind === "planet"));
    const planetDecision = held.decisions.find((d) => d.target_kind === "planet");
    const answered = await x.api("/api/commands/decision.answer", { method: "POST", body: { decisionId: planetDecision.id, answer: "mine" } });
    assert.equal(answered.status, 200); assert.equal(answered.json.result.survey.outcome, "charted");
    x.w.g.adapters.fake = real;
    const moonReal = x.w.g.adapters.fake;
    x.w.g.adapters.fake = { ...moonReal, dispatch: (job, ctx) => { fs.writeFileSync(path.join(x.w.dir, "moon-stray.txt"), "x\n"); return moonReal.dispatch(job, ctx); } };
    await sendDelivery(x.w.g, { taskId: "B1" });
    const moonDecision = x.w.g.db.all("decisions.pending").find((d) => d.target_kind === "moon");
    const moon = await x.api("/api/commands/decision.answer", { method: "POST", body: { decisionId: moonDecision.id, answer: "mine" } });
    assert.equal(moon.status, 200); assert.equal(moon.json.result.survey, undefined); assert.equal(moon.json.result.parked, false);
    assert.deepEqual(moon.json.result, { moonStatus: "audited", parked: false });
  } finally { await x.close(); }
});

test("a planet ready for survey has actions ['survey'] in the snapshot", async () => {
  const x = await startStreams([{ id: "a", survey: true, moons: [] }]);
  try { assert.deepEqual((await x.api("/api/snapshot")).json.systems[0].planets[0].actions, ["survey"]); }
  finally { await x.close(); }
});

test("snapshot.roles has plan and pools lists a provider only roles.plan names", async () => {
  const x = await startStreams([], (config) => {
    config.providers.planner = structuredClone(config.providers.fake);
    config.roles = { implement: ["fake"], review: ["fake"], plan: ["planner"] };
  });
  try {
    const snapshot = (await x.api("/api/snapshot")).json;
    assert.deepEqual(snapshot.roles.plan, ["planner"]); assert.deepEqual(snapshot.pools.map((pool) => pool.provider), ["fake", "planner"]);
  } finally { await x.close(); }
});

test("snapshot.roles has map and pools lists a provider only roles.map names", async () => {
  const x = await startStreams([], (config) => {
    config.providers.drawer = structuredClone(config.providers.fake);
    config.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["drawer"] };
  });
  try {
    const snapshot = (await x.api("/api/snapshot")).json;
    assert.deepEqual(snapshot.roles.map, ["drawer"]); assert.deepEqual(snapshot.pools.map((pool) => pool.provider), ["fake", "drawer"]);
  } finally { await x.close(); }
});
