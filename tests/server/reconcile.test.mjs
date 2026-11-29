// A conflict is work, and work is a task. A transfer or supply run that meets a merge conflict turns back; the server
// writes a reconciliation task on the planet; its delivery starts from a commit holding both sides and may touch only the
// conflicting files. And a planet that depends on other streams gets no first delivery until its supplies have arrived.
// Every galaxy here runs on the fake provider only (tests/fixtures/waterfall.mjs pins the roles).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { worldWithStreams, addMoon, landMoon } from "../fixtures/waterfall.mjs";
import { rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { parseSpec } from "../../dist/validate/spec.js";
import { Refusal } from "../../dist/server/errors.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { sendCustoms } from "../../dist/server/commands/customs.js";
import { dockCargo } from "../../dist/server/commands/dock.js";
import { planetActions, planetState } from "../../dist/server/commands/planets.js";
import { sendSupplies, sendTransfer } from "../../dist/server/commands/transfer.js";
import { conflictsInARow, ensureReconciliation, RECONCILE_CAP } from "../../dist/server/commands/reconcile.js";

const SHARED = "src/shared/x.js";
const log = (g) => g.db.raw.prepare("SELECT * FROM events ORDER BY id").all().map(rowToEvent);
const kinds = (g, from = 0) => log(g).filter((e) => e.id > from && e.kind !== "voyage.event").map((e) => e.kind);
const lastId = (g) => g.db.get("events.maxId").id;
const voyage = (g, id) => g.db.get("voyages.byId", { id });
const moonOf = (g, taskId) => g.db.get("moons.byTask", { task_id: taskId });
const planet = (w, stream) => w.g.db.get("planets.byId", { id: w.planetOf(stream) });
const hqBranch = (w) => w.g.db.get("systems.byId", { id: w.systemId }).integration_branch;
const show = (w, branch, file) => w.git("show", `${branch}:${file}`);
const pending = (w) => w.g.db.all("decisions.pending");
function stable(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); }
function dieAt(w, ...eventKinds) {
  const run = w.g.db.run.bind(w.g.db); const left = new Set(eventKinds);
  w.g.db.run = (name, params) => {
    if (name === "events.insert" && left.has(params.kind)) { left.delete(params.kind); throw new Error("the process died here"); }
    return run(name, params);
  };
  return () => { w.g.db.run = run; };
}
/**
 * What the fake provider does for a task whose spec names no script, which here is only a reconciliation task:
 * it writes `content` to each path. (The world's scripts directory is a private copy, so replacing `happy` is local.)
 */
function reconcileWith(w, writes) {
  fs.writeFileSync(path.join(w.scriptsDir, "happy.json"), JSON.stringify({ name: "happy", role: "implement", steps: [...writes.map((write) => ({ write })), { done: { status: "IMPLEMENTED" } }] }));
}
const shared = (id, content, file = SHARED) => ({ id, writes: [{ path: file, content }] });
/** A and B are given the same file by hand. A's work is at Fleet HQ; B has landed and holds cargo that conflicts with it. */
async function collision(extra = []) {
  const w = await worldWithStreams([
    { id: "A", territory: ["src/shared/**"], moons: [shared("A1", "export const x = \"a\";\n")] },
    { id: "B", territory: ["src/shared/**"], moons: [shared("B1", "export const x = \"b\";\n")] },
    ...extra,
  ]);
  await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("A") });
  await landMoon(w, "B1");
  return w;
}

