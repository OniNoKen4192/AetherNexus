// Landing a system by merge: the galaxy's branch moves forward to Fleet HQ's head after a shakedown that passed, the
// owner's decision is on record first, and a landed system refuses further work.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { deliveredWorld, finding, scriptShakedown, shakedownReply, RED_SUITE } from "../fixtures/shakedown.mjs";
import { writeSpec } from "../helpers.mjs";
import { addMoon } from "../fixtures/waterfall.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { amendPlanet, assignMoon, assignPlanet } from "../../dist/server/commands/assign.js";
import { sendCustoms } from "../../dist/server/commands/customs.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { dockCargo } from "../../dist/server/commands/dock.js";
import { landSystem } from "../../dist/server/commands/landing.js";
import { approveMap, drawMap } from "../../dist/server/commands/map.js";
import { runShakedown } from "../../dist/server/commands/shakedown.js";
import { landingView, shakedownView } from "../../dist/server/commands/shakedown-state.js";
import { sendSurvey } from "../../dist/server/commands/survey.js";
import { createSystem, showSystem } from "../../dist/server/commands/system.js";
import { runVoyage } from "../../dist/server/dispatch.js";
import { hqWorktree, sendSupplies, sendTransfer } from "../../dist/server/commands/transfer.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";

const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const ofKind = (w, kind) => since(w, 0).filter((e) => e.kind === kind);
const refused = (re) => (e) => e instanceof Refusal && re.test(e.message);
const shake = (w) => runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20 });
const land = (w, extra = {}) => landSystem(w.g, { systemId: w.systemId, ...extra });
const hqHead = (w) => w.g.git.revParse(`system/${w.systemId}/integration`);
const system = (w) => w.g.db.get("systems.byId", { id: w.systemId });
const inMain = (w, rel) => path.join(w.dir, rel);
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
/** A delivered world whose shakedown has passed. */
async function passedWorld(streams) {
  const w = await deliveredWorld(streams);
  assert.equal((await shake(w)).outcome, "passed");
  return w;
}
const blocking = shakedownReply({ status: "PROBLEMS", overview: "One seam is open.", findings: [
  finding(1, { title: "the seam", where: ["src/a/a.01.js"], what: "a and b disagree", ways: ["change a"], recommended: "change a" }),
  finding(2, { severity: "note", title: "a name", ways: [] }),
] });

test("passed and fresh, the galaxy checked out in the main tree: the branch and the folder move to Fleet HQ's head", async () => {
  const w = await passedWorld();
  const hq = hqHead(w); const before = w.git("rev-parse", "main"); const start = maxId(w);
  assert.ok(!fs.existsSync(inMain(w, "src/a/a.01.js")));
  assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown", "land"]);
  const r = await land(w);
  assert.deepEqual(r, { outcome: "landed", systemId: w.systemId, via: "merge", branch: "main", sha: hq, overruled: 0, removed: [] });
  assert.equal(w.git("rev-parse", "main"), hq); assert.equal(w.git("rev-parse", "HEAD"), hq);
  assert.equal(fs.readFileSync(inMain(w, "src/a/a.01.js"), "utf8"), "export const v = \"a.01\";\n"); assert.ok(fs.existsSync(inMain(w, "src/b/b.01.js")));
  assert.equal(w.git("status", "--porcelain"), "", "the owner's folder is clean");
  assert.deepEqual(since(w, start).map((e) => e.kind), ["system.landed", "decision.resolved"]);
  const [landed] = ofKind(w, "system.landed");
  assert.deepEqual(landed.payload, { via: "merge", branch: "main", hq_sha: hq, head_before: before, head_after: hq, overruled: [], removed: [] });
  assert.deepEqual([system(w).status, system(w).landed_ts], ["landed", landed.ts]);
  const view = landingView(w.g, w.systemId);
  assert.deepEqual([view.status, view.via, view.landed_ts], ["landed", "merge", landed.ts]);
  const shown = showSystem(w.g, w.systemId);
  assert.deepEqual([shown.hq_line, shown.system_actions], [`landed ${landed.ts.slice(0, 10)}`, []]);
  await assert.rejects(land(w), refused(new RegExp(`^system ${w.systemId} has landed$`)));
  assert.equal(ofKind(w, "system.landed").length, 1);
  finish(w);
});

test("the galaxy not checked out: the ref moves and the folder is untouched", async () => {
  const w = await passedWorld();
  w.git("checkout", "-q", "-b", "elsewhere");
  const hq = hqHead(w); const head = w.git("rev-parse", "HEAD");
  const r = await land(w);
  assert.deepEqual([r.outcome, r.sha, r.removed], ["landed", hq, []]);
  assert.equal(w.git("rev-parse", "main"), hq);
  assert.equal(w.git("rev-parse", "HEAD"), head); assert.ok(!fs.existsSync(inMain(w, "src/a/a.01.js")));
  assert.equal(w.git("status", "--porcelain"), "");
  finish(w);
});

