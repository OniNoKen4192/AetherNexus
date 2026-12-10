import test from "node:test";
import assert from "node:assert/strict";
import { makeGalaxy } from "../helpers.mjs";
import { idleShip } from "../fixtures/world.mjs";
import { createSystem } from "../../dist/server/commands/system.js";
import { amendPlanet, assignPlanet } from "../../dist/server/commands/assign.js";
import { append } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";

function stable(g) { const before = dumpProjections(g.db); rebuild(g.db); assert.equal(dumpProjections(g.db), before); }
function count(g) { return g.db.get("events.maxId").id; }
function planet(g, id) { return g.db.get("planets.byId", { id }); }
function system(w, slug = "territory") { return createSystem(w.g, { slug, title: slug, brief: "test", seed: 1 }).systemId; }

test("assignPlanet records whether tasks come from survey or hand", async () => {
  const w = await makeGalaxy(); try {
    const systemId = system(w);
    const surveyed = assignPlanet(w.g, { systemId, streamId: "surveyed", mission: "m", territory: ["src/surveyed/**"] });
    const manual = assignPlanet(w.g, { systemId, streamId: "manual", mission: "m", territory: ["src/manual/**"], byHand: true });
    const empty = assignPlanet(w.g, { systemId, streamId: "empty", mission: "m", territory: [], byHand: false });
    assert.equal(planet(w.g, surveyed.planetId).tasks_from, "survey");
    assert.equal(planet(w.g, manual.planetId).tasks_from, "hand");
    assert.equal(planet(w.g, empty.planetId).tasks_from, "hand"); stable(w.g);
  } finally { w.cleanup(); }
});

test("assignPlanet refuses the same normalized territory without appending", async () => {
  const w = await makeGalaxy(); try {
    const systemId = system(w); assignPlanet(w.g, { systemId, streamId: "first", mission: "m", territory: ["src/a/**"] });
    const barren = w.g.db.get("planets.firstBarrenAny", { system_id: systemId }); const before = count(w.g);
    assert.throws(() => assignPlanet(w.g, { systemId, streamId: "second", mission: "m", territory: ["./SRC/a/**"] }),
      /territory '\.\/SRC\/a\/\*\*' already belongs to stream 'first'/);
    assert.equal(count(w.g), before); assert.equal(planet(w.g, barren.id).body_status, "barren"); stable(w.g);
  } finally { w.cleanup(); }
});

test("assignPlanet refuses territories sharing a tracked file", async () => {
  const w = await makeGalaxy(); try {
    const systemId = system(w); assignPlanet(w.g, { systemId, streamId: "first", mission: "m", territory: ["src/lib/**"] });
    assert.throws(() => assignPlanet(w.g, { systemId, streamId: "second", mission: "m", territory: ["src/**"] }),
      /1 tracked file would belong to both this stream and stream 'first': src\/lib\/thing\.js/); stable(w.g);
  } finally { w.cleanup(); }
});

test("overlap messages cap the tracked file list at five", async () => {
  const w = await makeGalaxy(); try {
    for (let i = 1; i <= 7; i++) w.write(`shared/f${i}.txt`, `${i}\n`); w.git("add", "-A"); w.git("commit", "-qm", "shared files");
    const systemId = system(w); assignPlanet(w.g, { systemId, streamId: "first", mission: "m", territory: ["shared/**"] });
    assert.throws(() => assignPlanet(w.g, { systemId, streamId: "second", mission: "m", territory: ["**/*.txt"] }),
      /7 tracked files would belong to both this stream and stream 'first': shared\/f1\.txt, shared\/f2\.txt, shared\/f3\.txt, shared\/f4\.txt, shared\/f5\.txt …$/); stable(w.g);
  } finally { w.cleanup(); }
});

test("disjoint, untracked and empty territories do not overlap", async () => {
  const w = await makeGalaxy(); try {
    const systemId = system(w);
    assignPlanet(w.g, { systemId, streamId: "first", mission: "m", territory: ["src/a/**"] });
    assignPlanet(w.g, { systemId, streamId: "second", mission: "m", territory: ["src/b/**"] });
    assignPlanet(w.g, { systemId, streamId: "third", mission: "m", territory: ["future/src/a/inside/**"] });
    assignPlanet(w.g, { systemId, streamId: "empty", mission: "m", territory: [] });
    assignPlanet(w.g, { systemId, streamId: "anything", mission: "m", territory: ["README.md"] }); stable(w.g);
  } finally { w.cleanup(); }
});

