import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeRepo, repoRoot } from "../helpers.mjs";
import { courseProspect, courseReply, courseSector } from "../fixtures/course.mjs";
import { courseLines, courseSetLine } from "../../dist/cli/format.js";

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

test("2: c02: course plot reads files and refuses conflicting empty and refuel input", () => {
  const w = setup();
  try {
    const file = path.join(w.dir, "request.txt");
    fs.writeFileSync(file, "\uFEFFfrom file\r\nsecond line\r\n");
    const fromFile = plot(w, good, "--file", file);
    assert.equal(fromFile.code, 0, fromFile.err);
    const requested = JSON.parse(nexus(w, "events", "--json").out).find((event) => event.kind === "course.requested");
    assert.equal(requested.payload.text, "from file\nsecond line");
    const both = nexus(w, "course", "plot", "--note", "x", "--file", file);
    assert.equal(both.code, 2);
    assert.equal(normalize(both.out), "");
    assert.equal(normalize(both.err), "give --note or --file, not both\n");
    const empty = path.join(w.dir, "empty.txt");
    fs.writeFileSync(empty, "");
    const emptyResult = nexus(w, "course", "plot", "--file", empty);
    assert.equal(emptyResult.code, 2);
    assert.equal(normalize(emptyResult.err), `${empty} is empty\n`);
    const whitespace = path.join(w.dir, "whitespace.txt");
    fs.writeFileSync(whitespace, " \r\n ");
    const whitespaceResult = nexus(w, "course", "plot", "--file", whitespace);
    assert.equal(whitespaceResult.code, 2);
    assert.equal(normalize(whitespaceResult.err), `${whitespace} is empty\n`);
    const refuel = nexus(w, "course", "plot", "--refuel");
    assert.equal(refuel.code, 2);
    assert.equal(normalize(refuel.err), "a course never refuels\n");
    const replotRefuel = nexus(w, "course", "replot", "--note", "n", "--refuel");
    assert.equal(replotRefuel.code, 2);
    assert.equal(normalize(replotRefuel.err), "a course never refuels\n");
    const requestedEvents = JSON.parse(nexus(w, "events", "--json").out).filter((event) => event.kind === "course.requested");
    assert.equal(requestedEvents.length, 1);
  } finally { w.cleanup(); }
});

