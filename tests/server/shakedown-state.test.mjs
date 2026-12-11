import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { append } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { reasonWord, roleWord, voyageStatusWord } from "../../dist/core/words.js";
import { Refusal } from "../../dist/server/errors.js";
import {
  clearShakedownTrouble, galaxyRef, landingView, shakedownLine, shakedownView,
} from "../../dist/server/commands/shakedown-state.js";
import { refuseIfLanded, showSystem, systemActions } from "../../dist/server/commands/system.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { stopCovering, stopMessage, stopTraffic } from "../../dist/server/commands/traffic.js";
import { landMoon, worldWithStreams } from "../fixtures/waterfall.mjs";

const stream = (id) => ({ id, moons: [] });
const finding = (n, severity = "blocking") => ({ n, severity, title: `finding ${n}`, where: [`src/${n}.ts`], what: "what", implications: "why", waysForward: ["fix it"], recommended: "fix it" });
function stable(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); }
async function world(ids = ["a"]) {
  const w = await worldWithStreams(ids.map(stream));
  for (const id of ids) append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf(id), payload: { planet_sha: w.g.git.revParse(`system/${w.systemId}/integration`) } });
  return w;
}
function event(w, kind, payload) { return append(w.g.db, { kind, system_id: w.systemId, payload }); }
function started(w, round = 1, owner_pid = 2147483646) {
  return event(w, "shakedown.started", { round, hq_sha: w.g.git.revParse(`system/${w.systemId}/integration`), owner_pid });
}
function takenIn(w, round = 1) {
  return event(w, "galaxy.taken_in", { round, galaxy_ref: galaxyRef(w.g), galaxy_sha: w.g.git.revParse(galaxyRef(w.g)), hq_sha: w.g.git.revParse(`system/${w.systemId}/integration`), merged: [], commits: [] });
}
function suite(w, round = 1, passed = true) {
  return event(w, "suite.ran", { round, command: "npm test", exit_code: passed ? 0 : 1, duration_ms: 12, timed_out: false, passed, tail: "tail", hq_sha: w.g.git.revParse(`system/${w.systemId}/integration`) });
}
function reviewed(w, result = "passed", round = 1, findings = []) {
  return event(w, "system.reviewed", { round, voyage_id: `shake-${round}`, hq_sha: w.g.git.revParse(`system/${w.systemId}/integration`), galaxy_sha: w.g.git.revParse(galaxyRef(w.g)), suite_passed: result !== "suite_failed", status: result === "passed" ? "PASSED" : "PROBLEMS", result, overview: `round ${round}`, findings });
}

test("1. delivered streams are ready and show their shakedown reads and action", async () => {
  const w = await world(["a", "b"]); try {
    const view = shakedownView(w.g, w.systemId); const landing = landingView(w.g, w.systemId); const shown = showSystem(w.g, w.systemId);
    assert.deepEqual([view.status, view.refusal, view.round, shakedownLine(view, landing), systemActions(w.g, w.systemId)], ["ready", null, 0, "ready for shakedown", ["shakedown"]]);
    assert.deepEqual([shown.hq_line, shown.shakedown.status, shown.landing.status, shown.system_actions], ["ready for shakedown", "ready", "none", ["shakedown"]]); stable(w);
  } finally { w.cleanup(); }
});

