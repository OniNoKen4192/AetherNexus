import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { makeRepo, repoRoot } from "../helpers.mjs";
import { surveyReply, surveySpec } from "../fixtures/survey.mjs";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
function nexus(w, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: w.dir, encoding: "utf8", env: w.env });
  return { code: result.status, out: result.stdout, err: result.stderr };
}
function writeSurvey(w, reply, extra = {}) {
  fs.writeFileSync(path.join(w.scriptsDir, "survey-a.json"), JSON.stringify({ name: "survey-a", role: "plan", steps: [...(extra.steps ?? []), { done: { survey: reply } }] }));
}
const charted = surveyReply({ overview: "Two tasks.", specs: [
  { taskId: "a.01", text: surveySpec("a.01", { touch: ["src/a/a.01.js"], hint: "terra" }) },
  { taskId: "a.02", text: surveySpec("a.02", { touch: ["src/a/a.02.js"], deps: ["a.01"], hint: "terra" }) },
] });
function setup({ byHand = false, reply = charted } = {}) {
  const repo = makeRepo(); const scriptsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cli-survey-"));
  const w = { ...repo, scriptsDir, env: { ...process.env, NEXUS_FAKE_SCRIPTS: scriptsDir } };
  assert.equal(nexus(w, "init").code, 0); repo.git("add", "-A"); repo.git("commit", "-qm", "init");
  const system = JSON.parse(nexus(w, "system", "create", "demo", "--title", "Demo", "--brief-text", "b", "--seed", "1", "--json").out);
  const args = ["planet", "assign", system.systemId, "--stream", "a", "--territory", "src/a/**", "--json", ...(byHand ? ["--by-hand"] : [])];
  const planet = JSON.parse(nexus(w, ...args).out); writeSurvey(w, reply);
  return { ...w, system, planet, cleanup: () => { repo.cleanup(); fs.rmSync(scriptsDir, { recursive: true, force: true }); } };
}
const lines = (text) => text.replaceAll("\r\n", "\n");

test("planet assign with a territory, then survey send, charts the planet", () => {
  const w = setup(); try {
    const sent = nexus(w, "survey", "send", w.planet.planetId, "--provider", "fake", "--quiet");
    assert.equal(sent.code, 0, sent.err); assert.match(sent.out, /^charted 2 tasks for .+: a\.01, a\.02 — overview .+\r?\n$/);
    const shown = nexus(w, "system", "show", w.system.systemId); assert.equal(shown.code, 0); assert.match(shown.out, /0 of 2 moons settled/);
  } finally { w.cleanup(); }
});

test("a rejected survey prints its findings and exits 2", () => {
  const reply = surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01", { touch: ["docs/outside.md"] }) }] });
  const w = setup({ reply }); try {
    const sent = nexus(w, "survey", "send", w.planet.planetId, "--provider", "fake", "--quiet");
    assert.equal(sent.code, 2); assert.match(lines(sent.out), /^survey rejected:\n  - a\.01:/);
  } finally { w.cleanup(); }
});

test("survey send on a surveyed planet exits 2 with the reason on stderr", () => {
  const w = setup(); try {
    assert.equal(nexus(w, "survey", "send", w.planet.planetId, "--provider", "fake", "--quiet").code, 0);
    const again = nexus(w, "survey", "send", w.planet.planetId, "--provider", "fake", "--quiet");
    assert.equal(again.code, 2); assert.equal(again.out, ""); assert.match(again.err, /has been surveyed/);
  } finally { w.cleanup(); }
});

test("planet amend prints its line; --by-survey with --by-hand exits 2", () => {
  const w = setup(); try {
    const amended = nexus(w, "planet", "amend", w.planet.planetId, "--by-hand");
    assert.equal(amended.code, 0, amended.err); assert.match(amended.out, new RegExp(`^amended planet ${w.planet.planetId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: tasks by hand, territory src/a/\\*\\*`));
    const both = nexus(w, "planet", "amend", w.planet.planetId, "--by-hand", "--by-survey");
    assert.equal(both.code, 2); assert.match(both.err, /give at most one of --by-survey or --by-hand/);
  } finally { w.cleanup(); }
});

test("survey send --refuel exits 2 with 'a survey never refuels'", () => {
  const w = setup(); try {
    const sent = nexus(w, "survey", "send", w.planet.planetId, "--refuel");
    assert.equal(sent.code, 2); assert.match(sent.err, /a survey never refuels/);
    const events = JSON.parse(nexus(w, "events", "--json").out); assert.ok(!events.some((event) => event.kind === "voyage.launched"));
  } finally { w.cleanup(); }
});

test("--json prints the SurveyResult", () => {
  const w = setup(); try {
    const sent = nexus(w, "survey", "send", w.planet.planetId, "--provider", "fake", "--quiet", "--json");
    assert.equal(sent.code, 0, sent.err); const result = JSON.parse(sent.out); assert.equal(result.outcome, "charted"); assert.deepEqual(result.tasks, ["a.01", "a.02"]);
  } finally { w.cleanup(); }
});

