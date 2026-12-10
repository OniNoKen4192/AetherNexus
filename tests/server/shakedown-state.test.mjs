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
import { stopTraffic } from "../../dist/server/commands/traffic.js";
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
    assert.equal(shakedownView(w.g, w.systemId).refusal, `system ${w.systemId} has landed`); assert.deepEqual(systemActions(w.g, w.systemId), []); stable(w);
  } finally { w.cleanup(); }
});
test("2.2 refusal rule 2: a system with no assigned planets is refused", async () => {
  const w = await worldWithStreams([]); try { assert.equal(shakedownView(w.g, w.systemId).refusal, `system ${w.systemId} has no planets yet`); } finally { w.cleanup(); }
});
test("2.3 refusal rule 3: every assigned stream must deliver", async () => {
  const w = await worldWithStreams([stream("a"), stream("b")]); try {
    append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { planet_sha: "sha" } });
    assert.equal(shakedownView(w.g, w.systemId).refusal, "1 of 2 streams delivered: every stream delivers before the shakedown");
    assert.equal(showSystem(w.g, w.systemId).hq_line, "1 of 2 streams delivered"); stable(w);
  } finally { w.cleanup(); }
});
test("2.4 refusal rule 4: cargo must reach Fleet HQ", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [{ id: "A1" }] }]); try {
    append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { planet_sha: "old" } });
    await landMoon(w, "A1"); assert.equal(shakedownView(w.g, w.systemId).refusal, "a holds cargo that has not reached Fleet HQ"); stable(w);
  } finally { w.cleanup(); }
});
test("2.5 refusal rule 5: a transfer under way refuses", async () => {
  const w = await world(); try {
    const ship = { id: "transfer-one", name: "Transfer One", fleet: "hq", job: "transfer", faction: "hq", weight: "standard", formation: { id: "test", name: "Test", vessels: [] } };
    append(w.g.db, { kind: "ship.commissioned", ship_id: ship.id, payload: { ship } });
    append(w.g.db, { kind: "voyage.launched", planet_id: w.planetOf("a"), voyage_id: "carry-1", ship_id: ship.id, provider: "hq", payload: { role: "carry", round: 1, provider: "hq", ship_id: ship.id, to: "hq" } });
    assert.equal(shakedownView(w.g, w.systemId).refusal, "a transfer is under way at a"); stable(w);
  } finally { w.cleanup(); }
});
test("2.6 refusal rule 6: a ship in flight in the system refuses", async () => {
  const w = await world(); try {
    const ship = { id: "survey-one", name: "Survey One", fleet: "hq", job: "survey", faction: "hq", weight: "standard", formation: { id: "test", name: "Test", vessels: [] } };
    append(w.g.db, { kind: "ship.commissioned", ship_id: ship.id, payload: { ship } });
    append(w.g.db, { kind: "voyage.launched", planet_id: w.planetOf("a"), voyage_id: "plan-1", ship_id: ship.id, provider: "fake", payload: { role: "plan", round: 1, provider: "fake", ship_id: ship.id } });
    assert.equal(shakedownView(w.g, w.systemId).refusal, `a ship is in flight in system ${w.systemId} (plan-1)`); stable(w);
  } finally { w.cleanup(); }
});
test("2.7 refusal rule 7: owner decisions refuse but shakedown trouble does not", async () => {
  const w = await world(); try {
    event(w, "decision.opened", { kind: "main_tree_changed", target_kind: "system", target_id: w.systemId, reasoning: "changed" });
    assert.equal(shakedownView(w.g, w.systemId).refusal, `a main-tree question is open on system ${w.systemId}: answer it first`); stable(w);
  } finally { w.cleanup(); }
  const trouble = await world(); try {
    event(trouble, "decision.opened", { kind: "shakedown_failed", target_kind: "system", target_id: trouble.systemId, reasoning: "failed" });
    event(trouble, "decision.opened", { kind: "galaxy_conflict", target_kind: "system", target_id: trouble.systemId, reasoning: "conflict" });
    assert.equal(shakedownView(trouble.g, trouble.systemId).refusal, null); stable(trouble);
  } finally { trouble.cleanup(); }
});
test("2.8 refusal rule 8: the galaxy must contain the system base", async () => {
  const w = await world(); try {
    w.git("switch", "-qc", "outside"); w.write("outside.txt", "outside\n"); w.git("add", "outside.txt"); w.git("commit", "-qm", "outside");
    const outside = w.g.git.revParse("HEAD"); const original = w.g.git.isAncestor.bind(w.g.git); w.g.git.isAncestor = (ancestor, descendant) => ancestor === outside ? false : original(ancestor, descendant);
    const system = w.g.db.get("systems.byId", { id: w.systemId }); const prior = system.base_sha; system.base_sha = outside;
    const get = w.g.db.get.bind(w.g.db); w.g.db.get = (name, params) => name === "systems.byId" && params.id === w.systemId ? system : get(name, params);
    assert.equal(shakedownView(w.g, w.systemId).refusal, `system ${w.systemId} was cut from a commit the galaxy (main) does not hold: merge that branch into main first`);
    w.g.db.get = get; w.g.git.isAncestor = original; assert.notEqual(prior, outside); stable(w);
  } finally { w.cleanup(); }
});
test("2.9 refusal rule 9: a ground stop refuses with its message", async () => {
  const w = await world(); try { stopTraffic(w.g, { target: "system", id: w.systemId, note: "wait" });
    assert.match(shakedownView(w.g, w.systemId).refusal, new RegExp(`ground stop on system '${w.systemId}' since .*: wait`)); stable(w);
  } finally { w.cleanup(); }
});
test("2.11 refusal rule 11: an open landing refuses", async () => {
  const w = await world(); try { event(w, "landing.opened", { number: 7, url: "https://example/7", remote: "origin", branch: "main", head_sha: "h", overruled: [], note: "" });
    assert.equal(shakedownView(w.g, w.systemId).refusal, `system ${w.systemId} is awaiting a merge: https://example/7`); assert.deepEqual(systemActions(w.g, w.systemId), []); stable(w);
  } finally { w.cleanup(); }
});

