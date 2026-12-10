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
    c.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["fake"], shakedown: ["fake"] };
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

const choose = (g, extra = {}) => chooseProvider(g, { role: "shakedown", tier: null, mayRefuel: false, ...extra });

test("limiter-shakedown: low and dry pools hold a shakedown", async () => {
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

test("limiter-shakedown: a held shakedown reroutes and an empty order names the role", async () => {
  for (const [reason, setState] of [["low", low], ["dry", dry]]) {
    const reroute = await world((c) => { c.roles.shakedown = ["fake", "spare"]; });
    try {
      setState(reroute, "fake");
      assert.deepEqual(choose(reroute.g), { kind: "fly", provider: "spare", reroutedFrom: { provider: "fake", reason } });
    } finally { reroute.cleanup(); }
  }

  const empty = await world((c) => { c.roles.shakedown = []; });
  try {
    assert.deepEqual(choose(empty.g), { kind: "none", message: "no provider is configured for the shakedown role" });
  } finally { empty.cleanup(); }
});

test("limiter-shakedown: a held shakedown never refuels", async () => {
  const w = await world((c) => {
    c.providers.fake.pool.refuel = { provider: "spare", models: { terra: "m-cheap" }, min_wait_minutes: 30 };
  });
  try {
    low(w, "fake");
    const choice = choose(w.g, { tier: "terra", mayRefuel: true });
    assert.equal(choice.kind, "held");
    assert.equal("canRefuel" in choice, false);
  } finally { w.cleanup(); }
});