test("2.1 refusal rule 1: a landed system cannot run a shakedown", async () => {
  const w = await world(); try { event(w, "system.landed", { via: "merge", branch: "main", hq_sha: "h", head_before: "a", head_after: "b", overruled: [] });
    const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, `system ${w.systemId} has landed`); assert.equal(view.status, "none"); assert.equal(systemActions(w.g, w.systemId).includes("shakedown"), false); assert.deepEqual(systemActions(w.g, w.systemId), []); stable(w);
  } finally { w.cleanup(); }
});
test("2.2 refusal rule 2: a system with no assigned planets is refused", async () => {
  const w = await worldWithStreams([]); try { const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, `system ${w.systemId} has no planets yet`); assert.equal(view.status, "none"); assert.equal(systemActions(w.g, w.systemId).includes("shakedown"), false); stable(w); } finally { w.cleanup(); }
});
test("2.3 refusal rule 3: every assigned stream must deliver", async () => {
  const w = await worldWithStreams([stream("a"), stream("b")]); try {
    append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { planet_sha: "sha" } });
    const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, "1 of 2 streams delivered: every stream delivers before the shakedown"); assert.equal(view.status, "none"); assert.equal(systemActions(w.g, w.systemId).includes("shakedown"), false);
    assert.equal(showSystem(w.g, w.systemId).hq_line, "1 of 2 streams delivered"); stable(w);
  } finally { w.cleanup(); }
});
test("2.4 refusal rule 4: cargo must reach Fleet HQ", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [{ id: "A1" }] }]); try {
    append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { planet_sha: "old" } });
    await landMoon(w, "A1"); const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, "a holds cargo that has not reached Fleet HQ"); assert.equal(view.status, "none"); assert.equal(systemActions(w.g, w.systemId).includes("shakedown"), false); stable(w);
  } finally { w.cleanup(); }
});
test("2.5 refusal rule 5: a transfer under way refuses", async () => {
  const w = await world(); try {
    const ship = { id: "transfer-one", name: "Transfer One", fleet: "hq", job: "transfer", faction: "hq", weight: "standard", formation: { id: "test", name: "Test", vessels: [] } };
    append(w.g.db, { kind: "ship.commissioned", ship_id: ship.id, payload: { ship } });
    append(w.g.db, { kind: "voyage.launched", planet_id: w.planetOf("a"), voyage_id: "carry-1", ship_id: ship.id, provider: "hq", payload: { role: "carry", round: 1, provider: "hq", ship_id: ship.id, to: "hq" } });
    const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, "a transfer is under way at a"); assert.equal(view.status, "none"); assert.equal(systemActions(w.g, w.systemId).includes("shakedown"), false); stable(w);
  } finally { w.cleanup(); }
});
test("2.6 refusal rule 6: a ship in flight in the system refuses", async () => {
  const w = await world(); try {
    const ship = { id: "survey-one", name: "Survey One", fleet: "hq", job: "survey", faction: "hq", weight: "standard", formation: { id: "test", name: "Test", vessels: [] } };
    append(w.g.db, { kind: "ship.commissioned", ship_id: ship.id, payload: { ship } });
    append(w.g.db, { kind: "voyage.launched", planet_id: w.planetOf("a"), voyage_id: "plan-1", ship_id: ship.id, provider: "fake", payload: { role: "plan", round: 1, provider: "fake", ship_id: ship.id } });
    const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, `a ship is in flight in system ${w.systemId} (plan-1)`); assert.equal(view.status, "none"); assert.equal(systemActions(w.g, w.systemId).includes("shakedown"), false); stable(w);
  } finally { w.cleanup(); }
});
test("2.7 refusal rule 7: owner decisions refuse but shakedown trouble does not", async () => {
  const w = await world(); try {
    event(w, "decision.opened", { kind: "main_tree_changed", target_kind: "system", target_id: w.systemId, reasoning: "changed" });
    const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, `a main-tree question is open on system ${w.systemId}: answer it first`); assert.equal(view.status, "none"); assert.equal(systemActions(w.g, w.systemId).includes("shakedown"), false); stable(w);
  } finally { w.cleanup(); }
  const approval = await world(); try {
    event(approval, "decision.opened", { kind: "approve_map", target_kind: "system", target_id: approval.systemId, reasoning: "map" });
    const view = shakedownView(approval.g, approval.systemId); assert.equal(view.refusal, `a decision is open on system ${approval.systemId} (map awaiting approval): answer it first`); assert.equal(view.status, "none"); assert.equal(systemActions(approval.g, approval.systemId).includes("shakedown"), false); stable(approval);
  } finally { approval.cleanup(); }
  const trouble = await world(); try {
    for (const kind of ["shakedown_failed", "galaxy_conflict", "shakedown_rejected", "rate_limited"]) event(trouble, "decision.opened", { kind, target_kind: "system", target_id: trouble.systemId, reasoning: kind });
    assert.equal(shakedownView(trouble.g, trouble.systemId).refusal, null); stable(trouble);
  } finally { trouble.cleanup(); }
});
test("2.8 refusal rule 8: a system cut from a branch the galaxy does not hold is refused", async () => {
  const w = await worldWithStreams([]); try {
    w.git("switch", "-c", "outside"); w.write("outside.txt", "outside\n"); w.git("add", "outside.txt"); w.git("commit", "-qm", "outside");
    const { systemId, baseSha } = createSystem(w.g, { slug: "outside", title: "Outside", brief: "fixture", seed: 2, byHand: true });
    const { planetId } = assignPlanet(w.g, { systemId, streamId: "o", mission: "outside", territory: [], dependsOn: [], byHand: true });
    append(w.g.db, { kind: "planet.delivered", system_id: systemId, planet_id: planetId, payload: { planet_sha: w.g.git.revParse(`system/${systemId}/integration`) } });
    w.git("switch", "main"); assert.equal(w.g.git.isAncestor(baseSha, w.g.git.revParse("main")), false);
    const view = shakedownView(w.g, systemId); assert.equal(view.refusal, `system ${systemId} was cut from a commit the galaxy (main) does not hold: merge that branch into main first`); assert.equal(view.status, "none"); assert.deepEqual(systemActions(w.g, systemId), []); assert.deepEqual(showSystem(w.g, systemId).system_actions, []); stable(w);
  } finally { w.cleanup(); }
});
test("2.8b refusal rule 8: git failing to answer refuses", async () => {
  const w = await world(); const original = w.g.git.isAncestor; try {
    w.g.git.isAncestor = () => { throw new Error("git failed"); };
    let view; assert.doesNotThrow(() => { view = shakedownView(w.g, w.systemId); }); assert.equal(view.refusal, `system ${w.systemId} was cut from a commit the galaxy (main) does not hold: merge that branch into main first`); assert.equal(view.status, "none"); assert.deepEqual(systemActions(w.g, w.systemId), []); stable(w);
  } finally { w.g.git.isAncestor = original; w.cleanup(); }
});
test("2.9 refusal rule 9: a ground stop refuses with its message", async () => {
  const w = await world(); try { stopTraffic(w.g, { target: "system", id: w.systemId, note: "wait" });
    const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, stopMessage(w.g, stopCovering(w.g, { systemId: w.systemId }))); assert.equal(view.status, "none"); assert.equal(systemActions(w.g, w.systemId).includes("shakedown"), false); stable(w);
  } finally { w.cleanup(); }
});
test("2.10 refusal rule 10: a shakedown under way refuses", async () => {
  const w = await world(); try { started(w, 1, process.pid); const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, `a shakedown of system ${w.systemId} is under way`); assert.equal(view.status, "taking_in"); assert.deepEqual(systemActions(w.g, w.systemId), []); assert.deepEqual(showSystem(w.g, w.systemId).system_actions, []); stable(w); } finally { w.cleanup(); }
});
test("2.11 refusal rule 11: an open landing refuses", async () => {
  const w = await world(); try { event(w, "landing.opened", { number: 7, url: "https://example/7", remote: "origin", branch: "main", head_sha: "h", overruled: [], note: "" });
    const view = shakedownView(w.g, w.systemId); assert.equal(view.refusal, `system ${w.systemId} is awaiting a merge: https://example/7`); assert.equal(view.status, "none"); assert.equal(systemActions(w.g, w.systemId).includes("shakedown"), false); assert.deepEqual(systemActions(w.g, w.systemId), ["check_landing"]); stable(w);
  } finally { w.cleanup(); }
});

