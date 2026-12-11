import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const frontierSource = await readFile(path.join(root, "web", "src", "frontier.ts"), "utf8");
const labelsSource = await readFile(path.join(root, "web", "src", "labels.ts"), "utf8");
const typesSource = await readFile(path.join(root, "web", "src", "types.ts"), "utf8");
const temporary = await mkdtemp(path.join(os.tmpdir(), "aether-frontier-"));
let helpers;
try {
  await writeFile(path.join(temporary, "frontier.mts"), frontierSource
    .replace('"./types"', '"./types.mjs"').replace('"./labels"', '"./labels.mjs"'));
  await writeFile(path.join(temporary, "labels.mts"), labelsSource.replace('"./types"', '"./types.mjs"'));
  await writeFile(path.join(temporary, "types.mts"), typesSource);
  await writeFile(path.join(temporary, "tsconfig.json"), JSON.stringify({
    compilerOptions: { module: "esnext", target: "es2022", skipLibCheck: true, noCheck: true, outDir: "out" },
    files: ["frontier.mts", "labels.mts", "types.mts"],
  }));
  execFileSync(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(temporary, "tsconfig.json")]);
  helpers = await import(`${pathToFileURL(path.join(temporary, "out", "frontier.mjs"))}?v=${Date.now()}`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

const { expeditionSummary, frontierRows, isFrontierEvent, moved } = helpers;
const prospect = (id, extra = {}) => ({
  id, title: `Prospect ${id}`, purpose: "purpose", sector_id: null, builds_on: [], position: 0,
  state: "sighted", system_id: null, expedition_id: null, waits_for: [], actions: [], ...extra,
});

test("frontier rows preserve order and present sector and wait labels", () => {
  const rows = frontierRows({
    sectors: [{ id: "SEC-1", title: "First sector", goal: "goal", status: "open", prospects: 1, landed: 0 }],
    frontier: [
      prospect("P-1", { sector_id: "SEC-1", actions: ["open"] }),
      prospect("P-2", { sector_id: "SEC-X", actions: ["drop"] }),
      prospect("P-3", { waits_for: ["a", "b"] }),
    ],
    elsewhere: [],
  });
  assert.deepEqual(rows, [
    { id: "P-1", title: "Prospect P-1", sector: "First sector", waitsFor: "", actions: ["open"] },
    { id: "P-2", title: "Prospect P-2", sector: "SEC-X", waitsFor: "", actions: ["drop"] },
    { id: "P-3", title: "Prospect P-3", sector: null, waitsFor: "a, b", actions: [] },
  ]);
});

test("expedition summaries present current and returned expeditions", () => {
  assert.equal(expeditionSummary(null), null);
  const base = {
    id: "E-1", status: "out", set_out_ts: "2026-12-10T00:00:00Z", returned_ts: null,
    landed: 1, waiting_on_owner: ["choose a route"], line: "One prospect waits",
  };
  assert.deepEqual(expeditionSummary({ ...base, prospects: [
    { id: "P-1", title: "One", state: "opened", system_id: "SYS-1", put_back: null, waits_for: [], actions: ["open"] },
    { id: "P-2", title: "Two", state: "in_expedition", system_id: null, put_back: null, waits_for: [], actions: [] },
    { id: "P-3", title: "Three", state: "sighted", system_id: null, put_back: "later", waits_for: [], actions: ["put_back"] },
  ] }), {
    heading: "One prospect waits", waiting: ["choose a route"], rows: [
      { id: "P-1", title: "One", state: "open", system: "SYS-1", actions: ["open"] },
      { id: "P-2", title: "Two", state: "in the expedition", system: null, actions: [] },
      { id: "P-3", title: "Three", state: "put back — later", system: null, actions: ["put_back"] },
    ],
  });
  const returned = expeditionSummary({
    ...base, status: "returned", returned_ts: "2026-12-10T01:00:00Z", line: "The expedition returned",
    waiting_on_owner: [], prospects: [],
  });
  assert.equal(returned.heading, "The expedition returned");
  assert.deepEqual(returned.waiting, []);
});

test("moving swaps one neighbour without mutating the input", () => {
  const original = ["a", "b", "c"];
  const firstUp = moved(original, "a", -1);
  assert.deepEqual(firstUp, original);
  assert.notEqual(firstUp, original);
  assert.deepEqual(moved(original, "c", 1), original);
  assert.deepEqual(moved(original, "b", -1), ["b", "a", "c"]);
  assert.deepEqual(moved(original, "b", 1), ["a", "c", "b"]);
  assert.deepEqual(moved(original, "missing", -1), original);
  assert.deepEqual(original, ["a", "b", "c"]);
});

test("frontier event recognition covers every related event family", () => {
  for (const kind of [
    "sector.added", "sector.amended", "sector.closed", "prospect.sighted", "prospect.amended",
    "prospect.dropped", "prospect.opened", "prospect.put_back", "frontier.ordered",
    "expedition.set_out", "expedition.returned",
  ]) assert.equal(isFrontierEvent(kind), true, kind);
  for (const kind of ["system.created", "voyage.launched"]) assert.equal(isFrontierEvent(kind), false, kind);
});

test("checked ids are limited to the current listing without mutation", () => {
  const listed = ["a", "b", "c"];
  const checked = ["c", "gone", "a", "a"];
  assert.deepEqual(helpers.checkedIn(listed, checked), ["a", "c"]);
  assert.deepEqual(helpers.checkedIn(listed, ["gone"]), []);
  assert.deepEqual(helpers.checkedIn(listed, []), []);
  assert.deepEqual(helpers.checkedIn([], ["a"]), []);
  const all = helpers.checkedIn(listed, listed);
  assert.deepEqual(all, listed);
  assert.notEqual(all, listed);
  assert.deepEqual(listed, ["a", "b", "c"]);
  assert.deepEqual(checked, ["c", "gone", "a", "a"]);
});
