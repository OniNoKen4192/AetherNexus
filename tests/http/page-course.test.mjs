import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const courseSource = await readFile(path.join(root, "web", "src", "course.ts"), "utf8");
const typesSource = await readFile(path.join(root, "web", "src", "types.ts"), "utf8");
const temporary = await mkdtemp(path.join(os.tmpdir(), "aether-course-"));
let helpers;
try {
  await writeFile(path.join(temporary, "course.mts"), courseSource.replace('"./types"', '"./types.mjs"'));
  await writeFile(path.join(temporary, "types.mts"), typesSource);
  await writeFile(path.join(temporary, "tsconfig.json"), JSON.stringify({
    compilerOptions: { module: "esnext", target: "es2022", skipLibCheck: true, noCheck: true, outDir: "out" },
    files: ["course.mts", "types.mts"],
  }));
  execFileSync(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(temporary, "tsconfig.json")]);
  helpers = await import(`${pathToFileURL(path.join(temporary, "out", "course.mjs"))}?v=${Date.now()}`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

const { asCourse, courseActionsOf, courseButtons, plotCommand, replotCommand, setCommand, discardCommand, courseSummary, courseText } = helpers;
const emptyView = {
  status: "none",
  voyage_id: null,
  round: 0,
  provider: null,
  course: null,
  facts: null,
  notes: [],
  findings: [],
  unrecorded: false,
  ended: null,
  stale: null,
  dead: false,
  debrief_due: null,
  counts: { sighted: 0, changed: 0, dropped: 0, expedition: 0 },
};
const course = {
  debrief: "What was learned.",
  overview: "Travel farther.",
  sectors: [{ id: "SEC-1", title: "First reach", goal: "Find a route" }],
  prospects: [
    { id: "P-1", title: "First", purpose: "Build the first piece.", sector: null, buildsOn: [] },
    { id: "P-2", title: "Second", purpose: "Build the second piece." },
  ],
  drops: ["P-OLD"],
  order: ["P-1", "P-2"],
  expedition: { prospects: ["P-1"], why: "It clears the route." },
};
const facts = {
  expedition_id: "E-1",
  set_out: "2026-12-01T10:00:00Z",
  returned: "2026-12-02T11:00:00Z",
  prospects: [
    { id: "P-0", title: "Earlier", outcome: "landed", landed: "2026-12-02T09:00:00Z", shakedown: "passed", overruled: [], notes: 2 },
    { id: "P-X", title: "Delayed", outcome: "put_back", note: "Needs another pass." },
  ],
  splits: [{ from: "P-0", sighted: "P-0B", title: "Follow-up" }],
  tokens: [{ provider: "provider-one", input: 120, output: 45 }],
};
const fullView = {
  status: "ready",
  voyage_id: "V-1",
  round: 2,
  provider: "provider-one",
  course,
  facts,
  notes: ["Keep the route narrow."],
  findings: ["A finding."],
  unrecorded: true,
  ended: "2026-12-02T12:00:00Z",
  stale: "changed input",
  dead: false,
  debrief_due: "2026-12-03T00:00:00Z",
  counts: { sighted: 2, changed: 1, dropped: 1, expedition: 2 },
};

test("1: asCourse supplies the whole empty view for absent and invalid values", () => {
  assert.deepEqual(asCourse(undefined), emptyView);
  assert.deepEqual(asCourse(null), emptyView);
  assert.deepEqual(asCourse("x"), emptyView);
  assert.deepEqual(asCourse({}), emptyView);
});

test("2: asCourse preserves a full view and repairs every invalid or missing field", () => {
  assert.deepEqual(asCourse(fullView), fullView);
  assert.deepEqual(asCourse({ status: "rejected", findings: "x", counts: null }), { ...emptyView, status: "rejected" });
});

test("3: courseActionsOf accepts only known actions in their supplied order", () => {
  assert.deepEqual(courseActionsOf(null), []);
  assert.deepEqual(courseActionsOf({}), []);
  assert.deepEqual(courseActionsOf({ course_actions: "x" }), []);
  assert.deepEqual(courseActionsOf({ course_actions: ["set_course", "bogus", "plot_course"] }), ["set_course", "plot_course"]);
});

test("4: courseButtons uses the fixed order and exact labels for available actions", () => {
  assert.deepEqual(courseButtons(["discard_course", "replot_course", "set_course", "plot_course"]), [
    { action: "plot_course", label: "Plot course…" },
    { action: "set_course", label: "Set course" },
    { action: "replot_course", label: "Plot again…" },
    { action: "discard_course", label: "Discard" },
  ]);
  assert.deepEqual(courseButtons([]), []);
  assert.deepEqual(courseButtons(["plot_course"]), [{ action: "plot_course", label: "Plot course…" }]);
});

test("5: plotCommand trims text and omits the text key when empty", () => {
  assert.deepEqual(plotCommand("  hello  "), { name: "course.plot", body: { text: "hello" } });
  const empty = plotCommand("   ");
  assert.deepEqual(empty, { name: "course.plot", body: {} });
  assert.equal(Object.hasOwn(empty.body, "text"), false);
});

test("6: command helpers produce the exact replot set and discard requests", () => {
  assert.deepEqual(replotCommand("  smaller "), { name: "course.replot", body: { note: "smaller" } });
  assert.deepEqual(setCommand(), { name: "course.set", body: {} });
  assert.deepEqual(discardCommand(), { name: "course.discard", body: {} });
});

test("7: courseSummary describes every count and handles singular empty and absent courses", () => {
  assert.equal(courseSummary(fullView), "2 new prospects, 1 changed, 1 dropped, an expedition of 2");
  assert.equal(courseSummary({ ...fullView, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 } }), "1 new prospect");
  assert.equal(courseSummary({ ...fullView, counts: { sighted: 0, changed: 0, dropped: 0, expedition: 0 } }), "nothing changes");
  assert.equal(courseSummary({ ...fullView, course: null }), "");
});