test("a conflict at Fleet HQ turns the transfer back and becomes a task", async () => {
  const w = await collision();
  try {
    const hqTip = w.g.git.revParse(hqBranch(w)); const from = lastId(w.g);
    const r = sendTransfer(w.g, { planetId: w.planetOf("B") });
    assert.deepEqual([r.outcome, r.taskId], ["turned_back", "B-RECONCILE-1"]);
    assert.deepEqual(kinds(w.g, from), ["voyage.launched", "voyage.turned_back", "ship.released", "tree.written", "moon.assigned"], "the idle Fleet HQ ship flew; nothing else happened");
    const v = voyage(w.g, r.voyageId);
    assert.deepEqual([v.status, v.direction], ["turned_back", "hq"]);
    assert.equal(w.g.db.get("ships.byId", { id: v.ship_id }).status, "idle", "a ship that turned back is free");
    assert.deepEqual(pending(w), [], "nobody is asked");
    assert.equal(w.g.git.revParse(hqBranch(w)), hqTip, "Fleet HQ did not move");
    assert.deepEqual(w.g.git.statusPaths(path.join(w.g.paths.worktrees, w.systemId, "hq")), [], "the merge was aborted cleanly");
    const turned = log(w.g).find((e) => e.kind === "voyage.turned_back");
    assert.deepEqual(turned.payload.files, [{ path: SHARED, kind: "both_added" }]);
    assert.deepEqual([turned.payload.to, turned.payload.hq_sha], ["hq", hqTip]);

    const moon = moonOf(w.g, "B-RECONCILE-1");
    assert.equal(moon.planet_id, w.planetOf("B"));
    assert.equal(moon.status, "emitted");
    assert.deepEqual(JSON.parse(moon.touch), [SHARED]);
    assert.deepEqual(JSON.parse(moon.reconciles), { voyage_id: r.voyageId, hq_sha: hqTip, files: [{ path: SHARED, kind: "both_added" }] });
    const specFile = path.join(w.dir, moon.spec_path);
    const text = fs.readFileSync(specFile, "utf8"); const spec = parseSpec(text);
    assert.deepEqual([spec.taskId, spec.touch, spec.dependsOn], ["B-RECONCILE-1", [SHARED], []]);
    assert.match(text, /Stream `B`: B/); assert.match(text, /Stream `A`: A/, "it names the stream whose work is at Fleet HQ");
    assert.match(text, /both sides added it/); assert.match(text, /report BLOCKED/);
    assert.equal(log(w.g).some((e) => e.kind === "decision.opened" && e.payload.kind === "main_tree_changed"), false);

    const s = planetState(w.g, w.planetOf("B"));
    assert.deepEqual(s.reconciling, { taskId: "B-RECONCILE-1", files: 1 });
    assert.equal(s.line, "reconciling with Fleet HQ (task B-RECONCILE-1, 1 file)");
    assert.deepEqual(planetActions(w.g, w.planetOf("B")), []);
    assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("B") }), (e) => e instanceof Refusal && /is reconciling with Fleet HQ \(task B-RECONCILE-1\)/.test(e.message));
    assert.deepEqual(ensureReconciliation(w.g, r.voyageId), { taskId: "B-RECONCILE-1", created: false }, "asked again, it is the same task");
    stable(w);
  } finally { w.cleanup(); }
});

test("the reconciliation delivery starts from both sides, changes only the conflicting files, and the transfer then reaches Fleet HQ", async () => {
  const w = await collision();
  try {
    sendTransfer(w.g, { planetId: w.planetOf("B") });
    reconcileWith(w, [{ path: SHARED, content: "export const x = \"a+b\";\n" }]);
    const worktree = path.join(w.g.paths.worktrees, "B-RECONCILE-1");
    // look at the starting point before the fake provider overwrites the file
    const real = w.g.adapters.fake.dispatch.bind(w.g.adapters.fake); let start = null;
    w.g.adapters.fake.dispatch = (job, ctx) => {
      if (start === null) start = { text: fs.readFileSync(path.join(worktree, SHARED), "utf8"), parents: w.g.git.run(["log", "-1", "--format=%P"], { cwd: worktree }).split(" ").length, author: w.g.git.run(["log", "-1", "--format=%an"], { cwd: worktree }) };
      return real(job, ctx);
    };
    const d = await sendDelivery(w.g, { taskId: "B-RECONCILE-1" });
    assert.match(start.text, /^<<<<<<< /m); assert.ok(start.text.includes("\"a\"") && start.text.includes("\"b\""), "both sides are in the file");
    assert.deepEqual([start.parents, start.author], [2, "nexus"], "the starting point is a merge of the planet and Fleet HQ, made by the server");
    assert.equal(d.audit.verdict, "clean");
    assert.deepEqual([d.audit.in_scope, d.audit.out_of_scope, d.audit.conflict_markers, d.audit.commits_past_base], [[SHARED], [], [], []]);
    assert.equal(d.moonStatus, "audited");
    await sendCustoms(w.g, { taskId: "B-RECONCILE-1" });
    const from = lastId(w.g);
    dockCargo(w.g, { taskId: "B-RECONCILE-1" });
    assert.ok(kinds(w.g, from).includes("planet.supplied"), "docking it records that the planet holds Fleet HQ's work");
    assert.equal(w.g.git.isAncestor(w.g.git.revParse(hqBranch(w)), planet(w, "B").branch), true);
    assert.deepEqual(planetActions(w.g, w.planetOf("B")), ["transfer"]);
    const r = sendTransfer(w.g, { planetId: w.planetOf("B") });
    assert.equal(r.outcome, "docked");
    assert.equal(show(w, hqBranch(w), SHARED), "export const x = \"a+b\";");
    assert.equal(conflictsInARow(w.g, w.planetOf("B")), 0, "a docked transfer ends the run of conflicts");
    assert.deepEqual(pending(w), []);
    assert.equal(planetState(w.g, w.planetOf("B")).line, "delivered to Fleet HQ");
    stable(w);
  } finally { w.cleanup(); }
});