test("the pipeline's own untracked copies are removed and come back tracked; a copy that differs refuses the landing", async () => {
  const w = await passedWorld();
  // what a survey leaves in the owner's folder: the same file the landing brings, untracked
  w.write("src/a/a.01.js", "export const v = \"a.01\";\n"); w.write("src/b/b.01.js", "export const v = \"edited by hand\";\n");
  const before = w.git("rev-parse", "main"); const start = maxId(w);
  await assert.rejects(land(w), refused(/cannot be landed: .*files of its own where the landing brings others: src\/b\/b\.01\.js/));
  assert.equal(maxId(w), start, "no event"); assert.equal(w.git("rev-parse", "main"), before);
  assert.ok(fs.existsSync(inMain(w, "src/a/a.01.js")), "nothing was removed");
  assert.equal(system(w).status, "open");

  fs.rmSync(inMain(w, "src/b/b.01.js"));
  const hq = hqHead(w);
  const r = await land(w);
  assert.deepEqual([r.outcome, r.removed], ["landed", ["src/a/a.01.js"]]);
  assert.deepEqual(since(w, start).map((e) => [e.kind, e.payload.paths ?? e.payload.removed]), [["tree.written", ["src/a/a.01.js"]], ["system.landed", ["src/a/a.01.js"]], ["decision.resolved", undefined]]);
  assert.equal(fs.readFileSync(inMain(w, "src/a/a.01.js"), "utf8"), "export const v = \"a.01\";\n");
  assert.equal(w.git("ls-files", "src/a/a.01.js"), "src/a/a.01.js", "it is tracked now");
  assert.equal(w.git("status", "--porcelain"), ""); assert.equal(w.git("rev-parse", "main"), hq);
  finish(w);
});

test("the owner's uncommitted change to a file the landing changes: refused before anything is written", async () => {
  const w = await passedWorld([{ id: "a", moons: [{ id: "a.01", writes: [{ path: "src/lib/thing.js", content: "export const thing = 2;\n" }] }] }]);
  w.write("src/lib/thing.js", "export const thing = \"the owner's\";\n");
  const before = w.git("rev-parse", "main"); const start = maxId(w);
  await assert.rejects(land(w), refused(/cannot be landed: your uncommitted changes to src\/lib\/thing\.js would be overwritten by the landing: commit or stash them first/));
  assert.equal(maxId(w), start); assert.equal(w.git("rev-parse", "main"), before); assert.equal(system(w).status, "open");
  assert.equal(fs.readFileSync(inMain(w, "src/lib/thing.js"), "utf8"), "export const thing = \"the owner's\";\n");
  // an uncommitted change to a file the landing does not touch is no reason to refuse
  w.git("checkout", "-q", "HEAD", "--", "src/lib/thing.js"); w.write("README.md", "# mine\n");
  assert.equal((await land(w)).outcome, "landed");
  assert.equal(fs.readFileSync(inMain(w, "README.md"), "utf8"), "# mine\n");
  assert.equal(fs.readFileSync(inMain(w, "src/lib/thing.js"), "utf8"), "export const thing = 2;\n");
  finish(w);
});

test("problems land only with an overrule and a note; the event holds the blocking findings and the note", async () => {
  const w = await deliveredWorld(); scriptShakedown(w, w.systemId, blocking);
  assert.equal((await shake(w)).outcome, "problems");
  assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown", "land_anyway"]);
  const start = maxId(w);
  await assert.rejects(land(w), refused(/found 1 blocking problem: fix them and run the shakedown again, or land anyway with an overrule and a note/));
  await assert.rejects(land(w, { overrule: true }), refused(/an overrule needs a note/));
  await assert.rejects(land(w, { overrule: true, note: "   " }), refused(/an overrule needs a note/));
  await assert.rejects(land(w, { note: "it is fine" }), refused(/found 1 blocking problem/));
  assert.equal(maxId(w), start);
  const r = await land(w, { overrule: true, note: " b is rewritten next week " });
  assert.deepEqual([r.outcome, r.overruled], ["landed", 1]);
  const [landed] = ofKind(w, "system.landed");
  assert.deepEqual([landed.payload.overruled.map((f) => [f.n, f.severity, f.title]), landed.payload.note], [[[1, "blocking", "the seam"]], "b is rewritten next week"]);
  const view = landingView(w.g, w.systemId);
  assert.deepEqual([view.overruled.length, view.note], [1, "b is rewritten next week"]);
  finish(w);
});