test("3: c03: rejected and questioning courses print their findings and exit 2", () => {
  const rejected = setup();
  try {
    const result = plot(rejected, courseReply({ prospects: [courseProspect("bad", { buildsOn: ["missing"] })] }));
    assert.equal(result.code, 2);
    assert.equal(normalize(result.out), "course rejected:\n  - prospect bad: unknown prospect 'missing'\n");
    const again = plot(rejected, courseReply({ prospects: [courseProspect("bad", { buildsOn: ["missing"] })] }));
    assert.equal(again.code, 2);
    assert.equal(normalize(again.out), "course rejected:\n  - prospect bad: unknown prospect 'missing'\na decision is open on the galaxy\n");
  } finally { rejected.cleanup(); }
  const questions = setup();
  try {
    const result = plot(questions, courseReply({ status: "QUESTIONS", overview: null, questions: "Which market?" }));
    assert.equal(result.code, 2);
    assert.equal(normalize(result.out), "the orchestrator has questions:\n  - Which market?\na decision is open on the galaxy\n");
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

test("7: c07: course replot requires a note and course discard prints its line", () => {
  const w = setup();
  try {
    assert.equal(plot(w).code, 0);
    const missing = nexus(w, "course", "replot", "--provider", "fake", "--quiet");
    assert.equal(missing.code, 2);
    assert.equal(normalize(missing.err), "missing --note\n");
    writeCourse(w, good, 2);
    const replotted = nexus(w, "course", "replot", "--note", "again", "--provider", "fake", "--quiet");
    assert.equal(replotted.code, 0, replotted.err);
    assert.equal(normalize(replotted.out), "course plotted: 2 new prospects, an expedition of 2 — waiting for you (nexus course show)\n");
    const discarded = nexus(w, "course", "discard");
    assert.equal(discarded.code, 0, discarded.err);
    assert.equal(normalize(discarded.out), "course discarded\n");
    const plain = nexus(w, "course");
    assert.equal(plain.code, 2);
    assert.equal(normalize(plain.err), "there is no course to show\n");
  } finally { w.cleanup(); }
});

test("8: c08: status prints a waiting course first and prints none for an empty galaxy", () => {
  const w = setup();
  try {
    assert.doesNotMatch(normalize(nexus(w, "status").out), /course/);
    assert.equal(plot(w).code, 0);
    const status = normalize(nexus(w, "status").out);
    assert.equal(status.split("\n")[0], "a course is ready for you: 2 new prospects, an expedition of 2 (nexus course show)");
  } finally { w.cleanup(); }
});

test("9: c09: usage lists all five course commands", () => {
  const w = setup();
  try {
    const result = nexus(w, "unknown");
    assert.equal(result.code, 1);
    const courseUsage = normalize(result.err).split("\n").filter((line) => line.startsWith("  course "));
    assert.deepEqual(courseUsage, ["  course plot [--note <text> | --file <path>] [--provider <p>] [--override] [--quiet]", "  course replot --note <text> [--provider <p>] [--override] [--quiet]", "  course set [--file <path>]", "  course discard", "  course show [--out <path>]"]);
  } finally { w.cleanup(); }
});

test("c10: unreadable course files are refused without changing course state", () => {
  const w = setup();
  try {
    const missing = path.join(w.dir, "missing.txt");
    const plotMissing = nexus(w, "course", "plot", "--file", missing, "--provider", "fake", "--quiet");
    assert.equal(plotMissing.code, 2);
    assert.equal(normalize(plotMissing.out), "");
    assert.equal(normalize(plotMissing.err), `cannot read ${missing}\n`);
    assert.equal(JSON.parse(nexus(w, "events", "--json").out).filter((event) => event.kind === "course.requested").length, 0);
    assert.equal(plot(w).code, 0);
    const setMissing = nexus(w, "course", "set", "--file", missing);
    assert.equal(setMissing.code, 2);
    assert.equal(normalize(setMissing.err), `cannot read ${missing}\n`);
    assert.equal(normalize(nexus(w, "status").out).split("\n")[0], "a course is ready for you: 2 new prospects, an expedition of 2 (nexus course show)");
  } finally { w.cleanup(); }
});

test("c11: failed plotting exits 1 and exhausted fuel exits 2", () => {
  const failed = setup();
  try {
    fs.writeFileSync(path.join(failed.scriptsDir, "course.json"), JSON.stringify({ name: "course", role: "course", steps: [{ error: { classification: "unknown", message: "boom" } }] }));
    const result = nexus(failed, "course", "plot", "--provider", "fake", "--quiet");
    assert.equal(result.code, 1);
    assert.equal(normalize(result.out), "plotting the course failed: backend_failure\n");
    assert.equal(normalize(nexus(failed, "status").out).split("\n")[0], "plotting the course failed: backend_failure");
  } finally { failed.cleanup(); }
  const wall = setup();
  try {
    fs.writeFileSync(path.join(wall.scriptsDir, "course.json"), JSON.stringify({ name: "course", role: "course", steps: [{ error: { classification: "rate_limited", message: "wall", resets_in_ms: 200 } }] }));
    const result = nexus(wall, "course", "plot", "--provider", "fake", "--quiet");
    assert.equal(result.code, 2);
    assert.equal(normalize(result.out), "out of fuel — plot it again after the reset\n");
  } finally { wall.cleanup(); }
});

test("c12: courseLines formats every course result exactly", () => {
  const plotted = (counts, patch = {}) => ({ outcome: "plotted", voyageId: "v", decisionId: 1, counts: { sighted: counts[0], changed: counts[1], dropped: counts[2], expedition: counts[3] }, notes: [], flew: true, ...patch });
  assert.deepEqual(courseLines(plotted([2, 3, 1, 2])), ["course plotted: 2 new prospects, 3 changed, 1 dropped, an expedition of 2 — waiting for you (nexus course show)"]);
  assert.deepEqual(courseLines(plotted([1, 0, 0, 0])), ["course plotted: 1 new prospect — waiting for you (nexus course show)"]);
  assert.deepEqual(courseLines(plotted([0, 1, 0, 0])), ["course plotted: 1 changed — waiting for you (nexus course show)"]);
  assert.deepEqual(courseLines(plotted([0, 0, 2, 0])), ["course plotted: 2 dropped — waiting for you (nexus course show)"]);
  assert.deepEqual(courseLines(plotted([0, 0, 0, 1])), ["course plotted: an expedition of 1 — waiting for you (nexus course show)"]);
  assert.deepEqual(courseLines(plotted([0, 0, 0, 0])), ["course plotted — waiting for you (nexus course show)"]);
  const noFlew = plotted([2, 0, 0, 2]);
  delete noFlew.flew;
  assert.deepEqual(courseLines(noFlew), ["record finished, nothing flew: course plotted: 2 new prospects, an expedition of 2 — waiting for you (nexus course show)"]);
  assert.deepEqual(courseLines(plotted([0, 0, 0, 0], { flew: false })), ["record finished, nothing flew: course plotted — waiting for you (nexus course show)"]);
  assert.deepEqual(courseLines(plotted([1, 0, 0, 0], { notes: ["n1", "n2"] })), ["course plotted: 1 new prospect — waiting for you (nexus course show)", "the orchestrator also noted:", "  - n1", "  - n2"]);
  assert.deepEqual(courseLines({ outcome: "rejected", voyageId: "v", kind: "check", findings: ["f1", "f2"], decisionId: null }), ["course rejected:", "  - f1", "  - f2"]);
  assert.deepEqual(courseLines({ outcome: "rejected", voyageId: "v", kind: "check", findings: ["f1"], decisionId: 7 }), ["course rejected:", "  - f1", "a decision is open on the galaxy"]);
  assert.deepEqual(courseLines({ outcome: "rejected", voyageId: "v", kind: "questions", findings: ["q1"], decisionId: 3 }), ["the orchestrator has questions:", "  - q1", "a decision is open on the galaxy"]);
  assert.deepEqual(courseLines({ outcome: "tree_question", voyageId: "v", decisionId: 12 }), ["the course is back; answer the main-tree question first: nexus decision answer 12 --mine | --not-mine"]);
  assert.deepEqual(courseLines({ outcome: "out_of_fuel", voyageId: "v", reason: "out_of_fuel" }), ["out of fuel — plot it again after the reset"]);
  assert.deepEqual(courseLines({ outcome: "recalled", voyageId: "v", reason: "recalled" }), ["recalled: a ground stop covers all traffic"]);
  assert.deepEqual(courseLines({ outcome: "failed", voyageId: "v", reason: "backend_failure" }), ["plotting the course failed: backend_failure"]);
});

test("c13: courseSetLine formats every existing combination exactly", () => {
  const base = { edited: false, sectors: [], sighted: [], amended: [], dropped: [], ordered: false };
  assert.equal(courseSetLine(base), "course set: nothing changed");
  assert.equal(courseSetLine({ ...base, edited: true }), "course set: nothing changed");
  assert.equal(courseSetLine({ ...base, sectors: ["s"] }), "course set: 1 sector");
  assert.equal(courseSetLine({ ...base, sighted: ["a"] }), "course set: 1 prospect sighted");
  assert.equal(courseSetLine({ ...base, edited: true, sighted: ["a", "b"] }), "course set as edited: 2 prospects sighted");
  assert.equal(courseSetLine({ ...base, amended: ["a"] }), "course set: 1 amended");
  assert.equal(courseSetLine({ ...base, dropped: ["a", "b"] }), "course set: 2 dropped");
  assert.equal(courseSetLine({ ...base, ordered: true }), "course set: the frontier reordered");
  assert.equal(courseSetLine({ ...base, ordered: true, expedition: { id: "E-1", prospects: ["a"] } }), "course set: the frontier reordered; expedition E-1 set out with a");
  assert.equal(courseSetLine({ ...base, sectors: ["s", "t"], sighted: ["a"], amended: ["b", "c"], dropped: ["d"], ordered: true, expedition: { id: "E-1", prospects: ["a", "b"] } }), "course set: 2 sectors, 1 prospect sighted, 2 amended, 1 dropped, the frontier reordered; expedition E-1 set out with a, b");
});

test("c14: an expedition-only course set line has no empty separator", () => {
  const base = { edited: false, sectors: [], sighted: [], amended: [], dropped: [], ordered: false };
  assert.equal(courseSetLine({ ...base, expedition: { id: "E-1", prospects: ["a", "b"] } }), "course set: expedition E-1 set out with a, b");
  assert.equal(courseSetLine({ ...base, edited: true, expedition: { id: "E-2", prospects: ["a"] } }), "course set as edited: expedition E-2 set out with a");
  const w = setup();
  try {
    assert.equal(nexus(w, "prospect", "sight", "a", "--title", "A", "--purpose", "pa").code, 0);
    assert.equal(nexus(w, "prospect", "sight", "b", "--title", "B", "--purpose", "pb").code, 0);
    const expedition = courseReply({ expedition: { prospects: ["a", "b"], why: "go" } });
    const plotted = plot(w, expedition);
    assert.equal(plotted.code, 0);
    assert.equal(normalize(plotted.out), "course plotted: an expedition of 2 — waiting for you (nexus course show)\n");
    const set = nexus(w, "course", "set");
    assert.equal(set.code, 0);
    assert.equal(normalize(set.out), "course set: expedition E-1 set out with a, b\n");
  } finally { w.cleanup(); }
});

test("c15: status prints the stale course line before the expedition line", () => {
  const w = setup();
  try {
    assert.equal(nexus(w, "prospect", "sight", "a", "--title", "A", "--purpose", "pa").code, 0);
    assert.equal(nexus(w, "prospect", "sight", "b", "--title", "B", "--purpose", "pb").code, 0);
    const expedition = courseReply({ expedition: { prospects: ["a", "b"], why: "go" } });
    assert.equal(plot(w, expedition).code, 0);
    assert.equal(normalize(nexus(w, "status").out).split("\n")[0], "a course is ready for you: an expedition of 2 (nexus course show)");
    const setOut = nexus(w, "expedition", "set-out", "a", "b");
    assert.equal(setOut.code, 0);
    assert.deepEqual(normalize(nexus(w, "status").out).split("\n").slice(0, 2), ["a course is waiting but expedition E-1 has set out since this course was plotted: plot it again or discard it", "expedition E-1: 0 of 2 landed"]);
  } finally { w.cleanup(); }
});