test("3. an absent pull-request galaxy ref does not itself refuse", async () => {
  const w = await worldWithStreams([stream("a")], (config) => { config.landing = { via: "pull_request", branch: "missing", remote: "origin" }; });
  try { append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { planet_sha: "sha" } }); assert.equal(galaxyRef(w.g), "origin/missing"); assert.throws(() => w.g.git.revParse(galaxyRef(w.g))); assert.equal(shakedownView(w.g, w.systemId).refusal, null); stable(w); }
  finally { w.cleanup(); }
  const defaults = await world(); try { assert.equal(galaxyRef(defaults.g), "main"); stable(defaults); } finally { defaults.cleanup(); }
});

test("4. a live owner refuses while a dead owner leaves the round resumable", async () => {
  const live = await world(); try { started(live, 1, process.pid); assert.equal(shakedownView(live.g, live.systemId).refusal, `a shakedown of system ${live.systemId} is under way`); stable(live); } finally { live.cleanup(); }
  const dead = await world(); try { started(dead); assert.equal(shakedownView(dead.g, dead.systemId).refusal, null); stable(dead); } finally { dead.cleanup(); }
});

test("5. an open round advances through taking in, suite, and reading", async () => {
  const w = await world(); try {
    const start = started(w); let view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.owner_pid, view.started_ts, view.hq_sha, view.galaxy_sha, view.suite, shakedownLine(view, landingView(w.g, w.systemId))], ["taking_in", 2147483646, start.ts, start.payload.hq_sha, null, null, "shakedown: taking in the galaxy"]);
    const galaxy = takenIn(w); view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.hq_sha, view.galaxy_sha, shakedownLine(view, landingView(w.g, w.systemId))], ["suite", galaxy.payload.hq_sha, galaxy.payload.galaxy_sha, "shakedown: running the suite"]);
    suite(w); view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.provider, view.voyage_id, shakedownLine(view, landingView(w.g, w.systemId))], ["reading", null, null, "shakedown: the orchestrator is reading"]);
    append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "shake-1", provider: "fake", payload: { role: "shakedown", round: 1, provider: "fake", owner_pid: 2147483646 } });
    view = shakedownView(w.g, w.systemId); assert.equal(view.status, "reading"); assert.equal(view.provider, "fake"); assert.equal(view.voyage_id, "shake-1"); assert.deepEqual(view.suite, { passed: true, exit_code: 0, duration_ms: 12, timed_out: false, command: "npm test", tail: "tail" }); assert.equal(shakedownLine(view, landingView(w.g, w.systemId)), "shakedown: the orchestrator is reading (fake)"); stable(w);
  } finally { w.cleanup(); }
});

