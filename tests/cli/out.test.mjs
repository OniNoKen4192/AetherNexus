// `--out <path>`: a read written to a file inside the repository is put on record first, so no voyage asks about it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeRepo, repoRoot } from "../helpers.mjs";
import { courseProspect, courseReply } from "../fixtures/course.mjs";
import { waterfallLines } from "../../dist/cli/format.js";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
function nexus(w, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: w.dir, encoding: "utf8", env: w.env });
  return { code: result.status, out: result.stdout.replaceAll("\r\n", "\n"), err: result.stderr };
}
const good = (w, ...args) => { const r = nexus(w, ...args); assert.equal(r.code, 0, r.err); return r.out; };
const written = (w) => JSON.parse(good(w, "events", "--json")).filter((event) => event.kind === "tree.written").map((event) => event.payload.paths);

test("course show --out inside the repository records the path; outside it records nothing; the text has no empty block", () => {
  const repo = makeRepo();
  const scriptsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cli-out-"));
  const w = { ...repo, scriptsDir, env: { ...process.env, NEXUS_FAKE_SCRIPTS: scriptsDir } };
  try {
    good(w, "init"); repo.git("add", "-A"); repo.git("commit", "-qm", "init");
    const reply = courseReply({ prospects: [courseProspect("a", { buildsOn: [] })], expedition: { prospects: ["a"], why: "first" } });
    fs.writeFileSync(path.join(scriptsDir, "course.json"), JSON.stringify({ name: "course.json", role: "course", steps: [{ done: { course: reply } }] }));
    good(w, "course", "plot", "--provider", "fake", "--quiet");
    const before = written(w).length;
    const outside = path.join(scriptsDir, "course.txt");
    good(w, "course", "show", "--out", outside);
    assert.equal(written(w).length, before);
    assert.doesNotMatch(fs.readFileSync(outside, "utf8"), /=== QUESTIONS ===/);
    good(w, "course", "show", "--out", path.join(w.dir, "notes", "..", "course.txt"));
    assert.deepEqual(written(w).at(-1), ["course.txt"]);
    assert.equal(good(w, "course", "set", "--file", outside).startsWith("course set"), true, "the written text is still a course the owner can set");
  } finally { repo.cleanup(); fs.rmSync(scriptsDir, { recursive: true, force: true }); }
});

test("a suggested split with no reason prints no empty reason", () => {
  const map = { status: "ready", streams: [], split: null, split_choices: [{ keep: ["a"], why: "suggested", reason: " " }, { keep: ["b"], why: "suggested", reason: "smaller" }] };
  const lines = waterfallLines({ hq: { delivered: 0, streams: 0 }, planets: [], map, systemId: "S" });
  assert.ok(lines.includes("  could be split: keep a (suggested)"), lines.join("\n"));
  assert.ok(lines.includes("  could be split: keep b (suggested: smaller)"));
});
