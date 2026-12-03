import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const planetsSource = await readFile(path.join(root, "web", "src", "planets.ts"), "utf8");
const typesSource = await readFile(path.join(root, "web", "src", "types.ts"), "utf8");
const temporary = await mkdtemp(path.join(os.tmpdir(), "aether-planets-"));
let planetsModule;
try {
  await writeFile(path.join(temporary, "planets.mts"), planetsSource.replace('"./types"', '"./types.mjs"'));
  await writeFile(path.join(temporary, "types.mts"), typesSource);
  await writeFile(path.join(temporary, "tsconfig.json"), JSON.stringify({
    compilerOptions: { module: "esnext", target: "es2022", skipLibCheck: true, noCheck: true, outDir: "out" },
    files: ["planets.mts", "types.mts"],
  }));
  execFileSync(process.execPath, [
    path.join(root, "node_modules", "typescript", "bin", "tsc"),
    "-p", path.join(temporary, "tsconfig.json"),
  ]);
  planetsModule = await import(`${pathToFileURL(path.join(temporary, "out", "planets.mjs"))}?v=${Date.now()}`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

const {
  asPlanetState, decisionTarget, fleetHeading, groupByStage, hqText,
  planetActionsOf, planetCommand, unstaged, voyagesOfMoon,
} = planetsModule;

const state = (line) => ({ line });

test("planets are grouped only by server-provided stages", () => {
  const planets = [
    { id: "p2", stage: 2, state: state("two") },
    { id: "p1a", stage: 1, state: state("one a") },
    { id: "blocked", stage: null, state: state("blocked") },
    { id: "p1b", stage: 1, state: state("one b") },
    { id: "old" },
  ];
  const groups = groupByStage(planets);
  assert.deepEqual(groups.map((group) => group.label), ["Stage 1", "Stage 2", "Blocked"]);
  assert.deepEqual(groups[0].planets, [planets[1], planets[3]]);
  assert.deepEqual(groups[1].planets, [planets[0]]);
  assert.deepEqual(groups[2].planets, [planets[2]]);
  assert.deepEqual(unstaged(planets), [planets[4]]);
  assert.deepEqual(groupByStage(planets.filter((planet) => planet.id !== "blocked")).map((group) => group.label), ["Stage 1", "Stage 2"]);
  assert.deepEqual(groupByStage([]), []);
});

test("planet commands use the transfer endpoints and labels", () => {
  assert.deepEqual(planetCommand("transfer", "S/P"), { name: "transfer.send", body: { planetId: "S/P" }, label: "Send transfer" });
  assert.deepEqual(planetCommand("supply", "S/P"), { name: "supplies.send", body: { planetId: "S/P" }, label: "Send supplies" });
});

test("planet action reader keeps only actions on offer", () => {
  assert.deepEqual(planetActionsOf({ actions: ["transfer", "unknown", 3, "survey", "supply"] }), ["transfer", "survey", "supply"]);
  assert.deepEqual(planetActionsOf({}), []);
  assert.deepEqual(planetActionsOf({ actions: "transfer" }), []);
});

test("planet state reader accepts full and minimal states", () => {
  const full = {
    planetId: "S/P", streamId: "billing", moons: { assigned: 2, settled: 1 },
    holdsCargo: true, cargoUnits: 3, cargoReady: true, delivered: false,
    waitingOn: [{ stream: "pricing", reason: "dependency" }], supplyDue: true,
    reconciling: { taskId: "T1", files: 4 },
    adrift: { voyageId: "V1", reason: "lost", to: "hq" }, stopped: null, line: "x",
    survey: { status: "none", voyage_id: null, tasks: [], overview_path: null, findings: [], kind: null, reason: null, ship: null, stale: false, unrecorded: false, rejectionsInARow: 0 },
    tasksFrom: "hand", territory: [],
  };
  assert.deepEqual(asPlanetState(full), full);
  const minimal = asPlanetState({ line: "x" });
  assert.deepEqual(minimal, {
    planetId: "", streamId: "", moons: { assigned: 0, settled: 0 },
    holdsCargo: false, cargoUnits: 0, cargoReady: false, delivered: false,
    waitingOn: [], supplyDue: false, reconciling: null, adrift: null, stopped: null,
    survey: { status: "none", voyage_id: null, tasks: [], overview_path: null, findings: [], kind: null, reason: null, ship: null, stale: false, unrecorded: false, rejectionsInARow: 0 },
    tasksFrom: "hand", territory: [], line: "x",
  });
  for (const value of [null, "x", {}, { line: 3 }]) assert.equal(asPlanetState(value), null);
});

test("Fleet HQ summary tolerates malformed data", () => {
  assert.equal(hqText({ delivered: 2, streams: 4 }), "Fleet HQ: 2 of 4 streams delivered");
  assert.equal(hqText({ delivered: 1, streams: 1 }), "Fleet HQ: 1 of 1 streams delivered");
  for (const value of [undefined, {}, { delivered: "2", streams: 4 }]) assert.equal(hqText(value), null);
});

test("Fleet HQ has its page heading", () => {
  assert.equal(fleetHeading("hq"), "Fleet HQ");
  assert.equal(fleetHeading("codex"), "codex");
  assert.equal(fleetHeading(""), "");
});

test("decision targets distinguish planets from moons", () => {
  assert.deepEqual(decisionTarget({ target_kind: "planet", target_id: "S-20261129-demo/Hyperion" }), {
    kind: "planet", planetId: "S-20261129-demo/Hyperion", systemId: "S-20261129-demo",
  });
  assert.deepEqual(decisionTarget({ target_kind: "moon", target_id: "T1" }), { kind: "moon", taskId: "T1" });
  assert.deepEqual(decisionTarget({ target_id: "T2" }), { kind: "moon", taskId: "T2" });
});

test("moon voyages require a numeric matching assignment", () => {
  const voyages = [
    { id: "one", assignment_id: 7 }, { id: "other", assignment_id: 8 },
    { id: "carry", assignment_id: null }, { id: "two", assignment_id: 7 },
  ];
  assert.deepEqual(voyagesOfMoon(voyages, { assignment_id: 7 }), [voyages[0], voyages[3]]);
  assert.deepEqual(voyagesOfMoon(voyages, { assignment_id: null }), []);
  assert.deepEqual(voyagesOfMoon(voyages, {}), []);
});

test("page components use planet readers and the stream wording", async () => {
  const component = (name) => readFile(path.join(root, "web", "src", "components", name), "utf8");
  const [system, actions, fleet, decisions, detail] = await Promise.all([
    component("SystemView.tsx"), component("PlanetActions.tsx"), component("Fleet.tsx"),
    component("Decisions.tsx"), component("MoonDetail.tsx"),
  ]);
  for (const name of ["groupByStage", "unstaged", "hqText", "voyagesOfMoon", "PlanetActions"]) assert.ok(system.includes(name));
  assert.ok(!system.includes("waiting on planet"));
  assert.doesNotMatch(system, /assignment_id[^\n]*===|===[^\n]*assignment_id/);
  for (const name of ["planetCommand", "planetActionsOf", "useCommand"]) assert.ok(actions.includes(name));
  assert.ok(fleet.includes("fleetHeading"));
  assert.ok(decisions.includes("decisionTarget"));
  assert.ok(decisions.includes("b.selectSystem"));
  assert.ok(detail.includes("waiting on stream"));
  assert.ok(!detail.includes("waiting on planet"));
});

test("built page contains planet controls, summaries, wording, and styles", async () => {
  const assets = path.join(root, "dist", "web", "assets");
  const names = await readdir(assets);
  const bundle = (await Promise.all(names.filter((name) => name.endsWith(".js")).map((name) => readFile(path.join(assets, name), "utf8")))).join("\n");
  const css = (await Promise.all(names.filter((name) => name.endsWith(".css")).map((name) => readFile(path.join(assets, name), "utf8")))).join("\n");
  for (const copy of ["Send transfer", "Send supplies", "streams delivered", "Fleet HQ", "waiting on stream "]) assert.ok(bundle.includes(copy), `built bundle is missing ${copy}`);
  assert.ok(!bundle.includes("waiting on planet "));
  assert.ok(css.includes("planet-state"));
});

test("new and changed planet page code avoids forbidden ship and planet wording", async () => {
  const paths = [
    "web/src/planets.ts", "web/src/components/PlanetActions.tsx", "web/src/types.ts",
    "web/src/components/SystemView.tsx", "web/src/components/Fleet.tsx",
    "web/src/components/Decisions.tsx", "web/src/components/MoonDetail.tsx", "web/src/style.css",
  ];
  const sources = await Promise.all(paths.map((name) => readFile(path.join(root, name), "utf8")));
  for (const source of sources) {
    assert.doesNotMatch(source, /freighter|carrier/i);
    assert.doesNotMatch(source, /planet is adrift|planet adrift/i);
  }
  assert.doesNotMatch(planetsSource, /freighter|carrier/i);
  assert.doesNotMatch(await readFile(path.join(root, "web", "src", "components", "PlanetActions.tsx"), "utf8"), /freighter|carrier/i);
  const assets = path.join(root, "dist", "web", "assets");
  const names = await readdir(assets);
  const built = await Promise.all(names.map((name) => readFile(path.join(assets, name), "utf8")));
  for (const source of built) {
    assert.doesNotMatch(source, /freighter|carrier/i);
    assert.doesNotMatch(source, /planet is adrift|planet adrift/i);
  }
});
