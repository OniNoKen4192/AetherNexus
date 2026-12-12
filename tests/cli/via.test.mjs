// `--via` in the terminal: where an order came from reaches what the command writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeRepo, repoRoot } from "../helpers.mjs";
import { courseProspect, courseReply } from "../fixtures/course.mjs";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
const normalize = (text) => text.replaceAll("\r\n", "\n");
function nexus(w, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: w.dir, encoding: "utf8", env: w.env });
  return { code: result.status, out: normalize(result.stdout), err: normalize(result.stderr) };
}
const good = (w, ...args) => { const r = nexus(w, ...args); assert.equal(r.code, 0, r.err); return r.out; };
const events = (w, kind) => JSON.parse(good(w, "events", "--json")).filter((event) => event.kind === kind);
function setup() {
  const repo = makeRepo();
  const scriptsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cli-via-"));
  const w = { ...repo, scriptsDir, env: { ...process.env, NEXUS_FAKE_SCRIPTS: scriptsDir } };
  assert.equal(nexus(w, "init").code, 0);
  repo.git("add", "-A");
  repo.git("commit", "-qm", "init");
  good(w, "prospect", "sight", "p1", "--title", "First", "--purpose", "Do the first thing.");
  return { ...w, cleanup: () => { repo.cleanup(); fs.rmSync(scriptsDir, { recursive: true, force: true }); } };
}

test("--via conversation is stored on what the command writes", () => {
  const w = setup();
  try {
    good(w, "expedition", "set-out", "p1", "--via", "conversation");
    assert.equal(events(w, "expedition.set_out").at(-1).payload.via, "conversation");
  } finally { w.cleanup(); }
});

test("without --via the answer source is command", () => {
  const w = setup();
  try {
    good(w, "expedition", "set-out", "p1");
    assert.equal(events(w, "expedition.set_out").at(-1).payload.via, "command");
  } finally { w.cleanup(); }
});

test("--via with an unknown value is refused and writes nothing", () => {
  const w = setup();
  try {
    const r = nexus(w, "expedition", "set-out", "p1", "--via", "telepathy");
    assert.deepEqual([r.code, r.err, r.out], [2, "--via must be one of: command, page, conversation\n", ""]);
    assert.equal(events(w, "expedition.set_out").length, 0);
  } finally { w.cleanup(); }
});

test("--via on a command that stores no answer source is accepted", () => {
  const w = setup();
  try {
    assert.equal(nexus(w, "status", "--via", "conversation").code, 0);
    assert.equal(nexus(w, "traffic", "stop", "--all", "--via", "conversation").code, 0);
  } finally { w.cleanup(); }
});

test("a decision answered with --via conversation records it", () => {
  const w = setup();
  try {
    const reply = courseReply({ prospects: [courseProspect("a", { buildsOn: [] })], expedition: { prospects: ["a"], why: "first" } });
    fs.writeFileSync(path.join(w.scriptsDir, "course.json"), JSON.stringify({ name: "course.json", role: "course", steps: [{ done: { course: reply } }] }));
    good(w, "course", "plot", "--provider", "fake", "--quiet");
    good(w, "course", "discard", "--via", "conversation");
    const resolved = events(w, "decision.resolved").at(-1);
    assert.deepEqual([resolved.payload.outcome, resolved.payload.via], ["discarded", "conversation"]);
  } finally { w.cleanup(); }
});