test("a marker left behind fails the audit and the delivery goes adrift like any other", async () => {
  const w = await collision();
  try {
    sendTransfer(w.g, { planetId: w.planetOf("B") });
    reconcileWith(w, []);   // reports IMPLEMENTED and resolves nothing
    const d = await sendDelivery(w.g, { taskId: "B-RECONCILE-1" });
    assert.equal(d.audit.verdict, "violations");
    assert.deepEqual(d.audit.conflict_markers, [SHARED]);
    assert.equal(d.moonStatus, "adrift");
    assert.match(pending(w)[0].reasoning, /conflict markers left in: src\/shared\/x\.js/);
    stable(w);
  } finally { w.cleanup(); }
});

test("a conflict on a supply run is reconciled at the dependent planet, whose own first delivery waits", async () => {
  // C depends on A and has, by hand, already been given a file A also writes: its first moon landed before A delivered.
  const w = await worldWithStreams([
    { id: "A", territory: ["src/shared/**"], moons: [shared("A1", "export const x = \"a\";\n")] },
    { id: "C", dependsOn: ["A"], territory: ["src/shared/**", "src/C/**"], moons: [] },
  ]);
  try {
    await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("A") });
    assert.equal(sendSupplies(w.g, { planetId: w.planetOf("C") }).outcome, "docked");
    addMoon(w, "C", shared("C1", "export const x = \"c\";\n")); await landMoon(w, "C1");
    addMoon(w, "A", shared("A2", "export const x = \"a2\";\n")); await landMoon(w, "A2"); sendTransfer(w.g, { planetId: w.planetOf("A") });
    addMoon(w, "C", { id: "C2" });
    assert.equal(planetState(w.g, w.planetOf("C")).supplyDue, true, "A delivered again: C is due supplies");
    await assert.rejects(sendDelivery(w.g, { taskId: "C2" }), (e) => e instanceof Refusal && /moon C2 is waiting for supplies from Fleet HQ/.test(e.message));

    const r = sendSupplies(w.g, { planetId: w.planetOf("C") });
    assert.deepEqual([r.outcome, r.taskId], ["turned_back", "C-RECONCILE-1"]);
    assert.equal(voyage(w.g, r.voyageId).direction, "planet");
    assert.deepEqual(w.g.git.statusPaths(path.join(w.dir, planet(w, "C").worktree)), [], "the planet's worktree is clean");
    await assert.rejects(sendDelivery(w.g, { taskId: "C2" }), /waiting for supplies from Fleet HQ/);
    assert.deepEqual(planetActions(w.g, w.planetOf("C")), []);

    reconcileWith(w, [{ path: SHARED, content: "export const x = \"a2+c\";\n" }]);
    assert.equal((await sendDelivery(w.g, { taskId: "C-RECONCILE-1" })).audit.verdict, "clean", "the reconciliation task is not held: it is the supplies");
    await sendCustoms(w.g, { taskId: "C-RECONCILE-1" }); dockCargo(w.g, { taskId: "C-RECONCILE-1" });
    const s = planetState(w.g, w.planetOf("C"));
    assert.deepEqual([s.supplyDue, s.reconciling], [false, null]);
    assert.equal(log(w.g).filter((e) => e.kind === "planet.supplied" && e.planet_id === w.planetOf("C")).at(-1).payload.voyage_id, null);
    assert.equal((await sendDelivery(w.g, { taskId: "C2" })).audit.verdict, "clean", "now C's own moon can be sent");
    assert.deepEqual(pending(w), []);
    stable(w);
  } finally { w.cleanup(); }
});

