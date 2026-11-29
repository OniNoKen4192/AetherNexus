import assert from "node:assert/strict";
import test from "node:test";
import { makeGalaxy } from "../helpers.mjs";
import { append } from "../../dist/db/events.js";
import { rebuild } from "../../dist/db/rebuild.js";
import { openGalaxy } from "../../dist/server/galaxy.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { generateCargoLore, systemCargo } from "../../dist/server/cargo-lore.js";
import { recordReading } from "../../dist/server/limiter/pool.js";

const options = (timeoutMs) => ({ provider: "fake", model: "test-fast", signal: new AbortController().signal, timeoutMs });
const entry = (id, label = `Cargo ${id}`) => ({ stream_id: id, label, description: "Orbital survey cargo." });
const manifest = (...cargo) => JSON.stringify({ cargo });
const promptData = (prompt) => JSON.parse(prompt.slice(prompt.lastIndexOf("\n\n") + 2));
const events = (g) => g.db.all("events.kindSince", { id: 0, kind: "cargo.lore_recorded" });
const fuel = (g, used, model_family) => recordReading(g, {}, "fake", { window: "five-hour", used, ...(model_family ? { model_family } : {}) });

async function world(t, seeded = true) {
  const fixture = await makeGalaxy((config) => {
    config.roles = { implement: ["fake"], review: ["fake"] };
    config.providers.fake.pool = { kind: "window", reserve_floor: 0.2 };
  });
  t.after(fixture.cleanup);
  const { g } = fixture;
  if (seeded) fuel(g, 0.2);
  const { systemId } = createSystem(g, { slug: "cargo", title: "Private title", brief: "Private brief", seed: 242 });
  const assign = (id, dependsOn = []) => assignPlanet(g, { systemId, streamId: id, mission: "Private mission", territory: ["private/**"], dependsOn }).planetId;
  return { ...fixture, systemId, assign };
}

test("whole graph prompt exposes only presentation context and produces stable branch and convergence lore", async (t) => {
  const { g, assign, systemId, dir } = await world(t);
  const a = assign("A");
  const b = assign("B");
  const c = assign("C", ["B", "A"]);
  const d = assign("D", ["A"]);
  const e = assign("E");
  const products = [entry("A", "Calibrated lens blanks"), entry("B", "Radiation-shielded detector tiles"), entry("C", "Long-baseline observatory heads"), entry("D", "Glacier mapping cameras"), entry("E", "Harbor current atlas")];
  const before = g.db.all("planets.bySystem", { system_id: systemId });
  let calls = 0;
  const complete = async (prompt, { model }) => {
    calls++;
    assert.equal(model, "test-fast");
    assert.doesNotMatch(prompt, /Private|private\/|integration|territory|worktree|brief/);
    const data = promptData(prompt);
    assert.deepEqual(data.requested, ["A", "B", "C", "D", "E"]);
    assert.deepEqual(data.streams.map(({ stream_id, depends_on }) => [stream_id, depends_on]), [["A", []], ["B", []], ["C", ["A", "B"]], ["D", ["A"]], ["E", []]]);
    assert.ok(data.streams.every(({ planet }) => planet.name && planet.kind));
    return manifest(...products);
  };
  await generateCargoLore(g, systemId, complete, options());
  await generateCargoLore(g, systemId, complete, options());
  assert.equal(calls, 1);
  assert.equal(events(g).length, 1);
  const shown = systemCargo(g, systemId);
  assert.deepEqual(shown.get(a).outgoing, products[0]);
  assert.deepEqual(shown.get(b).outgoing, products[1]);
  assert.deepEqual(shown.get(c), { outgoing: products[2], incoming: [products[1], products[0]] });
  assert.deepEqual(shown.get(d), { outgoing: products[3], incoming: products.slice(0, 1) });
  assert.deepEqual(shown.get(e), { outgoing: products[4], incoming: [] });
  assert.deepEqual(g.db.all("planets.bySystem", { system_id: systemId }), before);
  rebuild(g.db);
  assert.deepEqual(systemCargo(g, systemId), shown);
  const reopened = openGalaxy(dir);
  try {
    assert.deepEqual(systemCargo(reopened, systemId), shown);
    await generateCargoLore(reopened, systemId, complete, options());
    assert.equal(calls, 1);
  } finally { reopened.close(); }
});

test("empty or unresolved graphs defer generation; later revisions retain upstream cargo", async (t) => {
  const { g, assign, systemId } = await world(t);
  const unexpected = async () => assert.fail("the graph is incomplete");
  await generateCargoLore(g, systemId, unexpected, options());
  assert.equal(events(g).length, 0);
  const a = assign("A");
  await generateCargoLore(g, systemId, async () => manifest(entry("A")), options());
  const c = assign("C", ["B", "A"]);
  await generateCargoLore(g, systemId, unexpected, options());
  assert.equal(events(g).length, 1);
  assert.deepEqual(systemCargo(g, systemId).get(c).incoming, [entry("A")]);
  assign("B", ["A"]);
  const requests = [];
  await generateCargoLore(g, systemId, async (prompt) => {
    requests.push(promptData(prompt));
    return manifest(entry("B"), entry("C"));
  }, options());
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].requested, ["B", "C"]);
  assert.deepEqual(requests[0].retained, [entry("A")]);
  assert.deepEqual(systemCargo(g, systemId).get(a).outgoing, entry("A"));
  assert.deepEqual(systemCargo(g, systemId).get(c).incoming, [entry("B"), entry("A")]);
});

