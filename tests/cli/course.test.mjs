import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeRepo, repoRoot } from "../helpers.mjs";
import { courseProspect, courseReply, courseSector } from "../fixtures/course.mjs";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
const good = courseReply({ prospects: [courseProspect("a", { buildsOn: [] }), courseProspect("b", { buildsOn: ["a"] })], expedition: { prospects: ["a", "b"], why: "together" } });
const normalize = (text) => text.replaceAll("\r\n", "\n");
function nexus(w, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: w.dir, encoding: "utf8", env: w.env });
  return { code: result.status, out: result.stdout, err: result.stderr };
}
function writeCourse(w, reply, round) {
  const name = round === undefined ? "course.json" : `course-${round}.json`;
  fs.writeFileSync(path.join(w.scriptsDir, name), JSON.stringify({ name, role: "course", steps: [{ done: { course: reply } }] }));
}
function setup() {
  const repo = makeRepo();
  const scriptsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cli-course-"));
  const w = { ...repo, scriptsDir, env: { ...process.env, NEXUS_FAKE_SCRIPTS: scriptsDir } };
  assert.equal(nexus(w, "init").code, 0);
  repo.git("add", "-A");
  repo.git("commit", "-qm", "init");
  return { ...w, cleanup: () => { repo.cleanup(); fs.rmSync(scriptsDir, { recursive: true, force: true }); } };
}
function plot(w, reply = good, ...args) {
  writeCourse(w, reply);
  return nexus(w, "course", "plot", "--provider", "fake", "--quiet", ...args);
}

test("1: course plot prints counts and records the owner's note", () => {
  const w = setup();
  try {
    const result = plot(w, good, "--note", "owner text");
    assert.equal(result.code, 0, result.err);
    assert.equal(normalize(result.out), "course plotted: 2 new prospects, an expedition of 2 — waiting for you (nexus course show)\n");
    const requested = JSON.parse(nexus(w, "events", "--json").out).find((event) => event.kind === "course.requested");
    assert.equal(requested.payload.text, "owner text");
  } finally { w.cleanup(); }
});

test("2: course plot reads files and refuses conflicting empty and refuel input", () => {
  const w = setup();
  try {
    const file = path.join(w.dir, "request.txt");
    fs.writeFileSync(file, "from file");
    const fromFile = plot(w, good, "--file", file);
    assert.equal(fromFile.code, 0, fromFile.err);
    const requested = JSON.parse(nexus(w, "events", "--json").out).find((event) => event.kind === "course.requested");
    assert.equal(requested.payload.text, "from file");
    const both = nexus(w, "course", "plot", "--note", "x", "--file", file);
    assert.notEqual(both.code, 0);
    assert.match(both.err, /give --note or --file, not both/);
    const empty = path.join(w.dir, "empty.txt");
    fs.writeFileSync(empty, "");
    const emptyResult = nexus(w, "course", "plot", "--file", empty);
    assert.notEqual(emptyResult.code, 0);
    assert.match(emptyResult.err, new RegExp(`${empty.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is empty`));
    const refuel = nexus(w, "course", "plot", "--refuel");
    assert.notEqual(refuel.code, 0);
    assert.match(refuel.err, /a course never refuels/);
  } finally { w.cleanup(); }
});

test("3: rejected and questioning courses print their findings and exit 2", () => {
  const rejected = setup();
  try {
    const result = plot(rejected, courseReply({ prospects: [courseProspect("bad", { buildsOn: ["missing"] })] }));
    assert.equal(result.code, 2);
    assert.match(normalize(result.out), /^course rejected:\n  - .*unknown prospect 'missing'/m);
  } finally { rejected.cleanup(); }
  const questions = setup();
  try {
    const result = plot(questions, courseReply({ status: "QUESTIONS", overview: null, questions: "Which market?" }));
    assert.equal(result.code, 2);
    assert.match(normalize(result.out), /^the orchestrator has questions:\n  - Which market\?/);
  } finally { questions.cleanup(); }
});

