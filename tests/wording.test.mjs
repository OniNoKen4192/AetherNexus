// The job a ship does is a delivery. "Freighter" is a hull and a formation name in the catalogue, and the class of ships
// registered before migration 003; it is never the page's or the server's own word for the job.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
// Where the word is data: catalogue entries, old migrations, the legacy class map, and the ignored `fleet.freighters` config key.
const ALLOWED = ["src/core/catalogue/", "src/db/migrations/", "src/core/fleet.ts", "src/config/schema.ts"];

function files(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    return entry.isDirectory() ? files(rel) : [rel];
  });
}

test("no server or page source calls the job a freighter", () => {
  const offenders = [];
  for (const file of [...files("src"), ...files("web/src"), ...files("prompts")]) {
    if (ALLOWED.some((allowed) => file === allowed || file.startsWith(allowed))) continue;
    const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
    lines.forEach((line, index) => { if (/freighter/i.test(line)) offenders.push(`${file}:${index + 1}: ${line.trim().slice(0, 100)}`); });
  }
  assert.deepEqual(offenders, [], "say \"delivery\" (the job) or \"delivery ship\"; a freighter is one hull in the catalogue");
});

test("the allow-list is not stale: each allowed place still uses the word as data", () => {
  for (const allowed of ALLOWED) {
    const list = allowed.endsWith("/") ? files(allowed.slice(0, -1)) : [allowed];
    assert.ok(list.some((file) => /freighter/i.test(fs.readFileSync(path.join(root, file), "utf8"))), `${allowed} no longer needs to be allowed`);
  }
});

// The design's working words for the frontier and expeditions. The product has its own (sector, prospect, frontier,
// expedition): the working words are never shown, typed or used in the source, in any casing.
const WORKING_WORDS = /\b(sagas?|epics?|sprints?|backlogs?)\b/i;

test("no server, page or prompt source uses the design's working words", () => {
  const offenders = [];
  for (const file of [...files("src"), ...files("web/src"), ...files("prompts")]) {
    const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
    lines.forEach((line, index) => { if (WORKING_WORDS.test(line)) offenders.push(`${file}:${index + 1}: ${line.trim().slice(0, 100)}`); });
  }
  assert.deepEqual(offenders, [], "say sector, prospect, frontier or expedition");
});

test("the working-word rule finds a whole word in any casing and leaves longer words alone", () => {
  for (const line of ["the Backlog is long", "next SPRINT", "an epic.", "two sagas", "sprint-3"]) assert.match(line, WORKING_WORDS);
  for (const line of ["epicentre", "sprinting", "sprinter"]) assert.doesNotMatch(line, WORKING_WORDS);
});
