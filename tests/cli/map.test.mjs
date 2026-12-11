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
function setupProspect() {
  const w = setup();
  assert.equal(nexus(w, "prospect", "sight", "one", "--title", "One", "--purpose", "p").code, 0);
  assert.equal(nexus(w, "expedition", "set-out", "one").code, 0);
  const opened = nexus(w, "prospect", "open", "one", "--json");
  assert.equal(opened.code, 0, opened.err);
  w.system = JSON.parse(opened.out);
  return w;
}
const four = () => [mapStream("a"), mapStream("b", { deps: ["a"] }), mapStream("c"), mapStream("d", { deps: ["c"] })];
const whole = (more = {}) => mapReply({ brief: "Build all four.", streams: four(), ...more });
const split = () => mapReply({ brief: "Build a and b.", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })],
  prospect: { id: "one-rest", title: "The rest", purpose: "what is left" } });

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
  const edited = setup();
  try {
    assert.equal(draw(edited).code, 0);
    const file = path.join(edited.dir, "edited-map.txt");
    assert.equal(nexus(edited, "map", "show", edited.system.systemId, "--out", file).code, 0);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("do a", "do a differently"));
    const approved = nexus(edited, "map", "approve", edited.system.systemId, "--file", file);
    assert.equal(approved.code, 0, approved.err);
    assert.match(normalize(approved.out), /^map approved as edited: a, b\n  planet assigned for stream a\n  planet assigned for stream b\n$/);
  } finally { edited.cleanup(); }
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
    assert.ok(shown.indexOf("Fleet HQ: map ready for approval") < shown.indexOf("  a  stage 1"));
    assert.ok(shown.indexOf("Fleet HQ: map ready for approval") < shown.indexOf("  b  stage 2"));
    const status = normalize(nexus(w, "status").out);
    assert.match(status, /Fleet HQ: map ready for approval/);
    assert.match(status, /  a  stage 1  src\/a\/\*\*  depends on nothing/);
    assert.match(status, /  b  stage 2  src\/b\/\*\*  depends on a/);
    assert.ok(status.indexOf("Fleet HQ: map ready for approval") < status.indexOf("  a  stage 1"));
    assert.ok(status.indexOf("Fleet HQ: map ready for approval") < status.indexOf("  b  stage 2"));
  } finally { w.cleanup(); }
});

test("16 hand system and planet provides pass through the CLI", () => {
  const w = setup({ byHand: true });
  try {
    const shown = JSON.parse(nexus(w, "system", "show", w.system.systemId, "--json").out);
    assert.equal(shown.map.map_from, "hand");
    const drawn = draw(w);
    assert.equal(drawn.code, 0, drawn.err);
    assert.match(drawn.out, /^map drawn: /);
    assert.equal(nexus(w, "map", "discard", w.system.systemId).code, 0);
    const assigned = nexus(w, "planet", "assign", w.system.systemId, "--stream", "a", "--territory", "src/a/**", "--provides", "public API", "--by-hand", "--json");
    assert.equal(assigned.code, 0, assigned.err);
    const after = JSON.parse(nexus(w, "system", "show", w.system.systemId, "--json").out);
    assert.equal(after.planets.find((planet) => planet.id === JSON.parse(assigned.out).planetId).provides, "public API");
  } finally { w.cleanup(); }
});

test("17 drawn map prints notes", () => {
  const w = setup();
  try {
    const reply = mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })], questions: "Keep compatibility?\nUse the public API." });
    const drawn = draw(w, reply);
    assert.equal(drawn.code, 0, drawn.err);
    assert.match(normalize(drawn.out), /the orchestrator also noted:\n  - Keep compatibility\?\n  - Use the public API\./);
  } finally { w.cleanup(); }
});

test("18 check rejection prints findings and opens a decision on the second rejection", () => {
  const w = setup();
  try {
    const reply = mapReply({ streams: [mapStream("a", { territory: ["src/x/**"] }), mapStream("b", { territory: ["src/x/**"] })] });
    const first = draw(w, reply);
    assert.equal(first.code, 2);
    assert.match(normalize(first.out), /^map rejected:\n  - territory 'src\/x\/\*\*' is given to a and b/);
    const second = draw(w, reply);
    assert.equal(second.code, 2);
    assert.match(normalize(second.out), /^map rejected:\n  - territory 'src\/x\/\*\*' is given to a and b/);
    assert.match(second.out, /a decision is open on the system/);
  } finally { w.cleanup(); }
});

test("19 map draw refuel is refused without a launch", () => {
  const w = setup();
  try {
    const before = JSON.parse(nexus(w, "events", "--json").out).filter((event) => event.kind === "voyage.launched").length;
    const refused = nexus(w, "map", "draw", w.system.systemId, "--provider", "fake", "--refuel", "--quiet");
    assert.equal(refused.code, 2);
    assert.match(refused.err, /a drawing never refuels/);
    const after = JSON.parse(nexus(w, "events", "--json").out).filter((event) => event.kind === "voyage.launched").length;
    assert.equal(after, before);
  } finally { w.cleanup(); }
});

test("20 map show prints text and JSON and refuses when empty", () => {
  const w = setup();
  try {
    assert.equal(draw(w).code, 0);
    const shown = nexus(w, "map", "show", w.system.systemId);
    assert.equal(shown.code, 0, shown.err);
    assert.match(shown.out, /=== STREAM a ===/);
    assert.match(shown.out, /=== STREAM b ===/);
    const json = nexus(w, "map", "show", w.system.systemId, "--json");
    assert.equal(json.code, 0, json.err);
    assert.match(JSON.parse(json.out).text, /=== STREAM a ===[\s\S]*=== STREAM b ===/);
  } finally { w.cleanup(); }
  const empty = setup();
  try {
    const refused = nexus(empty, "map", "show", empty.system.systemId);
    assert.equal(refused.code, 2);
  } finally { empty.cleanup(); }
});

