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
    c.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["fake"] };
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

const choose = (g, extra = {}) => chooseProvider(g, { role: "map", tier: null, mayRefuel: false, ...extra });

test("limiter-map: low and dry pools hold a drawing", async () => {
  for (const [reason, setState] of [["low", low], ["dry", dry]]) {
    const w = await world();
    try {
      setState(w, "fake");
      const choice = choose(w.g);
      assert.equal(choice.kind, "held");
      assert.equal(choice.provider, "fake");
      assert.equal(choice.reason, reason);
      if (reason === "dry") assert.equal(choice.until, RESET);
    } finally { w.cleanup(); }
  }
});

test("limiter-map: a held drawing reroutes to the next allowed provider", async () => {
  for (const [reason, setState] of [["low", low], ["dry", dry]]) {
    const w = await world((c) => { c.roles.map = ["fake", "spare"]; });
    try {
      setState(w, "fake");
      assert.deepEqual(choose(w.g), { kind: "fly", provider: "spare", reroutedFrom: { provider: "fake", reason } });
    } finally { w.cleanup(); }
  }
});

test("limiter-map: drawings never refuel while deliveries retain refuel behavior", async () => {
  const w = await world((c) => {
    c.providers.fake.pool.refuel = { provider: "spare", models: { terra: "m-cheap" }, min_wait_minutes: 30 };
  });
  try {
    low(w, "fake");
    const drawing = choose(w.g, { tier: "terra", mayRefuel: true });
    assert.equal(drawing.kind, "held");
    assert.equal("canRefuel" in drawing, false);
    const delivery = chooseProvider(w.g, { role: "implement", tier: "terra", mayRefuel: true });
    assert.deepEqual(delivery, { kind: "fly", provider: "spare", model: "m-cheap", refuelFor: { provider: "fake", reason: "low" } });
  } finally { w.cleanup(); }
});

test("limiter-map: override and capacity retain normal chooser semantics", async () => {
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

test("limiter-map: map, plan and review orders are independent and empty map order is refused", async () => {
  const w = await world((c) => {
    c.roles.map = ["spare", "fake"];
    c.roles.plan = ["fake", "spare"];
    c.roles.review = ["fake", "spare"];
  });
  try {
    low(w, "fake");
    assert.deepEqual(choose(w.g), { kind: "fly", provider: "spare" });
    assert.deepEqual(chooseProvider(w.g, { role: "plan", tier: null, mayRefuel: false }), { kind: "fly", provider: "spare", reroutedFrom: { provider: "fake", reason: "low" } });
    assert.deepEqual(chooseProvider(w.g, { role: "review", tier: null, mayRefuel: false }), { kind: "fly", provider: "fake" });
    w.g.config.roles.map = [];
    assert.deepEqual(choose(w.g), { kind: "none", message: "no provider is configured for the map role" });
  } finally { w.cleanup(); }
});
