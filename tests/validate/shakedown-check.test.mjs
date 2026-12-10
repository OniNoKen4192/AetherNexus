// The shakedown reply: text in, findings out. Pure: no galaxy, no disk.
import assert from "node:assert/strict"; import test from "node:test";
import { parseShakedown, renderShakedown, shakedownCheck } from "../../dist/validate/shakedown-check.js";
import { finding, shakedownReply } from "../fixtures/shakedown.mjs";

const check = (text) => shakedownCheck(parseShakedown(text));
const seam = { n: 1, severity: "blocking", title: "the ledger and the tally disagree on cents", where: ["src/ledger/sum.js", "src/tally/read.js"],
  what: "sum() returns cents.\n\ntally reads dollars.", implications: "Every total is off by a factor of 100.", waysForward: ["tally reads cents", "sum returns dollars"], recommended: "tally reads cents: one caller changes." };
const seamText = finding(1, { title: seam.title, where: seam.where, what: seam.what, implications: seam.implications, ways: seam.waysForward, recommended: seam.recommended });
const tidy = { n: 2, severity: "note", title: "two helpers do the same thing", where: [], what: "pad() exists twice.", implications: "", waysForward: [], recommended: "" };
const tidyText = finding(2, { severity: "note", title: tidy.title, what: tidy.what, ways: [] });

test("a plain reply parses to its status, overview and findings in order", () => {
  const p = parseShakedown(shakedownReply({ status: "PROBLEMS", overview: "Two streams.\n\nOne seam is wrong.", findings: [seamText, tidyText] }));
  assert.deepEqual(p, { status: "PROBLEMS", overview: "Two streams.\n\nOne seam is wrong.", findings: [seam, tidy], problems: [] });
  assert.deepEqual(shakedownCheck(p), []);
});

test("a reply with no finding is PASSED with an overview", () => {
  const p = parseShakedown(shakedownReply({ overview: "All fits." }));
  assert.deepEqual(p, { status: "PASSED", overview: "All fits.", findings: [], problems: [] });
  assert.deepEqual(shakedownCheck(p), []);
});

test("CRLF, a BOM and one code fence round the whole text parse the same", () => {
  const text = shakedownReply({ status: "PROBLEMS", findings: [seamText, tidyText] });
  const plain = parseShakedown(text);
  assert.deepEqual(parseShakedown(text.replaceAll("\n", "\r\n")), plain);
  assert.deepEqual(parseShakedown(`﻿${text}`), plain);
  assert.deepEqual(parseShakedown(`\`\`\`text\n${text}\n\`\`\`\n`), plain);
  assert.deepEqual(parseShakedown(`\n\n\`\`\`\n${text.replaceAll("\n", "\r\n")}\`\`\``), plain);
});

test("renderShakedown round-trips", () => {
  const p = { status: "PROBLEMS", overview: "Two streams.\n\nOne seam is wrong.", findings: [seam, tidy] };
  const text = renderShakedown(p);
  assert.deepEqual(parseShakedown(text), { ...p, problems: [] });
  assert.equal(renderShakedown(parseShakedown(text)), text, "and the text is stable");
  assert.deepEqual(parseShakedown(renderShakedown({ status: "PASSED", overview: "ok", findings: [] })), { status: "PASSED", overview: "ok", findings: [], problems: [] });
});

test("field heads: any case, text on the head's line, lists and wrapped lines", () => {
  const block = ["=== FINDING 3 ===", "severity: NOTE", "TITLE:   a title  ", "Where: `src/a.js`,  src/b.js ,", "- src/c.js",
    "What: starts here", "and goes on", "", "after a gap", "Implications: one line", "Ways forward: inline way", "* starred way", "  that wraps", "2. numbered way",
    "Recommended: the first,", "because it is small.", "=== END FINDING ==="].join("\n");
  const [f] = parseShakedown(shakedownReply({ findings: [block] })).findings;
  assert.deepEqual(f, { n: 3, severity: "note", title: "a title", where: ["src/a.js", "src/b.js", "src/c.js"], what: "starts here\nand goes on\n\nafter a gap", implications: "one line",
    waysForward: ["inline way", "starred way that wraps", "numbered way"], recommended: "the first,\nbecause it is small." });
});

