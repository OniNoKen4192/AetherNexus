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
const temporary = await mkdtemp(path.join(os.tmpdir(), "aether-survey-"));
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

const { asPlanetState, asSurvey, planetActionsOf, planetCommand, surveyNeedsAttention, surveySection, surveySummary } = planetsModule;
const survey = (status, extra = {}) => asSurvey({ status, ...extra });

test("a planet ready for survey keeps its Send survey action", () => {
  assert.deepEqual(planetActionsOf({ actions: ["survey"] }), ["survey"]);
  assert.deepEqual(planetActionsOf({ actions: ["transfer", "survey", "unknown", 3] }), ["transfer", "survey"]);
});

test("the button sends survey.send with the planet id", () => {
  assert.deepEqual(planetCommand("survey", "S/P"), { name: "survey.send", body: { planetId: "S/P" }, label: "Send survey" });
  assert.deepEqual(planetCommand("transfer", "S/P"), { name: "transfer.send", body: { planetId: "S/P" }, label: "Send transfer" });
  assert.deepEqual(planetCommand("supply", "S/P"), { name: "supplies.send", body: { planetId: "S/P" }, label: "Send supplies" });
});

test("a planet with no survey action has no such button", () => {
  assert.ok(!planetActionsOf({ actions: ["transfer"] }).includes("survey"));
  assert.ok(!planetActionsOf({}).includes("survey"));
});

test("a charted planet shows the Survey summary with its task ids and count, and the overview inside", () => {
  const charted = survey("charted", { tasks: ["a.01", "a.02", "a.03"], overview: "Mapped three moons." });
  const summary = "Survey ▸ a.01 · a.02 · a.03 (3)";
  assert.equal(surveySummary(charted), summary);
  assert.deepEqual(surveySection(charted), {
    kind: "charted", summary, tasks: ["a.01", "a.02", "a.03"], overview: "Mapped three moons.", notes: [],
  });
});

test("what a charted survey also noted is counted in the summary and listed in the section", () => {
  const one = survey("charted", { tasks: ["a.01"], overview: "One moon.", findings: ["src/a/old.js looks unused."] });
  assert.equal(surveySummary(one), "Survey ▸ a.01 (1) — 1 note");
  assert.deepEqual(surveySection(one).notes, ["src/a/old.js looks unused."]);
  const two = survey("charted", { tasks: ["a.01"], overview: "One moon.", findings: ["First.", "Second."] });
  assert.equal(surveySummary(two), "Survey ▸ a.01 (1) — 2 notes");
});

test("a missing overview file is said so", () => {
  assert.equal(surveySection(survey("charted", { tasks: ["a.01"], overview: null })).overview, "(the overview file is gone)");
});

test("a rejected survey lists every finding; concerns are headed as concerns", () => {
  const findings = ["First finding", "Second finding"];
  assert.deepEqual(surveySection(survey("rejected", { kind: "check", findings })), {
    kind: "rejected", heading: "Survey rejected", findings,
  });
  assert.deepEqual(surveySection(survey("rejected", { kind: "concerns", findings })), {
    kind: "rejected", heading: "Survey raised concerns", findings,
  });
});

test("nothing is shown for a survey that is none, in flight or adrift", () => {
  for (const status of ["none", "in_flight", "adrift"]) assert.equal(surveySection(survey(status)), null);
  for (const status of ["none", "in_flight", "rejected", "adrift"]) assert.equal(surveySummary(survey(status)), null);
});

test("asSurvey rejects a malformed value and tolerates missing optional fields", () => {
  for (const value of [null, "x", [], {}, { status: "planned" }]) assert.equal(asSurvey(value), null);
  assert.deepEqual(asSurvey({ status: "charted" }), {
    status: "charted", voyage_id: null, tasks: [], overview_path: null, findings: [], kind: null,
    reason: null, ship: null, stale: false, unrecorded: false, rejectionsInARow: 0, overview: null,
  });
  const filtered = asSurvey({ status: "rejected", tasks: ["a.01", 3, null], findings: [false, "kept", {}] });
  assert.deepEqual(filtered.tasks, ["a.01"]);
  assert.deepEqual(filtered.findings, ["kept"]);
});

test("asPlanetState still reads a state without the new fields", () => {
  const minimal = asPlanetState({ line: "x" });
  assert.equal(minimal.survey.status, "none");
  assert.equal(minimal.tasksFrom, "hand");
  assert.deepEqual(minimal.territory, []);
  const full = asPlanetState({
    line: "x", survey: { status: "charted", tasks: ["a.01"] }, tasksFrom: "survey", territory: ["a.01", 3, "a.02"],
  });
  assert.equal(full.survey.status, "charted");
  assert.deepEqual(full.survey.tasks, ["a.01"]);
  assert.equal(full.tasksFrom, "survey");
  assert.deepEqual(full.territory, ["a.01", "a.02"]);
});

test("a planet whose survey is adrift or rejected needs attention", () => {
  for (const status of ["adrift", "rejected"]) assert.equal(surveyNeedsAttention(asPlanetState({ line: "x", survey: { status } })), true);
  for (const status of ["none", "in_flight", "charted"]) assert.equal(surveyNeedsAttention(asPlanetState({ line: "x", survey: { status } })), false);
});

test("the page renders the survey section through the helpers", async () => {
  const [section, system, actions] = await Promise.all([
    readFile(path.join(root, "web", "src", "components", "PlanetSurvey.tsx"), "utf8"),
    readFile(path.join(root, "web", "src", "components", "SystemView.tsx"), "utf8"),
    readFile(path.join(root, "web", "src", "components", "PlanetActions.tsx"), "utf8"),
  ]);
  for (const copy of ["surveySection", "<details", "<pre"]) assert.ok(section.includes(copy));
  for (const copy of ["PlanetSurvey", "asSurvey", "surveyNeedsAttention"]) assert.ok(system.includes(copy));
  assert.match(actions, /import \{ planetActionsOf, planetCommand \} from "\.\.\/planets";/);
});

test("the built page contains the survey wording and styles", async () => {
  const assets = path.join(root, "dist", "web", "assets");
  const names = await readdir(assets);
  const bundle = (await Promise.all(names.filter((name) => name.endsWith(".js")).map((name) => readFile(path.join(assets, name), "utf8")))).join("\n");
  const css = (await Promise.all(names.filter((name) => name.endsWith(".css")).map((name) => readFile(path.join(assets, name), "utf8")))).join("\n");
  for (const copy of ["Send survey", "Survey rejected", "Survey raised concerns", "(the overview file is gone)"]) assert.ok(bundle.includes(copy), `built bundle is missing ${copy}`);
  assert.ok(css.includes("planet-survey"));
});