test("6. recorded results expose findings, suite lines, and landing actions", async () => {
  for (const [result, finds, line, actions] of [
    ["passed", [], "shakedown passed: ready to land", ["shakedown", "land"]],
    ["problems", [finding(1), finding(2), finding(3, "note")], "shakedown found 2 blocking problems", ["shakedown", "land_anyway"]],
    ["suite_failed", [], "shakedown: the suite failed", ["shakedown"]],
  ]) {
    const w = await world(); try { started(w); takenIn(w); suite(w, 1, result !== "suite_failed"); reviewed(w, result, 1, finds);
      const view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.overview, shakedownLine(view, landingView(w.g, w.systemId)), systemActions(w.g, w.systemId)], [result, "round 1", line, actions]); assert.deepEqual(view.findings, finds); assert.deepEqual(view.suite, { passed: result !== "suite_failed", exit_code: result === "suite_failed" ? 1 : 0, duration_ms: 12, timed_out: false, command: "npm test", tail: "tail" }); assert.equal(view.stale, false); assert.deepEqual(showSystem(w.g, w.systemId).system_actions, actions); stable(w);
    } finally { w.cleanup(); }
  }
});

test("6b. one blocking finding reads 1 blocking problem", async () => {
  const w = await world(); try { reviewed(w, "problems", 1, [finding(1), finding(2, "note")]); const view = shakedownView(w.g, w.systemId); assert.equal(shakedownLine(view, landingView(w.g, w.systemId)), "shakedown found 1 blocking problem"); assert.deepEqual(systemActions(w.g, w.systemId), ["shakedown", "land_anyway"]); assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown", "land_anyway"]); stable(w); } finally { w.cleanup(); }
});

test("7a. a recorded pass is not stale while both heads are where it recorded them", async () => {
  const w = await world(); try { reviewed(w); const view = shakedownView(w.g, w.systemId); assert.equal(view.stale, false); assert.equal(shakedownLine(view, landingView(w.g, w.systemId)), "shakedown passed: ready to land"); assert.deepEqual(systemActions(w.g, w.systemId), ["shakedown", "land"]); assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown", "land"]); stable(w);
  } finally { w.cleanup(); }
});
test("7b. a new commit on the Fleet HQ branch alone makes a recorded pass stale", async () => {
  const w = await world(); try { const record = reviewed(w); const hq = `system/${w.systemId}/integration`; const before = w.g.git.revParse(hq); const next = w.git("commit-tree", "-m", "hq moves", "-p", before, `${before}^{tree}`); w.git("branch", "-f", hq, next); assert.equal(w.g.git.revParse("main"), record.payload.galaxy_sha);
    const view = shakedownView(w.g, w.systemId); assert.equal(view.stale, true); assert.equal(shakedownLine(view, landingView(w.g, w.systemId)), "shakedown passed: ready to land (stale: run the shakedown again)"); assert.deepEqual(systemActions(w.g, w.systemId), ["shakedown"]); assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown"]); stable(w);
  } finally { w.cleanup(); }
});
test("7c. a new commit on the galaxy branch alone makes a recorded pass stale", async () => {
  const w = await world(); try { const record = reviewed(w); w.write("galaxy.txt", "galaxy moves\n"); w.git("add", "galaxy.txt"); w.git("commit", "-qm", "galaxy moves"); assert.equal(w.g.git.revParse(`system/${w.systemId}/integration`), record.payload.hq_sha);
    const view = shakedownView(w.g, w.systemId); assert.equal(view.stale, true); assert.equal(shakedownLine(view, landingView(w.g, w.systemId)), "shakedown passed: ready to land (stale: run the shakedown again)"); assert.deepEqual(systemActions(w.g, w.systemId), ["shakedown"]); assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown"]); stable(w);
  } finally { w.cleanup(); }
});
test("7d. a recorded pass is stale when the galaxy cannot be resolved", async () => {
  const w = await worldWithStreams([stream("a")], (config) => { config.landing = { via: "pull_request", branch: "missing", remote: "origin" }; }); try {
    append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { planet_sha: "sha" } });
    event(w, "system.reviewed", { round: 1, voyage_id: "shake-1", hq_sha: w.g.git.revParse(`system/${w.systemId}/integration`), galaxy_sha: "missing", result: "passed", overview: "round 1", findings: [] });
    const view = shakedownView(w.g, w.systemId); assert.equal(view.stale, true); assert.deepEqual(systemActions(w.g, w.systemId), ["shakedown"]); assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown"]); stable(w);
  } finally { w.cleanup(); }
});