test("text before the status line and before a block's first field head is left out", () => {
  const block = ["=== FINDING 1 ===", "Here is the first one.", "Severity: note", "Title: t", "What: w", "=== END FINDING ==="].join("\n");
  const p = parseShakedown(`Sure, here is my reading.\nSHAKEDOWN: PASSED\n\n=== OVERVIEW ===\nfine\n\n${block}\n`);
  assert.deepEqual(p.problems, []); assert.equal(p.overview, "fine");
  assert.deepEqual(p.findings.map((f) => [f.n, f.title, f.what]), [[1, "t", "w"]]);
});

test("problems of the text itself", () => {
  const cases = [
    [`SHAKEDOWN: PROBLEMS\n=== OVERVIEW ===\no\n=== FINDING 1 ===\nSeverity: blocking\nTitle: t\nWhat: w\nWays forward:\n- a`, "finding 1 has no end marker (the text was cut short)"],
    [shakedownReply({ findings: [finding(1), "=== SUMMARY ===\ndone"] }), "unknown marker line: === SUMMARY ==="],
    [shakedownReply({ findings: ["=== END FINDING ==="] }), "unknown marker line: === END FINDING ==="],
    [shakedownReply({ findings: ["=== FINDING one ===\nSeverity: note\n=== END FINDING ==="] }), "unknown marker line: === FINDING one ==="],
    [shakedownReply({ status: "PROBLEMS", findings: [finding(1).replace("Title: finding 1", "Title: a\nTitle: b")] }), "finding 1: 'Title' is given twice"],
    [shakedownReply({ status: "PROBLEMS", findings: [finding(1).replace("What:\nw", "What:\nw\nWhat:\nagain")] }), "finding 1: 'What' is given twice"],
    [`SHAKEDOWN: PASSED\n${shakedownReply({ status: "PROBLEMS", findings: [finding(1)] })}`, "the text has two status lines that disagree"],
    [shakedownReply({ status: "PROBLEMS", findings: [finding(1), finding(1, { title: "other" })] }), "finding 1 is given twice"],
    [shakedownReply({ status: "PROBLEMS", findings: [finding(1).replace("Severity: blocking", "Severity: blocking\nvery much so")] }), "finding 1: text after the 'Severity' line that belongs to no field: very much so"],
    [shakedownReply({ status: "PROBLEMS", findings: [finding(1).replace("What:\nw", "What:\nw\n=== OVERVIEW ===\nmore")] }), "the overview starts inside finding 1"],
    [shakedownReply({ status: "PROBLEMS", findings: [`**${finding(1).split("\n")[0]}**\n${finding(1).split("\n").slice(1).join("\n")}`] }), "unknown marker line: **=== FINDING 1 ===**"],
  ];
  for (const [text, problem] of cases) assert.ok(parseShakedown(text).problems.includes(problem), `${problem}\n  got: ${JSON.stringify(parseShakedown(text).problems)}`);
});

test("two status lines that agree are one status", () => {
  const p = parseShakedown(`SHAKEDOWN: PASSED\n${shakedownReply({ overview: "o" })}`);
  assert.deepEqual([p.status, p.problems, p.overview], ["PASSED", [], "o"]);
});

test("a status line inside a finding block is that finding's text and decides nothing", () => {
  const quoted = finding(1, { severity: "note", what: "The old report said:\nSHAKEDOWN: PROBLEMS\nand was wrong.", ways: [] });
  const p = parseShakedown(shakedownReply({ status: "PASSED", findings: [quoted] }));
  assert.deepEqual([p.status, p.problems], ["PASSED", []]);
  assert.equal(p.findings[0].what, "The old report said:\nSHAKEDOWN: PROBLEMS\nand was wrong.");
  assert.deepEqual(shakedownCheck(p), []);
  // and it cannot stand in for a missing status line
  const none = parseShakedown(shakedownReply({ status: null, findings: [quoted] }));
  assert.deepEqual([none.status, none.problems], [null, ["no status line"]]);
});

test("a finding header inside an open block is a problem, never a second finding", () => {
  const nested = finding(1, { what: "As the last run put it:\n=== FINDING 2 ===\nthat was all." });
  const p = parseShakedown(shakedownReply({ status: "PROBLEMS", findings: [nested] }));
  assert.deepEqual(p.problems, ["finding 2 starts inside finding 1"]);
  assert.deepEqual(p.findings.map((f) => f.n), [1], "one finding, not two");
  // quoted with an indent or a prefix it is no marker, and still not prose that passes
  for (const line of ["  === FINDING 2 ===", "> === FINDING 2 ===", "see === END FINDING === above"]) {
    const q = parseShakedown(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { what: `quote:\n${line}\nend` })] }));
    assert.deepEqual(q.problems, [`unknown marker line: ${line.trim()}`], line);
    assert.deepEqual(q.findings.map((f) => f.n), [1]);
  }
  // an end marker quoted inside a block closes it early, and the stray one that follows is reported
  const early = parseShakedown(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { what: "quote:\n=== END FINDING ===\nrest" })] }));
  assert.ok(early.problems.includes("unknown marker line: === END FINDING ==="), JSON.stringify(early.problems));
});