test("the first delivery to a dependent planet is refused at every rung until its supplies arrive; a later visit is not held", async () => {
  for (const level of ["manual", "verdicts", "roundabout"]) {
    const w = await worldWithStreams([{ id: "A", moons: [{ id: "A1" }] }, { id: "C", dependsOn: ["A"], moons: [{ id: "C1" }] }], (c) => { c.automation.level = level; });
    try {
      const n = lastId(w.g);
      await assert.rejects(sendDelivery(w.g, { taskId: "C1" }), (e) => e instanceof Refusal && /moon C1 is waiting on stream A — a delivery can be sent once that work is at Fleet HQ/.test(e.message), level);
      await landMoon(w, "A1");
      await assert.rejects(sendDelivery(w.g, { taskId: "C1" }), /waiting on stream A/, level);
      sendTransfer(w.g, { planetId: w.planetOf("A") });
      await assert.rejects(sendDelivery(w.g, { taskId: "C1" }), /moon C1 is waiting for supplies from Fleet HQ/, level);
      assert.equal(log(w.g).filter((e) => e.id > n && e.task_id === "C1").length, 0, "a refused delivery leaves no trace on the moon");
      sendSupplies(w.g, { planetId: w.planetOf("C") });
      const d = await sendDelivery(w.g, { taskId: "C1" });
      assert.equal(d.audit.verdict, "clean", level);
      // A delivers again: C is due supplies, but C1 has been visited and is not held for them
      addMoon(w, "A", { id: `A2${level}` }); await landMoon(w, `A2${level}`); sendTransfer(w.g, { planetId: w.planetOf("A") });
      assert.equal(planetState(w.g, w.planetOf("C")).supplyDue, true);
      await sendCustoms(w.g, { taskId: "C1" }); dockCargo(w.g, { taskId: "C1" });
      assert.equal(moonOf(w.g, "C1").status, "merged", level);
      stable(w);
    } finally { w.cleanup(); }
  }
});

test("a third conflict in a row sets the ship adrift and writes no third task", async () => {
  const w = await collision();
  try {
    assert.equal(RECONCILE_CAP, 2);
    // Twice the conflict is reconciled and lands, and twice Fleet HQ has moved on to something that conflicts again
    // before the transfer can fly: A keeps changing the same file.
    for (const round of [1, 2]) {
      const r = sendTransfer(w.g, { planetId: w.planetOf("B") });
      assert.deepEqual([r.outcome, r.taskId], ["turned_back", `B-RECONCILE-${round}`]);
      assert.equal(conflictsInARow(w.g, w.planetOf("B")), round);
      reconcileWith(w, [{ path: SHARED, content: `export const x = "b-round-${round}";\n` }]);
      await landMoon(w, `B-RECONCILE-${round}`);
      addMoon(w, "A", shared(`A${round + 1}`, `export const x = "a${round + 1}";\n`)); await landMoon(w, `A${round + 1}`);
      assert.equal(sendTransfer(w.g, { planetId: w.planetOf("A") }).outcome, "docked");
    }
    assert.deepEqual(pending(w), [], "two reconciliations asked nobody");
    const from = lastId(w.g);
    const third = sendTransfer(w.g, { planetId: w.planetOf("B") });
    assert.deepEqual([third.outcome, third.reason], ["adrift", "reconcile_cap"]);
    assert.deepEqual(kinds(w.g, from).slice(-3), ["voyage.adrift", "ship.adrift", "decision.opened"]);
    assert.equal(moonOf(w.g, "B-RECONCILE-3"), undefined, "no third task");
    const decision = pending(w).at(-1);
    assert.deepEqual([decision.target_kind, decision.target_id], ["planet", w.planetOf("B")]);
    assert.match(decision.reasoning, /2 reconciliations in a row did not clear the conflict in src\/shared\/x\.js/);
    assert.equal(planetState(w.g, w.planetOf("B")).line, "transfer adrift: reconcile_cap");
    assert.deepEqual(planetActions(w.g, w.planetOf("B")), ["transfer"], "the owner's send is the reply");
    assert.equal(conflictsInARow(w.g, w.planetOf("B")), 2, "an adrift voyage is not a reconciliation");
    // the owner sends again: the conflict is still there, the count is still at the cap, the new ship goes adrift too
    const again = sendTransfer(w.g, { planetId: w.planetOf("B") });
    assert.deepEqual([again.outcome, again.reason], ["adrift", "reconcile_cap"]);
    assert.equal(voyage(w.g, third.voyageId).status, "superseded");
    assert.equal(pending(w).length, 1, "the first decision was resolved by the re-send; one is open for the new voyage");
    stable(w);
  } finally { w.cleanup(); }
});

