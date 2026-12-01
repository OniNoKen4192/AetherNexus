import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, normalizeConfig, validateConfig } from "../../dist/config/schema.js";

function config(patch) {
  const value = structuredClone(DEFAULT_CONFIG);
  patch?.(value);
  return value;
}

test("roles-plan: plan defaults to a distinct copy of the review order", () => {
  const value = config((c) => {
    c.providers = { a: { adapter: "fake" }, b: { adapter: "fake" } };
    c.roles = { implement: ["a"], review: ["b", "a"] };
  });
  const normalized = normalizeConfig(value);
  assert.deepEqual(normalized.roles.plan, ["b", "a"]);
  assert.notStrictEqual(normalized.roles.plan, normalized.roles.review);
});

test("roles-plan: omitted roles use every provider and an explicit plan order is kept", () => {
  const omitted = config((c) => {
    c.providers = { a: { adapter: "fake" }, b: { adapter: "fake" } };
    delete c.roles;
  });
  const normalized = normalizeConfig(omitted);
  assert.deepEqual(normalized.roles.plan, normalized.roles.review);
  assert.deepEqual(normalized.roles.plan, ["a", "b"]);

  const explicit = config((c) => { c.roles.plan = ["fake", "claude"]; });
  assert.deepEqual(normalizeConfig(explicit).roles.plan, ["fake", "claude"]);
});

test("roles-plan: unknown providers and non-list plan values are refused", () => {
  const unknown = config((c) => { c.roles.plan = ["nope"]; });
  assert.ok(validateConfig(unknown).includes("roles.plan names unknown provider 'nope'"));
  const wrongType = config((c) => { c.roles.plan = "a"; });
  assert.ok(validateConfig(wrongType).some((error) => error.includes("roles.plan") && error.includes("array of strings")));
});

test("roles-plan: planning max_tasks defaults, preserves values, and validates strictly", () => {
  const absent = config((c) => { delete c.planning; });
  assert.equal(normalizeConfig(absent).planning.max_tasks, 12);
  const missing = config((c) => { c.planning = {}; });
  assert.equal(normalizeConfig(missing).planning.max_tasks, 12);
  const given = config((c) => { c.planning = { max_tasks: 7 }; });
  assert.equal(normalizeConfig(given).planning.max_tasks, 7);

  for (const value of [0, 1.5, "3"]) {
    const invalid = config((c) => { c.planning = { max_tasks: value }; });
    assert.ok(validateConfig(invalid).includes("'planning.max_tasks' must be an integer >= 1"));
  }
  const unknown = config((c) => { c.planning = { nope: 1 }; });
  assert.ok(validateConfig(unknown).includes("unknown key 'planning.nope'"));
});

test("roles-plan: default config is valid and contains planning defaults", () => {
  assert.deepEqual(validateConfig(DEFAULT_CONFIG), []);
  assert.deepEqual(DEFAULT_CONFIG.roles.plan, ["claude", "fake"]);
  assert.equal(DEFAULT_CONFIG.planning.max_tasks, 12);
});
