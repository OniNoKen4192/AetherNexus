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

// What a Claude Code session reads to be the orchestrator: shown words, so the same rules as the page and the prompts.
const ORCHESTRATOR_FILES = () => [...files("skills/orchestrator"), "commands/nexus-hq.md"];

test("no server or page source calls the job a freighter", () => {
  const offenders = [];
  for (const file of [...files("src"), ...files("web/src"), ...files("prompts"), ...ORCHESTRATOR_FILES()]) {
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
  for (const file of [...files("src"), ...files("web/src"), ...files("prompts"), ...ORCHESTRATOR_FILES()]) {
    const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
    lines.forEach((line, index) => { if (WORKING_WORDS.test(line)) offenders.push(`${file}:${index + 1}: ${line.trim().slice(0, 100)}`); });
  }
  assert.deepEqual(offenders, [], "say sector, prospect, frontier or expedition");
});

test("the working-word rule finds a whole word in any casing and leaves longer words alone", () => {
  for (const line of ["the Backlog is long", "next SPRINT", "an epic.", "two sagas", "sprint-3"]) assert.match(line, WORKING_WORDS);
  for (const line of ["epicentre", "sprinting", "sprinter"]) assert.doesNotMatch(line, WORKING_WORDS);
});

// A course has its own verbs: the orchestrator plots it; the owner sets it, has it plotted again or discards it.
// The words of the other flights (a map is drawn and approved, a planet surveyed, its moons charted) and "propose" are not a course's.
const COURSE_FILES = [
  ...files("src/server/commands").filter((file) => /\/course[^/]*\.ts$/.test(file)),
  "src/validate/course-check.ts", "prompts/course.md", "web/src/course.ts", "web/src/components/Course.tsx",
];
const OTHER_FLIGHTS = /\b(draw|draws|drawn|drawing|drew|survey|surveys|surveyed|surveying|chart|charts|charted|charting|approve|approves|approved|approval|approving|propose|proposes|proposed|proposal|proposals|proposing)\b/i;
// Lines that name another command by its own word, by exact phrase.
const COURSE_ALLOWED = ["approve the map"];

test("the course's files use the course's own verbs", () => {
  const offenders = [];
  for (const file of COURSE_FILES) {
    if (!fs.existsSync(path.join(root, file))) continue;
    const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
    lines.forEach((line, index) => {
      const rest = COURSE_ALLOWED.reduce((text, phrase) => text.split(phrase).join(""), line);
      if (OTHER_FLIGHTS.test(rest)) offenders.push(`${file}:${index + 1}: ${line.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(offenders, [], "a course is plotted, set, plotted again or discarded");
});

test("the course-verb rule finds whole words in any casing and leaves an allowed phrase and longer words alone", () => {
  for (const line of ["the course was Drawn", "approve it", "a proposal", "charted"]) assert.match(line, OTHER_FLIGHTS);
  for (const line of ["withdrawal", "chartreuse", "plotted"]) assert.doesNotMatch(line, OTHER_FLIGHTS);
  assert.doesNotMatch("approve the map of One".split(COURSE_ALLOWED[0]).join(""), OTHER_FLIGHTS);
});

// The skill tells a session which commands to run: each must be one the terminal has.
test("the orchestrator's skill names only commands the CLI has", () => {
  const skill = fs.readFileSync(path.join(root, "skills/orchestrator/SKILL.md"), "utf8");
  const cli = fs.readFileSync(path.join(root, "src/cli/run.ts"), "utf8");
  const named = [...skill.matchAll(/`nexus ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?/g)].map((match) => [match[1], match[2]]);
  assert.ok(named.length >= 10, "the skill names its commands in code spans");
  const missing = named.filter(([first, second]) => !new RegExp(`^  ${first}${second ? ` ${second}` : ""}( |$)`, "m").test(cli)).map((words) => `nexus ${words.filter(Boolean).join(" ")}`);
  assert.deepEqual(missing, []);
});

// A flight command is its own flight: the terminal stays with it until the ship is back, and ending the process
// loses the flight. The skill must name every one, so a session starts it in the background and never ends it.
test("the orchestrator's skill names every command that flies until its ship returns", () => {
  const skill = fs.readFileSync(path.join(root, "skills/orchestrator/SKILL.md"), "utf8");
  const section = skill.split(/^## /m).find((part) => part.startsWith("Flights"));
  assert.ok(section, "the skill has a Flights section");
  const cli = fs.readFileSync(path.join(root, "src/cli/run.ts"), "utf8");
  const flights = []; let waiting = [];
  for (const chunk of cli.split(/\n    case "/).slice(1)) {
    waiting.push(chunk.slice(0, chunk.indexOf("\"")));
    if (chunk.slice(chunk.indexOf(":") + 1).trim() === "") continue;
    if (chunk.includes("interruptible(")) flights.push(...waiting);
    waiting = [];
  }
  assert.ok(flights.length >= 9, `found ${flights.join(", ")}`);
  assert.deepEqual(flights.filter((command) => !section.includes(`\`nexus ${command}`)), []);
  assert.match(section, /background/);
});
