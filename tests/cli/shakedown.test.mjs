import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { repoRoot } from "../helpers.mjs";
import { deliveredWorld, finding, GREEN_SUITE, RED_SUITE, scriptShakedown, shakedownReply } from "../fixtures/shakedown.mjs";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { landingLines, shakedownLines } from "../../dist/cli/format.js";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
const normalize = (text) => text.replaceAll("\r\n", "\n");
const nexus = (w, ...args) => {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: w.dir, encoding: "utf8", env: { ...process.env, NEXUS_FAKE_SCRIPTS: w.scriptsDir } });
  return { code: result.status, out: normalize(result.stdout), err: normalize(result.stderr) };
};
const suite = (extra = {}) => ({ passed: true, exit_code: 0, duration_ms: 1499, timed_out: false, command: GREEN_SUITE, tail: "green", ...extra });
const note = { n: 2, severity: "note", title: "remember this", where: [], what: "w", implications: "", waysForward: [], recommended: "" };
const block = { ...note, n: 1, severity: "blocking", title: "the seam", where: ["src/a.ts", "src/b.ts"] };

test("7 shakedown line function covers every outcome and named variant exactly", () => {
  assert.deepEqual(shakedownLines("S1", { outcome: "passed", round: 1, voyageId: "v", suite: suite(), overview: "o", findings: [] }), [
    "shakedown passed for S1: suite green in 1 s, 0 notes",
  ]);
  assert.deepEqual(shakedownLines("S1", { outcome: "passed", round: 1, voyageId: "v", suite: suite({ duration_ms: 1 }), overview: "o", findings: [note] }), [
    "shakedown passed for S1: suite green in 1 s, 1 notes", "  - [note] remember this",
  ]);
  assert.deepEqual(shakedownLines("S1", { outcome: "passed", round: 1, voyageId: "v", suite: suite(), overview: "o", findings: [{ ...note, where: ["src/a.ts", "src/b.ts"] }] }), [
    "shakedown passed for S1: suite green in 1 s, 1 notes", "  - [note] remember this (src/a.ts, src/b.ts)",
  ]);
  for (const [duration_ms, seconds] of [[1499, 1], [1500, 2], [61000, 61]]) {
    assert.equal(shakedownLines("S1", { outcome: "passed", round: 1, voyageId: "v", suite: suite({ duration_ms }), overview: "o", findings: [] })[0], `shakedown passed for S1: suite green in ${seconds} s, 0 notes`);
  }
  assert.deepEqual(shakedownLines("S1", { outcome: "problems", round: 1, voyageId: "v", suite: suite(), overview: "o", findings: [block, note] }), [
    "shakedown found 1 blocking problem for S1:", "  - [blocking] the seam (src/a.ts, src/b.ts)", "  - [note] remember this",
  ]);
  assert.equal(shakedownLines("S1", { outcome: "problems", round: 1, voyageId: "v", suite: suite(), overview: "o", findings: [block, { ...block, n: 3 }] })[0], "shakedown found 2 blocking problems for S1:");
  assert.deepEqual(shakedownLines("S1", { outcome: "suite_failed", round: 1, voyageId: "v", suite: suite({ passed: false, exit_code: 7, tail: Array.from({ length: 22 }, (_, i) => `line ${i + 1}`).join("\n") }), overview: "", findings: [] }), ["shakedown: the suite failed for S1 (exit 7)", ...Array.from({ length: 20 }, (_, i) => `line ${i + 3}`)]);
  assert.deepEqual(shakedownLines("S1", { outcome: "suite_failed", round: 1, voyageId: "v", suite: suite({ passed: false, exit_code: null }), overview: "", findings: [] }).slice(0, 1), ["shakedown: the suite failed for S1 (no exit code)"]);
  assert.deepEqual(shakedownLines("S1", { outcome: "suite_failed", round: 1, voyageId: "v", suite: suite({ passed: false, timed_out: true }), overview: "", findings: [] }).slice(0, 1), ["shakedown: the suite failed for S1 (timed out)"]);
  assert.deepEqual(shakedownLines("S1", { outcome: "galaxy_conflict", round: 1, files: [{ path: "a", kind: "both modified" }], decisionId: 2 }), ["the galaxy conflicts with Fleet HQ: 1 file", "  - a (both modified)", "a decision is open on the system"]);
  assert.equal(shakedownLines("S1", { outcome: "galaxy_conflict", round: 1, files: [{ path: "a", kind: "x" }, { path: "b", kind: "y" }], decisionId: 2 })[0], "the galaxy conflicts with Fleet HQ: 2 files");
  assert.deepEqual(shakedownLines("S1", { outcome: "rejected", round: 1, voyageId: "v", findings: ["bad shape"], decision: false }), ["shakedown rejected:", "  - bad shape"]);
  assert.deepEqual(shakedownLines("S1", { outcome: "rejected", round: 1, voyageId: "v", findings: ["bad shape"], decision: true }), ["shakedown rejected:", "  - bad shape", "a decision is open on the system"]);
  assert.deepEqual(shakedownLines("S1", { outcome: "failed", round: 1, reason: "backend_failure" }), ["the shakedown failed: backend failure"]);
  assert.deepEqual(shakedownLines("S1", { outcome: "failed", round: 1, reason: "the backend stopped responding" }), ["the shakedown failed: the backend stopped responding"]);
  assert.deepEqual(shakedownLines("S1", { outcome: "recalled", round: 1, reason: "ground_stop" }), ["recalled: ground stop"]);
  assert.deepEqual(shakedownLines("S1", { outcome: "out_of_fuel", round: 1, reason: "rate_limited" }), ["out of fuel: the shakedown carries on after the reset"]);
  assert.deepEqual(shakedownLines("S1", { outcome: "tree_question", round: 1, voyageId: "v", decisionId: 9 }), ["the reading is back, but the main tree changed: nexus decision answer 9 --mine | --not-mine"]);
});

