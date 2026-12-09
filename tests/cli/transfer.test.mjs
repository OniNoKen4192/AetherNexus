import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeRepo, writeSpec, repoRoot } from "../helpers.mjs";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
const ENV = { ...process.env, NEXUS_FAKE_SCRIPTS: path.join(repoRoot, "tests", "fixtures", "scripts") };
function nexus(dir, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8", env: ENV });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

function setup() {
  const repo = makeRepo();
  assert.equal(nexus(repo.dir, "init").code, 0); repo.git("add", "-A"); repo.git("commit", "-qm", "init");
  const system = JSON.parse(nexus(repo.dir, "system", "create", "demo", "--title", "Demo", "--brief-text", "b", "--seed", "1", "--json").out);
  const a = JSON.parse(nexus(repo.dir, "planet", "assign", system.systemId, "--stream", "A", "--territory", "src/**", "--json").out);
  const c = JSON.parse(nexus(repo.dir, "planet", "assign", system.systemId, "--stream", "C", "--depends-on", "A", "--json").out);
  const spec = writeSpec(repo.dir, "T1"); repo.git("add", "-A"); repo.git("commit", "-qm", "spec");
  assert.equal(nexus(repo.dir, "moon", "assign", a.planetId, spec, "--json").code, 0);
  return { ...repo, system, a, c };
}

test("7: CLI assigns dependencies, transfers cargo and sends supplies", () => {
  const w = setup();
  try {
    const shown = JSON.parse(nexus(w.dir, "system", "show", w.system.systemId, "--json").out);
    assert.deepEqual(JSON.parse(shown.planets.find((planet) => planet.id === w.c.planetId).depends_on), ["A"]);
    for (const args of [["delivery", "send", "T1", "--provider", "fake", "--quiet"], ["customs", "send", "T1", "--provider", "fake", "--quiet"], ["cargo", "dock", "T1"]]) {
      const result = nexus(w.dir, ...args); assert.equal(result.code, 0, result.err);
    }
    const transfer = nexus(w.dir, "transfer", "send", w.a.planetId);
    assert.equal(transfer.code, 0, transfer.err); assert.match(transfer.out, /^transfer .+ docked at Fleet HQ\r?\n$/);
    const supplies = nexus(w.dir, "supplies", "send", w.c.planetId);
    assert.equal(supplies.code, 0, supplies.err); assert.match(supplies.out, new RegExp(`^supplies .+ arrived at ${shown.planets.find((planet) => planet.id === w.c.planetId).name}\\r?\\n$`));
  } finally { w.cleanup(); }
});

test("8-9: CLI errors, JSON, system show and status retain old output and append waterfall reads", () => {
  const w = setup();
  try {
    const system = JSON.parse(nexus(w.dir, "system", "show", w.system.systemId, "--json").out);
    const planetA = system.planets.find((planet) => planet.id === w.a.planetId);
    const planetC = system.planets.find((planet) => planet.id === w.c.planetId);
    const refusal = nexus(w.dir, "transfer", "send", w.c.planetId);
    assert.equal(refusal.code, 2); assert.equal(refusal.out, ""); assert.equal(refusal.err.replaceAll("\r\n", "\n"), `planet ${planetC.name} holds no cargo\n`);
    const usage = nexus(w.dir, "transfer", "send"); assert.equal(usage.code, 1); assert.match(usage.err, /usage:/i);
    for (const args of [["delivery", "send", "T1", "--provider", "fake", "--quiet"], ["customs", "send", "T1", "--provider", "fake", "--quiet"], ["cargo", "dock", "T1"]]) assert.equal(nexus(w.dir, ...args).code, 0);
    const json = nexus(w.dir, "transfer", "send", w.a.planetId, "--json");
    assert.equal(json.code, 0, json.err); assert.equal(JSON.parse(json.out).outcome, "docked");
    const existing = [`${w.system.systemId}  Demo`, ...system.planets.map((planet) => `  ${planet.id}  ${planet.name}  moons: ${planet.moons.length}`)];
    const waterfall = [`Stage 1  ${planetA.name}  A  delivered to Fleet HQ`, `Stage 2  ${planetC.name}  C  waiting for supplies from Fleet HQ`, "Fleet HQ: 1 of 2 streams delivered"];
    const shown = nexus(w.dir, "system", "show", w.system.systemId);
    assert.equal(shown.out.replaceAll("\r\n", "\n"), [...existing, ...waterfall].join("\n") + "\n");
    const status = nexus(w.dir, "status");
    const statusLines = status.out.replaceAll("\r\n", "\n").split("\n");
    assert.match(statusLines[0], /^task\s+body\s+status\s+round\s+latest voyage$/);
    assert.match(statusLines[1], /^T1\s+\S+\s+docked\s+1\s+returned \(.+\)$/);
    assert.deepEqual(statusLines.slice(2), ["", w.system.systemId, ...waterfall, ""]);
  } finally { w.cleanup(); }
});

test("10: help documents transfer, supplies and dependency assignment", () => {
  const w = makeRepo();
  try {
    const help = nexus(w.dir, "--help"); assert.equal(help.code, 0, help.err);
    assert.match(help.out, /transfer send <planet-id>/); assert.match(help.out, /supplies send <planet-id>/); assert.match(help.out, /--depends-on <stream>/);
  } finally { w.cleanup(); }
});
