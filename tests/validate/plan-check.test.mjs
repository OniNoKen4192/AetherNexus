// The survey reply parser and the plan check (design §4.2, §4.3). Pure functions: text in, findings out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSurvey, planCheck } from "../../dist/validate/plan-check.js";
import { parseSpec } from "../../dist/validate/spec.js";
import { surveyReply, surveySpec } from "../fixtures/survey.mjs";

const spec = (taskId, opts) => ({ taskId, text: surveySpec(taskId, opts) });
const input = (over = {}) => ({
  streamId: "a", territory: ["src/a/**"], others: [{ streamId: "b", territory: ["src/b/**", "src/a/shared/**"] }],
  maxTasks: 12, tiers: [], taken: () => false,
  routing: { security_routed: ["src/a/auth.ts"], do_not_touch: ["src/a/.env"] },
  pipeline: { plans_dir: "docs/plans", tasks_dir: "docs/tasks", ledger: "docs/ledger.md" },
  ...over,
});
const check = (specs, over) => planCheck(parseSurvey(surveyReply({ specs })), input(over));
const good = () => [spec("a.01"), spec("a.02", { deps: ["a.01"] })];

// ---- the parser ----

test("a plain reply gives its status, overview and specs in order", () => {
  const p = parseSurvey(surveyReply({ specs: good(), overview: "First the parser,\nthen the cache." }));
  assert.equal(p.status, "CHARTED"); assert.equal(p.overview, "First the parser,\nthen the cache."); assert.equal(p.concerns, "");
  assert.deepEqual(p.specs.map((s) => s.taskId), ["a.01", "a.02"]);
  assert.deepEqual(p.findings, []);
  for (const s of p.specs) { assert.ok(s.text.startsWith("# TASK: ")); assert.ok(s.text.endsWith("\n") && !s.text.endsWith("\n\n")); assert.equal(parseSpec(s.text).taskId, s.taskId); }
});

test("a reply in CRLF, or wrapped in one code fence, or with a fence round each spec, parses to the same specs", () => {
  const plain = surveyReply({ specs: good() }); const want = parseSurvey(plain);
  assert.deepEqual(parseSurvey(plain.replaceAll("\n", "\r\n")), want, "CRLF");
  assert.deepEqual(parseSurvey("```\n" + plain + "```\n"), want, "one fence round the reply");
  assert.deepEqual(parseSurvey("```text\n" + plain + "\n```"), want, "a fence with a language");
  const fenced = surveyReply({ specs: good().map((s) => ({ taskId: s.taskId, text: "```markdown\n" + s.text + "```\n" })) });
  assert.deepEqual(parseSurvey(fenced), want, "a fence round each spec");
  // the acceptance command's own fence, inside the spec, is left alone
  assert.match(want.specs[0].text, /```bash\nnode -e "process\.exit\(0\)"\n```/);
});

test("a spec block cut short is a finding that names it, and the block is not a spec", () => {
  const whole = surveyReply({ specs: good() });
  const cut = whole.slice(0, whole.lastIndexOf("=== END SPEC ==="));
  const p = parseSurvey(cut);
  assert.deepEqual(p.findings, ["spec block a.02 has no end marker (the reply was cut short)"]);
  assert.deepEqual(p.specs.map((s) => s.taskId), ["a.01"]);
  assert.deepEqual(planCheck(p, input()), p.findings);
});

test("a spec header inside an open block is a finding", () => {
  const text = ["SURVEY: CHARTED", "=== SPEC a.01 ===", surveySpec("a.01"), "=== SPEC a.02 ===", surveySpec("a.02"), "=== END SPEC ==="].join("\n");
  const p = parseSurvey(text);
  assert.deepEqual(p.findings, ["spec block a.02 starts inside spec block a.01"]);
  assert.deepEqual(p.specs.map((s) => s.taskId), ["a.02"]);
});

test("an unknown === line is a finding, an end marker with nothing open too", () => {
  const p = parseSurvey(["SURVEY: CHARTED", "=== NOTES ===", "x", "=== END SPEC ===", "=== SPEC a.01 ===", surveySpec("a.01"), "=== END SPEC ==="].join("\n"));
  assert.deepEqual(p.findings, ["unknown marker line: === NOTES ===", "unknown marker line: === END SPEC ==="]);
  assert.equal(p.specs.length, 1);
  // a markdown rule or a setext underline is not a marker
  assert.deepEqual(parseSurvey("SURVEY: CHARTED\n=== OVERVIEW ===\nTitle\n=====\n===\n").findings, []);
});