test("8: courseText renders the full facts and orchestrator account in order", () => {
  assert.equal(courseText(fullView), [
    "Expedition E-1 set out 2026-12-01 and returned 2026-12-02.",
    "Earlier (P-0) landed 2026-12-02; the shakedown passed; 2 notes.",
    "Delayed (P-X) was put back: Needs another pass.",
    "Follow-up (P-0B) split from P-0.",
    "provider-one: 120 input tokens, 45 output tokens.",
    "",
    "Debrief",
    "What was learned.",
    "",
    "Overview",
    "Travel farther.",
    "",
    "Sector SEC-1: First reach — Find a route",
    "",
    "Prospect P-1: First",
    "Build the first piece.",
    "Sector: none",
    "Builds on: none",
    "",
    "Prospect P-2: Second",
    "Build the second piece.",
    "",
    "Drop: P-OLD",
    "",
    "Order: P-1, P-2",
    "",
    "Expedition: P-1",
    "Why: It clears the route.",
    "",
    "The orchestrator also noted:",
    "- Keep the route narrow.",
  ].join("\n"));
});

test("9: courseText keeps facts debrief and overview ordered and omits empty sections", () => {
  const text = courseText(fullView);
  assert.equal(text.indexOf("Expedition E-1"), 0);
  assert.equal(text.indexOf("Expedition E-1") < text.indexOf("Debrief"), true);
  assert.equal(text.indexOf("Debrief") < text.indexOf("Overview"), true);
  const minimal = {
    ...emptyView,
    status: "ready",
    course: {
      debrief: "",
      overview: "Only this.",
      sectors: [],
      prospects: [{ id: "P-3", title: "Third", purpose: "Do the work." }],
      drops: [],
      order: [],
      expedition: null,
    },
  };
  assert.equal(courseText(minimal), "Overview\nOnly this.\n\nProspect P-3: Third\nDo the work.");
});

test("10: absent course text ignores facts and problems wording credits the owner", () => {
  assert.equal(courseText({ ...fullView, course: null }), "");
  assert.equal(courseSummary({ ...fullView, course: null }), "");
  const problems = {
    ...fullView,
    facts: {
      ...facts,
      prospects: [{ id: "P-4", title: "Fourth", outcome: "landed", landed: "2026-12-04T00:00:00Z", shakedown: "problems", overruled: [{ finding: "x", note: "accepted" }], notes: 1 }],
      splits: [],
      tokens: [],
    },
    course: { ...course, debrief: "", overview: "", sectors: [], prospects: [], drops: [], order: [], expedition: null },
    notes: [],
  };
  assert.equal(courseText(problems), "Expedition E-1 set out 2026-12-01 and returned 2026-12-02.\nFourth (P-4) landed 2026-12-04; the shakedown had findings overruled by the owner; Overruled finding: x. Note: accepted. 1 notes.");
});

test("the galaxy's main-tree question is found among the decisions, and nothing else is", () => {
  const { courseTreeQuestion } = helpers;
  assert.equal(courseTreeQuestion(undefined), null);
  assert.equal(courseTreeQuestion([]), null);
  assert.equal(courseTreeQuestion([{ id: 3, kind: "main_tree_changed", target_kind: "system", target_id: "S-1" }, { id: 4, kind: "set_course", target_kind: "galaxy", target_id: "" }]), null);
  assert.equal(courseTreeQuestion([null, { id: "7", kind: "main_tree_changed", target_kind: "galaxy" }, { id: 9, kind: "main_tree_changed", target_kind: "galaxy", target_id: "" }]), 9);
});
