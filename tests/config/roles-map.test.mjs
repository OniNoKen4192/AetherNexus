import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, normalizeConfig, validateConfig } from "../../dist/config/schema.js";

function config(patch) {
  const value = structuredClone(DEFAULT_CONFIG);
  patch?.(value);
  return value;
}

test("roles-map: map defaults to a distinct copy of the review order", () => {
  const value = config((c) => {
    c.providers = { a: { adapter: "fake" }, b: { adapter: "fake" } };
    c.roles = { implement: ["a"], review: ["b", "a"] };
  });
  const normalized = normalizeConfig(value);
  assert.deepEqual(normalized.roles.map, ["b", "a"]);
  assert.notStrictEqual(normalized.roles.map, normalized.roles.review);
  assert.notStrictEqual(normalized.roles.map, normalized.roles.plan);
});

test("roles-map: omitted roles use every provider and an explicit map order is kept", () => {
  const omitted = config((c) => {
    c.providers = { a: { adapter: "fake" }, b: { adapter: "fake" } };
    delete c.roles;
  });
  const normalized = normalizeConfig(omitted);
  assert.deepEqual(normalized.roles.map, normalized.roles.review);
  assert.deepEqual(normalized.roles.map, ["a", "b"]);

  const explicit = config((c) => {
    c.roles.plan = ["fake"];
    c.roles.map = ["claude", "fake"];
  });
  assert.deepEqual(normalizeConfig(explicit).roles.map, ["claude", "fake"]);
});

test("roles-map: unknown providers and non-list map values are refused", () => {
  const unknown = config((c) => { c.roles.map = ["nope"]; });
  assert.ok(validateConfig(unknown).includes("roles.map names unknown provider 'nope'"));
  const wrongType = config((c) => { c.roles.map = "a"; });
  assert.ok(validateConfig(wrongType).some((error) => error.includes("roles.map") && error.includes("array of strings")));
});

test("roles-map: planning max_streams defaults, preserves values, and validates strictly", () => {
  const absent = config((c) => { delete c.planning; });
  assert.deepEqual(normalizeConfig(absent).planning, { max_tasks: 12, max_streams: 6, max_prospects: 20 });
  const missing = config((c) => { c.planning = { max_tasks: 7 }; });
  assert.deepEqual(normalizeConfig(missing).planning, { max_tasks: 7, max_streams: 6, max_prospects: 20 });
  const given = config((c) => { c.planning = { max_streams: 4 }; });
  assert.deepEqual(normalizeConfig(given).planning, { max_tasks: 12, max_streams: 4, max_prospects: 20 });

  for (const value of [0, 1.5, "3"]) {
    const invalid = config((c) => { c.planning = { max_streams: value }; });
    assert.ok(validateConfig(invalid).includes("'planning.max_streams' must be an integer >= 1"));
  }
  const unknown = config((c) => { c.planning = { nope: 1 }; });
  assert.ok(validateConfig(unknown).includes("unknown key 'planning.nope'"));
});

test("roles-map: default config is valid and contains map defaults", () => {
  assert.deepEqual(validateConfig(DEFAULT_CONFIG), []);
  assert.deepEqual(DEFAULT_CONFIG.roles.map, ["claude", "fake"]);
  assert.deepEqual(DEFAULT_CONFIG.planning, { max_tasks: 12, max_streams: 6, max_prospects: 20 });
});