test("3. an absent pull-request galaxy ref does not itself refuse", async () => {
  const w = await worldWithStreams([stream("a")], (config) => { config.landing = { via: "pull_request", branch: "missing", remote: "origin" }; });
  try { append(w.g.db, { kind: "planet.delivered", system_id: w.systemId, planet_id: w.planetOf("a"), payload: { planet_sha: "sha" } }); assert.equal(shakedownView(w.g, w.systemId).refusal, null); stable(w); }
  finally { w.cleanup(); }
});

test("4. a live owner refuses while a dead owner leaves the round resumable", async () => {
  const live = await world(); try { started(live, 1, process.pid); assert.equal(shakedownView(live.g, live.systemId).refusal, `a shakedown of system ${live.systemId} is under way`); stable(live); } finally { live.cleanup(); }
  const dead = await world(); try { started(dead); assert.equal(shakedownView(dead.g, dead.systemId).refusal, null); stable(dead); } finally { dead.cleanup(); }
});

test("5. an open round advances through taking in, suite, and reading", async () => {
  const w = await world(); try {
    const start = started(w); let view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.owner_pid, view.started_ts, shakedownLine(view, landingView(w.g, w.systemId))], ["taking_in", 2147483646, start.ts, "shakedown: taking in the galaxy"]);
    const galaxy = takenIn(w); view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.hq_sha, view.galaxy_sha, shakedownLine(view, landingView(w.g, w.systemId))], ["suite", galaxy.payload.hq_sha, galaxy.payload.galaxy_sha, "shakedown: running the suite"]);
    suite(w); append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "shake-1", provider: "fake", payload: { role: "shakedown", round: 1, provider: "fake", owner_pid: 2147483646 } });
    view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.suite.command, view.suite.exit_code, view.provider, shakedownLine(view, landingView(w.g, w.systemId))], ["reading", "npm test", 0, "fake", "shakedown: the orchestrator is reading (fake)"]); stable(w);
  } finally { w.cleanup(); }
});

test("6. recorded results expose findings, suite lines, and landing actions", async () => {
  for (const [result, finds, line, actions] of [
    ["passed", [], "shakedown passed: ready to land", ["shakedown", "land"]],
    ["problems", [finding(1), finding(2), finding(3, "note")], "shakedown found 2 blocking problems", ["shakedown", "land_anyway"]],
    ["suite_failed", [], "shakedown: the suite failed", ["shakedown"]],
  ]) {
    const w = await world(); try { started(w); takenIn(w); suite(w, 1, result !== "suite_failed"); reviewed(w, result, 1, finds);
      const view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, view.overview, view.findings.length, view.suite.command, shakedownLine(view, landingView(w.g, w.systemId)), systemActions(w.g, w.systemId)], [result, "round 1", finds.length, "npm test", line, actions]); stable(w);
    } finally { w.cleanup(); }
  }
});

test("7. a moved Fleet HQ head makes a result stale", async () => {
  const w = await world(); try { reviewed(w); w.write("new.txt", "new\n"); w.git("add", "new.txt"); w.git("commit", "-qm", "move hq"); w.git("branch", "-f", `system/${w.systemId}/integration`, "HEAD");
    const view = shakedownView(w.g, w.systemId); assert.equal(view.stale, true); assert.match(shakedownLine(view, landingView(w.g, w.systemId)), / \(stale: run the shakedown again\)$/); assert.deepEqual(systemActions(w.g, w.systemId), ["shakedown"]); stable(w);
  } finally { w.cleanup(); }
});

