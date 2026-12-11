import test from "node:test";
import assert from "node:assert/strict";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { sight } from "../fixtures/frontier.mjs";
import { append, appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { idError } from "../../dist/validate/spec.js";
import { frontierView, prospectState } from "../../dist/server/commands/frontier-state.js";
import {
  addSector, amendProspect, amendSector, closeSector, dropProspect, orderFrontier, showFrontier, sightProspect,
} from "../../dist/server/commands/frontier.js";

function finish(w) {
  const before = dumpProjections(w.g.db);
  rebuild(w.g.db);
  assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}

const events = (w) => w.g.db.all("events.all").map(rowToEvent);
const last = (w) => events(w).at(-1);

function refused(w, action, message) {
  const before = events(w).length;
  assert.throws(action, (error) => {
    assert.ok(error instanceof Refusal);
    assert.equal(error.message, message);
    return true;
  });
  assert.equal(events(w).length, before, "a refusal appends no event");
}

function systemCreated(id, prospectId) {
  return {
    kind: "system.created", system_id: id,
    payload: { kind: "feature", title: id, brief: id, base_sha: "abc", integration_branch: `system/${id}`, seed: 1, theme: "test", planets: [], prospect_id: prospectId },
  };
}

test("commands append exact events and the data view reflects their results", async () => {
  const w = await worldWithStreams([]);
  assert.deepEqual(addSector(w.g, { id: "north", title: "  North  ", goal: "  Reach north  " }), { id: "north" });
  assert.equal(last(w).kind, "sector.added");
  assert.deepEqual(last(w).payload, { id: "north", title: "North", goal: "Reach north" });
  addSector(w.g, { id: "south", title: "South", goal: "Reach south" });
  amendSector(w.g, { id: "south", title: "  Deep south " });
  assert.deepEqual(last(w).payload, { id: "south", title: "Deep south" });
  closeSector(w.g, { id: "south" });
  assert.deepEqual(last(w).payload, { id: "south" });

  assert.deepEqual(sightProspect(w.g, { id: "one", title: "  One ", purpose: " First ", sectorId: "north" }), { id: "one", position: 1 });
  assert.deepEqual(last(w).payload, { id: "one", title: "One", purpose: "First", sector_id: "north", builds_on: [] });
  sight(w, "two", { buildsOn: ["one"] });
  sight(w, "three", { sectorId: "north" });
  amendProspect(w.g, { id: "three", title: " Third ", sectorId: null });
  assert.deepEqual(last(w).payload, { id: "three", title: "Third", sector_id: null });
  assert.equal(w.g.db.get("prospects.byId", { id: "three" }).purpose, "Purpose of three.");

  const ordered = orderFrontier(w.g, { order: ["three"] });
  assert.deepEqual(ordered, { order: ["three", "one", "two"] });
  assert.deepEqual(last(w).payload, { order: ["three", "one", "two"] });
  assert.deepEqual(frontierView(w.g), {
    sectors: [
      { id: "north", title: "North", goal: "Reach north", status: "open", prospects: 1, landed: 0 },
      { id: "south", title: "Deep south", goal: "Reach south", status: "closed", prospects: 0, landed: 0 },
    ],
    frontier: [
      { id: "three", title: "Third", purpose: "Purpose of three.", sector_id: null, builds_on: [], position: 1, state: "sighted", system_id: null, expedition_id: null, waits_for: [] },
      { id: "one", title: "One", purpose: "First", sector_id: "north", builds_on: [], position: 2, state: "sighted", system_id: null, expedition_id: null, waits_for: [] },
      { id: "two", title: "Title two", purpose: "Purpose of two.", sector_id: null, builds_on: ["one"], position: 3, state: "sighted", system_id: null, expedition_id: null, waits_for: ["one"] },
    ],
    elsewhere: [],
  });
  dropProspect(w.g, { id: "three" });
  assert.deepEqual(last(w).payload, { id: "three" });
  finish(w);
});

test("sector and text refusals are precise and append nothing", async () => {
  const w = await worldWithStreams([]);
  refused(w, () => addSector(w.g, { id: "bad id", title: "x", goal: "x" }), idError("bad id"));
  refused(w, () => addSector(w.g, { id: "blank", title: "  ", goal: "x" }), "title for 'blank' must not be empty");
  addSector(w.g, { id: "known", title: "Known", goal: "Goal" });
  refused(w, () => addSector(w.g, { id: "known", title: "Known", goal: "Goal" }), "sector 'known' already exists");
  refused(w, () => amendSector(w.g, { id: "missing", title: "x" }), "unknown sector 'missing'");
  refused(w, () => amendSector(w.g, { id: "known" }), "sector 'known' has nothing to change");
  refused(w, () => amendSector(w.g, { id: "known", goal: " " }), "goal for 'known' must not be empty");
  closeSector(w.g, { id: "known" });
  refused(w, () => closeSector(w.g, { id: "known" }), "sector 'known' is already closed");
  refused(w, () => closeSector(w.g, { id: "missing" }), "unknown sector 'missing'");
  refused(w, () => sightProspect(w.g, { id: "p", title: "P", purpose: " ", sectorId: "known" }), "purpose for 'p' must not be empty");
  refused(w, () => sightProspect(w.g, { id: "p", title: "P", purpose: "P", sectorId: "missing" }), "unknown sector 'missing'");
  refused(w, () => sightProspect(w.g, { id: "p", title: "P", purpose: "P", sectorId: "known" }), "sector 'known' is closed");
  finish(w);
});

test("prospect amendment refusals and sector clearing follow the stored state", async () => {
  const w = await worldWithStreams([]);
  addSector(w.g, { id: "open", title: "Open", goal: "Goal" });
  sight(w, "p", { sectorId: "open" });
  refused(w, () => sight(w, "p"), "prospect 'p' already exists");
  refused(w, () => amendProspect(w.g, { id: "missing", title: "x" }), "unknown prospect 'missing'");
  refused(w, () => amendProspect(w.g, { id: "p" }), "prospect 'p' has nothing to change");
  refused(w, () => amendProspect(w.g, { id: "p", title: " " }), "title for 'p' must not be empty");
  refused(w, () => amendProspect(w.g, { id: "p", sectorId: "missing" }), "unknown sector 'missing'");
  amendProspect(w.g, { id: "p", purpose: " New purpose " });
  assert.equal(w.g.db.get("prospects.byId", { id: "p" }).sector_id, "open", "omitting the sector leaves it unchanged");
  amendProspect(w.g, { id: "p", sectorId: null });
  assert.equal(w.g.db.get("prospects.byId", { id: "p" }).sector_id, null);
  dropProspect(w.g, { id: "p" });
  refused(w, () => amendProspect(w.g, { id: "p", title: "x" }), "prospect 'p' has been dropped");
  refused(w, () => dropProspect(w.g, { id: "p" }), "prospect 'p' has been dropped");
  finish(w);
});

test("dependency checks reject unknown, dropped, self, repeated, and cyclic names", async () => {
  const w = await worldWithStreams([]);
  sight(w, "gone"); dropProspect(w.g, { id: "gone" });
  refused(w, () => sight(w, "unknown-use", { buildsOn: ["missing"] }), "unknown prospect 'missing'");
  refused(w, () => sight(w, "dropped-use", { buildsOn: ["gone"] }), "prospect 'gone' has been dropped");
  refused(w, () => sight(w, "self-use", { buildsOn: ["self-use"] }), "prospect 'self-use' cannot build on itself");
  sight(w, "base");
  refused(w, () => sight(w, "twice", { buildsOn: ["base", "base"] }), "prospect 'base' is named more than once");
  sight(w, "two-a"); sight(w, "two-b", { buildsOn: ["two-a"] });
  refused(w, () => amendProspect(w.g, { id: "two-a", buildsOn: ["two-b"] }), "prospect 'two-b' would create a cycle");
  sight(w, "three-a"); sight(w, "three-b", { buildsOn: ["three-a"] }); sight(w, "three-c", { buildsOn: ["three-b"] });
  refused(w, () => amendProspect(w.g, { id: "three-a", buildsOn: ["three-c"] }), "prospect 'three-c' would create a cycle");
  refused(w, () => dropProspect(w.g, { id: "three-a" }), "prospect 'three-a' is still needed by 'three-b'");
  dropProspect(w.g, { id: "three-c" }); dropProspect(w.g, { id: "three-b" }); dropProspect(w.g, { id: "three-a" });
  finish(w);
});

test("ordering accepts a partial move and rejects repeated, unknown, dropped, and opened names", async () => {
  const w = await worldWithStreams([]);
  for (const id of ["a", "b", "c", "d", "opened"]) sight(w, id);
  assert.deepEqual(orderFrontier(w.g, { order: ["d", "b"] }).order, ["d", "b", "a", "c", "opened"]);
  refused(w, () => orderFrontier(w.g, { order: [] }), "the frontier order must not be empty");
  refused(w, () => orderFrontier(w.g, { order: ["a", "a"] }), "prospect 'a' is named more than once");
  refused(w, () => orderFrontier(w.g, { order: ["missing"] }), "unknown prospect 'missing'");
  dropProspect(w.g, { id: "c" });
  refused(w, () => orderFrontier(w.g, { order: ["c"] }), "prospect 'c' is no longer on the frontier");
  appendAll(w.g.db, () => [systemCreated("S-opened", "opened"), { kind: "prospect.opened", system_id: "S-opened", payload: { id: "opened", expedition_id: "E-old" } }]);
  refused(w, () => orderFrontier(w.g, { order: ["opened"] }), "prospect 'opened' is no longer on the frontier");
  assert.deepEqual(orderFrontier(w.g, { order: ["a"] }).order, ["a", "d", "b"]);
  assert.deepEqual(frontierView(w.g).frontier.map((entry) => entry.id), ["a", "d", "b"]);
  finish(w);
});

test("the state function reports every state and unknown", async () => {
  const w = await worldWithStreams([]);
  for (const id of ["sighted", "traveling", "opened", "landed", "dropped"]) sight(w, id);
  dropProspect(w.g, { id: "dropped" });
  append(w.g.db, { kind: "expedition.set_out", payload: { id: "E-1", prospects: ["traveling"], via: "command" } });
  appendAll(w.g.db, () => [
    systemCreated("S-open", "opened"), { kind: "prospect.opened", system_id: "S-open", payload: { id: "opened", expedition_id: "E-0" } },
    systemCreated("S-land", "landed"), { kind: "prospect.opened", system_id: "S-land", payload: { id: "landed", expedition_id: "E-0" } },
    { kind: "system.landed", system_id: "S-land", payload: {} },
  ]);
  assert.deepEqual(["sighted", "traveling", "opened", "landed", "dropped", "missing"].map((id) => prospectState(w.g, id)),
    ["sighted", "in_expedition", "opened", "landed", "dropped", null]);
  finish(w);
});

test("an opened prospect limits amendments and cannot be dropped", async () => {
  const w = await worldWithStreams([]);
  sight(w, "p");
  appendAll(w.g.db, () => [systemCreated("S-p", "p"), { kind: "prospect.opened", system_id: "S-p", payload: { id: "p", expedition_id: "E-1" } }]);
  const ending = "it is a system now: amend the system's planets instead";
  refused(w, () => amendProspect(w.g, { id: "p", purpose: "new" }), `prospect 'p' cannot change its purpose or dependencies; ${ending}`);
  refused(w, () => amendProspect(w.g, { id: "p", buildsOn: [] }), `prospect 'p' cannot change its purpose or dependencies; ${ending}`);
  amendProspect(w.g, { id: "p", title: "New title" });
  assert.equal(w.g.db.get("prospects.byId", { id: "p" }).title, "New title");
  refused(w, () => dropProspect(w.g, { id: "p" }), "prospect 'p' is open");
  finish(w);
});

test("dropping reports expedition and landed states in words", async () => {
  const w = await worldWithStreams([]);
  sight(w, "traveling"); sight(w, "landed");
  append(w.g.db, { kind: "expedition.set_out", payload: { id: "E-1", prospects: ["traveling"], via: "command" } });
  refused(w, () => dropProspect(w.g, { id: "traveling" }), "prospect 'traveling' is in an expedition");
  appendAll(w.g.db, () => [systemCreated("S-land", "landed"), { kind: "prospect.opened", system_id: "S-land", payload: { id: "landed", expedition_id: "E-0" } }, { kind: "system.landed", system_id: "S-land", payload: {} }]);
  refused(w, () => dropProspect(w.g, { id: "landed" }), "prospect 'landed' is landed");
  finish(w);
});

test("plain text has exact sections, labels, counts, and empty forms", async () => {
  const empty = await worldWithStreams([]);
  assert.equal(showFrontier(empty.g), "Sectors\n  (none)\nThe frontier\n  (none)\nElsewhere\n  (none)");
  finish(empty);

  const w = await worldWithStreams([]);
  addSector(w.g, { id: "north", title: "North", goal: "North goal" });
  addSector(w.g, { id: "south", title: "South", goal: "South goal" });
  sight(w, "one", { sectorId: "north" }); sight(w, "two", { buildsOn: ["one"] }); sight(w, "three", { sectorId: "south" });
  closeSector(w.g, { id: "south" });
  append(w.g.db, { kind: "expedition.set_out", payload: { id: "E-1", prospects: ["three"], via: "command" } });
  assert.equal(showFrontier(w.g), [
    "Sectors",
    "  north  North (1 prospect, 0 landed)",
    "  south  South (1 prospect, 0 landed) — closed",
    "The frontier",
    "  1. one  Title one [north]",
    "  2. two  Title two  waits for: one",
    "Elsewhere",
    "  three  Title three: in the expedition",
  ].join("\n"));
  finish(w);
});

test("every command refuses an id that is not safe", async () => {
  const w = await worldWithStreams([]);
  const message = idError("bad id");
  refused(w, () => amendSector(w.g, { id: "bad id", title: "Title" }), message);
  refused(w, () => closeSector(w.g, { id: "bad id" }), message);
  refused(w, () => sightProspect(w.g, { id: "bad id", title: "Title", purpose: "Purpose" }), message);
  refused(w, () => amendProspect(w.g, { id: "bad id", title: "Title" }), message);
  refused(w, () => dropProspect(w.g, { id: "bad id" }), message);
  refused(w, () => orderFrontier(w.g, { order: ["bad id"] }), message);
  finish(w);
});

test("empty text is refused on every field that takes it", async () => {
  const w = await worldWithStreams([]);
  refused(w, () => addSector(w.g, { id: "blank-goal", title: "Title", goal: "  " }), "goal for 'blank-goal' must not be empty");
  refused(w, () => sightProspect(w.g, { id: "blank-title", title: "  ", purpose: "Purpose" }), "title for 'blank-title' must not be empty");
  addSector(w.g, { id: "sector", title: "Sector", goal: "Goal" });
  refused(w, () => amendSector(w.g, { id: "sector", title: "  " }), "title for 'sector' must not be empty");
  sight(w, "prospect");
  refused(w, () => amendProspect(w.g, { id: "prospect", purpose: "  " }), "purpose for 'prospect' must not be empty");
  finish(w);
});

test("amending what a prospect builds on refuses unknown, dropped, self and repeated names", async () => {
  const w = await worldWithStreams([]);
  sight(w, "gone");
  dropProspect(w.g, { id: "gone" });
  sight(w, "base");
  sight(w, "p");
  refused(w, () => amendProspect(w.g, { id: "p", buildsOn: ["missing"] }), "unknown prospect 'missing'");
  refused(w, () => amendProspect(w.g, { id: "p", buildsOn: ["gone"] }), "prospect 'gone' has been dropped");
  refused(w, () => amendProspect(w.g, { id: "p", buildsOn: ["p"] }), "prospect 'p' cannot build on itself");
  refused(w, () => amendProspect(w.g, { id: "p", buildsOn: ["base", "base"] }), "prospect 'base' is named more than once");
  finish(w);
});

test("a dropped id cannot be sighted again and an unknown prospect cannot be dropped", async () => {
  const w = await worldWithStreams([]);
  sight(w, "gone");
  dropProspect(w.g, { id: "gone" });
  refused(w, () => sight(w, "gone"), "prospect 'gone' already exists");
  refused(w, () => dropProspect(w.g, { id: "missing" }), "unknown prospect 'missing'");
  finish(w);
});

test("a prospect cannot be moved into a closed sector; one already there stays and can be amended", async () => {
  const w = await worldWithStreams([]);
  addSector(w.g, { id: "closed", title: "Closed", goal: "Goal" });
  sight(w, "inside", { sectorId: "closed" });
  closeSector(w.g, { id: "closed" });
  sight(w, "p");
  refused(w, () => amendProspect(w.g, { id: "p", sectorId: "closed" }), "sector 'closed' is closed");
  const before = events(w).length;
  amendProspect(w.g, { id: "inside", title: "Renamed", sectorId: "closed" });
  assert.equal(events(w).length, before + 1);
  assert.equal(last(w).kind, "prospect.amended");
  assert.equal(w.g.db.get("prospects.byId", { id: "inside" }).sector_id, "closed");
  finish(w);
});

test("dropping names every prospect that still builds on it", async () => {
  const w = await worldWithStreams([]);
  sight(w, "root");
  sight(w, "d1", { buildsOn: ["root"] });
  sight(w, "d2", { buildsOn: ["root"] });
  sight(w, "d3", { buildsOn: ["root"] });
  dropProspect(w.g, { id: "d3" });
  refused(w, () => dropProspect(w.g, { id: "root" }), "prospect 'root' is still needed by 'd1', 'd2'");
  dropProspect(w.g, { id: "d1" });
  dropProspect(w.g, { id: "d2" });
  dropProspect(w.g, { id: "root" });
  assert.deepEqual(last(w).payload, { id: "root" });
  finish(w);
});

test("each command appends exactly one event of its own kind", async () => {
  const w = await worldWithStreams([]);
  const check = (kind, action) => {
    const before = events(w).length;
    action();
    assert.equal(events(w).length, before + 1);
    assert.equal(last(w).kind, kind);
  };
  check("sector.added", () => addSector(w.g, { id: "sector", title: "Sector", goal: "G1" }));
  check("sector.amended", () => amendSector(w.g, { id: "sector", goal: "  G2 " }));
  assert.deepEqual(last(w).payload, { id: "sector", goal: "G2" });
  check("sector.closed", () => closeSector(w.g, { id: "sector" }));
  check("prospect.sighted", () => sight(w, "p"));
  check("prospect.amended", () => amendProspect(w.g, { id: "p", purpose: " New " }));
  assert.deepEqual(last(w).payload, { id: "p", purpose: "New" });
  check("prospect.dropped", () => dropProspect(w.g, { id: "p" }));
  sight(w, "q");
  check("frontier.ordered", () => orderFrontier(w.g, { order: ["q"] }));
  finish(w);
});

test("plain text names open and landed prospects and counts in the plural", async () => {
  const w = await worldWithStreams([]);
  addSector(w.g, { id: "north", title: "North", goal: "Goal" });
  addSector(w.g, { id: "empty", title: "Empty", goal: "Goal" });
  sight(w, "a", { sectorId: "north" });
  sight(w, "b", { sectorId: "north" });
  sight(w, "c");
  sight(w, "d", { sectorId: "north", buildsOn: ["a", "b", "c"] });
  appendAll(w.g.db, () => [
    systemCreated("S-a", "a"),
    { kind: "prospect.opened", system_id: "S-a", payload: { id: "a", expedition_id: "E-a" } },
    { kind: "system.landed", system_id: "S-a", payload: {} },
    systemCreated("S-b", "b"),
    { kind: "prospect.opened", system_id: "S-b", payload: { id: "b", expedition_id: "E-b" } },
  ]);
  assert.equal(showFrontier(w.g), [
    "Sectors",
    "  north  North (3 prospects, 1 landed)",
    "  empty  Empty (0 prospects, 0 landed)",
    "The frontier",
    "  1. c  Title c",
    "  2. d  Title d [north]  waits for: b, c",
    "Elsewhere",
    "  a  Title a: landed",
    "  b  Title b: open",
  ].join("\n"));
  const view = frontierView(w.g);
  assert.deepEqual(view.sectors.find((sector) => sector.id === "north"), { id: "north", title: "North", goal: "Goal", status: "open", prospects: 3, landed: 1 });
  assert.deepEqual(view.frontier.find((entry) => entry.id === "d").waits_for, ["b", "c"]);
  assert.deepEqual(view.elsewhere.map((entry) => ({ id: entry.id, state: entry.state })), [{ id: "a", state: "landed" }, { id: "b", state: "opened" }]);
  finish(w);
});

test("a value of undefined counts as not given", async () => {
  const w = await worldWithStreams([]);
  addSector(w.g, { id: "s", title: "Sector", goal: "Goal" });
  sight(w, "p");
  refused(w, () => amendSector(w.g, { id: "s", title: undefined }), "sector 's' has nothing to change");
  refused(w, () => amendProspect(w.g, { id: "p", sectorId: undefined }), "prospect 'p' has nothing to change");
  let before = events(w).length;
  amendProspect(w.g, { id: "p", title: " T ", buildsOn: undefined, purpose: undefined });
  assert.equal(events(w).length, before + 1);
  assert.equal(last(w).kind, "prospect.amended");
  assert.deepEqual(last(w).payload, { id: "p", title: "T" });
  before = events(w).length;
  sightProspect(w.g, { id: "q", title: "Q", purpose: "P", sectorId: undefined, buildsOn: undefined });
  assert.equal(events(w).length, before + 1);
  assert.equal(last(w).kind, "prospect.sighted");
  assert.deepEqual(last(w).payload, { id: "q", title: "Q", purpose: "P", builds_on: [] });
  finish(w);
});

test("a prospect in an expedition cannot be amended to build on one outside it", async () => {
  const { setOutExpedition } = await import("../../dist/server/commands/expedition.js");
  const w = await worldWithStreams([]);
  sight(w, "p1"); sight(w, "p2"); sight(w, "outside");
  setOutExpedition(w.g, { prospects: ["p1", "p2"] });
  refused(w, () => amendProspect(w.g, { id: "p2", buildsOn: ["outside"] }),
    "prospect 'p2' is in expedition E-1 and cannot build on 'outside', which is not landed and not in that expedition");
  refused(w, () => amendProspect(w.g, { id: "p2", buildsOn: ["p1", "outside"] }),
    "prospect 'p2' is in expedition E-1 and cannot build on 'outside', which is not landed and not in that expedition");
  amendProspect(w.g, { id: "p2", buildsOn: ["p1"] });
  assert.deepEqual(JSON.parse(w.g.db.get("prospects.byId", { id: "p2" }).builds_on), ["p1"]);
  // on the frontier the same amend is allowed: nothing waits on it yet
  sight(w, "later");
  amendProspect(w.g, { id: "later", buildsOn: ["outside"] });
  finish(w);
});