test("an overview or concerns marker inside an open spec block means the block was cut short", () => {
  const p = parseSurvey(["SURVEY: CONCERNS", "=== SPEC a.01 ===", surveySpec("a.01"), "=== CONCERNS ===", "needs src/b/x.js"].join("\n"));
  assert.deepEqual(p.findings, ["spec block a.01 has no end marker (the reply was cut short)"]);
  assert.equal(p.concerns, "needs src/b/x.js");
});

test("prose before the status line, between the blocks and after the last block is ignored", () => {
  const plain = surveyReply({ specs: good() });
  const chatty = "Here is my survey.\n\n" + plain.replace("=== SPEC a.02 ===", "Next task:\n\n=== SPEC a.02 ===") + "\nThat is all. Good luck!\n";
  assert.deepEqual(parseSurvey(chatty), parseSurvey(plain));
});

test("a status line inside a spec block is that spec's text and decides nothing", () => {
  const inside = [{ taskId: "a.01", text: surveySpec("a.01") + "\nSURVEY: CHARTED\n" }];
  const p = parseSurvey(surveyReply({ status: null, specs: inside }));
  assert.equal(p.status, null); assert.deepEqual(p.findings, ["no status line"]);
  assert.ok(p.specs[0].text.includes("SURVEY: CHARTED"), "the spec keeps its own line");
  const q = parseSurvey(surveyReply({ status: "CONCERNS", specs: inside, concerns: "needs src/b/x.js" }));
  assert.equal(q.status, "CONCERNS"); assert.deepEqual(q.findings, []);
});

test("two status lines that disagree are a finding; the same one twice is not, and neither is part of a section", () => {
  const p = parseSurvey(surveyReply({ specs: good(), concerns: "needs src/b/x.js" }) + "SURVEY: CONCERNS\n");
  assert.equal(p.status, "CHARTED"); assert.deepEqual(p.findings, ["the reply has two status lines that disagree"]);
  assert.equal(p.concerns, "needs src/b/x.js");
  const q = parseSurvey(surveyReply({ specs: good(), concerns: "a note" }) + "SURVEY: CHARTED\n");
  assert.deepEqual(q.findings, []); assert.equal(q.concerns, "a note");
});

test("a spec that brings its own Amendments section is refused, however the heading is written", () => {
  const withSection = (heading) => [{ taskId: "a.01", text: surveySpec("a.01") + `\n${heading}\n\n- A1: the cache was dropped.\n` }];
  for (const heading of ["## Amendments", "## amendments", "## Amendments (created at first use)"]) {
    assert.deepEqual(check(withSection(heading)), ["a.01: a new spec must not have an Amendments section"], heading);
  }
  assert.deepEqual(check([{ taskId: "a.01", text: surveySpec("a.01") + "\nSee the amendments to the mission.\n" }]), []);
});

test("a concerns reply carries its concerns and no finding", () => {
  const p = parseSurvey(surveyReply({ status: "CONCERNS", specs: [], concerns: "The mission needs src/b/api.js.\nIt is outside the territory." }));
  assert.equal(p.status, "CONCERNS"); assert.equal(p.concerns, "The mission needs src/b/api.js.\nIt is outside the territory."); assert.deepEqual(p.findings, []);
});

test("no status line is one finding; a status inside a sentence does not count", () => {
  assert.deepEqual(parseSurvey(surveyReply({ status: null, specs: good() })).findings, ["no status line"]);
  const p = parseSurvey("I would say SURVEY: CHARTED here.\n" + surveyReply({ status: null, specs: good() }));
  assert.equal(p.status, null); assert.deepEqual(p.findings, ["no status line"]);
  assert.equal(parseSurvey("").status, null);
});

// ---- the ten rules ----

test("a three-task survey with a dependency chain on one file passes", () => {
  const specs = [spec("a.01", { touch: ["src/a/core.js"] }), spec("a.02", { touch: ["src/a/core.js", "src/a/two.js"], deps: ["a.01"] }), spec("a.03", { touch: ["src/a/core.js"], deps: ["a.02"] })];
  assert.deepEqual(check(specs), []);
});

test("rule 1: at least one task, at most planning.max_tasks", () => {
  assert.deepEqual(check([]), ["the survey charted no task"]);
  const three = [spec("a.01"), spec("a.02"), spec("a.03")];
  assert.deepEqual(check(three, { maxTasks: 2 }), ["the survey charted 3 tasks; the limit is 2 (planning.max_tasks)"]);
  assert.deepEqual(check(three, { maxTasks: 3 }), []);
});

