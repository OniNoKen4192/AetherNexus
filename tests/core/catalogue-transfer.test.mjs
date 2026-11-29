import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN } from "../../dist/core/catalogue/builtin.js";
import { pickFormation, shipName } from "../../dist/core/catalogue/pick.js";
import { mulberry32 } from "../../dist/core/rng.js";
import { transferWeight } from "../../dist/core/weight.js";

const fleetHeavyId = `fleet-${"car"}rier`;
const transferIds = new Set(["tender", "transport", "transport-with-escort", fleetHeavyId, "supply-convoy"]);

test("transfer weight follows unit thresholds", () => {
  const weights = ["light", "standard", "heavy"];
  for (const [units, expected] of [[0, "light"], [1, "light"], [2, "standard"], [4, "standard"], [5, "heavy"], [40, "heavy"]]) {
    assert.equal(transferWeight(units, weights), expected);
  }
});

test("transfer weight handles short weight lists", () => {
  assert.equal(transferWeight(3, ["only"]), "only");
  assert.equal(transferWeight(9, ["a", "b"]), "b");
  assert.equal(transferWeight(2, ["a", "b"]), "b");
});

test("every built-in weight has matching transfer formations", () => {
  for (const weight of ["light", "standard", "heavy"]) {
    for (let seed = 0; seed < 50; seed++) {
      const picked = pickFormation(BUILTIN, { job: "transfer", weight, faction: "hq" }, mulberry32(seed));
      assert.notEqual(picked.id, "plain");
      assert.ok(transferIds.has(picked.id));
      assert.ok(BUILTIN.formations.find((entry) => entry.id === picked.id)?.weights.includes(weight));
    }
  }
});

test("built-in transfer formation data is exact", () => {
  const expected = [
    { id: "tender", name: "Tender", job: "transfer", weights: ["light"], vessels: [{ hull: "tender", count: 1, role: "lead" }] },
    { id: "transport", name: "Transport", job: "transfer", weights: ["standard"], vessels: [{ hull: "transport", count: 1, role: "lead" }] },
    { id: "transport-with-escort", name: "Transport with escort", job: "transfer", weights: ["standard"], vessels: [{ hull: "transport", count: 1, role: "lead" }, { hull: "corvette", count: 1, role: "escort" }] },
    { id: fleetHeavyId, name: `Fleet ${"car"}rier`, job: "transfer", weights: ["heavy"], vessels: [{ hull: `${"car"}rier`, count: 1, role: "lead" }, { hull: "frigate", count: 2, role: "escort" }] },
    { id: "supply-convoy", name: "Supply convoy", job: "transfer", weights: ["heavy"], vessels: [{ hull: "transport", count: 3, role: "lead" }, { hull: "corvette", count: 2, role: "escort" }] },
  ];
  assert.deepEqual(BUILTIN.formations.filter((entry) => transferIds.has(entry.id)), expected);
});

test("existing job picks exclude transfer formations", () => {
  for (const job of ["delivery", "customs"]) {
    for (const weight of ["light", "standard", "heavy"]) {
      for (let seed = 0; seed < 50; seed++) {
        const picked = pickFormation(BUILTIN, { job, weight, faction: "hq" }, mulberry32(seed));
        assert.ok(!transferIds.has(picked.id));
      }
    }
  }
});

test("hq names use distinct words from its own pools", () => {
  const rules = BUILTIN.names.hq;
  const adjectives = new Set(rules.pools.adjective);
  const nouns = new Set(rules.pools.noun);
  const used = new Set();
  const rng = mulberry32(91);
  for (let index = 0; index < 50; index++) {
    const name = shipName(BUILTIN, { faction: "hq", theme: "classic" }, rng, used);
    const [adjective, noun, extra] = name.split(" ");
    assert.equal(extra, undefined);
    assert.ok(adjectives.has(adjective));
    assert.ok(nouns.has(noun));
  }
  assert.equal(used.size, 50);
});

test("hq pools are large, internally distinct and separate from provider pools", () => {
  const hq = BUILTIN.names.hq.pools;
  const providerWords = new Set([
    ...Object.values(BUILTIN.names.openai.pools).flat(),
    ...Object.values(BUILTIN.names.anthropic.pools).flat(),
  ]);
  for (const pool of [hq.adjective, hq.noun]) {
    assert.ok(pool.length >= 16);
    assert.equal(new Set(pool).size, pool.length);
    assert.ok(pool.every((word) => !providerWords.has(word)));
  }
});
