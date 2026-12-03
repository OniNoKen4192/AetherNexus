// A survey that came back and was not fully recorded (the process died between the steps of the record) is finished by
// the next survey.send from the stored reply: no ship flies, no provider is asked, nothing is written twice.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { chart, scriptSurvey, surveyReply, surveySpec } from "../fixtures/survey.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { sendSurvey } from "../../dist/server/commands/survey.js";
import { planetActions, planetState } from "../../dist/server/commands/planets.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { appendAmendment } from "../../dist/validate/spec.js";

const world = () => worldWithStreams([{ id: "a", survey: true, moons: [] }]);
const two = [{ id: "a.01" }, { id: "a.02", deps: ["a.01"] }];
const log = (w) => w.g.db.all("events.all").map(rowToEvent);
const count = (w, kind) => log(w).filter((e) => e.kind === kind).length;
const abs = (w, rel) => path.join(w.dir, rel);
const specRel = (id) => `.nexus/specs/${id}.md`;
const overviewRel = (w) => `.nexus/plans/${w.systemId}-a.md`;
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
/** The nth write of an event of this kind throws, as if the process died there. Returns the function that puts the real write back. */
function dieAt(w, kind, nth = 1) {
  const run = w.g.db.run.bind(w.g.db); let seen = 0;
  w.g.db.run = (name, params) => {
    if (name === "events.insert" && params.kind === kind && ++seen === nth) throw new Error("the process died here");
    return run(name, params);
  };
  return () => { w.g.db.run = run; };
}
/** The nth write of a file under the repo throws, as if the process died there. */
function dieAtWrite(nth) {
  const real = fs.writeFileSync; let seen = 0;
  fs.writeFileSync = (file, ...rest) => {
    if (String(file).endsWith(".md") && ++seen === nth) throw new Error("the process died here");
    return real(file, ...rest);
  };
  return () => { fs.writeFileSync = real; };
}
/** Every pool dry: a finish that asked the limiter would be refused. */
const dryPools = (w) => append(w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: new Date(w.g.now() + 3_600_000).toISOString(), voyage_id: "x" } });

const cuts = [
  ["before the tree.written", (w) => dieAt(w, "tree.written"), { files: 0, moons: 0 }],
  ["after the tree.written, with no file", () => dieAtWrite(1), { files: 0, moons: 0 }],
  ["after the first file", () => dieAtWrite(2), { files: 1, moons: 0 }],
  ["after every file", (w) => dieAt(w, "moon.assigned", 1), { files: 3, moons: 0 }],
  ["after the first moon.assigned", (w) => dieAt(w, "moon.assigned", 2), { files: 3, moons: 1 }],
  ["before planet.surveyed", (w) => dieAt(w, "planet.surveyed"), { files: 3, moons: 2 }],
];

for (const [where, cut, left] of cuts) {
  test(`a record cut short ${where} is finished by the next send without a second flight`, async () => {
    const w = await world(); chart(w, "a", two);
    const restore = cut(w);
    await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), /the process died here/);
    restore();
    const files = [overviewRel(w), specRel("a.01"), specRel("a.02")].filter((rel) => fs.existsSync(abs(w, rel))).length;
    assert.equal(files, left.files, "files written before the cut");
    assert.equal(count(w, "moon.assigned"), left.moons, "moons assigned before the cut");
    assert.equal(count(w, "planet.surveyed"), 0);
    const state = planetState(w.g, w.planetOf("a"));
    assert.equal(state.survey.unrecorded, true);
    assert.ok(planetActions(w.g, w.planetOf("a")).includes("survey"), "sending again is on offer");

    dryPools(w);   // a second flight would be held here
    const ships = w.g.db.all("ships.all").length;
    const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
    assert.deepEqual([r.outcome, r.tasks, r.flew], ["charted", ["a.01", "a.02"], false]);
    assert.equal(w.g.db.all("voyages.planByPlanet", { planet_id: w.planetOf("a") }).length, 1, "one flight in all");
    assert.equal(w.g.db.all("ships.all").length, ships, "no ship was commissioned");
    assert.equal(log(w).filter((e) => e.kind.startsWith("limiter.")).length, 0);
    assert.deepEqual(log(w).filter((e) => e.kind === "moon.assigned").map((e) => e.payload.task_id), ["a.01", "a.02"], "each moon assigned once, in order");
    assert.equal(count(w, "planet.surveyed"), 1);
    for (const rel of [overviewRel(w), specRel("a.01"), specRel("a.02")]) assert.ok(fs.existsSync(abs(w, rel)), rel);
    assert.equal(planetState(w.g, w.planetOf("a")).survey.status, "charted");
    // once more: nothing left to finish, and the planet is surveyed
    await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a"), override: true }), (e) => e instanceof Refusal && /has been surveyed/.test(e.message));
    finish(w);
  });
}

test("the finish is allowed under a ground stop: it is finishing what had begun", async () => {
  const w = await world(); chart(w, "a", two);
  const restore = dieAt(w, "planet.surveyed");
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), /the process died here/); restore();
  stopTraffic(w.g, { target: "planet", id: w.planetOf("a") });
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([r.outcome, r.flew], ["charted", false]);
  finish(w);
});

test("an owner's amendment to a written spec is not a difference", async () => {
  const w = await world(); chart(w, "a", two);
  const restore = dieAt(w, "moon.assigned", 1);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), /the process died here/); restore();
  const file = abs(w, specRel("a.01"));
  const amended = appendAmendment(fs.readFileSync(file, "utf8"), { round: 1, date: "2026-12-01", author: "human", note: "use tabs" });
  fs.writeFileSync(file, amended.replaceAll("\n", "\r\n"));   // and the owner's editor saved it with CRLF
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "charted");
  assert.equal(fs.readFileSync(file, "utf8"), amended.replaceAll("\n", "\r\n"), "the owner's file is left as it is");
  finish(w);
});