test("a process that dies between the turn-back and the task leaves a task the next send writes once", async () => {
  for (const kind of ["tree.written", "moon.assigned"]) {
    const w = await collision();
    try {
      const undo = dieAt(w, kind);
      assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("B") }), /the process died here/, kind);
      undo();
      const turned = w.g.db.all("voyages.carryByPlanet", { planet_id: w.planetOf("B") }).at(-1);
      assert.equal(turned.status, "turned_back"); assert.equal(moonOf(w.g, "B-RECONCILE-1"), undefined);
      assert.deepEqual(planetActions(w.g, w.planetOf("B")), ["transfer"], "the transfer is still on offer, so the scheduler or the owner comes back");
      const from = lastId(w.g);
      assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("B") }), (e) => e instanceof Refusal && /is reconciling with Fleet HQ \(task B-RECONCILE-1\)/.test(e.message), kind);
      assert.equal(JSON.parse(moonOf(w.g, "B-RECONCILE-1").reconciles).voyage_id, turned.id);
      assert.equal(kinds(w.g, from).filter((k) => k === "moon.assigned").length, 1);
      assert.equal(kinds(w.g, from).includes("voyage.launched"), false, "no second ship flew into the same conflict");
      assert.throws(() => sendTransfer(w.g, { planetId: w.planetOf("B") }), Refusal);
      assert.equal(fs.readdirSync(path.join(w.dir, ".nexus", "specs")).filter((f) => f.startsWith("B-RECONCILE-")).length, 1, "one spec file");
      assert.equal(moonOf(w.g, "B-RECONCILE-2"), undefined);
      stable(w);
    } finally { w.cleanup(); }
  }
});

test("a delete against a change, and a name with a space, still become a task that says what kind of conflict each is", async () => {
  const SPACED = "src/shared/two words.js";
  const w = await worldWithStreams([
    { id: "A", territory: ["src/**"], moons: [{ id: "A1", writes: [{ path: "src/lib/thing.js", content: "export const thing = 9;\n" }, { path: SPACED, content: "a\n" }] }] },
    { id: "B", territory: ["src/**"], moons: [{ id: "B1", writes: [{ path: SPACED, content: "b\n" }] }] },
  ]);
  try {
    await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("A") });
    await landMoon(w, "B1");
    // B also deleted a file A changed: commit that on B's planet as a docked delivery would have
    const b = planet(w, "B"); const dir = path.join(w.dir, b.worktree);
    fs.rmSync(path.join(dir, "src", "lib", "thing.js")); w.g.git.commitAll(dir, "B deletes thing.js", { name: "x", email: "x@x" });
    const r = sendTransfer(w.g, { planetId: w.planetOf("B") });
    assert.equal(r.outcome, "turned_back");
    const moon = moonOf(w.g, r.taskId);
    assert.deepEqual(JSON.parse(moon.touch), ["src/lib/thing.js", SPACED]);
    assert.deepEqual(JSON.parse(moon.reconciles).files, [{ path: "src/lib/thing.js", kind: "deleted_by_us" }, { path: SPACED, kind: "both_added" }], "kinds are recorded as the planet sees them");
    const text = fs.readFileSync(path.join(w.dir, moon.spec_path), "utf8");
    assert.match(text, /\| `src\/lib\/thing\.js` \| modify \| deleted on the planet, changed at Fleet HQ: decide whether it stays \|/);
    assert.match(text, /\| `src\/shared\/two words\.js` \| modify \| both sides added it \|/);
    stable(w);
  } finally { w.cleanup(); }
});

test("a conflict in restricted space parks the reconciliation moon before any delivery", async () => {
  const w = await collision();
  try {
    // the conflicting file falls under an attention category from now on
    w.g.config.routing.attention = { payments: ["src/shared/**"] };
    const r = sendTransfer(w.g, { planetId: w.planetOf("B") });
    assert.equal(r.outcome, "turned_back");
    const moon = moonOf(w.g, r.taskId);
    assert.equal(moon.status, "adrift");
    const decision = pending(w).at(-1);
    assert.deepEqual([decision.kind, decision.target_id], ["restricted", r.taskId]);
    await assert.rejects(sendDelivery(w.g, { taskId: r.taskId }), Refusal);
    assert.equal(log(w.g).some((e) => e.kind === "voyage.launched" && e.task_id === r.taskId), false, "no delivery flew");
    stable(w);
  } finally { w.cleanup(); }
});
