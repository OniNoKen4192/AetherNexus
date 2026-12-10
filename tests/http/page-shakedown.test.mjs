import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const shakedownSource = await readFile(path.join(root, "web", "src", "shakedown.ts"), "utf8");
const typesSource = await readFile(path.join(root, "web", "src", "types.ts"), "utf8");
const temporary = await mkdtemp(path.join(os.tmpdir(), "aether-shakedown-"));
let helpers;
try {
  await writeFile(path.join(temporary, "shakedown.mts"), shakedownSource.replace('"./types"', '"./types.mjs"'));
  await writeFile(path.join(temporary, "types.mts"), typesSource);
  await writeFile(path.join(temporary, "tsconfig.json"), JSON.stringify({
    compilerOptions: { module: "esnext", target: "es2022", skipLibCheck: true, noCheck: true, outDir: "out" },
    files: ["shakedown.mts", "types.mts"],
  }));
  execFileSync(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(temporary, "tsconfig.json")]);
  helpers = await import(`${pathToFileURL(path.join(temporary, "out", "shakedown.mjs"))}?v=${Date.now()}`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

const {
  asLanding, asShakedown, findingRows, landingNote, shakedownButtons, shakedownCommand,
  shakedownNeedsAttention, shakedownTrouble, suiteSummary, systemActionsOf,
} = helpers;
const read = (status, extra = {}) => asShakedown({ status, ...extra });
const noLanding = asLanding({ status: "none" });
const finding = (n, severity = "blocking", extra = {}) => ({
  n, severity, title: `finding ${n}`, where: [`src/${n}.ts`], what: `what ${n}`,
  implications: `implications ${n}`, waysForward: [`way ${n}`], recommended: `recommend ${n}`, ...extra,
});
const suite = (extra = {}) => ({
  passed: true, exit_code: 0, duration_ms: 1499, timed_out: false, command: "npm test", tail: "green", ...extra,
});

test("1: shakedown and landing snapshots are read defensively", () => {
  assert.equal(asShakedown(null), null);
  assert.equal(asShakedown("ready"), null);
  assert.equal(asShakedown({ status: "unknown" }), null);
  const neutral = asShakedown({ status: "ready" });
  assert.equal(neutral.status, "ready");
  assert.equal(neutral.suite, null);
  assert.deepEqual(neutral.findings, []);
  assert.equal(neutral.stale, false);
  assert.equal(neutral.refusal, null);
  assert.equal(asLanding(null).status, "none");
  assert.equal(asLanding({ status: "unknown" }).status, "none");
  assert.deepEqual(systemActionsOf({ system_actions: ["land", "unknown", 3, "shakedown", "check_landing", "land_anyway"] }),
    ["land", "shakedown", "check_landing", "land_anyway"]);
  assert.deepEqual(systemActionsOf({ system_actions: "land" }), []);
  assert.deepEqual(systemActionsOf({}), []);
});

test("2: the run button follows only the offered shakedown action", () => {
  assert.equal(shakedownButtons({ shakedown: { status: "ready" }, system_actions: ["shakedown"] }).run, "Run shakedown");
  for (const status of ["passed", "problems", "suite_failed", "rejected", "failed", "galaxy_conflict"]) {
    assert.equal(shakedownButtons({ shakedown: { status }, system_actions: ["shakedown"] }).run, "Run again", status);
  }
  assert.equal(shakedownButtons({ shakedown: { status: "ready" }, system_actions: [] }).run, null);
  for (const status of ["taking_in", "suite", "reading"]) {
    assert.equal(shakedownButtons({ shakedown: { status }, system_actions: [] }).run, null, status);
  }
  assert.equal(shakedownButtons({ shakedown: { status: "passed" } }).run, null);
});

test("3: landing buttons follow only the server's offers", () => {
  assert.equal(shakedownButtons({ system_actions: ["land"] }).land, "Land in the galaxy");
  assert.equal(shakedownButtons({ system_actions: [] }).land, null);
  assert.equal(shakedownButtons({ system_actions: ["land_anyway"] }).landAnyway, "Land anyway…");
  assert.equal(shakedownButtons({ system_actions: [] }).landAnyway, null);
  assert.deepEqual(shakedownButtons({ shakedown: { status: "suite_failed" }, system_actions: ["shakedown"] }), {
    run: "Run again", land: null, landAnyway: null, check: null,
  });
  assert.deepEqual(shakedownButtons({ landing: { status: "awaiting_merge" }, system_actions: ["check_landing"] }), {
    run: null, land: null, landAnyway: null, check: "Check the pull request",
  });
  assert.deepEqual(shakedownButtons({ shakedown: { status: "passed" }, landing: { status: "landed" }, system_actions: [] }), {
    run: null, land: null, landAnyway: null, check: null,
  });
});

test("4: every action builds the specified command", () => {
  assert.deepEqual(shakedownCommand("shakedown", "S1"), { name: "shakedown.run", body: { systemId: "S1" } });
  assert.deepEqual(shakedownCommand("land", "S1"), { name: "system.land", body: { systemId: "S1" } });
  assert.deepEqual(shakedownCommand("check_landing", "S1"), { name: "system.land", body: { systemId: "S1" } });
  assert.deepEqual(shakedownCommand("land_anyway", "S1", "  accepted risk  "), {
    name: "system.land", body: { systemId: "S1", overrule: true, note: "accepted risk" },
  });
});

test("5: suite summaries cover passing, failure, missing codes, timeouts, and no suite", () => {
  assert.equal(suiteSummary(read("passed", { suite: suite() })), "suite passed in 1 s");
  assert.equal(suiteSummary(read("suite_failed", { suite: suite({ passed: false, exit_code: 7, duration_ms: 1500 }) })), "suite failed in 2 s (exit 7)");
  assert.equal(suiteSummary(read("suite_failed", { suite: suite({ passed: false, exit_code: null }) })), "suite failed in 1 s (no exit code)");
  assert.equal(suiteSummary(read("suite_failed", { suite: suite({ passed: false, timed_out: true, duration_ms: 61000 }) })), "suite timed out after 61 s");
  assert.equal(suiteSummary(read("ready")), null);
  assert.equal(suiteSummary(read("passed", { suite: suite({ duration_ms: 0 }) })), "suite passed in 1 s");
});

test("6: findings put blocking items first, sort each group, and normalize fields", () => {
  const rows = findingRows(read("problems", { findings: [
    finding(4, "note"), finding(3, null, { where: ["a.ts", "b.ts"] }), finding(2, "blocking"), finding(1, "blocking"),
  ] }));
  assert.deepEqual(rows.map((row) => row.n), [1, 2, 3, 4]);
  assert.deepEqual(rows.map((row) => row.severity), ["blocking", "blocking", "note", "note"]);
  assert.equal(rows[2].where, "a.ts, b.ts");
});

test("7: trouble blocks describe rejected replies, conflicts, and failures", () => {
  assert.deepEqual(shakedownTrouble(read("rejected", { check_findings: ["missing marker"] })), {
    heading: "The shakedown's reply was rejected:", items: ["missing marker"],
  });
  assert.deepEqual(shakedownTrouble(read("galaxy_conflict", { conflict: [{ path: "src/a.ts", kind: "both_modified" }] })), {
    heading: "The galaxy conflicts with Fleet HQ:", items: ["src/a.ts (both modified)"],
  });
  assert.deepEqual(shakedownTrouble(read("failed", { reason: "backend_failure" })), {
    heading: "The shakedown failed:", items: ["backend failure"],
  });
  assert.deepEqual(shakedownTrouble(read("failed", { reason: null })), { heading: "The shakedown failed:", items: [] });
  for (const status of ["none", "ready", "taking_in", "suite", "reading", "passed", "problems", "suite_failed"]) {
    assert.equal(shakedownTrouble(read(status)), null, status);
  }
});

test("8: attention covers every outcome and landing state", () => {
  for (const status of ["problems", "suite_failed", "galaxy_conflict", "rejected", "failed"]) {
    assert.equal(shakedownNeedsAttention(read(status), noLanding), true, status);
  }
  assert.equal(shakedownNeedsAttention(read("passed", { stale: false }), noLanding), true);
  assert.equal(shakedownNeedsAttention(read("passed", { stale: true }), noLanding), false);
  assert.equal(shakedownNeedsAttention(read("ready"), asLanding({ status: "awaiting_merge", url: "https://example.test/7" })), true);
  assert.equal(shakedownNeedsAttention(read("problems"), asLanding({ status: "landed" })), false);
  for (const status of ["none", "ready", "taking_in", "suite", "reading"]) {
    assert.equal(shakedownNeedsAttention(read(status), noLanding), false, status);
  }
});

test("8: landing notes cover none, awaiting merge, and landed details", () => {
  assert.equal(landingNote(asLanding({ status: "none" })), null);
  assert.equal(landingNote(asLanding({ status: "awaiting_merge", url: "https://example.test/7" })), "awaiting merge: https://example.test/7");
  assert.equal(landingNote(asLanding({ status: "landed", via: "merge", landed_ts: "2026-12-10T15:00:00Z" })), "landed 2026-12-10");
  assert.equal(landingNote(asLanding({
    status: "landed", via: "pull_request", landed_ts: "2026-12-10T15:00:00Z",
    overruled: [finding(1)], note: "accepted risk",
  })), "landed 2026-12-10 by pull request, 1 finding overruled: accepted risk");
  assert.equal(landingNote(asLanding({
    status: "landed", via: "merge", landed_ts: "2026-12-10", overruled: [finding(1), finding(2)], note: "two risks",
  })), "landed 2026-12-10, 2 findings overruled: two risks");
});