test("8. conflicts, errors, and rejected checks have their closing views", async () => {
  const cases = [
    ["shakedown.stopped", { round: 1, kind: "galaxy_conflict", files: [{ path: "a", kind: "both_modified" }, { path: "b", kind: "both_added" }] }, "galaxy_conflict", "the galaxy conflicts with Fleet HQ: 2 files"],
    ["shakedown.stopped", { round: 1, kind: "error", reason: "boom" }, "failed", "the shakedown failed: boom"],
    ["shakedown.rejected", { round: 1, voyage_id: "v", kind: "check", findings: ["first", "second"] }, "rejected", "shakedown rejected: first"],
  ];
  for (const [kind, payload, status, line] of cases) { const w = await world(); try { event(w, kind, payload); const view = shakedownView(w.g, w.systemId); assert.deepEqual([view.status, shakedownLine(view, landingView(w.g, w.systemId))], [status, line]); stable(w); } finally { w.cleanup(); } }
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
    assert.equal(landingView(w.g, w.systemId).status, "none"); event(w, "landing.opened", { number: 9, url: "https://example/9", remote: "origin", branch: "main", head_sha: "h", overruled: [finding(1)], note: "note" });
    let landing = landingView(w.g, w.systemId); assert.deepEqual([landing.status, landing.number, landing.overruled.length, landing.note, shakedownLine(shakedownView(w.g, w.systemId), landing)], ["awaiting_merge", 9, 1, "note", "awaiting merge: https://example/9"]);
    event(w, "landing.closed", { number: 9, url: "https://example/9" }); assert.equal(landingView(w.g, w.systemId).status, "none");
    const landed = event(w, "system.landed", { via: "pull_request", branch: "main", hq_sha: "h", head_before: "a", head_after: "b", overruled: [finding(2)], note: "done", url: "https://example/9" });
    stopTraffic(w.g, { target: "system", id: w.systemId }); landing = landingView(w.g, w.systemId); assert.deepEqual([landing.status, landing.via, landing.url, landing.landed_ts, showSystem(w.g, w.systemId).hq_line], ["landed", "pull_request", "https://example/9", landed.ts, `landed ${landed.ts.slice(0, 10)}`]); stable(w);
  } finally { w.cleanup(); }
});

test("12. a ground stop wins the HQ line and removes system actions", async () => {
  const w = await world(); try { stopTraffic(w.g, { target: "system", id: w.systemId }); assert.deepEqual([showSystem(w.g, w.systemId).hq_line, systemActions(w.g, w.systemId)], ["ground stop", []]); stable(w); } finally { w.cleanup(); }
});
test("13. refuseIfLanded refuses only a known landed system", async () => {
  const w = await world(); try { refuseIfLanded(w.g, w.systemId); refuseIfLanded(w.g, "missing"); event(w, "system.landed", { via: "merge", branch: "main", hq_sha: "h", head_before: "a", head_after: "b", overruled: [] }); assert.throws(() => refuseIfLanded(w.g, w.systemId), (error) => error instanceof Refusal && error.message === `system ${w.systemId} has landed`); stable(w); } finally { w.cleanup(); }
});
test("14. clearShakedownTrouble returns events without appending them", async () => {
  const w = await world(); try {
    append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: "shake", provider: "fake", payload: { role: "shakedown", round: 1, provider: "fake", owner_pid: 1 } });
    append(w.g.db, { kind: "voyage.adrift", system_id: w.systemId, voyage_id: "shake", payload: { reason: "bad" } });
    for (const kind of ["shakedown_failed", "galaxy_conflict", "shakedown_rejected", "rate_limited", "main_tree_changed"]) event(w, "decision.opened", { kind, target_kind: "system", target_id: w.systemId, reasoning: kind });
    const before = w.g.db.all("events.all").length; const events = clearShakedownTrouble(w.g, w.systemId, "again"); assert.equal(w.g.db.all("events.all").length, before);
    assert.deepEqual(events.map((item) => item.kind), ["voyage.superseded", "decision.resolved", "decision.resolved", "decision.resolved", "decision.resolved"]); stable(w);
  } finally { w.cleanup(); }
});
test("15. the built read model imports no command writers or dispatcher", () => {
  const source = fs.readFileSync(new URL("../../dist/server/commands/shakedown-state.js", import.meta.url), "utf8");
  for (const forbidden of ["./shakedown.js", "./landing.js", "./system.js", "../dispatch.js"]) assert.equal(source.includes(forbidden), false);
});
test("16. shown shakedown words match the stored identifiers", () => {
  assert.deepEqual([roleWord("shakedown"), reasonWord("galaxy_conflict"), reasonWord("shakedown_rejected"), reasonWord("shakedown_failed"), voyageStatusWord("docked", "shakedown")], ["shakedown", "the galaxy conflicts with Fleet HQ", "shakedown rejected", "shakedown failed", "returned"]);
});
