import assert from "node:assert/strict";
import test from "node:test";
import { appendSteps, rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { courseFindings, courseSteps } from "../../dist/server/commands/course-apply.js";
import { addSector, amendProspect, closeSector, sightProspect } from "../../dist/server/commands/frontier.js";
import { Refusal } from "../../dist/server/errors.js";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const empty = (more = {}) => ({ sectors: [], prospects: [], drops: [], order: [], expedition: null, ...more });
const finish = (w) => { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); w.cleanup(); };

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
  sightProspect(w.g, { id: "p1", title: "Old", purpose: "Old purpose", sectorId: "s" });
  sightProspect(w.g, { id: "p2", title: "P2", purpose: "P2", buildsOn: ["p1"] });
  const changes = empty({ sectors: [{ id: "s", title: "", goal: "New goal" }], prospects: [
    { id: "p1", title: "", purpose: "New purpose", sector: null, buildsOn: undefined },
  ] });
  assert.deepEqual(courseFindings(w.g, changes), []);
  appendSteps(w.g.db, courseSteps(w.g, changes, "command").map(({ step }) => step));
  const p1 = w.g.db.get("prospects.byId", { id: "p1" });
  assert.equal(p1.title, "Old"); assert.equal(p1.purpose, "New purpose"); assert.equal(p1.sector_id, null);
  assert.deepEqual(courseFindings(w.g, empty({ prospects: [
    { id: "p9", title: "P9", purpose: "P9", sector: "zz", buildsOn: [] },
    { id: "fine", title: "Fine", purpose: "Fine", sector: undefined, buildsOn: [] },
  ], drops: ["p1"] })), ["prospect p9: unknown sector 'zz'", "drop p1: prospect 'p1' is still needed by 'p2'"]);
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