test("partial output and provider failure keep fallback stable and use at most two attempts per revision", async (t) => {
  const { g, assign, systemId } = await world(t);
  assign("A");
  assign("B", ["A"]);
  const fallback = systemCargo(g, systemId);
  assert.equal(fallback.size, 0);
  let calls = 0;
  const fail = async () => {
    if (++calls === 1) return manifest(entry("A"));
    throw new Error("provider unavailable");
  };
  await generateCargoLore(g, systemId, fail, options());
  await generateCargoLore(g, systemId, fail, options());
  assert.equal(calls, 2);
  assert.equal(events(g).length, 1);
  assert.deepEqual(systemCargo(g, systemId), fallback);
});

test("lore waits for an ok reading for its own model and skips unknown, low and dry pools", async (t) => {
  const { g, assign, systemId } = await world(t, false);
  assign("A");
  let calls = 0;
  const complete = async () => { calls++; return manifest(entry("A")); };
  const generate = () => generateCargoLore(g, systemId, complete, options());
  assert.equal(await generate(), "held");
  fuel(g, 0.2, "unrelated");
  assert.equal(await generate(), "held");
  fuel(g, 0.95);
  assert.equal(await generate(), "held");
  fuel(g, 0.2);
  const reset = g.now() + 30000;
  append(g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: new Date(reset).toISOString() } });
  assert.equal(await generate(), "held");
  assert.equal(calls, 0);
  assert.equal(events(g).length, 0);
  assert.equal(systemCargo(g, systemId).size, 0);
  g.now = () => reset + 1;
  await generate();
  assert.equal(calls, 1);
  assert.equal(events(g).length, 1);
});

test("a provider with no metered pool gets lore without a reading, and is still held after a wall hit", async (t) => {
  const { g, assign, systemId } = await world(t, false);
  g.config.providers.fake.pool = { kind: "free" };
  assign("A");
  let calls = 0;
  const complete = async () => { calls++; return manifest(entry("A")); };
  const reset = g.now() + 30000;
  append(g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: new Date(reset).toISOString() } });
  assert.equal(await generateCargoLore(g, systemId, complete, options()), "held");
  assert.equal(calls, 0);
  g.now = () => reset + 1;
  assert.equal(await generateCargoLore(g, systemId, complete, options()), undefined);
  assert.equal(calls, 1);
  assert.equal(events(g).length, 1);
});

test("failed lore skips its retry if the pool drops below reserve", async (t) => {
  const { g, assign, systemId } = await world(t);
  assign("A");
  let calls = 0;
  await generateCargoLore(g, systemId, async () => {
    calls++;
    fuel(g, 0.96);
    throw new Error("mock backend failure");
  }, options());
  assert.equal(calls, 1);
  assert.equal(systemCargo(g, systemId).size, 0);
});

test("timeouts abort each attempt and ignore a provider that never settles", async (t) => {
  const { g, assign, systemId } = await world(t);
  assign("A");
  const expected = systemCargo(g, systemId);
  const signals = [];
  await generateCargoLore(g, systemId, (_prompt, { signal }) => {
    signals.push(signal);
    return new Promise(() => {});
  }, options(10));
  assert.equal(signals.length, 2);
  assert.ok(signals.every((signal) => signal.aborted));
  assert.deepEqual(systemCargo(g, systemId), expected);
});

test("a late graph revision and concurrent completions cannot replace the recorded manifest", async (t) => {
  const { g, assign, systemId, dir } = await world(t);
  const a = assign("A");
  const stale = Promise.withResolvers();
  const inFlight = generateCargoLore(g, systemId, () => stale.promise, options());
  assign("B", ["A"]);
  stale.resolve(manifest(entry("A", "Old product")));
  await inFlight;
  assert.equal(events(g).length, 0, "even without a newer manifest, the old graph is stale");

  const secondHandle = openGalaxy(dir);
  t.after(() => secondHandle.close());
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const runs = [generateCargoLore(g, systemId, () => first.promise, options()), generateCargoLore(secondHandle, systemId, () => second.promise, options())];
  second.resolve(manifest(entry("A", "First committed product"), entry("B")));
  await runs[1];
  first.resolve(manifest(entry("A", "Losing product"), entry("B")));
  await runs[0];
  assert.equal(events(g).length, 1);
  assert.equal(systemCargo(g, systemId).get(a).outgoing.label, "First committed product");
});
