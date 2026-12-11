import assert from "node:assert/strict";
import test from "node:test";
import { appendSteps, trySteps } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const maxId = (w) => w.g.db.get("events.maxId").id;
const event = (kind, payload) => ({ kind, payload });
const unchanged = (w, beforeId, beforeProjections) => {
  assert.equal(maxId(w), beforeId);
  assert.equal(dumpProjections(w.g.db), beforeProjections);
};
const finish = (w) => {
  const before = dumpProjections(w.g.db);
  rebuild(w.g.db);
  assert.equal(dumpProjections(w.g.db), before);
  w.cleanup();
};

test("appendSteps applies each step before the next and rolls the whole transaction back on a throw", async () => {
  const w = await worldWithStreams([]);
  const rows = appendSteps(w.g.db, [
    () => [event("sector.added", { id: "s1", title: "S", goal: "G" })],
    () => {
      assert.ok(w.g.db.get("sectors.byId", { id: "s1" }));
      return [event("prospect.sighted", { id: "p1", title: "P", purpose: "P", sector_id: "s1", builds_on: [] })];
    },
  ]);
  assert.equal(rows[1].id, rows[0].id + 1);
  const beforeId = maxId(w); const before = dumpProjections(w.g.db);
  assert.throws(() => appendSteps(w.g.db, [
    () => [event("sector.added", { id: "s2", title: "S", goal: "G" })],
    () => [event("prospect.sighted", { id: "p2", title: "P", purpose: "P", builds_on: [] })],
    () => { throw new Error("stop"); },
  ]), /stop/);
  unchanged(w, beforeId, before); finish(w);
});

test("trySteps reports every refusal, always rolls back, and preserves the next event id", async () => {
  const w = await worldWithStreams([]); const beforeId = maxId(w); const before = dumpProjections(w.g.db);
  const findings = trySteps(w.g.db, [
    { label: "one", step: () => [event("sector.added", { id: "s1", title: "S", goal: "G" })] },
    { label: "two", step: () => { throw new Refusal("no"); } },
    { label: "three", step: () => { assert.ok(w.g.db.get("sectors.byId", { id: "s1" })); return []; } },
    { label: "four", step: () => { throw new Refusal("never"); } },
    { label: "five", step: () => [] },
  ], (error) => error instanceof Refusal ? error.message : null);
  assert.deepEqual(findings, ["two: no", "four: never"]); unchanged(w, beforeId, before);
  assert.deepEqual(trySteps(w.g.db, [
    { label: "ok", step: () => [event("sector.added", { id: "dry", title: "D", goal: "G" })] },
  ], () => null), []);
  unchanged(w, beforeId, before);
  assert.throws(() => trySteps(w.g.db, [
    { label: "before", step: () => [event("sector.added", { id: "transient", title: "T", goal: "G" })] },
    { label: "bad", step: () => { assert.ok(w.g.db.get("sectors.byId", { id: "transient" })); throw new Error("boom"); } },
  ], () => null), /boom/);
  unchanged(w, beforeId, before);
  const [row] = appendSteps(w.g.db, [() => [event("sector.added", { id: "real", title: "R", goal: "G" })]]);
  assert.equal(row.id, beforeId + 1); finish(w);
});