test("an edited spec body refuses the finish and overwrites nothing; restoring it lets the record finish", async () => {
  const w = await world(); chart(w, "a", two);
  const restore = dieAt(w, "moon.assigned", 1);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), /the process died here/); restore();
  const file = abs(w, specRel("a.02")); const original = fs.readFileSync(file, "utf8");
  const edited = original.replace("Build a.02.", "Build a.02 and also something else.");
  fs.writeFileSync(file, edited);
  for (let i = 0; i < 2; i++) {
    const before = log(w).length;
    await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), (e) => e instanceof Refusal && e.message === "'.nexus/specs/a.02.md' was changed since the survey came back — nothing was overwritten");
    assert.equal(log(w).length, before, "nothing was appended");
    assert.equal(fs.readFileSync(file, "utf8"), edited);
  }
  assert.equal(count(w, "moon.assigned"), 0, "no moon was assigned for a survey that cannot be finished");
  fs.writeFileSync(file, original);
  assert.equal((await sendSurvey(w.g, { planetId: w.planetOf("a") })).outcome, "charted");
  finish(w);
});

test("an edited overview refuses the finish too", async () => {
  const w = await world(); chart(w, "a", two);
  const restore = dieAt(w, "planet.surveyed");
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), /the process died here/); restore();
  fs.appendFileSync(abs(w, overviewRel(w)), "\nMy own notes.\n");
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), (e) => e instanceof Refusal && e.message.includes(`'${overviewRel(w)}' was changed since the survey came back`));
  finish(w);
});

test("a missing plans folder and a missing tasks folder are created", async () => {
  const w = await world(); chart(w, "a", two);
  fs.rmSync(abs(w, ".nexus/plans"), { recursive: true, force: true });
  assert.ok(!fs.existsSync(abs(w, ".nexus/plans")));
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "charted"); assert.ok(fs.existsSync(abs(w, overviewRel(w))));
  finish(w);
});

test("a deleted planet worktree is recreated before the flight", async () => {
  const w = await world(); chart(w, "a", two);
  const planet = w.g.db.get("planets.byId", { id: w.planetOf("a") });
  const dir = path.resolve(w.dir, planet.worktree);
  w.git("worktree", "remove", "--force", dir);
  assert.ok(!fs.existsSync(dir));
  const real = w.g.adapters.fake; let cwdExisted = false;
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { cwdExisted = fs.existsSync(path.join(ctx.cwd, "README.md")); return real.dispatch(job, ctx); } };
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "charted"); assert.equal(cwdExisted, true);
  finish(w);
});

test("a rejection cut short before its event is written once by the next send", async () => {
  const w = await world();
  scriptSurvey(w, "a", surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01", { touch: ["docs/outside.md"] }) }] }));
  const restore = dieAt(w, "survey.rejected");
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), /the process died here/); restore();
  assert.equal(planetState(w.g, w.planetOf("a")).survey.unrecorded, true);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([r.outcome, r.kind, r.findings], ["rejected", "check", ["a.01: 'docs/outside.md' is outside the territory of stream a"]]);
  assert.equal(count(w, "survey.rejected"), 1);
  assert.equal(w.g.db.all("voyages.planByPlanet", { planet_id: w.planetOf("a") }).length, 1, "the rejection was recorded from the stored reply");
  // and now the planet reads rejected, so the next send flies again
  chart(w, "a", two);
  assert.equal((await sendSurvey(w.g, { planetId: w.planetOf("a") })).outcome, "charted");
  assert.equal(w.g.db.all("voyages.planByPlanet", { planet_id: w.planetOf("a") }).length, 2);
  finish(w);
});

// ---- found by the whole-branch review ----

test("a record that had begun is never turned into a rejection by a later amendment: the finish is refused until it fits again", async () => {
  const { amendPlanet } = await import("../../dist/server/commands/assign.js");
  const w = await world(); chart(w, "a", two);
  const restore = dieAt(w, "moon.assigned", 2);   // both specs and the overview are written, a.01 is assigned
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), /the process died here/); restore();
  amendPlanet(w.g, { planetId: w.planetOf("a"), territory: ["src/a/a.01.js"] });   // a.02 no longer fits

  const before = w.g.db.get("events.maxId").id;
  const refusal = (e) => e instanceof Refusal && /was begun and no longer passes the plan check/.test(e.message) && /a\.02/.test(e.message);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), refusal);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), refusal, "the same answer the second time");
  assert.equal(w.g.db.get("events.maxId").id, before, "nothing was written");
  assert.equal(count(w, "survey.rejected"), 0);
  assert.equal(planetState(w.g, w.planetOf("a")).survey.unrecorded, true);
  assert.ok(planetActions(w.g, w.planetOf("a")).includes("survey"), "the finish stays on offer");

  amendPlanet(w.g, { planetId: w.planetOf("a"), territory: ["src/a/**"] });   // put back: the record can finish
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([r.outcome, r.flew, r.tasks], ["charted", false, ["a.01", "a.02"]]);
  assert.equal(count(w, "planet.surveyed"), 1);
  finish(w);
});

test("a reply that fails the check with nothing written is still a plain rejection", async () => {
  const w = await world();
  scriptSurvey(w, "a", surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01", { touch: ["docs/outside.md"] }) }] }));
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([r.outcome, r.kind], ["rejected", "check"]);
  assert.equal(count(w, "survey.rejected"), 1);
  finish(w);
});