test("10 landing line function covers merge, pull files, no pull files, awaiting and closed", () => {
  assert.deepEqual(landingLines({ outcome: "landed", systemId: "S1", via: "merge", branch: "main", sha: "abcdef012345", overruled: 0, removed: [] }), ["landed S1 in main at abcdef0"]);
  assert.deepEqual(landingLines({ outcome: "landed", systemId: "S1", via: "pull_request", branch: "main", sha: "abcdef012345", overruled: 0, removed: [], pull: ["a", "b"] }), ["landed S1 in main at abcdef0: the pull request was merged", "remove these before pulling:", "  a", "  b"]);
  assert.deepEqual(landingLines({ outcome: "landed", systemId: "S1", via: "pull_request", branch: "main", sha: "abcdef012345", overruled: 0, removed: [], pull: [] }), ["landed S1 in main at abcdef0: the pull request was merged"]);
  assert.deepEqual(landingLines({ outcome: "awaiting_merge", systemId: "S1", url: "https://example/p/1", number: 1 }), ["opened https://example/p/1: awaiting merge"]);
  assert.deepEqual(landingLines({ outcome: "closed", systemId: "S1", url: "https://example/p/1" }), ["the pull request was closed without a merge (https://example/p/1): system S1 is open again"]);
});

test("6, 8, 9 and 11 CLI run, show, land, refusal, files and JSON", async () => {
  const w = await deliveredWorld();
  try {
    scriptShakedown(w, w.systemId, shakedownReply({ findings: [finding(1, { severity: "note", title: "remember", where: [] })] }));
    let result = nexus(w, "shakedown", "run", w.systemId, "--quiet");
    assert.equal(result.code, 0, result.err); assert.match(result.out, new RegExp(`^shakedown passed for ${w.systemId}: suite green in \\d+ s, 1 notes\\n  - \\[note\\] remember\\n$`));
    result = nexus(w, "shakedown", "show", w.systemId); assert.equal(result.code, 0, result.err); assert.match(result.out, /^Shakedown of /);
    const insideDir = path.join(w.dir, "reports"); fs.mkdirSync(insideDir);
    const inside = path.join(insideDir, "shakedown.txt");
    const beforeInside = JSON.parse(nexus(w, "events", "--json").out); const lastBeforeInside = beforeInside.at(-1)?.id ?? 0;
    result = nexus(w, "shakedown", "show", w.systemId, "--out", inside); assert.deepEqual([result.code, result.out], [0, `shakedown written to ${inside}\n`]); const writtenText = fs.readFileSync(inside, "utf8"); assert.match(writtenText, /^Shakedown of /);
    const writtenEvents = JSON.parse(nexus(w, "events", "--json").out).filter((e) => e.id > lastBeforeInside && e.kind === "tree.written"); assert.deepEqual(writtenEvents.map((e) => e.payload), [{ paths: ["reports/shakedown.txt"] }]);
    const outside = path.join(os.tmpdir(), `nexus-shakedown-${process.pid}.txt`); try { const before = JSON.parse(nexus(w, "events", "--json").out).filter((e) => e.kind === "tree.written").length; result = nexus(w, "shakedown", "show", w.systemId, "--out", outside); assert.deepEqual([result.code, result.out], [0, `shakedown written to ${outside}\n`]); assert.equal(fs.existsSync(outside), true); assert.equal(fs.readFileSync(outside, "utf8"), writtenText); const after = JSON.parse(nexus(w, "events", "--json").out).filter((e) => e.kind === "tree.written").length; assert.equal(after, before); } finally { if (fs.existsSync(outside)) fs.unlinkSync(outside); }
    const beforeOverrule = JSON.parse(nexus(w, "events", "--json").out).length; result = nexus(w, "system", "land", w.systemId, "--overrule"); assert.deepEqual([result.code, result.err], [2, "give --note with --overrule\n"]); assert.equal(JSON.parse(nexus(w, "events", "--json").out).length, beforeOverrule); assert.notEqual(w.git("rev-parse", "main"), w.git("rev-parse", `system/${w.systemId}/integration`));
    result = nexus(w, "system", "land", w.systemId, "--overrule", "--note", ""); assert.deepEqual([result.code, result.err], [2, "give --note with --overrule\n"]); assert.equal(JSON.parse(nexus(w, "events", "--json").out).length, beforeOverrule);
    const jsonWorld = await deliveredWorld();
    try {
      scriptShakedown(jsonWorld, jsonWorld.systemId, shakedownReply());
      const shake = nexus(jsonWorld, "shakedown", "run", jsonWorld.systemId, "--quiet", "--json"); assert.equal(shake.code, 0, shake.err); const shakeObject = JSON.parse(shake.out); assert.deepEqual(Object.keys(shakeObject), ["outcome", "round", "voyageId", "suite", "overview", "findings"]); assert.equal(shakeObject.outcome, "passed"); assert.equal(shake.out, `${JSON.stringify(shakeObject, null, 2)}\n`);
      const landed = nexus(jsonWorld, "system", "land", jsonWorld.systemId, "--json"); assert.equal(landed.code, 0, landed.err); const object = JSON.parse(landed.out); assert.equal(object.outcome, "landed"); assert.equal(landed.out, `${JSON.stringify(object, null, 2)}\n`);
    } finally { jsonWorld.cleanup(); }
    result = nexus(w, "system", "land", w.systemId); assert.equal(result.code, 0, result.err); assert.match(result.out, new RegExp(`^landed ${w.systemId} in main at [0-9a-f]{7}\\n$`)); assert.equal(w.git("rev-parse", "main"), w.git("rev-parse", `system/${w.systemId}/integration`));
  } finally { w.cleanup(); }
});

