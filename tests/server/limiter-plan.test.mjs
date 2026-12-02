import { test } from "node:test";
import assert from "node:assert/strict";
import { makeGalaxy } from "../helpers.mjs";
import { append } from "../../dist/db/events.js";
import { chooseProvider } from "../../dist/server/limiter/limiter.js";

const NOW = Date.parse("2026-11-17T12:00:00.000Z");
const RESET = "2026-11-17T14:00:00.000Z";

async function world(extra) {
  const w = await makeGalaxy((c) => {
    c.providers.fake.pool = { kind: "window", reserve_floor: 0.1 };
    c.providers.spare = { adapter: "fake", pool: { kind: "window", reserve_floor: 0.1 } };
    c.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"] };
    extra?.(c);
  });
  w.g.now = () => NOW;
  return w;
}

function low(w, provider) {
  append(w.g.db, { kind: "fuel.reading", provider, ts: new Date(NOW).toISOString(), payload: { window: "window", used: 0.95, resets_at: RESET, source: "reported" } });
}

function dry(w, provider) {
  append(w.g.db, { kind: "fuel.exhausted", provider, ts: new Date(NOW).toISOString(), payload: { until: RESET, voyage_id: "v" } });
}

const choose = (g, extra = {}) => chooseProvider(g, { role: "plan", tier: null, mayRefuel: false, ...extra });

test("limiter-plan: low and dry pools hold a survey", async () => {
  for (const [reason, setState] of [["low", low], ["dry", dry]]) {
    const w = await world();
    try {
      setState(w, "fake");
      const choice = choose(w.g);
      assert.equal(choice.kind, "held");
      assert.equal(choice.provider, "fake");
      assert.equal(choice.reason, reason);
    } finally { w.cleanup(); }
  }
});

test("limiter-plan: a held survey reroutes to the next allowed provider", async () => {
  for (const [reason, setState] of [["low", low], ["dry", dry]]) {
    const w = await world((c) => { c.roles.plan = ["fake", "spare"]; });
    try {
      setState(w, "fake");
      assert.deepEqual(choose(w.g), { kind: "fly", provider: "spare", reroutedFrom: { provider: "fake", reason } });
    } finally { w.cleanup(); }
  }
});

test("limiter-plan: surveys never refuel while deliveries retain refuel behavior", async () => {
  const w = await world((c) => {
    c.providers.fake.pool.refuel = { provider: "spare", models: { terra: "m-cheap" }, min_wait_minutes: 30 };
  });
  try {
    low(w, "fake");
    const plan = choose(w.g, { tier: "terra", mayRefuel: true });
    assert.equal(plan.kind, "held");
    assert.equal("canRefuel" in plan, false);
    const delivery = chooseProvider(w.g, { role: "implement", tier: "terra", mayRefuel: true });
    assert.deepEqual(delivery, { kind: "fly", provider: "spare", model: "m-cheap", refuelFor: { provider: "fake", reason: "low" } });
  } finally { w.cleanup(); }
});

test("limiter-plan: override and capacity retain normal chooser semantics", async () => {
  const w = await world();
  try {
    dry(w, "fake");
    assert.deepEqual(choose(w.g, { override: true }), { kind: "fly", provider: "fake" });
    assert.deepEqual(choose(w.g, { capacity: { free: 0, providerUse: new Map() } }), { kind: "none", message: "the concurrency limit is reached" });
    const capacity = { free: 1, providerUse: new Map() };
    assert.deepEqual(choose(w.g, { override: true, capacity }), { kind: "fly", provider: "fake" });
    assert.equal(capacity.free, 0);
    assert.equal(capacity.providerUse.get("fake"), 1);
  } finally { w.cleanup(); }
});

test("limiter-plan: review passes low and its order is independent", async () => {
  const w = await world((c) => {
    c.roles.review = ["fake", "spare"];
    c.roles.plan = ["spare", "fake"];
  });
  try {
    low(w, "fake");
    const review = chooseProvider(w.g, { role: "review", tier: null, mayRefuel: false });
    const plan = choose(w.g);
    assert.deepEqual(review, { kind: "fly", provider: "fake" });
    assert.deepEqual(plan, { kind: "fly", provider: "spare" });
  } finally { w.cleanup(); }
});
