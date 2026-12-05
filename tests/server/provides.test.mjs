import test from "node:test";
import assert from "node:assert/strict";
import { makeGalaxy } from "../helpers.mjs";
import { landMoon, worldWithStreams } from "../fixtures/waterfall.mjs";
import { rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { sendSurvey } from "../../dist/server/commands/survey.js";
import { sendTransfer, sendSupplies } from "../../dist/server/commands/transfer.js";

function stable(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before);
}

function assignedEvents(w) {
  return w.g.db.all("events.since", { id: 0 }).map(rowToEvent).filter((event) => event.kind === "planet.assigned");
}

function watchPrompt(w) {
  const real = w.g.adapters.fake; const seen = [];
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { if (job.role === "plan") seen.push(job.prompt); return real.dispatch(job, ctx); } };
  return seen;
}

test("1. assignPlanet trims provides and stores it on the planet and event", async () => {
  const w = await worldWithStreams([]);
  const text = "src/core/index.js exports parse(text)\nand ParseError";
  const { planetId } = assignPlanet(w.g, { systemId: w.systemId, streamId: "parser", mission: "parse", territory: [], provides: `  ${text}  ` });
  assert.equal(w.g.db.get("planets.byId", { id: planetId }).provides, text);
  assert.equal(assignedEvents(w).at(-1).payload.provides, text);
  stable(w); w.cleanup();
});

test("2. absent and blank provides store NULL and leave the event key absent", async () => {
  const w = await worldWithStreams([]);
  for (const [streamId, provides] of [["absent", undefined], ["empty", ""], ["blank", "   \n "]]) {
    const input = { systemId: w.systemId, streamId, mission: streamId, territory: [] };
    if (provides !== undefined) input.provides = provides;
    const { planetId } = assignPlanet(w.g, input);
    assert.equal(w.g.db.get("planets.byId", { id: planetId }).provides, null);
  }
  for (const event of assignedEvents(w)) assert.equal(Object.hasOwn(event.payload, "provides"), false);
  stable(w); w.cleanup();
});

test("3. a survey prompt states what its own stream provides", async () => {
  const provides = "parse(text) returns an AST";
  const w = await worldWithStreams([{ id: "a", survey: true, moons: [], provides }]); const seen = watchPrompt(w);
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.ok(seen[0].includes(`What this stream must provide to the streams that build on it:\n${provides}`));
  stable(w); w.cleanup();
});

test("4. a survey prompt says when no provides was specified", async () => {
  const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }]); const seen = watchPrompt(w);
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.ok(seen[0].includes("What this stream must provide to the streams that build on it:\nnothing was specified"));
  stable(w); w.cleanup();
});

test("5. a survey prompt lists dependency missions and their provided interfaces", async () => {
  const w = await worldWithStreams([
    { id: "upstream", provides: "parse(text)\nParseError", moons: [{ id: "U1" }] },
    { id: "plain", moons: [{ id: "P1" }] },
    { id: "a", survey: true, moons: [], dependsOn: ["upstream", "plain"] },
  ]); const seen = watchPrompt(w);
  await landMoon(w, "U1"); await landMoon(w, "P1");
  sendTransfer(w.g, { planetId: w.planetOf("upstream") }); sendTransfer(w.g, { planetId: w.planetOf("plain") });
  sendSupplies(w.g, { planetId: w.planetOf("a") });
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const prompt = seen[0];
  assert.equal(prompt.split("\n")[0], "SURVEY OF STREAM: a");
  assert.ok(prompt.includes("- upstream: upstream\n  Provides:\n    parse(text)\n    ParseError\n- plain: plain"));
  assert.ok(!/\{\{\w+\}\}/.test(prompt));
  stable(w); w.cleanup();
});

test("6. createSystem records whether the orchestrator or owner draws the map", async () => {
  const w = await makeGalaxy();
  const orchestrated = createSystem(w.g, { slug: "mapped", title: "Mapped", brief: "fixture", seed: 1 });
  const hand = createSystem(w.g, { slug: "hand", title: "Hand", brief: "fixture", seed: 2, byHand: true });
  assert.equal(w.g.db.get("systems.byId", { id: orchestrated.systemId }).map_from, "orchestrator");
  assert.equal(w.g.db.get("systems.byId", { id: hand.systemId }).map_from, "hand");
  const created = w.g.db.all("events.since", { id: 0 }).map(rowToEvent).filter((event) => event.kind === "system.created");
  assert.deepEqual(created.map((event) => event.payload.map_from), ["orchestrator", "hand"]);
  stable(w); w.cleanup();
});

test("7. waterfall worlds default to hand maps, accept map options and pass provides", async () => {
  const plain = await worldWithStreams([]);
  const patched = await worldWithStreams([], (config) => { config.planning.max_tasks = 3; });
  const mapped = await worldWithStreams([], { map: true });
  const both = await worldWithStreams([{ id: "a", provides: "an interface" }], { patch: (config) => { config.planning.max_tasks = 4; }, map: true });
  assert.equal(plain.g.db.get("systems.byId", { id: plain.systemId }).map_from, "hand");
  assert.equal(patched.g.db.get("systems.byId", { id: patched.systemId }).map_from, "hand");
  assert.equal(patched.g.config.planning.max_tasks, 3);
  assert.equal(mapped.g.db.get("systems.byId", { id: mapped.systemId }).map_from, "orchestrator");
  assert.equal(both.g.db.get("systems.byId", { id: both.systemId }).map_from, "orchestrator");
  assert.equal(both.g.config.planning.max_tasks, 4);
  assert.equal(both.g.db.get("planets.byId", { id: both.planetOf("a") }).provides, "an interface");
  for (const w of [plain, patched, mapped, both]) { stable(w); w.cleanup(); }
});