test("8. conflicts, errors, and rejected checks have their closing views", async () => {
  const cases = [
    ["shakedown.stopped", { round: 1, kind: "galaxy_conflict", files: [{ path: "a", kind: "both_modified" }, { path: "b", kind: "both_added" }] }, "galaxy_conflict", "the galaxy conflicts with Fleet HQ: 2 files"],
    ["shakedown.stopped", { round: 1, kind: "error", reason: "boom" }, "failed", "the shakedown failed: boom"],
    ["shakedown.stopped", { round: 1, kind: "error" }, "failed", "the shakedown failed: unknown"],
    ["shakedown.rejected", { round: 1, voyage_id: "v", kind: "check", findings: ["first", "second"] }, "rejected", "shakedown rejected: first"],
    ["shakedown.rejected", { round: 1, voyage_id: "v", kind: "check", findings: [] }, "rejected", "shakedown rejected"],
  ];
  for (const [kind, payload, status, line] of cases) { const w = await world(); try { event(w, kind, payload); const view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, shakedownLine(view, landingView(w.g, w.systemId))], [status, line]); if (payload.kind === "galaxy_conflict") assert.deepEqual(view.conflict, payload.files); if (payload.reason === "boom") assert.equal(view.reason, "boom"); if (kind === "shakedown.rejected") assert.deepEqual(view.check_findings, payload.findings); if (payload.kind === "error" && payload.reason === undefined) assert.equal(view.reason, null); stable(w); } finally { w.cleanup(); } }
});
test("8b. one conflicting file reads 1 file", async () => {
  const w = await world(); try { const files = [{ path: "a", kind: "both_modified" }]; event(w, "shakedown.stopped", { round: 1, kind: "galaxy_conflict", files }); const view = shakedownView(w.g, w.systemId); assert.equal(shakedownLine(view, landingView(w.g, w.systemId)), "the galaxy conflicts with Fleet HQ: 1 file"); assert.deepEqual(view.conflict, files); stable(w); } finally { w.cleanup(); }
});