test("identical territories in different systems are accepted", async () => {
  const w = await makeGalaxy(); try {
    const one = system(w, "one"), two = system(w, "two");
    assignPlanet(w.g, { systemId: one, streamId: "first", mission: "m", territory: ["src/**"] });
    assignPlanet(w.g, { systemId: two, streamId: "second", mission: "m", territory: ["src/**"] }); stable(w.g);
  } finally { w.cleanup(); }
});

test("amendPlanet replaces mission and territory while preserving assignment details", async () => {
  const w = await makeGalaxy(); try {
    const systemId = system(w); const assigned = assignPlanet(w.g, { systemId, streamId: "first", mission: "old", territory: ["old/**"], dependsOn: ["upstream"] });
    const before = planet(w.g, assigned.planetId); const result = amendPlanet(w.g, { planetId: assigned.planetId, mission: "new", territory: ["new/a/**", "new/b/**"], tasksFrom: "survey" });
    assert.deepEqual(result, { planetId: assigned.planetId, mission: "new", territory: ["new/a/**", "new/b/**"], dependsOn: ["upstream"], provides: null, tasksFrom: "survey" });
    const after = planet(w.g, assigned.planetId); assert.equal(after.mission, "new"); assert.deepEqual(JSON.parse(after.territory), ["new/a/**", "new/b/**"]);
    assert.equal(after.depends_on, before.depends_on); assert.equal(after.branch, before.branch); assert.equal(after.worktree, before.worktree);
    const event = w.g.db.all("events.all").at(-1); assert.equal(event.kind, "planet.amended");
    assert.deepEqual(JSON.parse(event.payload), { mission: "new", territory: ["new/a/**", "new/b/**"], tasks_from: "survey" }); stable(w.g);
  } finally { w.cleanup(); }
});

test("amendPlanet excludes itself but refuses another planet territory", async () => {
  const w = await makeGalaxy(); try {
    const systemId = system(w); const first = assignPlanet(w.g, { systemId, streamId: "first", mission: "m", territory: ["src/a/**"] });
    const second = assignPlanet(w.g, { systemId, streamId: "second", mission: "m", territory: ["src/b/**"] });
    amendPlanet(w.g, { planetId: first.planetId, territory: ["src/a/**"] }); const before = count(w.g);
    assert.throws(() => amendPlanet(w.g, { planetId: first.planetId, territory: ["src/b/**"] }), /already belongs to stream 'second'/);
    assert.equal(count(w.g), before); assert.deepEqual(JSON.parse(planet(w.g, first.planetId).territory), ["src/a/**"]); assert.ok(second.planetId); stable(w.g);
  } finally { w.cleanup(); }
});

test("amendPlanet refusals append nothing", async () => {
  const w = await makeGalaxy(); try {
    const systemId = system(w); const assigned = assignPlanet(w.g, { systemId, streamId: "first", mission: "m", territory: ["src/a/**"] });
    let before = count(w.g); assert.throws(() => amendPlanet(w.g, { planetId: assigned.planetId }), /give --mission, --mission-file, --territory, --depends-on, --provides, --by-survey or --by-hand/); assert.equal(count(w.g), before);
    before = count(w.g); assert.throws(() => amendPlanet(w.g, { planetId: "missing", mission: "x" }), /planet 'missing' does not exist/); assert.equal(count(w.g), before);
    const barren = w.g.db.get("planets.firstBarrenAny", { system_id: systemId }); before = count(w.g);
    assert.throws(() => amendPlanet(w.g, { planetId: barren.id, mission: "x" }), new RegExp(`planet '${barren.name}' has no stream assigned`)); assert.equal(count(w.g), before);
    const ship = idleShip(w.g.db, "fake", "survey", "standard");
    append(w.g.db, { kind: "voyage.launched", system_id: systemId, planet_id: assigned.planetId, voyage_id: "survey-1", ship_id: ship.id, provider: "fake",
      payload: { role: "plan", round: 1, provider: "fake", ship_id: ship.id, worktree: "wt", owner_pid: process.pid } });
    before = count(w.g); assert.throws(() => amendPlanet(w.g, { planetId: assigned.planetId, mission: "x" }), /a survey of planet .* is in flight — amend it once the ship is back/); assert.equal(count(w.g), before); stable(w.g);
  } finally { w.cleanup(); }
});