test("6 CLI problems, red suite, undelivered refusal and refuel refusal", async () => {
  const p = await deliveredWorld(); try { scriptShakedown(p, p.systemId, shakedownReply({ status: "PROBLEMS", findings: [finding(1, { title: "the seam", where: [] })] })); const r = nexus(p, "shakedown", "run", p.systemId, "--quiet"); assert.equal(r.code, 2); assert.equal(r.out, `shakedown found 1 blocking problem for ${p.systemId}:\n  - [blocking] the seam\n`); } finally { p.cleanup(); }
  const red = await deliveredWorld(undefined, (c) => { c.shakedown = { suite_command: RED_SUITE }; }); try { scriptShakedown(red, red.systemId, shakedownReply()); const r = nexus(red, "shakedown", "run", red.systemId, "--quiet"); assert.equal(r.code, 2); assert.equal(r.out.split("\n")[0], `shakedown: the suite failed for ${red.systemId} (exit 1)`); assert.match(r.out, /not ok 3 - the seam/); } finally { red.cleanup(); }
  const refused = await deliveredWorld(); try { const r = nexus(refused, "shakedown", "run", refused.systemId, "--refuel", "--quiet"); assert.deepEqual([r.code, r.err], [2, "a shakedown never refuels\n"]); } finally { refused.cleanup(); }
  const undelivered = await worldWithStreams([{ id: "a", moons: [{ id: "a.01" }] }]); try { const r = nexus(undelivered, "shakedown", "run", undelivered.systemId, "--quiet"); assert.equal(r.code, 2); assert.equal(r.err, "0 of 1 streams delivered: every stream delivers before the shakedown\n"); } finally { undelivered.cleanup(); }
  const overruled = await deliveredWorld(); try { scriptShakedown(overruled, overruled.systemId, shakedownReply({ status: "PROBLEMS", findings: [finding(1)] })); assert.equal(nexus(overruled, "shakedown", "run", overruled.systemId, "--quiet").code, 2); const r = nexus(overruled, "system", "land", overruled.systemId, "--overrule", "--note", "accepted risk"); assert.equal(r.code, 0, r.err); assert.match(r.out, new RegExp(`^landed ${overruled.systemId} in main at [0-9a-f]{7}`)); } finally { overruled.cleanup(); }
});
