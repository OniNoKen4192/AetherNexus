import assert from "node:assert/strict";
import test from "node:test";
import { appendAll, appendSteps } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { courseFindings, courseSteps } from "../../dist/server/commands/course-apply.js";
import { addSector, amendProspect, closeSector, dropProspect, sightProspect } from "../../dist/server/commands/frontier.js";
import { Refusal } from "../../dist/server/errors.js";
import { sentWorld, sight } from "../fixtures/frontier.mjs";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const empty = (more = {}) => ({ sectors: [], prospects: [], drops: [], order: [], expedition: null, ...more });
const finish = (w) => { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); w.cleanup(); };
const finding = (w, course, expected) => {
  const beforeId = w.g.db.get("events.maxId").id; const before = dumpProjections(w.g.db);
  assert.deepEqual(courseFindings(w.g, course), [expected]);
  assert.equal(w.g.db.get("events.maxId").id, beforeId); assert.equal(dumpProjections(w.g.db), before);
};

function systemCreated(id, prospectId) {
  return {
    kind: "system.created", system_id: id,
    payload: { kind: "feature", title: id, brief: id, base_sha: "abc", integration_branch: `system/${id}`, seed: 1, theme: "test", planets: [], prospect_id: prospectId },
  };
}

test("a course dry-runs and applies the same ordered steps", async () => {
  const w = await worldWithStreams([]);
  const course = empty({
    sectors: [{ id: "s1", title: "Sector", goal: "Goal" }],
    prospects: [
      { id: "p1", title: "P1", purpose: "First", sector: "s1", buildsOn: undefined },
      { id: "p2", title: "P2", purpose: "Second", sector: undefined, buildsOn: ["p1"] },
    ], order: ["p2", "p1"], expedition: { prospects: ["p1", "p2"], why: "go" },
  });
  const beforeId = w.g.db.get("events.maxId").id; const before = dumpProjections(w.g.db);
  assert.deepEqual(courseFindings(w.g, course), []);
  assert.equal(w.g.db.get("events.maxId").id, beforeId); assert.equal(dumpProjections(w.g.db), before);
  const rows = appendSteps(w.g.db, courseSteps(w.g, course, "page").map(({ step }) => step));
  assert.deepEqual(rows.map((row) => row.kind), ["sector.added", "prospect.sighted", "prospect.sighted", "frontier.ordered", "expedition.set_out"]);
  assert.equal(rows.at(-1).payload.via, "page"); finish(w);
});

test("course blocks amend recorded entries and findings keep command wording", async () => {
  const w = await worldWithStreams([]);
  addSector(w.g, { id: "s", title: "Old", goal: "Old goal" });
  sight(w, "base");
  sightProspect(w.g, { id: "p1", title: "Old", purpose: "Old purpose", sectorId: "s", buildsOn: ["base"] });
  sightProspect(w.g, { id: "p2", title: "P2", purpose: "P2", buildsOn: ["p1"] });
  const changes = empty({ sectors: [{ id: "s", title: "", goal: "New goal" }], prospects: [
    { id: "p1", title: "New title", purpose: "", sector: null, buildsOn: undefined },
  ] });
  assert.deepEqual(courseFindings(w.g, changes), []);
  appendSteps(w.g.db, courseSteps(w.g, changes, "command").map(({ step }) => step));
  const sector = w.g.db.get("sectors.byId", { id: "s" });
  const p1 = w.g.db.get("prospects.byId", { id: "p1" });
  assert.equal(sector.title, "Old"); assert.equal(sector.goal, "New goal");
  assert.equal(p1.title, "New title"); assert.equal(p1.purpose, "Old purpose"); assert.equal(p1.sector_id, null);
  assert.deepEqual(JSON.parse(p1.builds_on), ["base"]);
  const badCourse = empty({ prospects: [
    { id: "p9", title: "P9", purpose: "P9", sector: "zz", buildsOn: [] },
    { id: "fine", title: "Fine", purpose: "Fine", sector: undefined, buildsOn: [] },
  ], drops: ["p1"] });
  const beforeId = w.g.db.get("events.maxId").id; const before = dumpProjections(w.g.db);
  assert.deepEqual(courseFindings(w.g, badCourse), ["prospect p9: unknown sector 'zz'", "drop p1: prospect 'p1' is still needed by 'p2'"]);
  assert.equal(w.g.db.get("events.maxId").id, beforeId); assert.equal(dumpProjections(w.g.db), before);
  assert.equal(w.g.db.get("prospects.byId", { id: "fine" }), undefined); finish(w);
});