test("4: course show plain course and show --out expose the same text", () => {
  const w = setup();
  try {
    assert.equal(plot(w).code, 0);
    const shown = nexus(w, "course", "show");
    const plain = nexus(w, "course");
    assert.equal(shown.code, 0, shown.err);
    assert.equal(plain.out, shown.out);
    const file = path.join(w.dir, "course.txt");
    const written = nexus(w, "course", "show", "--out", file);
    assert.equal(written.code, 0, written.err);
    assert.equal(written.out, `course written to ${file}\n`);
    assert.equal(`${fs.readFileSync(file, "utf8")}\n`, shown.out);
  } finally { w.cleanup(); }
});

test("5: an edited course file sets and leaves only the remaining prospect", () => {
  const w = setup();
  try {
    assert.equal(plot(w).code, 0);
    const file = path.join(w.dir, "course.txt");
    assert.equal(nexus(w, "course", "show", "--out", file).code, 0);
    const edited = fs.readFileSync(file, "utf8").replace(/=== PROSPECT a ===[\s\S]*?=== END PROSPECT ===\r?\n\r?\n/, "").replace("Builds on: a", "Builds on: none").replace(/^a\r?\n/m, "");
    fs.writeFileSync(file, edited);
    const set = nexus(w, "course", "set", "--file", file);
    assert.equal(set.code, 0, set.err);
    assert.match(set.out, /^course set as edited: /);
    const frontier = nexus(w, "frontier");
    assert.match(frontier.out, /\bb\b/);
    assert.doesNotMatch(frontier.out, /\ba\b/);
  } finally { w.cleanup(); }
});

test("6: course set summarizes sectors prospects and the expedition exactly", () => {
  const w = setup();
  try {
    const reply = courseReply({ sectors: [courseSector("s")], prospects: [courseProspect("a", { sector: "s", buildsOn: [] }), courseProspect("b", { buildsOn: ["a"] })], expedition: { prospects: ["a", "b"], why: "go" } });
    assert.equal(plot(w, reply).code, 0);
    const set = nexus(w, "course", "set");
    assert.equal(set.code, 0, set.err);
    assert.equal(set.out, "course set: 1 sector, 2 prospects sighted; expedition E-1 set out with a, b\n");
  } finally { w.cleanup(); }
});

test("7: course replot requires a note and course discard prints its line", () => {
  const w = setup();
  try {
    assert.equal(plot(w).code, 0);
    const missing = nexus(w, "course", "replot", "--provider", "fake", "--quiet");
    assert.notEqual(missing.code, 0);
    assert.match(missing.err, /--note/);
    writeCourse(w, good, 2);
    const replotted = nexus(w, "course", "replot", "--note", "again", "--provider", "fake", "--quiet");
    assert.equal(replotted.code, 0, replotted.err);
    assert.match(replotted.out, /^course plotted:/);
    const discarded = nexus(w, "course", "discard");
    assert.equal(discarded.code, 0, discarded.err);
    assert.equal(discarded.out, "course discarded\n");
  } finally { w.cleanup(); }
});

test("8: status prints a waiting course first and prints none for an empty galaxy", () => {
  const w = setup();
  try {
    assert.doesNotMatch(normalize(nexus(w, "status").out), /course/);
    assert.equal(plot(w).code, 0);
    const status = normalize(nexus(w, "status").out);
    assert.match(status.split("\n")[0], /^a course is ready for you:/);
  } finally { w.cleanup(); }
});

test("9: usage lists all five course commands", () => {
  const w = setup();
  try {
    const result = nexus(w, "unknown");
    assert.notEqual(result.code, 0);
    for (const command of ["course plot", "course replot", "course set", "course discard", "course show"]) assert.match(result.err, new RegExp(command));
  } finally { w.cleanup(); }
});