test("rule 2: the task id is in the spec, equals its block, has the stream's form, is charted once and is free", () => {
  assert.deepEqual(check([spec("a.01", { drop: ["taskId"] })]), ["a.01: the spec has no Task ID"]);
  assert.deepEqual(check([spec("a.01", { taskIdInside: "a.07" })]), ["a.01: the spec's Task ID is 'a.07'"]);
  for (const bad of ["b.01", "a.1", "a-01", "a.01x", "A.01", "a.b.01"]) {
    assert.deepEqual(check([spec(bad, { touch: ["src/a/x.js"] })]), [`${bad}: a task id must be a.<nn>`], bad);
  }
  assert.deepEqual(check([spec("a.100", { touch: ["src/a/x.js"] })]), [], "more than two digits is fine");
  assert.deepEqual(check([spec("a.01"), spec("a.01", { touch: ["src/a/other.js"] })]), ["a.01: charted twice"]);
  assert.deepEqual(check(good(), { taken: (id) => id === "a.02" }), ["a.02: already assigned elsewhere"]);
  assert.deepEqual(check([spec("a.01", { touch: [] })]), ["a.01: the Touch list is empty"]);
});

test("rule 2: a stream id with a dot or a regex character is matched literally", () => {
  assert.deepEqual(planCheck(parseSurvey(surveyReply({ specs: [spec("a.b.01", { touch: ["src/a/x.js"] })] })), input({ streamId: "a.b" })), []);
  assert.deepEqual(planCheck(parseSurvey(surveyReply({ specs: [spec("axb.01", { touch: ["src/a/x.js"] })] })), input({ streamId: "a.b" })), ["axb.01: a task id must be a.b.<nn>"]);
});

test("rule 3: Objective, Files/Touch, an Acceptance test command and Report Format are mandatory", () => {
  assert.deepEqual(check([spec("a.01", { drop: ["objective"] })]), ["a.01: no Objective"]);
  assert.deepEqual(check([spec("a.01", { drop: ["files"] })]), ["a.01: the Touch list is empty", "a.01: no Files/Touch section"]);
  assert.deepEqual(check([spec("a.01", { drop: ["acceptance"] })]), ["a.01: no Acceptance test command"]);
  assert.deepEqual(check([spec("a.01", { drop: ["command"] })]), ["a.01: no Acceptance test command"], "an Acceptance section with no fenced command");
  assert.deepEqual(check([spec("a.01", { drop: ["report"] })]), ["a.01: no Report Format"]);
});

test("rule 3: an empty fenced block is no test command, and a fence elsewhere in the spec does not count", () => {
  const empty = surveySpec("a.01").replace("node -e \"process.exit(0)\"", "   ");
  assert.deepEqual(check([{ taskId: "a.01", text: empty }]), ["a.01: no Acceptance test command"]);
  const elsewhere = surveySpec("a.01", { drop: ["command"] }).replace("## Objective", "## Objective\n```js\nconst x = 1;\n```");
  assert.deepEqual(check([{ taskId: "a.01", text: elsewhere }]), ["a.01: no Acceptance test command"]);
});

test("rule 4: a Touch entry is one plain file path", () => {
  for (const bad of ["src/a/*.js", "src/a/**", "src/a/x?.js", "src/a/[x].js", "src/a/{x,y}.js", "src/a/lib/", "src/a/lib\\"]) {
    assert.deepEqual(check([spec("a.01", { touch: [bad] })]), [`a.01: Touch entry '${bad}' is not a plain file path`], bad);
  }
  const folder = check([spec("a.01", { touch: ["src/a/lib", "src/a/lib/x.js"] })]);
  assert.deepEqual(folder, ["a.01: Touch entry 'src/a/lib' is a folder of 'src/a/lib/x.js'"]);
  const across = check([spec("a.01", { touch: ["src/a/Lib"] }), spec("a.02", { touch: ["src/a/lib/x.js"], deps: ["a.01"] })]);
  assert.deepEqual(across, ["a.01: Touch entry 'src/a/Lib' is a folder of 'src/a/lib/x.js'"], "anywhere in the reply, whatever the case");
  assert.deepEqual(check([spec("a.01", { touch: ["src/a/lib.js", "src/a/lib.json"] })]), [], "a shared name prefix is not a folder");
});