test("9. a recalled round leaves the previous result standing", async () => {
  const w = await world(); try { reviewed(w); started(w, 2); event(w, "shakedown.stopped", { round: 2, kind: "recalled" }); const view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.round, view.overview], ["passed", 1, "round 1"]); stable(w); } finally { w.cleanup(); }
  const bare = await world(); try { started(bare); event(bare, "shakedown.stopped", { round: 1, kind: "recalled" }); assert.equal(shakedownView(bare.g, bare.systemId).status, "ready"); stable(bare); } finally { bare.cleanup(); }
});

test("10. a second open round and then its result replace the first", async () => {
  const w = await world(); try { reviewed(w); started(w, 2); assert.equal(shakedownView(w.g, w.systemId).status, "taking_in"); reviewed(w, "problems", 2, [finding(1)]); const view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.round], ["problems", 2]); stable(w); } finally { w.cleanup(); }
});

test("11. landing views progress from none to awaiting merge to landed", async () => {
  const w = await world(); try {
    const none = { status: "none", via: null, url: null, number: null, landed_ts: null, overruled: [], note: null }; assert.deepEqual(landingView(w.g, w.systemId), none); event(w, "landing.opened", { number: 9, url: "https://example/9", remote: "origin", branch: "main", head_sha: "h", overruled: [finding(1)], note: "note" });
    let landing = landingView(w.g, w.systemId); assert.deepEqual(landing, { status: "awaiting_merge", via: "pull_request", url: "https://example/9", number: 9, landed_ts: null, overruled: [finding(1)], note: "note" }); assert.equal(shakedownLine(shakedownView(w.g, w.systemId), landing), "awaiting merge: https://example/9");
    event(w, "landing.closed", { number: 9, url: "https://example/9" }); assert.deepEqual(landingView(w.g, w.systemId), none);
    const landed = event(w, "system.landed", { via: "pull_request", branch: "main", hq_sha: "h", head_before: "a", head_after: "b", overruled: [finding(2)], note: "done", url: "https://example/9" });
    stopTraffic(w.g, { target: "system", id: w.systemId }); landing = landingView(w.g, w.systemId); assert.deepEqual(landing, { status: "landed", via: "pull_request", url: "https://example/9", number: null, landed_ts: landed.ts, overruled: [finding(2)], note: "done" }); assert.equal(showSystem(w.g, w.systemId).hq_line, `landed ${landed.ts.slice(0, 10)}`); stable(w);
  } finally { w.cleanup(); }
});

