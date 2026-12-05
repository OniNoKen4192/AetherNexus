import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeRepo, repoRoot } from "../helpers.mjs";
import { mapReply, mapStream } from "../fixtures/map.mjs";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
const good = mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] });
const normalize = (text) => text.replaceAll("\r\n", "\n");
function nexus(w, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: w.dir, encoding: "utf8", env: w.env });
  return { code: result.status, out: result.stdout, err: result.stderr };
}
function writeMap(w, systemId, reply) {
  fs.writeFileSync(path.join(w.scriptsDir, `map-${systemId}.json`), JSON.stringify({ name: `map-${systemId}`, role: "map", steps: [{ done: { map: reply } }] }));
}
function setup({ byHand = false } = {}) {
  const repo = makeRepo();
  const scriptsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cli-map-"));
  const w = { ...repo, scriptsDir, env: { ...process.env, NEXUS_FAKE_SCRIPTS: scriptsDir } };
  assert.equal(nexus(w, "init").code, 0);
  repo.git("add", "-A");
  repo.git("commit", "-qm", "init");
  const created = nexus(w, "system", "create", "demo", "--title", "Demo", "--brief-text", "brief", "--seed", "1", ...(byHand ? ["--by-hand"] : []), "--json");
  assert.equal(created.code, 0, created.err);
  const system = JSON.parse(created.out);
  return { ...w, system, cleanup: () => { repo.cleanup(); fs.rmSync(scriptsDir, { recursive: true, force: true }); } };
}
function draw(w, reply = good) {
  writeMap(w, w.system.systemId, reply);
  return nexus(w, "map", "draw", w.system.systemId, "--provider", "fake", "--quiet");
}

test("10 map draw prints success and questions with their exit codes", () => {
  const w = setup();
  try {
    const drawn = draw(w);
    assert.equal(drawn.code, 0, drawn.err);
    assert.equal(normalize(drawn.out), `map drawn: 2 streams — waiting for approval (nexus map show ${w.system.systemId})\n`);
  } finally { w.cleanup(); }
  const q = setup();
  try {
    const asked = draw(q, mapReply({ status: "QUESTIONS", questions: "Which API?\nKeep compatibility?" }));
    assert.equal(asked.code, 2);
    assert.match(normalize(asked.out), /^the orchestrator has questions:\n  - Which API\?\n  - Keep compatibility\?/);
  } finally { q.cleanup(); }
});

test("11 map show --out round trips through map approve --file", () => {
  const w = setup();
  try {
    assert.equal(draw(w).code, 0);
    const file = path.join(w.dir, "map.txt");
    const shown = nexus(w, "map", "show", w.system.systemId, "--out", file);
    assert.equal(shown.code, 0, shown.err);
    assert.equal(shown.out, `map written to ${file}\n`);
    assert.ok(fs.readFileSync(file, "utf8").includes("=== STREAM a ==="));
    const approved = nexus(w, "map", "approve", w.system.systemId, "--file", file);
    assert.equal(approved.code, 0, approved.err);
    assert.match(normalize(approved.out), /^map approved: a, b\n  planet assigned for stream a\n  planet assigned for stream b\n$/);
  } finally { w.cleanup(); }
});

test("12 map approve --file prints check findings and assigns nothing", () => {
  const w = setup();
  try {
    assert.equal(draw(w).code, 0);
    const file = path.join(w.dir, "bad-map.txt");
    fs.writeFileSync(file, mapReply({ streams: [mapStream("a", { territory: ["src/x/**"] }), mapStream("b", { territory: ["src/x/**"] })] }));
    const refused = nexus(w, "map", "approve", w.system.systemId, "--file", file);
    assert.equal(refused.code, 2);
    assert.match(normalize(refused.err), /does not pass the map check:[^\n]+\n  - /);
    const shown = JSON.parse(nexus(w, "system", "show", w.system.systemId, "--json").out);
    assert.equal(shown.planets.filter((planet) => planet.stage !== undefined).length, 0);
    assert.equal(shown.map.status, "ready");
  } finally { w.cleanup(); }
});

test("13 map redraw needs a note and draws again with one", () => {
  const w = setup();
  try {
    assert.equal(draw(w).code, 0);
    const before = JSON.parse(nexus(w, "events", "--json").out).filter((event) => event.kind === "voyage.launched" && event.payload.role === "map").length;
    const missing = nexus(w, "map", "redraw", w.system.systemId, "--provider", "fake", "--quiet");
    assert.notEqual(missing.code, 0);
    assert.match(missing.err, /missing --note/);
    const after = JSON.parse(nexus(w, "events", "--json").out).filter((event) => event.kind === "voyage.launched" && event.payload.role === "map").length;
    assert.equal(after, before);
    writeMap(w, w.system.systemId, mapReply({ overview: "second", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] }));
    const redrawn = nexus(w, "map", "redraw", w.system.systemId, "--note", "better", "--provider", "fake", "--quiet");
    assert.equal(redrawn.code, 0, redrawn.err);
    assert.match(redrawn.out, /^map drawn: 2 streams/);
    const shown = JSON.parse(nexus(w, "system", "show", w.system.systemId, "--json").out);
    assert.equal(shown.map.overview, "second");
  } finally { w.cleanup(); }
});

test("14 map discard prints its line and system show reports no map", () => {
  const w = setup();
  try {
    assert.equal(draw(w).code, 0);
    const discarded = nexus(w, "map", "discard", w.system.systemId);
    assert.equal(discarded.code, 0, discarded.err);
    assert.equal(discarded.out, `map of ${w.system.systemId} discarded\n`);
    const shown = nexus(w, "system", "show", w.system.systemId);
    assert.equal(shown.code, 0, shown.err);
    assert.match(shown.out, /Fleet HQ: no map yet/);
  } finally { w.cleanup(); }
});

test("15 system show and status print Fleet HQ and every waiting stream", () => {
  const w = setup();
  try {
    assert.equal(draw(w).code, 0);
    const shown = normalize(nexus(w, "system", "show", w.system.systemId).out);
    assert.match(shown, /Fleet HQ: map ready for approval/);
    assert.match(shown, /  a  stage 1  src\/a\/\*\*  depends on nothing/);
    assert.match(shown, /  b  stage 2  src\/b\/\*\*  depends on a/);
    const status = normalize(nexus(w, "status").out);
    assert.match(status, /Fleet HQ: map ready for approval/);
    assert.match(status, /  a  stage 1  src\/a\/\*\*  depends on nothing/);
    assert.match(status, /  b  stage 2  src\/b\/\*\*  depends on a/);
  } finally { w.cleanup(); }
});

test("16 hand system and planet provides pass through the CLI", () => {
  const w = setup({ byHand: true });
  try {
    const shown = JSON.parse(nexus(w, "system", "show", w.system.systemId, "--json").out);
    assert.equal(shown.map.map_from, "hand");
    const refused = nexus(w, "map", "draw", w.system.systemId, "--provider", "fake", "--quiet");
    assert.equal(refused.code, 2);
    const assigned = nexus(w, "planet", "assign", w.system.systemId, "--stream", "a", "--territory", "src/a/**", "--provides", "public API", "--by-hand", "--json");
    assert.equal(assigned.code, 0, assigned.err);
    const after = JSON.parse(nexus(w, "system", "show", w.system.systemId, "--json").out);
    assert.equal(after.planets.find((planet) => planet.id === JSON.parse(assigned.out).planetId).provides, "public API");
  } finally { w.cleanup(); }
});