test("rule 4: an absolute path and a path with .. are findings; backslashes and ./ are normalised first", () => {
  for (const bad of ["/etc/passwd", "C:/x/y.js", "../outside.js", "src/a/../b/x.js"]) {
    assert.deepEqual(check([spec("a.01", { touch: [bad] })]), [`a.01: Touch entry '${bad}' is not a plain file path`], bad);
  }
  assert.deepEqual(check([spec("a.01", { touch: ["src\\a\\x.js", "./src/a/y.js"] })]), []);
});

test("rule 5: every Touch path is inside the planet's territory", () => {
  assert.deepEqual(check([spec("a.01", { touch: ["src/a/x.js", "docs/a.md"] })]), ["a.01: 'docs/a.md' is outside the territory of stream a"]);
  assert.deepEqual(check([spec("a.01", { touch: ["SRC/A/x.js"] })]), [], "matching ignores case, as the gate's does");
  assert.deepEqual(check([spec("a.01", { touch: ["src/a/x.js"] })], { territory: [] }), ["a.01: 'src/a/x.js' is outside the territory of stream a"]);
});

test("rule 6: no Touch path is in another planet's territory", () => {
  assert.deepEqual(check([spec("a.01", { touch: ["src/a/shared/x.js"] })]), ["a.01: 'src/a/shared/x.js' is in the territory of stream b"]);
  // outside its own and inside another's: both are said
  assert.deepEqual(check([spec("a.01", { touch: ["src/b/x.js"] })]), ["a.01: 'src/b/x.js' is outside the territory of stream a", "a.01: 'src/b/x.js' is in the territory of stream b"]);
});

test("rule 7: no pipeline file, nothing security-routed, nothing that must not be touched", () => {
  const wide = { territory: ["**"], others: [] };
  assert.deepEqual(check([spec("a.01", { touch: ["docs/tasks/a.99.md"] })], wide), ["a.01: 'docs/tasks/a.99.md' is a pipeline file"]);
  assert.deepEqual(check([spec("a.01", { touch: ["docs/plans/p.md"] })], wide), ["a.01: 'docs/plans/p.md' is a pipeline file"]);
  assert.deepEqual(check([spec("a.01", { touch: ["docs/ledger.md"] })], wide), ["a.01: 'docs/ledger.md' is a pipeline file"]);
  assert.deepEqual(check([spec("a.01", { touch: ["src/a/auth.ts"] })]), ["a.01: 'src/a/auth.ts' is security-routed (src/a/auth.ts)"]);
  assert.deepEqual(check([spec("a.01", { touch: ["src/a/.env"] })]), ["a.01: 'src/a/.env' must not be touched (src/a/.env)"]);
});

test("rule 8: Depends on names only tasks of this survey, and closes no cycle", () => {
  assert.deepEqual(check([spec("a.01", { deps: ["b.01"] })]), ["a.01: depends on 'b.01', which is not in this survey"]);
  assert.deepEqual(check([spec("a.01", { deps: ["a.02"] }), spec("a.02", { deps: ["a.01"] })]), ["dependency cycle: a.01 → a.02 → a.01"]);
  assert.deepEqual(check([spec("a.01", { deps: ["a.01"] })]), ["dependency cycle: a.01 → a.01"]);
  assert.deepEqual(check([spec("a.01"), spec("a.02", { deps: ["a.03"] }), spec("a.03", { deps: ["a.04"] }), spec("a.04", { deps: ["a.02"] })]), ["dependency cycle: a.02 → a.03 → a.04 → a.02"]);
});

test("rule 9: two tasks on one file must be ordered", () => {
  const same = { touch: ["src/a/core.js"] };
  assert.deepEqual(check([spec("a.01", same), spec("a.02", same)]), ["'src/a/core.js' is touched by a.01 and a.02, which are not ordered"]);
  assert.deepEqual(check([spec("a.01", same), spec("a.02", { ...same, deps: ["a.01"] })]), []);
});

test("rule 9: ordered through a third task is enough; two spellings of one file are the same path", () => {
  const through = [spec("a.01", { touch: ["src/a/core.js"] }), spec("a.02", { deps: ["a.01"] }), spec("a.03", { touch: ["src/a/core.js"], deps: ["a.02"] })];
  assert.deepEqual(check(through), []);
  const spelled = [spec("a.01", { touch: ["src/a/core.js"] }), spec("a.02", { touch: [".\\SRC\\A\\core.js"] })];
  assert.deepEqual(check(spelled), ["'src/a/core.js' is touched by a.01 and a.02, which are not ordered"]);
  // three unordered tasks on one file: every pair is named
  const three = [1, 2, 3].map((n) => spec(`a.0${n}`, { touch: ["src/a/core.js"] }));
  assert.equal(check(three).length, 3);
});

