import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const temporary = await mkdtemp(path.join(os.tmpdir(), "aether-traffic-"));
let trafficModule, planetsModule, labelsModule;
try {
  for (const name of ["traffic", "planets", "labels", "types"]) {
    const source = await readFile(path.join(root, "web", "src", `${name}.ts`), "utf8");
    await writeFile(path.join(temporary, `${name}.mts`), source.replaceAll('"./types"', '"./types.mjs"').replaceAll('"./traffic"', '"./traffic.mjs"'));
  }
  await writeFile(path.join(temporary, "tsconfig.json"), JSON.stringify({ compilerOptions: { module: "esnext", target: "es2022", skipLibCheck: true, noCheck: true, outDir: "out" }, files: ["traffic.mts", "planets.mts", "labels.mts", "types.mts"] }));
  execFileSync(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(temporary, "tsconfig.json")]);
  const stamp = Date.now();
  trafficModule = await import(`${pathToFileURL(path.join(temporary, "out", "traffic.mjs"))}?v=${stamp}`);
  planetsModule = await import(`${pathToFileURL(path.join(temporary, "out", "planets.mjs"))}?v=${stamp}`);
  labelsModule = await import(`${pathToFileURL(path.join(temporary, "out", "labels.mjs"))}?v=${stamp}`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

const { asStop, stopBanner, stopMarker, trafficActionsOf, trafficCommand } = trafficModule;
const sample = { target_kind: "system", target_id: "S-x", task_id: null, note: "wrong auth model", since: "now" };

test("asStop accepts a stop and rejects anything else", () => {
  assert.deepEqual(asStop(sample), sample);
  assert.deepEqual(asStop({ ...sample, task_id: undefined }), { ...sample, task_id: null });
  for (const value of [null, "x", {}, { ...sample, target_kind: "ship" }, { ...sample, note: 3 }]) assert.equal(asStop(value), null);
});

test("the banner names the target, the time and the note, and has no dash without a note", () => {
  const time = () => "14:02";
  assert.equal(stopBanner(sample, time), "Ground stop: system 'S-x' (since 14:02) — wrong auth model");
  assert.equal(stopBanner({ ...sample, note: "" }, time), "Ground stop: system 'S-x' (since 14:02)");
  assert.match(stopBanner({ ...sample, target_kind: "planet", target_id: "S-x/Hyperion" }, time), /planet 'Hyperion'/);
  assert.match(stopBanner({ ...sample, target_kind: "moon", task_id: "T1" }, time), /moon T1/);
  assert.match(stopBanner({ ...sample, target_kind: "galaxy", target_id: "" }, time), /all traffic/);
});

test("the marker says where the stop sits", () => {
  assert.equal(stopMarker(sample, "system", "S-x"), "ground stop");
  assert.equal(stopMarker(sample, "planet", "S-x/P"), "ground stop on the system");
  assert.equal(stopMarker({ ...sample, target_kind: "planet", target_id: "S-x/P" }, "moon", "M1"), "ground stop on the planet");
  assert.equal(stopMarker({ ...sample, target_kind: "galaxy", target_id: "" }, "system", "S-x"), "ground stop on all traffic");
});

test("the commands carry target, id and note", () => {
  assert.deepEqual(trafficCommand("stop_traffic", "planet", "S-x/Hyperion", " why "), { name: "traffic.stop", body: { target: "planet", id: "S-x/Hyperion", note: "why" }, label: "Ground stop" });
  assert.deepEqual(trafficCommand("stop_traffic", "planet", "P", " "), { name: "traffic.stop", body: { target: "planet", id: "P" }, label: "Ground stop" });
  assert.deepEqual(trafficCommand("stop_traffic", "galaxy", null), { name: "traffic.stop", body: { target: "galaxy" }, label: "Ground stop" });
  assert.deepEqual(trafficCommand("resume_traffic", "moon", "T1"), { name: "traffic.resume", body: { target: "moon", id: "T1" }, label: "Lift" });
});

test("trafficActionsOf ignores anything that is not a traffic action", () => {
  assert.deepEqual(trafficActionsOf({ traffic_actions: ["resume_traffic", "send", 3] }), ["resume_traffic"]);
  assert.deepEqual(trafficActionsOf({}), []);
  assert.deepEqual(trafficActionsOf({ traffic_actions: "resume_traffic" }), []);
});

test("asPlanetState keeps stopped", () => {
  assert.deepEqual(planetsModule.asPlanetState({ line: "x", stopped: sample })?.stopped, sample);
  assert.equal(planetsModule.asPlanetState({ line: "x" })?.stopped, null);
  assert.equal(planetsModule.asPlanetState({ line: "x", stopped: {} })?.stopped, null);
});

test("statusText words recalled", () => assert.equal(labelsModule.statusText("recalled"), "recalled"));

test("the marker reads the same from a planet and from a moon", () => {
  const systemStop = { target_kind: "system", target_id: "S-x", task_id: null, note: "", since: "now" };
  const galaxyStop = { target_kind: "galaxy", target_id: "", task_id: null, note: "", since: "now" };
  const planetStop = { target_kind: "planet", target_id: "S-x/P", task_id: null, note: "", since: "now" };
  const moonStop = { target_kind: "moon", target_id: "M1", task_id: "T1", note: "wrong auth model", since: "now" };

  assert.equal(stopMarker(systemStop, "moon", "M1"), "ground stop on the system");
  assert.equal(stopMarker(galaxyStop, "planet", "S-x/P"), "ground stop on all traffic");
  assert.equal(stopMarker(galaxyStop, "moon", "M1"), "ground stop on all traffic");
  assert.equal(stopMarker(galaxyStop, "galaxy", ""), "ground stop");
  assert.equal(stopMarker(planetStop, "planet", "S-x/P"), "ground stop");
  assert.equal(stopMarker(moonStop, "moon", "M1"), "ground stop");
  assert.equal(stopMarker(moonStop, "moon", "M2"), "ground stop on the moon");
  assert.equal(stopMarker({ ...systemStop, target_id: "X" }, "planet", "X"), "ground stop on the system");
});

test("asStop keeps the task id of a moon stop", () => {
  const moonStop = { target_kind: "moon", target_id: "M1", task_id: "T1", note: "wrong auth model", since: "now" };
  const keyless = { target_kind: "system", target_id: "S-x", note: "", since: "now" };

  assert.deepEqual(asStop(moonStop), moonStop);
  assert.deepEqual(asStop(keyless), { ...keyless, task_id: null });
  for (const value of [{ ...moonStop, task_id: 7 }, { ...moonStop, since: 1 }, { ...moonStop, target_id: null }, [], [moonStop]]) {
    assert.equal(asStop(value), null);
  }
});

test("asPlanetState reads a stop exactly as asStop does", () => {
  const systemStop = { target_kind: "system", target_id: "S-x", task_id: null, note: "", since: "now" };
  const moonStop = { target_kind: "moon", target_id: "M1", task_id: "T1", note: "wrong auth model", since: "now" };
  const keyless = { target_kind: "system", target_id: "S-x", note: "", since: "now" };
  const values = [systemStop, moonStop, keyless, { ...moonStop, task_id: 7 }, { ...moonStop, target_kind: "ship" }, { ...moonStop, note: 3 }, null, "x", {}, [], undefined];

  for (const value of values) {
    assert.deepEqual(planetsModule.asPlanetState({ line: "x", stopped: value }).stopped, asStop(value));
  }
  assert.deepEqual(planetsModule.asPlanetState({ line: "x", stopped: moonStop }).stopped, moonStop);
});

test("a moon stop without a task id is named by its moon id", () => {
  const galaxyStop = { target_kind: "galaxy", target_id: "", task_id: null, note: "", since: "now" };
  const planetStop = { target_kind: "planet", target_id: "S-x/P", task_id: null, note: "", since: "now" };
  const moonStop = { target_kind: "moon", target_id: "M1", task_id: "T1", note: "wrong auth model", since: "now" };
  const time = () => "14:02";

  assert.equal(stopBanner({ ...moonStop, task_id: null, note: "" }, time), "Ground stop: moon M1 (since 14:02)");
  assert.equal(stopBanner(moonStop, time), "Ground stop: moon T1 (since 14:02) — wrong auth model");
  assert.equal(stopBanner({ ...planetStop, target_id: "Hyperion" }, time), "Ground stop: planet 'Hyperion' (since 14:02)");
  assert.equal(stopBanner(galaxyStop, time), "Ground stop: all traffic (since 14:02)");
});

test("a stop or a lift is a traffic event; nothing else is", () => {
  // The store reloads the open moon on these two kinds: a stop on a system carries no task id, yet covers the moon.
  assert.equal(trafficModule.isTrafficEvent("traffic.stopped"), true);
  assert.equal(trafficModule.isTrafficEvent("traffic.resumed"), true);
  for (const kind of ["voyage.recalled", "traffic", "moon.assigned", ""]) assert.equal(trafficModule.isTrafficEvent(kind), false);
});