test("check: what each finding must hold", () => {
  assert.deepEqual(check(shakedownReply({ status: null, overview: "o" })), ["no status line"]);
  assert.deepEqual(check(""), ["no status line"], "an empty reply");
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { severity: "critical" })] })),
    ["finding 1: the severity must be 'blocking' or 'note'", "the status is PROBLEMS but no finding is blocking"]);
  assert.deepEqual(check(shakedownReply({ findings: [finding(4, { severity: "note", drop: ["severity"] })] })), ["finding 4: the severity must be 'blocking' or 'note'"]);
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { drop: ["title"] })] })), ["finding 1: no title"]);
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { title: "  " })] })), ["finding 1: no title"]);
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { drop: ["what"] })] })), ["finding 1: no What section"]);
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { what: "" })] })), ["finding 1: no What section"]);
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { ways: [] })] })), ["finding 1: a blocking finding needs at least one way forward"]);
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { drop: ["ways"] })] })), ["finding 1: a blocking finding needs at least one way forward"]);
  assert.deepEqual(check(shakedownReply({ findings: [finding(1, { severity: "note", ways: [], drop: ["where", "implications", "recommended"] })] })), [], "a note needs no way forward and no other field");
});

test("check: the status and the findings may not contradict each other", () => {
  assert.deepEqual(check(shakedownReply({ status: "PASSED", findings: [finding(1)] })), ["the status is PASSED but finding 1 is blocking"]);
  assert.deepEqual(check(shakedownReply({ status: "PASSED", findings: [finding(1), finding(2, { severity: "note" }), finding(3)] })), ["the status is PASSED but findings 1, 3 are blocking"]);
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS" })), ["the status is PROBLEMS but no finding is blocking"]);
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [finding(1, { severity: "note" })] })), ["the status is PROBLEMS but no finding is blocking"]);
  assert.deepEqual(check(shakedownReply({ status: "PASSED", findings: [finding(1, { severity: "note" }), finding(2, { severity: "note" })] })), [], "PASSED with notes only");
  assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [finding(1)] })), [], "PROBLEMS with one blocking finding");
});

test("check: all problems are collected, the text's own first", () => {
  const text = `${shakedownReply({ status: "PASSED", findings: [finding(1, { drop: ["title"], ways: [] }), finding(2, { severity: "note", drop: ["what"] })] })}=== NOTES ===\n`;
  assert.deepEqual(check(text), ["unknown marker line: === NOTES ===", "finding 1: no title", "finding 1: a blocking finding needs at least one way forward", "finding 2: no What section", "the status is PASSED but finding 1 is blocking"]);
});

// What a fresh reviewer broke the first version with: a finding that is not read must never be lost without a word.
test("a finding written in some other dress outside a block is a problem, not prose", () => {
  const hidden = ["Severity: blocking", "Title: data loss", "What:", "the ledger drops cents", "Ways forward:", "- fix"].join("\n");
  const first = finding(1, { severity: "note", ways: [] });
  for (const opener of ["  === Finding 2 ===", "== FINDING 2 ==", "**FINDING 2**", "### FINDING 2", "FINDING 2", "--- finding 2 ---", "Finding #2:"]) {
    for (const before of [[first], []]) {
      const problems = check(`${shakedownReply({ status: "PASSED", overview: "ok", findings: before })}${opener}\n${hidden}\n`);
      assert.ok(problems.length > 0, `${opener} after ${before.length} findings`);
      assert.ok(problems.some((p) => /outside a finding block|unknown marker line/.test(p)), `${opener}: ${JSON.stringify(problems)}`);
    }
  }
  // the fields alone, with no opener at all, in the overview
  assert.ok(check(shakedownReply({ status: "PASSED", overview: `fine\n${hidden}` })).includes("a line of a finding outside a finding block: Severity: blocking"));
});