test("planet assign --by-hand assigns a hand planet", () => {
  const w = setup({ byHand: true }); try {
    const shown = JSON.parse(nexus(w, "system", "show", w.system.systemId, "--json").out);
    assert.equal(shown.planets.find((planet) => planet.id === w.planet.planetId).state.tasksFrom, "hand");
  } finally { w.cleanup(); }
});

test("decision answer --mine on a planet's question prints resolved and the charted line", async () => {
  const w = setup(); try {
    writeSurvey(w, charted, { steps: [{ delay_ms: 10000 }] });
    const child = spawn(process.execPath, [CLI, "survey", "send", w.planet.planetId, "--provider", "fake", "--quiet"], { cwd: w.dir, env: w.env, stdio: ["ignore", "pipe", "pipe"] });
    try {
      let out = "", err = ""; child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8"); child.stdout.on("data", (chunk) => { out += chunk; }); child.stderr.on("data", (chunk) => { err += chunk; });
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        const events = JSON.parse(nexus(w, "events", "--json").out);
        if (events.some((event) => event.kind === "voyage.launched" && event.payload?.role === "plan")) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const events = JSON.parse(nexus(w, "events", "--json").out);
      assert.ok(events.some((event) => event.kind === "voyage.launched" && event.payload?.role === "plan"), "survey launch did not appear in the event log within 60 seconds");
      fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n");
      const code = await new Promise((resolve) => child.on("close", resolve)); assert.equal(code, 2, err);
      const id = Number(/nexus decision answer (\d+)/.exec(out)?.[1]); assert.ok(Number.isInteger(id));
      const answered = nexus(w, "decision", "answer", String(id), "--mine");
      assert.equal(answered.code, 0, answered.err); assert.match(answered.out, /^resolved; charted 2 tasks for .+: a\.01, a\.02 — overview /);
    } finally { child.kill(); }
  } finally { w.cleanup(); }
});

test("planet amend --mission-file reads a long mission whole; --depends-on replaces the list and 'none' clears it; --provides is stored", () => {
  const w = setup({ byHand: true }); try {
    const show = () => JSON.parse(nexus(w, "system", "show", w.system.systemId, "--json").out).planets.find((p) => p.id === w.planet.planetId);
    const mission = `Build "the ledger" with $HOME and \`ticks\`.\n\nSecond paragraph: today is passed as 'YYYY-MM-DD'.`;
    const file = path.join(w.scriptsDir, "mission.md"); fs.writeFileSync(file, `﻿${mission.replaceAll("\n", "\r\n")}\r\n\r\n`);
    assert.equal(nexus(w, "planet", "assign", w.system.systemId, "--stream", "b", "--territory", "src/b/**", "--by-hand", "--mission-file", file).code, 0);
    const amended = nexus(w, "planet", "amend", w.planet.planetId, "--mission-file", file, "--depends-on", "b", "--provides", "src/a/index.js: run()");
    assert.equal(amended.code, 0, amended.err); assert.match(amended.out, /tasks by hand, territory src\/a\/\*\*, depends on b\r?\n$/);
    const row = JSON.parse(nexus(w, "planet", "amend", w.planet.planetId, "--by-hand", "--json").out);
    assert.equal(row.mission, mission, "quotes, dollars and backticks arrive untouched; the BOM, CRLF and trailing blank lines do not"); assert.deepEqual(row.dependsOn, ["b"]); assert.equal(row.provides, "src/a/index.js: run()");
    assert.ok(show(), "the planet is still shown");
    const cleared = nexus(w, "planet", "amend", w.planet.planetId, "--depends-on", "none"); assert.equal(cleared.code, 0, cleared.err); assert.match(cleared.out, /depends on nothing\r?\n$/);
    const both = nexus(w, "planet", "amend", w.planet.planetId, "--mission", "x", "--mission-file", file); assert.equal(both.code, 2); assert.match(both.err, /give at most one of --mission or --mission-file/);
    const missing = nexus(w, "planet", "amend", w.planet.planetId, "--mission-file", path.join(w.scriptsDir, "no.md")); assert.equal(missing.code, 2); assert.match(missing.err, /cannot read the mission file/);
    fs.writeFileSync(file, " \n"); const empty = nexus(w, "planet", "amend", w.planet.planetId, "--mission-file", file); assert.equal(empty.code, 2); assert.match(empty.err, /is empty/);
    const unknown = nexus(w, "planet", "amend", w.planet.planetId, "--depends-on", "zzz"); assert.equal(unknown.code, 2); assert.match(unknown.err, /no planet of this system holds stream 'zzz'/);
  } finally { w.cleanup(); }
});