test("a failed suite is never landed, with or without an overrule", async () => {
  const w = await deliveredWorld(); w.g.config.shakedown = { suite_command: RED_SUITE };
  assert.equal((await shake(w)).outcome, "suite_failed");
  const start = maxId(w);
  await assert.rejects(land(w), refused(/the suite must be green before a landing, and an overrule does not change that/));
  await assert.rejects(land(w, { overrule: true, note: "ship it" }), refused(/the suite must be green before a landing/));
  assert.equal(maxId(w), start); assert.equal(system(w).status, "open");
  finish(w);
});

test("no shakedown, and a stale one after Fleet HQ or the galaxy moved: refused, saying what to run", async () => {
  const w = await deliveredWorld();
  await assert.rejects(land(w), refused(/has no recorded shakedown: run the shakedown first/));
  assert.equal((await shake(w)).outcome, "passed");
  const hq = hqWorktree(w.g, w.systemId);
  fs.writeFileSync(path.join(hq, "late.txt"), "late\n"); w.git("-C", hq, "add", "-A"); w.git("-C", hq, "commit", "-qm", "a late commit at Fleet HQ");
  const start = maxId(w);
  await assert.rejects(land(w), refused(/is stale \(Fleet HQ or the galaxy has moved since\): run the shakedown again/));
  assert.equal((await shake(w)).outcome, "passed");
  w.write("docs/one.md", "one\n"); w.git("add", "-A"); w.git("commit", "-qm", "galaxy: one");
  await assert.rejects(land(w), refused(/is stale/));
  assert.equal(ofKind(w, "system.landed").length, 0); assert.ok(maxId(w) > start);
  assert.equal((await shake(w)).outcome, "passed");
  assert.equal((await land(w)).outcome, "landed");
  finish(w);
});

test("a ground stop and a pending question each refuse a landing", async () => {
  const w = await passedWorld();
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const start = maxId(w);
  await assert.rejects(land(w), (e) => e instanceof Refusal && /ground stop/.test(e.message) && e.details?.stop !== undefined);
  resumeTraffic(w.g, { target: "system", id: w.systemId });
  append(w.g.db, { kind: "decision.opened", system_id: w.systemId, payload: { kind: "main_tree_changed", target_kind: "system", target_id: w.systemId, reasoning: "{}" } });
  await assert.rejects(land(w), refused(/a main-tree question is open on system .*: answer it first/));
  assert.equal(ofKind(w, "system.landed").length, 0); assert.ok(maxId(w) > start);
  finish(w);
});