test("text after a finding block, a second overview and a late overview are problems", () => {
  assert.deepEqual(check(`${shakedownReply({ findings: [finding(1, { severity: "note" })] })}One more thing: do not land this.\n`), ["text after finding 1 that belongs to no finding: One more thing: do not land this."]);
  assert.deepEqual(check(`${shakedownReply({ findings: [finding(1, { severity: "note" })] })}=== OVERVIEW ===\nmore\n`), ["the overview is given twice", "the overview comes after finding 1"]);
  assert.deepEqual(check("SHAKEDOWN: PASSED\nall good, nothing to say\n"), ["no overview"]);
  assert.deepEqual(check(shakedownReply({ overview: "" })), ["no overview"]);
});

test("a status line in other dress is a problem; one at the end is read", () => {
  for (const line of ["**SHAKEDOWN: PROBLEMS**", "  SHAKEDOWN: PROBLEMS", "Shakedown: problems", "Final: SHAKEDOWN: PASSED."]) {
    assert.deepEqual(check(shakedownReply({ overview: `fine\n${line}` })), [`a status line that is not alone on its line: ${line.trim()}`], line);
  }
  assert.deepEqual(check(`=== OVERVIEW ===\nfine\n\n${finding(1)}\n\nSHAKEDOWN: PROBLEMS\n`), []);
  assert.deepEqual(check(`${shakedownReply({ status: "PASSED" })}SHAKEDOWN: PROBLEMS\n`), ["the text has two status lines that disagree"]);
});

test("a finding's number is a small positive integer", () => {
  for (const n of ["0", "-1", "12345", "9".repeat(400), "1.5", "١"]) {
    const p = parseShakedown(shakedownReply({ findings: [`=== FINDING ${n} ===\nSeverity: note\nTitle: t\nWhat: w\n=== END FINDING ===`] }));
    assert.deepEqual(p.findings, [], n); assert.ok(p.problems.some((x) => x.startsWith("unknown marker line: === FINDING")), n);
  }
  const p = parseShakedown(shakedownReply({ status: "PROBLEMS", findings: [finding(1).replace("FINDING 1", "FINDING 01"), finding(1)] }));
  assert.deepEqual([p.findings.map((f) => f.n), p.problems], [[1, 1], ["finding 1 is given twice"]]);
});

test("the fields come in one order: a head out of its place is a problem", () => {
  const moved = ["=== FINDING 1 ===", "Severity: note", "Title: t", "What:", "line one", "Where: it breaks, is here", "line three of what", "Implications:", "i", "=== END FINDING ==="].join("\n");
  assert.deepEqual(check(shakedownReply({ findings: [moved] })), ["finding 1: 'Where' comes after 'What' (the fields are Severity, Title, Where, What, Implications, Ways forward, Recommended, in that order)"]);
  const late = finding(1, { severity: "note", drop: ["severity"] }).replace("=== END FINDING ===", "Severity: blocking\n=== END FINDING ===");
  assert.ok(check(shakedownReply({ findings: [late] })).some((p) => p.startsWith("finding 1: 'Severity' comes after")));
});

test("a way forward that says nothing is no way forward", () => {
  for (const ways of ["Ways forward:\n-", "Ways forward: none", "Ways forward:\n- none.", "Ways forward:\n- \n* ", "Ways forward: n/a"]) {
    const block = finding(1, { drop: ["ways", "recommended"] }).replace("=== END FINDING ===", `${ways}\n=== END FINDING ===`);
    assert.deepEqual(check(shakedownReply({ status: "PROBLEMS", findings: [block] })), ["finding 1: a blocking finding needs at least one way forward"], ways);
  }
  const block = finding(1, { drop: ["ways", "recommended"] }).replace("=== END FINDING ===", "Ways forward: - inline\n1) numbered\n- --flag stays\n=== END FINDING ===");
  assert.deepEqual(parseShakedown(shakedownReply({ status: "PROBLEMS", findings: [block] })).findings[0].waysForward, ["inline", "numbered", "--flag stays"]);
});

test("a huge or hostile reply is answered with problems of bounded size, never a throw", () => {
  const wide = parseShakedown(shakedownReply({ findings: [finding(1, { severity: "note" }).replace("Where: ", `Where: ${"a,".repeat(300000)}`)] }));
  assert.equal(wide.findings[0].where.length, 300000);
  const many = parseShakedown(`${shakedownReply()}${"=== NOPE ===\n".repeat(20000)}`);
  assert.equal(many.problems.length, 51); assert.match(many.problems.at(-1), /^and \d+ more$/);
  const long = parseShakedown(shakedownReply({ overview: `x === FINDING 2 === ${"y".repeat(500000)}` }));
  assert.ok(long.problems.length === 1 && long.problems[0].length < 250, String(long.problems[0].length));
});
