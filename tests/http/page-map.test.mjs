import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const mapSource = await readFile(path.join(root, "web", "src", "map.ts"), "utf8");
const planetsSource = await readFile(path.join(root, "web", "src", "planets.ts"), "utf8");
const typesSource = await readFile(path.join(root, "web", "src", "types.ts"), "utf8");
const temporary = await mkdtemp(path.join(os.tmpdir(), "aether-map-"));
let mapModule;
let planetsModule;
try {
  await writeFile(path.join(temporary, "map.mts"), mapSource.replace('"./types"', '"./types.mjs"'));
  await writeFile(path.join(temporary, "planets.mts"), planetsSource.replace('"./types"', '"./types.mjs"'));
  await writeFile(path.join(temporary, "types.mts"), typesSource);
  await writeFile(path.join(temporary, "tsconfig.json"), JSON.stringify({
    compilerOptions: { module: "esnext", target: "es2022", skipLibCheck: true, noCheck: true, outDir: "out" },
    files: ["map.mts", "planets.mts", "types.mts"],
  }));
  execFileSync(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(temporary, "tsconfig.json")]);
  mapModule = await import(`${pathToFileURL(path.join(temporary, "out", "map.mjs"))}?v=${Date.now()}`);
  planetsModule = await import(`${pathToFileURL(path.join(temporary, "out", "planets.mjs"))}?v=${Date.now()}`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

const {
  asMap, mapActionsOf, mapButtons, mapCommand, mapHeading, mapNeedsAttention,
  mapStages, mapTreeQuestion, mapTrouble, refusalFindings,
} = mapModule;
const { decisionTarget } = planetsModule;
const stream = (id, stage) => ({ id, mission: `Mission ${id}`, territory: [`src/${id}/**`], dependsOn: [], provides: null, stage });
const readMap = (status, extra = {}) => asMap({ status, streams: [], ...extra });

test("map snapshots and offered actions are read defensively", () => {
  const value = readMap("ready", { streams: [stream("one", 1), null, { id: 3 }] });
  assert.equal(value.status, "ready");
  assert.deepEqual(value.streams, [stream("one", 1)]);
  assert.equal(asMap(null), null);
  assert.equal(asMap("map"), null);
  assert.equal(asMap({ status: "unknown", streams: [] }), null);
  assert.equal(asMap({ status: "ready", streams: "no" }), null);
  assert.deepEqual(mapActionsOf({ map_actions: ["draw_map", "unknown", 3, "approve_map", "discard_map", "redraw_map"] }), ["draw_map", "approve_map", "discard_map", "redraw_map"]);
  assert.deepEqual(mapActionsOf({}), []);
});

test("Fleet HQ heading reads only a non-empty line", () => {
  assert.equal(mapHeading("map ready for approval"), "Fleet HQ — map ready for approval");
  assert.equal(mapHeading(undefined), null);
  assert.equal(mapHeading(""), null);
});

test("map streams are grouped by ascending stage without reordering streams", () => {
  const one = stream("one", 1);
  const twoA = stream("two-a", 2);
  const twoB = stream("two-b", 2);
  const groups = mapStages(readMap("ready", { streams: [twoA, one, twoB] }));
  assert.deepEqual(groups.map((group) => group.label), ["Stage 1", "Stage 2"]);
  assert.deepEqual(groups[0].streams, [one]);
  assert.deepEqual(groups[1].streams, [twoA, twoB]);
});

test("map buttons follow status and offered-action order", () => {
  assert.deepEqual(mapButtons(["draw_map"], readMap("none")), [{ action: "draw_map", label: "Draw map", needsNote: false }]);
  assert.equal(mapButtons(["draw_map"], readMap("rejected"))[0].label, "Draw again");
  assert.equal(mapButtons(["draw_map"], readMap("questions"))[0].label, "Draw again");
  assert.equal(mapButtons(["draw_map"], readMap("failed"))[0].label, "Draw again");
  assert.deepEqual(mapButtons(["approve_map", "redraw_map", "discard_map"], readMap("ready")), [
    { action: "approve_map", label: "Approve", needsNote: false },
    { action: "redraw_map", label: "Redraw…", needsNote: true },
    { action: "discard_map", label: "Discard", needsNote: false },
  ]);
  assert.deepEqual(mapButtons(["approve_map"], readMap("approved")), [{ action: "approve_map", label: "Finish assigning", needsNote: false }]);
  assert.deepEqual(mapButtons([], readMap("ready")), []);
});

test("map actions build their command names and bodies", () => {
  assert.deepEqual(mapCommand("draw_map", "S1"), { name: "map.draw", body: { systemId: "S1" } });
  assert.deepEqual(mapCommand("redraw_map", "S1", "  more detail  "), { name: "map.redraw", body: { systemId: "S1", note: "more detail" } });
  assert.deepEqual(mapCommand("approve_map", "S1"), { name: "map.approve", body: { systemId: "S1" } });
  assert.deepEqual(mapCommand("discard_map", "S1"), { name: "map.discard", body: { systemId: "S1" } });
});

test("attention and trouble describe every map outcome", () => {
  for (const status of ["ready", "rejected", "questions", "failed"]) {
    assert.equal(mapNeedsAttention(readMap(status)), true);
  }
  for (const status of ["none", "drawing", "approved"]) {
    assert.equal(mapNeedsAttention(readMap(status)), false);
  }
  assert.deepEqual(mapTrouble(readMap("rejected", { findings: ["bad"] })), { heading: "The map was rejected:", items: ["bad"] });
  assert.deepEqual(mapTrouble(readMap("questions", { findings: ["which?"] })), { heading: "The orchestrator has questions:", items: ["which?"] });
  assert.deepEqual(mapTrouble(readMap("failed", { findings: ["lost"] })), { heading: "The drawing failed:", items: ["lost"] });
  assert.equal(mapTrouble(readMap("ready")), null);
  assert.equal(mapTrouble(readMap("none")), null);
  assert.equal(mapTrouble(readMap("drawing")), null);
  assert.equal(mapTrouble(readMap("approved")), null);
});

test("the system tree question and refusal findings are selected precisely", () => {
  const ignored = [
    { id: 5, kind: "main_tree_changed", target_kind: "moon", target_id: "S1" },
    { id: 6, kind: "main_tree_changed", target_kind: "planet", target_id: "S1" },
    { id: 7, kind: "map_rejected", target_kind: "system", target_id: "S1" },
  ];
  const decisions = [
    { id: 1, kind: "main_tree_changed", target_kind: "moon", target_id: "T1" },
    { id: 2, kind: "main_tree_changed", target_kind: "planet", target_id: "S1/P1" },
    { id: 3, kind: "main_tree_changed", target_kind: "system", target_id: "S2" },
    ...ignored,
    { id: 4, kind: "main_tree_changed", target_kind: "system", target_id: "S1" },
  ];
  assert.equal(mapTreeQuestion(decisions, "S1"), 4);
  assert.equal(mapTreeQuestion(ignored, "S1"), null);
  assert.equal(mapTreeQuestion(decisions, "S3"), null);
  assert.deepEqual(refusalFindings({ findings: ["one", 2, "two"] }), ["one", "two"]);
  assert.deepEqual(refusalFindings({ findings: "one" }), []);
  assert.deepEqual(refusalFindings(null), []);
});

test("decision targets add systems without changing planets or moons", () => {
  assert.deepEqual(decisionTarget({ target_kind: "system", target_id: "S1" }), { kind: "system", systemId: "S1" });
  assert.deepEqual(decisionTarget({ target_kind: "planet", target_id: "S1/P1" }), { kind: "planet", planetId: "S1/P1", systemId: "S1" });
  assert.deepEqual(decisionTarget({ target_kind: "moon", target_id: "T1" }), { kind: "moon", taskId: "T1" });
});

test("the map section is keyed by the system on show", async () => {
  const source = await readFile(path.join(root, "web", "src", "components", "SystemView.tsx"), "utf8");
  assert.match(source, /<SystemMap\b[^>]*\bkey=\{systemId\}/);
});

test("the built Bridge contains the map controls and exact wording", async () => {
  const assets = path.join(root, "dist", "web", "assets");
  const names = await readdir(assets);
  const bundle = (await Promise.all(names.filter((name) => name.endsWith(".js")).map((name) => readFile(path.join(assets, name), "utf8")))).join("\n");
  for (const copy of [
    "The orchestrator also noted:", "Draw map", "Draw again", "Finish assigning", "Redraw…", "The map was rejected:",
    "highways — the server also draws the map of a new system; you approve it", "Raising to highways sends ",
    "I will assign the planets myself", "map.redraw",
  ]) {
    assert.ok(bundle.includes(copy), `built bundle is missing exact copy: ${copy}`);
  }
  const header = await readFile(path.join(root, "web", "src", "components", "Header.tsx"), "utf8");
  const systemMap = await readFile(path.join(root, "web", "src", "components", "SystemMap.tsx"), "utf8");
  assert.ok(!header.includes("confirm("));
  assert.ok(!header.includes("alert("));
  assert.ok(!systemMap.includes("confirm("));
  assert.ok(!systemMap.includes("alert("));
});

test("map snapshots read split fields defensively and default older snapshots", () => {
  const older = readMap("ready");
  assert.equal(older.brief, null);
  assert.deepEqual(older.split_choices, []);
  assert.equal(older.split, null);

  const split = {
    kept: ["a", "b"], note: "ship ab first",
    prospect: { id: "one-rest", title: "The rest", purpose: "Later", buildsOnThis: true },
  };
  const value = readMap("ready", {
    brief: "Draw two coherent streams.",
    split_choices: [
      { keep: ["a", "b"], why: "group", reason: null },
      { keep: "a", why: "suggested", reason: "bad" },
    ],
    split,
  });
  assert.equal(value.brief, "Draw two coherent streams.");
  assert.deepEqual(value.split_choices, [{ keep: ["a", "b"], why: "group", reason: null }]);
  assert.deepEqual(value.split, split);
  assert.equal(readMap("ready", {
    split: { kept: ["a"], note: null, prospect: { id: 3, title: "Bad", purpose: "Bad", buildsOnThis: true } },
  }).split.prospect, null);
});

test("split choices use the exact page labels", () => {
  const map = readMap("ready", { split_choices: [
    { keep: ["a", "b"], why: "group", reason: null },
    { keep: ["c", "d"], why: "group", reason: null },
    { keep: ["a"], why: "suggested", reason: "a is useful alone" },
    { keep: ["a"], why: "suggested", reason: "" },
  ] });
  assert.deepEqual(mapModule.splitChoices(map), [
    { label: "Keep a, b (a group of its own)", keep: ["a", "b"] },
    { label: "Keep c, d (a group of its own)", keep: ["c", "d"] },
    { label: "Keep a (suggested: a is useful alone)", keep: ["a"] },
    { label: "Keep a (suggested)", keep: ["a"] },
  ]);
});

test("split commands trim optional notes", () => {
  assert.deepEqual(mapModule.splitCommand("S-1", ["a", "b"], "  ship ab first  "), {
    name: "map.split", body: { systemId: "S-1", keep: ["a", "b"], note: "ship ab first" },
  });
  assert.deepEqual(mapModule.splitCommand("S-1", ["a"]), {
    name: "map.split", body: { systemId: "S-1", keep: ["a"] },
  });
  assert.deepEqual(mapModule.splitCommand("S-1", ["a"], "   "), {
    name: "map.split", body: { systemId: "S-1", keep: ["a"] },
  });
});

test("split summaries name the prospect only once it exists", () => {
  const prospect = { id: "one-rest", title: "The rest", purpose: "Later", buildsOnThis: true };
  assert.equal(mapModule.splitSummary(readMap("ready", {
    split: { kept: ["a", "b"], note: null, prospect },
  })), "Split: keeps a, b. The rest becomes prospect one-rest (The rest).");
  assert.equal(mapModule.splitSummary(readMap("ready")), null);
  assert.equal(mapModule.splitSummary(readMap("ready", {
    split: { kept: ["a"], note: null, prospect: null },
  })), null);
});

test("split map is an offered page action", () => {
  assert.deepEqual(mapActionsOf({ map_actions: ["approve_map", "split_map", "bogus"] }), ["approve_map", "split_map"]);
  assert.deepEqual(mapButtons(["split_map"], readMap("ready")), [
    { action: "split_map", label: "Split…", needsNote: false },
  ]);
});

test("mapCommand builds no command for a split: it never falls through to a discard", () => {
  assert.throws(() => mapCommand("split_map", "S1"), /no command for 'split_map'/);
});