test("rule 10: the Model hint is a tier of the implement provider, never keep, and absent when there are no tiers", () => {
  const tiers = { tiers: ["sol", "terra"] };
  assert.deepEqual(check([spec("a.01", { hint: "terra" })], tiers), []);
  assert.deepEqual(check([spec("a.01", { hint: "luna" })], tiers), ["a.01: Model hint 'luna' is not one of sol, terra"]);
  assert.deepEqual(check([spec("a.01")], tiers), ["a.01: no Model hint (one of sol, terra)"]);
  assert.deepEqual(check([spec("a.01", { hint: "keep" })], tiers), ["a.01: Model hint 'keep' cannot be delivered"]);
  assert.deepEqual(check([spec("a.01", { hint: "KEEP" })]), ["a.01: Model hint 'keep' cannot be delivered"], "whatever the case, with or without tiers");
  assert.deepEqual(check([spec("a.01", { hint: "sol" })]), ["a.01: Model hint 'sol' but the implement provider has no tiers"]);
  assert.deepEqual(check([spec("a.01")]), []);
});

test("rule 10: an empty Model hint line is a finding (the spec parser would read the next line as the hint)", () => {
  assert.deepEqual(check([spec("a.01", { hintLine: "- **Model hint**: " })]), ["a.01: the Model hint line is empty — leave the line out"]);
  assert.deepEqual(check([spec("a.01", { hintLine: "- **Model hint**:" })], { tiers: ["sol"] }), ["a.01: the Model hint line is empty — leave the line out"]);
});

test("all findings are collected, in rule order, not just the first", () => {
  const specs = [spec("a.01", { drop: ["report"], touch: ["docs/x.md"], hint: "sol" }), spec("a.02", { deps: ["a.09"] })];
  assert.deepEqual(check(specs), [
    "a.01: no Report Format",
    "a.01: 'docs/x.md' is outside the territory of stream a",
    "a.02: depends on 'a.09', which is not in this survey",
    "a.01: Model hint 'sol' but the implement provider has no tiers",
  ]);
});

test("the reply's own findings come first, and the rules still run on what was read", () => {
  const whole = surveyReply({ specs: [spec("a.01", { touch: ["docs/x.md"] }), spec("a.02")] });
  const cut = whole.slice(0, whole.lastIndexOf("=== END SPEC ==="));
  assert.deepEqual(planCheck(parseSurvey(cut), input()), ["spec block a.02 has no end marker (the reply was cut short)", "a.01: 'docs/x.md' is outside the territory of stream a"]);
});

// ---- found by the whole-branch review ----

test("a marker line that is decorated, indented or run together is a finding, never dropped as prose", () => {
  const second = surveySpec("a.02", { deps: ["a.01"] });
  const cases = [
    ["**=== SPEC a.02 ===**", "**=== END SPEC ===**"],
    ["  === SPEC a.02 ===", "  === END SPEC ==="],
    ["===SPEC a.02===", "===END SPEC==="],
  ];
  for (const [open, close] of cases) {
    const raw = `${surveyReply({ specs: [spec("a.01")] })}\n${open}\n${second}\n${close}\n`;
    const parsed = parseSurvey(raw);
    assert.ok(parsed.findings.includes(`unknown marker line: ${open.trim()}`), open);
    assert.ok(planCheck(parsed, input()).length > 0, `${open}: the survey does not pass with a task missing`);
  }
  for (const line of ["  === OVERVIEW ===", "**=== CONCERNS ===**"]) {
    assert.ok(parseSurvey(`SURVEY: CHARTED\n${line}\ntext\n`).findings.includes(`unknown marker line: ${line.trim()}`), line);
  }
  // prose that only mentions the words is still prose
  assert.deepEqual(parseSurvey(surveyReply({ specs: good(), overview: "The overview covers two specs. Concerns: none." })).findings, []);
});

test("rule 4: a Touch path with an empty or a dot segment is not a plain file path", () => {
  for (const bad of ["src/a//auth.ts", "src/a/./auth.ts", "src//a/x.js", "src/a/.//x.js"]) {
    assert.deepEqual(check([spec("a.01", { touch: [bad] })]), [`a.01: Touch entry '${bad}' is not a plain file path`], bad);
  }
  // so two spellings of one file cannot dodge the excluded-path rule or the ordering rule
  assert.ok(check([spec("a.01", { touch: ["src/a/x.js"] }), spec("a.02", { touch: ["src/a/./x.js"] })]).length > 0);
});