test("a crash between the record and the move: the next landing moves the branch and writes no second event", async () => {
  const w = await passedWorld();
  w.write("src/a/a.01.js", "export const v = \"a.01\";\n");
  const hq = hqHead(w); const before = w.git("rev-parse", "main");
  const real = w.g.git.landFastForward.bind(w.g.git);
  w.g.git.landFastForward = () => { throw new Error("the machine went down"); };
  await assert.rejects(land(w), refused(/is on record, but the galaxy's branch could not be moved .*: the machine went down/));
  w.g.git.landFastForward = real;
  assert.deepEqual([system(w).status, w.git("rev-parse", "main")], ["landed", before]);
  assert.equal(ofKind(w, "system.landed").length, 1);
  // the owner's folder changed since the record: the move is refused before anything is removed
  w.write("src/a/a.01.js", "export const v = \"a.01\";\n"); w.write("src/b/b.01.js", "export const v = \"the owner's\";\n");
  await assert.rejects(land(w), refused(/is on record, but .*files of its own where the landing brings others: src\/b\/b\.01\.js/));
  assert.ok(fs.existsSync(inMain(w, "src/a/a.01.js")), "the identical copy was not removed for a move that cannot follow");
  assert.equal(w.git("rev-parse", "main"), before);
  fs.rmSync(inMain(w, "src/b/b.01.js"));
  // the copy that was removed for the move is brought back by the move
  const mark = maxId(w);
  const r = await land(w);
  assert.deepEqual(r, { outcome: "landed", systemId: w.systemId, via: "merge", branch: "main", sha: hq, overruled: 0, removed: ["src/a/a.01.js"] });
  assert.equal(maxId(w), mark, "no new event"); assert.equal(w.git("rev-parse", "main"), hq);
  assert.equal(fs.readFileSync(inMain(w, "src/a/a.01.js"), "utf8"), "export const v = \"a.01\";\n"); assert.equal(w.git("status", "--porcelain"), "");
  await assert.rejects(land(w), refused(/has landed$/));
  finish(w);
});

test("a recorded landing whose branch moved on without it says so", async () => {
  const w = await passedWorld();
  const real = w.g.git.landFastForward.bind(w.g.git);
  w.g.git.landFastForward = () => { throw new Error("the machine went down"); };
  await assert.rejects(land(w), refused(/is on record/));
  w.g.git.landFastForward = real;
  w.write("docs/one.md", "one\n"); w.git("add", "-A"); w.git("commit", "-qm", "galaxy: one");
  await assert.rejects(land(w), refused(new RegExp(`^system ${w.systemId} is recorded as landed, but main has moved on without it: merge system/${w.systemId}/integration into main yourself$`)));
  w.git("merge", "-q", "--no-ff", "-m", "by hand", `system/${w.systemId}/integration`);
  await assert.rejects(land(w), refused(/has landed$/));
  finish(w);
});

test("a file of the owner's where the landing needs a folder refuses before anything is on record", async () => {
  const w = await passedWorld([{ id: "a", moons: [{ id: "a.01", writes: [{ path: "newdir/a.js", content: "export const a = 1;\n" }] }] }]);
  w.write("newdir", "mine\n");
  const start = maxId(w);
  await assert.rejects(land(w), refused(/cannot be landed: .*files of its own where the landing brings others: newdir/));
  assert.equal(maxId(w), start); assert.equal(system(w).status, "open");
  fs.rmSync(inMain(w, "newdir"));
  assert.equal((await land(w)).outcome, "landed");
  finish(w);
});

test("a task that is neither docked nor cancelled refuses the shakedown and the landing", async () => {
  const w = await passedWorld();
  addMoon(w, "a", { id: "a.02" });
  await assert.rejects(shake(w), refused(/^task a\.02 is not docked or cancelled: every task is settled before the shakedown$/));
  await assert.rejects(land(w), refused(/task a\.02 is not docked or cancelled/));
  assert.equal(ofKind(w, "system.landed").length, 0);
  finish(w);
});

test("a landed system refuses work; lifting a stop is not refused", async () => {
  const w = await passedWorld();
  await land(w);
  const specPath = writeSpec(w.dir, "a.02");
  const planetId = w.planetOf("a"); const start = maxId(w);
  const landed = refused(new RegExp(`^system ${w.systemId} has landed$`));
  const calls = {
    sendDelivery: () => sendDelivery(w.g, { taskId: "a.01" }),
    sendCustoms: () => sendCustoms(w.g, { taskId: "a.01" }),
    dockCargo: async () => dockCargo(w.g, { taskId: "a.01" }),
    sendTransfer: async () => sendTransfer(w.g, { planetId }),
    sendSupplies: async () => sendSupplies(w.g, { planetId }),
    sendSurvey: () => sendSurvey(w.g, { planetId }),
    drawMap: () => drawMap(w.g, { systemId: w.systemId }),
    approveMap: async () => approveMap(w.g, { systemId: w.systemId }),
    assignPlanet: async () => assignPlanet(w.g, { systemId: w.systemId, streamId: "z", mission: "z", territory: [], dependsOn: [], byHand: true }),
    assignMoon: async () => assignMoon(w.g, { planetId, specPath }),
    amendPlanet: async () => amendPlanet(w.g, { planetId, mission: "another" }),
    runShakedown: () => shake(w),
    landSystem: () => land(w),
  };
  for (const [name, call] of Object.entries(calls)) await assert.rejects(call(), landed, `${name} is refused`);
  assert.equal(maxId(w), start, "no refusal wrote anything");
  // not refused: lifting a stop
  stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.doesNotThrow(() => resumeTraffic(w.g, { target: "system", id: w.systemId }));
  assert.deepEqual([shakedownView(w.g, w.systemId).refusal, showSystem(w.g, w.systemId).system_actions], [`system ${w.systemId} has landed`, []]);
  finish(w);
});

test("a drawing flying in another system while this one lands is not asked about the landing's move of HEAD", async () => {
  const w = await passedWorld();
  const other = createSystem(w.g, { slug: "other", title: "Other", brief: "fixture", seed: 2 }).systemId;
  const hq = hqHead(w); let landed = null;
  w.g.adapters.fake = { id: "fake", roles: ["implement", "review", "plan", "map", "shakedown"], classify: () => "unknown", dispatch: async function* () {
    landed = await land(w);
    yield { kind: "done", ts: new Date().toISOString(), data: { report: { status: "DRAWN", raw: "MAP: DRAWN\n" } } };
  } };
  const out = await runVoyage(w.g, { role: "map", systemId: other, provider: "fake", worktree: w.dir, touch: [], recallPollMs: 20, job: { role: "map", specPath: "", specText: "", prompt: "", round: 1 } });
  assert.equal(landed?.outcome, "landed"); assert.equal(w.git("rev-parse", "HEAD"), hq, "HEAD moved during the flight");
  assert.ok(out.done, "the drawing came back");
  assert.deepEqual(w.g.db.all("decisions.pending").map((d) => d.kind), [], "no main-tree question");
  finish(w);
});
