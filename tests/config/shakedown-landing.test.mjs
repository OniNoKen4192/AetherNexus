import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, landingSettings, normalizeConfig, shakedownSettings, validateConfig } from "../../dist/config/schema.js";

function config(patch) {
  const value = structuredClone(DEFAULT_CONFIG);
  patch?.(value);
  return value;
}

test("shakedown config: provider order defaults, explicit values, and validation", () => {
  const omitted = config((c) => {
    c.providers = { a: { adapter: "fake" }, b: { adapter: "fake" } };
    c.roles = { implement: ["a"], review: ["b", "a"] };
  });
  const normalized = normalizeConfig(omitted);
  assert.deepEqual(normalized.roles.shakedown, ["b", "a"]);
  assert.notStrictEqual(normalized.roles.shakedown, normalized.roles.review);
  assert.notStrictEqual(normalized.roles.shakedown, normalized.roles.plan);
  assert.notStrictEqual(normalized.roles.shakedown, normalized.roles.map);

  const explicit = config((c) => { c.roles.shakedown = ["fake", "claude"]; });
  assert.deepEqual(normalizeConfig(explicit).roles.shakedown, ["fake", "claude"]);
  const unknown = config((c) => { c.roles.shakedown = ["nope"]; });
  assert.ok(validateConfig(unknown).includes("roles.shakedown names unknown provider 'nope'"));
  const wrongType = config((c) => { c.roles.shakedown = "fake"; });
  assert.ok(validateConfig(wrongType).some((error) => error.includes("roles.shakedown") && error.includes("array of strings")));
  assert.deepEqual(DEFAULT_CONFIG.roles.shakedown, ["claude", "fake"]);
  assert.deepEqual(validateConfig(DEFAULT_CONFIG), []);
});

test("shakedown and landing blocks are optional and preserve fully set values", () => {
  const absent = config((c) => { delete c.shakedown; delete c.landing; });
  assert.deepEqual(validateConfig(absent), []);
  const normalized = normalizeConfig(absent);
  assert.equal(normalized.shakedown, undefined);
  assert.equal(normalized.landing, undefined);

  const full = config((c) => {
    c.shakedown = { suite_command: "npm run check", setup_command: "npm ci", suite_timeout_minutes: 5, suite_tail_lines: 50 };
    c.landing = { via: "pull_request", branch: "trunk", remote: "upstream", poll_minutes: 10 };
  });
  assert.deepEqual(validateConfig(full), []);
  const kept = normalizeConfig(full);
  assert.deepEqual(kept.shakedown, full.shakedown);
  assert.deepEqual(kept.landing, full.landing);
});

test("shakedown and landing reject unknown keys", () => {
  const shakedown = config((c) => { c.shakedown = { nope: true }; });
  assert.ok(validateConfig(shakedown).includes("unknown key 'shakedown.nope'"));
  const landing = config((c) => { c.landing = { nope: true }; });
  assert.ok(validateConfig(landing).includes("unknown key 'landing.nope'"));
});

test("shakedown and landing positive integer settings validate strictly", () => {
  for (const [block, key] of [["shakedown", "suite_timeout_minutes"], ["shakedown", "suite_tail_lines"], ["landing", "poll_minutes"]]) {
    for (const value of [0, -1, 1.5, "3"]) {
      const invalid = config((c) => { c[block] = { [key]: value }; });
      assert.ok(validateConfig(invalid).includes(`'${block}.${key}' must be an integer >= 1`));
    }
  }
});

test("shakedown commands and landing arguments validate", () => {
  for (const value of ["", "  "]) {
    const invalid = config((c) => { c.shakedown = { suite_command: value }; });
    assert.ok(validateConfig(invalid).includes("'shakedown.suite_command' must be non-empty"));
  }
  const via = config((c) => { c.landing = { via: "rebase" }; });
  assert.ok(validateConfig(via).includes("'landing.via' must be \"merge\" or \"pull_request\", got \"rebase\""));
  for (const key of ["branch", "remote"]) {
    for (const value of ["", "-f", "a b", "--upload-pack=x"]) {
      const invalid = config((c) => { c.landing = { [key]: value }; });
      assert.ok(validateConfig(invalid).includes(`'landing.${key}' must be a ${key} name, got ${JSON.stringify(value)}`));
    }
    for (const value of ["main", "release/1.2", "origin"]) {
      const valid = config((c) => { c.landing = { [key]: value }; });
      assert.deepEqual(validateConfig(valid), []);
    }
  }
});

test("shakedown settings apply defaults and configured values", () => {
  assert.deepEqual(shakedownSettings(DEFAULT_CONFIG), { suiteCommand: "npm test", setupCommand: null, timeoutMs: 1_800_000, tailLines: 200 });
  const custom = config((c) => {
    c.shakedown = { suite_command: "npm run check", setup_command: " npm ci ", suite_timeout_minutes: 5, suite_tail_lines: 50 };
  });
  assert.deepEqual(shakedownSettings(custom), { suiteCommand: "npm run check", setupCommand: "npm ci", timeoutMs: 300_000, tailLines: 50 });
  const empty = config((c) => { c.shakedown = { setup_command: "" }; });
  assert.equal(shakedownSettings(empty).setupCommand, null);
});

test("landing settings apply defaults and configured values", () => {
  assert.deepEqual(landingSettings(DEFAULT_CONFIG), { via: "merge", branch: "main", remote: "origin", pollMs: 120_000 });
  const custom = config((c) => {
    c.landing = { via: "pull_request", branch: "trunk", remote: "upstream", poll_minutes: 10 };
  });
  assert.deepEqual(landingSettings(custom), { via: "pull_request", branch: "trunk", remote: "upstream", pollMs: 600_000 });
});