test("amendPlanet enforces and updates the task source", async () => {
  const w = await makeGalaxy(); try {
    const systemId = system(w); const empty = assignPlanet(w.g, { systemId, streamId: "empty", mission: "m", territory: [] });
    assert.throws(() => amendPlanet(w.g, { planetId: empty.planetId, tasksFrom: "survey" }), /a planet with no territory gets its tasks by hand/);
    const surveyed = assignPlanet(w.g, { systemId, streamId: "surveyed", mission: "m", territory: ["src/a/**"] });
    assert.equal(amendPlanet(w.g, { planetId: surveyed.planetId, territory: [] }).tasksFrom, "hand");
    const kept = assignPlanet(w.g, { systemId, streamId: "kept", mission: "m", territory: ["src/b/**"] });
    const result = amendPlanet(w.g, { planetId: kept.planetId, tasksFrom: "hand" }); assert.equal(result.tasksFrom, "hand"); assert.deepEqual(result.territory, ["src/b/**"]); stable(w.g);
  } finally { w.cleanup(); }
});

test("amendPlanet replaces what a planet builds on and what it provides, and says so only when asked", async () => {
  const { planetState } = await import("../../dist/server/commands/planets.js");
  const w = await makeGalaxy(); try {
    const systemId = system(w);
    const a = assignPlanet(w.g, { systemId, streamId: "a", mission: "m", territory: ["src/a/**"] });
    const b = assignPlanet(w.g, { systemId, streamId: "b", mission: "m", territory: ["src/b/**"], provides: "old promise" });
    const c = assignPlanet(w.g, { systemId, streamId: "c", mission: "m", territory: ["src/c/**"], dependsOn: ["a"] });
    assert.deepEqual(planetState(w.g, b.planetId).waitingOn, [], "b depends on nothing yet");

    const result = amendPlanet(w.g, { planetId: b.planetId, dependsOn: ["a", "a"], provides: "  src/b/index.js: run(argv)\n" });
    assert.deepEqual(result, { planetId: b.planetId, mission: "m", territory: ["src/b/**"], dependsOn: ["a"], provides: "src/b/index.js: run(argv)", tasksFrom: "survey" });
    assert.deepEqual(JSON.parse(w.g.db.all("events.all").at(-1).payload), { mission: "m", territory: ["src/b/**"], tasks_from: "survey", depends_on: ["a"], provides: "src/b/index.js: run(argv)" });
    const row = planet(w.g, b.planetId); assert.deepEqual(JSON.parse(row.depends_on), ["a"]); assert.equal(row.provides, "src/b/index.js: run(argv)");
    assert.deepEqual(planetState(w.g, b.planetId).waitingOn.map((wait) => wait.stream), ["a"], "the planet now waits for stream a");

    amendPlanet(w.g, { planetId: b.planetId, mission: "other" });
    assert.deepEqual(JSON.parse(w.g.db.all("events.all").at(-1).payload), { mission: "other", territory: ["src/b/**"], tasks_from: "survey" }, "an amend that does not name them says nothing about them");
    assert.deepEqual(JSON.parse(planet(w.g, b.planetId).depends_on), ["a"]); assert.equal(planet(w.g, b.planetId).provides, "src/b/index.js: run(argv)");

    assert.deepEqual(amendPlanet(w.g, { planetId: b.planetId, dependsOn: [], provides: " " }).dependsOn, []);
    assert.equal(planet(w.g, b.planetId).depends_on, "[]"); assert.equal(planet(w.g, b.planetId).provides, null, "an empty promise is stored as none");

    let before = count(w.g);
    assert.throws(() => amendPlanet(w.g, { planetId: b.planetId, dependsOn: ["b"] }), /stream 'b' cannot depend on itself/);
    assert.throws(() => amendPlanet(w.g, { planetId: b.planetId, dependsOn: ["nope"] }), /no planet of this system holds stream 'nope': assign it first/);
    assert.throws(() => amendPlanet(w.g, { planetId: a.planetId, dependsOn: ["c"] }), /depends_on would close a cycle: a → c → a/);
    assert.equal(count(w.g), before, "a refused amend appends nothing"); assert.ok(c.planetId); stable(w.g);
  } finally { w.cleanup(); }
});