test("amending a prospect obeys the closed-sector rule", async () => {
  const w = await worldWithStreams([]);
  addSector(w.g, { id: "closed", title: "Closed", goal: "G" });
  addSector(w.g, { id: "other", title: "Other", goal: "G" });
  sightProspect(w.g, { id: "inside", title: "Inside", purpose: "P", sectorId: "closed" });
  sightProspect(w.g, { id: "outside", title: "Outside", purpose: "P", sectorId: "other" });
  closeSector(w.g, { id: "closed" });
  assert.throws(() => amendProspect(w.g, { id: "outside", sectorId: "closed" }),
    (error) => error instanceof Refusal && error.message === "sector 'closed' is closed");
  amendProspect(w.g, { id: "inside", title: "Still inside" });
  amendProspect(w.g, { id: "inside", sectorId: "closed" });
  finish(w);
});

test("course findings cover prospect validation and leave no trace", async () => {
  const w = await worldWithStreams([]);
  addSector(w.g, { id: "closed", title: "Closed", goal: "G" }); closeSector(w.g, { id: "closed" });
  sight(w, "gone"); dropProspect(w.g, { id: "gone" });
  sight(w, "a"); sight(w, "b"); sight(w, "sys");
  appendAll(w.g.db, () => [systemCreated("S-sys", "sys"), { kind: "prospect.opened", system_id: "S-sys", payload: { id: "sys", expedition_id: "E-old" } }]);

  finding(w, empty({ prospects: [{ id: "p9", title: "P9", purpose: "P9", sector: "closed", buildsOn: [] }] }),
    "prospect p9: sector 'closed' is closed");
  finding(w, empty({ prospects: [{ id: "p9", title: "P9", purpose: "P9", sector: undefined, buildsOn: ["zz"] }] }),
    "prospect p9: unknown prospect 'zz'");
  finding(w, empty({ prospects: [{ id: "p9", title: "P9", purpose: "P9", sector: undefined, buildsOn: ["gone"] }] }),
    "prospect p9: prospect 'gone' has been dropped");
  finding(w, empty({ prospects: [
    { id: "a", title: "", purpose: "", sector: undefined, buildsOn: ["b"] },
    { id: "b", title: "", purpose: "", sector: undefined, buildsOn: ["a"] },
  ] }), "prospect b: prospect 'a' would create a cycle");
  finding(w, empty({ prospects: [{ id: "sys", title: "", purpose: "New", sector: undefined, buildsOn: undefined }] }),
    "prospect sys: prospect 'sys' cannot change its purpose or dependencies; it is a system now: amend the system's planets instead");
  finish(w);
});

test("course findings cover order and expedition validation and leave no trace", async () => {
  const ordered = await sentWorld(["p1", "p2"]); sight(ordered, "p3");
  finding(ordered, empty({ order: ["p1"] }), "order: prospect 'p1' is no longer on the frontier");
  finding(ordered, empty({ expedition: { prospects: ["zz"], why: "go" } }), "expedition: unknown prospect 'zz'");
  finding(ordered, empty({ expedition: { prospects: ["p3"], why: "go" } }),
    "expedition: expedition 'E-1' is out: one expedition at a time");
  finish(ordered);

  const dependency = await worldWithStreams([]); sight(dependency, "p1"); sight(dependency, "p2", { buildsOn: ["p1"] });
  finding(dependency, empty({ expedition: { prospects: ["p2"], why: "go" } }),
    "expedition: prospect 'p2' builds on 'p1', which is not landed and not in this expedition");
  finish(dependency);
});