test("21 map approve reports a missing file and assigns nothing", () => {
  const w = setup();
  try {
    assert.equal(draw(w).code, 0);
    const missing = path.join(w.dir, "missing-map.txt");
    const refused = nexus(w, "map", "approve", w.system.systemId, "--file", missing);
    assert.equal(refused.code, 2);
    assert.match(refused.err, new RegExp(`cannot read ${missing.replaceAll("\\", "\\\\")}`));
    const shown = JSON.parse(nexus(w, "system", "show", w.system.systemId, "--json").out);
    assert.equal(shown.planets.filter((planet) => planet.stage !== undefined).length, 0);
  } finally { w.cleanup(); }
});

test("22 failed drawing prints its failure", () => {
  const w = setup();
  try {
    fs.writeFileSync(path.join(w.scriptsDir, `map-${w.system.systemId}.json`), JSON.stringify({ name: "boom", role: "map", steps: [{ error: { classification: "unknown", message: "boom" } }] }));
    const failed = nexus(w, "map", "draw", w.system.systemId, "--provider", "fake", "--quiet");
    assert.equal(failed.code, 1);
    assert.match(failed.out, /the drawing failed:/);
  } finally { w.cleanup(); }
});

test("24 map split requires keep, refuses refuel, draws the kept streams, and shows the prospect", () => {
  const w = setupProspect();
  try {
    assert.equal(draw(w, whole()).code, 0);
    const missing = nexus(w, "map", "split", w.system.systemId, "--provider", "fake", "--quiet");
    assert.notEqual(missing.code, 0);
    assert.match(missing.err, /missing --keep/);
    const refuel = nexus(w, "map", "split", w.system.systemId, "--keep", "a", "b", "--refuel", "--provider", "fake", "--quiet");
    assert.equal(refuel.code, 2);
    assert.match(refuel.err, /a drawing never refuels/);
    writeMap(w, w.system.systemId, split());
    const result = nexus(w, "map", "split", w.system.systemId, "--keep", "a", "b", "--note", "ship ab first", "--provider", "fake", "--quiet");
    assert.equal(result.code, 0, result.err);
    assert.match(normalize(result.out), /the rest would become prospect one-rest: approve the map to sight it/);
    const shown = nexus(w, "map", "show", w.system.systemId);
    assert.match(shown.out, /Build a and b\./);
    assert.match(shown.out, /=== PROSPECT one-rest ===/);
    const system = normalize(nexus(w, "system", "show", w.system.systemId).out);
    assert.match(system, /  split: keeps a, b; the rest becomes prospect one-rest \(The rest\)/);
    const approved = nexus(w, "map", "approve", w.system.systemId);
    assert.equal(approved.code, 0, approved.err);
    assert.match(normalize(approved.out), /  prospect one-rest sighted, first on the frontier\n$/);
  } finally { w.cleanup(); }
});

test("25 system show prints group and suggested split choices with the split command", () => {
  const grouped = setupProspect();
  try {
    assert.equal(draw(grouped, whole()).code, 0);
    const shown = normalize(nexus(grouped, "system", "show", grouped.system.systemId).out);
    assert.match(shown, /  could be split: keep a, b \(a group of its own\)/);
    assert.match(shown, /  could be split: keep c, d \(a group of its own\)/);
    assert.match(shown, new RegExp(`  nexus map split ${grouped.system.systemId} --keep <stream>\\.\\.\\.`));
  } finally { grouped.cleanup(); }
  const suggested = setupProspect();
  try {
    assert.equal(draw(suggested, mapReply({ brief: "Build a and b.", streams: [mapStream("a"), mapStream("b")],
      split: { keep: ["a"], reason: "a is useful alone" } })).code, 0);
    const shown = normalize(nexus(suggested, "system", "show", suggested.system.systemId).out);
    assert.match(shown, /  could be split: keep a \(suggested: a is useful alone\)/);
  } finally { suggested.cleanup(); }
});

test("26 usage includes map split", () => {
  const w = setup();
  try {
    const usage = nexus(w, "help");
    assert.match(normalize(usage.out + usage.err), /  map split <system-id> --keep <stream>\.\.\. \[--note <text>\] \[--provider <p>\] \[--override\] \[--quiet\]/);
  } finally { w.cleanup(); }
});

test("27 system show says that a split stands while no split map is waiting, and how to go back", () => {
  const w = setupProspect();
  try {
    assert.equal(draw(w, whole()).code, 0);
    writeMap(w, w.system.systemId, mapReply({ brief: "Build a.", streams: [mapStream("a")], prospect: { id: "one-rest" } }));
    const rejected = nexus(w, "map", "split", w.system.systemId, "--keep", "a", "b", "--provider", "fake", "--quiet");
    assert.equal(rejected.code, 2, rejected.err);
    const line = `  split standing: the drawing keeps a, b (nexus map discard ${w.system.systemId} goes back to the whole prospect)`;
    assert.ok(normalize(nexus(w, "system", "show", w.system.systemId).out).split("\n").includes(line));
    assert.ok(normalize(nexus(w, "status").out).split("\n").includes(line));
    assert.equal(nexus(w, "map", "discard", w.system.systemId).code, 0);
    assert.doesNotMatch(nexus(w, "system", "show", w.system.systemId).out, /split standing/);
  } finally { w.cleanup(); }
});