test("12. a ground stop wins the HQ line and removes system actions", async () => {
  const w = await world(); try { stopTraffic(w.g, { target: "system", id: w.systemId }); assert.deepEqual([showSystem(w.g, w.systemId).hq_line, systemActions(w.g, w.systemId), showSystem(w.g, w.systemId).system_actions], ["ground stop", [], []]); stable(w); } finally { w.cleanup(); }
});
test("13. refuseIfLanded refuses only a known landed system", async () => {
  const w = await world(); try { refuseIfLanded(w.g, w.systemId); refuseIfLanded(w.g, "missing"); event(w, "system.landed", { via: "merge", branch: "main", hq_sha: "h", head_before: "a", head_after: "b", overruled: [] }); assert.throws(() => refuseIfLanded(w.g, w.systemId), (error) => error instanceof Refusal && error.message === `system ${w.systemId} has landed`); stable(w); } finally { w.cleanup(); }
});
test("14. clearShakedownTrouble returns events without appending them", async () => {
  const w = await world(); try {
    append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "shake", provider: "fake", payload: { role: "shakedown", round: 1, provider: "fake", owner_pid: 1 } });
    append(w.g.db, { kind: "voyage.adrift", system_id: w.systemId, voyage_id: "shake", payload: { reason: "bad" } });
    for (const kind of ["shakedown_failed", "galaxy_conflict", "shakedown_rejected", "rate_limited", "main_tree_changed"]) event(w, "decision.opened", { kind, target_kind: "system", target_id: w.systemId, reasoning: kind });
    append(w.g.db, { kind: "decision.opened", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { kind: "rate_limited", target_kind: "planet", target_id: w.planetOf("a"), reasoning: "planet" } });
    const before = w.g.db.all("events.all").length; const events = clearShakedownTrouble(w.g, w.systemId, "again", "page"); assert.equal(w.g.db.all("events.all").length, before);
    const ids = w.g.db.all("decisions.pendingByTarget", { target_id: w.systemId }).filter((decision) => decision.target_kind === "system" && decision.kind !== "main_tree_changed").map((decision) => decision.id).sort((a, b) => a - b);
    assert.equal(ids.length, 4);
    assert.deepEqual(events.map((item) => item.kind), ["voyage.superseded", "decision.resolved", "decision.resolved", "decision.resolved", "decision.resolved"]);
    assert.deepEqual(events, [{ kind: "voyage.superseded", system_id: w.systemId, voyage_id: "shake", payload: {} }, ...ids.map((decision_id) => ({ kind: "decision.resolved", system_id: w.systemId, payload: { decision_id, outcome: "again", via: "page" } }))]); stable(w);
  } finally { w.cleanup(); }
});
test("15. the built read model imports no command writers or dispatcher", () => {
  const source = fs.readFileSync(new URL("../../dist/server/commands/shakedown-state.js", import.meta.url), "utf8");
  for (const forbidden of ["./shakedown.js", "./landing.js", "./system.js", "../dispatch.js"]) assert.equal(source.includes(forbidden), false);
});
test("16. shown shakedown words match the stored identifiers", () => {
  assert.deepEqual([roleWord("shakedown"), reasonWord("galaxy_conflict"), reasonWord("shakedown_rejected"), reasonWord("shakedown_failed"), voyageStatusWord("docked", "shakedown")], ["shakedown", "the galaxy conflicts with Fleet HQ", "shakedown rejected", "shakedown failed", "returned"]);
});

test("17. a passed system that has landed or is under a ground stop offers nothing; one awaiting a merge offers only asking after it", async () => {
  for (const [result, findings, offered] of [["passed", [], ["shakedown", "land"]], ["problems", [finding(1)], ["shakedown", "land_anyway"]]]) {
    for (const situation of ["awaiting", "landed", "stopped"]) {
      const w = await world(); try {
        reviewed(w, result, 1, findings); assert.deepEqual(systemActions(w.g, w.systemId), offered); assert.deepEqual(showSystem(w.g, w.systemId).system_actions, offered);
        if (situation === "awaiting") event(w, "landing.opened", { number: 9, url: "https://example/9", remote: "origin", branch: "main", head_sha: "h", overruled: [], note: "" });
        else if (situation === "landed") event(w, "system.landed", { via: "merge", branch: "main", hq_sha: "h", head_before: "a", head_after: "b", overruled: [] });
        else stopTraffic(w.g, { target: "system", id: w.systemId });
        const left = situation === "awaiting" ? ["check_landing"] : []; assert.deepEqual(systemActions(w.g, w.systemId), left); const shown = showSystem(w.g, w.systemId); assert.deepEqual(shown.system_actions, left); if (situation === "stopped") assert.equal(shown.hq_line, "ground stop"); stable(w);
      } finally { w.cleanup(); }
    }
  }
});
