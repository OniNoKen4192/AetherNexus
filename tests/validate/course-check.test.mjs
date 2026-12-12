// The course parser and the course's shape check: pure, so every case is text in and findings out.
import assert from "node:assert/strict"; import test from "node:test";
import { courseCheck, parseCourse, renderCourse } from "../../dist/validate/course-check.js";
import { courseProspect, courseReply, courseSector } from "../fixtures/course.mjs";

const input = (over = {}) => ({ factsGiven: false, expeditionOut: null, known: { prospects: [], sectors: [] }, maxProspects: 20, fromFile: false, applyFindings: [], ...over });
const check = (text, over) => courseCheck(parseCourse(text), input(over));
/** A course that passes: one new prospect. */
const fine = (over = {}) => courseReply({ prospects: [courseProspect("p1")], ...over });

// ---- the parser

test("a full reply gives every part in order", () => {
  const p = parseCourse(courseReply({
    debrief: "It went well.\n\nOne was put back.", overview: "Two new prospects.\n\nBecause.",
    sectors: [courseSector("ops", { title: "Operations", goal: "run it\nover two lines" })],
    prospects: [
      courseProspect("p1", { title: "First", purpose: "build the first\n\nin two paragraphs", sector: "ops", buildsOn: [] }),
      courseProspect("p2", { sector: "none", buildsOn: ["p1", "old"] }),
      courseProspect("p3"),
    ],
    drops: ["gone"], order: ["p2", "p1"], expedition: { prospects: ["p1", "p2"], why: "they unblock the rest" }, questions: "a remark",
  }));
  assert.deepEqual(p, {
    status: "PLOTTED", debrief: "It went well.\n\nOne was put back.", overview: "Two new prospects.\n\nBecause.",
    sectors: [{ id: "ops", title: "Operations", goal: "run it\nover two lines" }],
    prospects: [
      { id: "p1", title: "First", purpose: "build the first\n\nin two paragraphs", sector: "ops", buildsOn: [] },
      { id: "p2", title: "Prospect p2", purpose: "build p2", sector: null, buildsOn: ["p1", "old"] },
      { id: "p3", title: "Prospect p3", purpose: "build p3", sector: undefined, buildsOn: undefined },
    ],
    drops: ["gone"], order: ["p2", "p1"], expedition: { prospects: ["p1", "p2"], why: "they unblock the rest" }, questions: "a remark", findings: [],
  });
});

test("a reply with nothing but an overview has empty parts and no expedition", () => {
  const p = parseCourse(courseReply());
  assert.deepEqual(p, { status: "PLOTTED", debrief: "", overview: "what changes", sectors: [], prospects: [], drops: [], order: [], expedition: null, questions: "", findings: [] });
});

test("CRLF, a byte order mark, a code fence round the whole text and a preamble are read through", () => {
  const text = "﻿```\r\nHere is the course.\r\n" + fine().replace(/\n/g, "\r\n") + "\r\n```\r\n";
  const p = parseCourse(text);
  assert.deepEqual(p.findings, []); assert.equal(p.status, "PLOTTED");
  assert.deepEqual(p.prospects, [{ id: "p1", title: "Prospect p1", purpose: "build p1", sector: undefined, buildsOn: undefined }]);
});

test("field values on the head's own line, any case, backticks, bullets and commas in lists are read", () => {
  const p = parseCourse([
    "COURSE: PLOTTED", "=== OVERVIEW ===", "o",
    "=== SECTOR s ===", "title: S", "goal: one line", "=== END SECTOR ===",
    "=== PROSPECT a ===", "TITLE: A", "purpose: one line", "sector: `s`", "builds on: `b`, c ,", "=== END PROSPECT ===",
    "=== PROSPECT b ===", "Title: B", "Sector: None.", "Builds on: none.", "=== END PROSPECT ===",
    "=== DROP ===", "- `x`", "* y", "",
    "=== ORDER ===", "1. a", "2) b", "c, d",
    "=== EXPEDITION ===", "- a", "``b``", "- why: one line",
  ].join("\n"));
  assert.deepEqual(p.findings, []);
  assert.deepEqual(p.sectors, [{ id: "s", title: "S", goal: "one line" }]);
  assert.deepEqual(p.prospects, [
    { id: "a", title: "A", purpose: "one line", sector: "s", buildsOn: ["b", "c"] },
    { id: "b", title: "B", purpose: "", sector: null, buildsOn: [] },
  ]);
  assert.deepEqual(p.drops, ["x", "y"]); assert.deepEqual(p.order, ["a", "b", "c", "d"]);
  assert.deepEqual(p.expedition, { prospects: ["a", "b"], why: "one line" });
});

test("a preamble before a fenced course goes with the fence; the closing fence is not a question", () => {
  const p = parseCourse("Here is the course:\n\n```text\n" + courseReply({ status: "QUESTIONS", overview: null, questions: "" }) + "```\n");
  assert.equal(p.status, "QUESTIONS"); assert.equal(p.questions, ""); assert.deepEqual(p.findings, []);
  assert.deepEqual(check("Sure.\n```\n" + courseReply({ status: "QUESTIONS", overview: null, questions: "" }) + "```"), ["the course asks questions but says none"]);
  const stray = parseCourse(fine({ questions: "see below\n```" }));
  assert.equal(stray.questions, "see below", "a lone closing fence at the end is the wrapper's");
});

test("a line that is meant as a field and not written as one is a finding, never purpose or goal text", () => {
  for (const line of ["  Sector: ops", "**Sector:** ops", "- Builds on: b", "Builds-on: b", "Depends on: c", "__Title__: T"]) {
    const p = parseCourse(courseReply({ prospects: [`=== PROSPECT a ===\nTitle: A\nPurpose:\nbuild a\n${line}\n=== END PROSPECT ===`] }));
    assert.deepEqual(p.findings, [`prospect a: '${line.trim()}' looks like a field and is not written as one`], line);
    assert.equal(p.prospects[0].purpose, "build a");
  }
  const s = parseCourse(courseReply({ sectors: ["=== SECTOR s ===\nTitle: S\nGoal:\nthe goal\n* Title: T\n=== END SECTOR ==="] }));
  assert.deepEqual(s.findings, ["sector s: '* Title: T' looks like a field and is not written as one"]);
});

test("text after a block has ended belongs to no block and is a finding; a preamble is not", () => {
  const after = parseCourse(fine() + "Sector: ops\nBuilds on: zed\n");
  assert.deepEqual(after.findings, ["text that belongs to no block: Sector: ops", "text that belongs to no block: Builds on: zed"]);
  const lost = parseCourse(["COURSE: PLOTTED", "=== OVERVIEW ===", "o", "=== DROP ===", "x", courseProspect("a"), "y"].join("\n"));
  assert.deepEqual(lost.findings, ["text that belongs to no block: y"]); assert.deepEqual(lost.drops, ["x"]);
  assert.deepEqual(parseCourse("Here you go.\nCOURSE: PLOTTED\nAs asked.\n" + fine({ status: null })).findings, []);
});

test("the Why line is one line: what follows it is a finding, not more reason and not more prospects", () => {
  const p = parseCourse(courseReply({ prospects: [courseProspect("a")], expedition: { prospects: ["a"], why: "w\nb\n\nLet me know." } }));
  assert.deepEqual(p.expedition, { prospects: ["a"], why: "w" });
  assert.deepEqual(p.findings, ["expedition: text after the Why line: b", "expedition: text after the Why line: Let me know."]);
});

test("'none' in a list names nothing; a Builds on line of commas names nothing and says so", () => {
  const p = parseCourse(courseReply({ prospects: [courseProspect("a")] }) + "=== DROP ===\nnone\n=== ORDER ===\n- None.\n=== EXPEDITION ===\nnone\n");
  assert.deepEqual([p.drops, p.order, p.expedition], [[], [], { prospects: [], why: "" }]); assert.deepEqual(p.findings, []);
  const commas = parseCourse(courseReply({ prospects: ["=== PROSPECT a ===\nTitle: A\nPurpose: p\nBuilds on: ,\n=== END PROSPECT ==="] }));
  assert.deepEqual(commas.findings, ["prospect a: 'Builds on' names nothing: say prospect ids or 'none'"]); assert.equal(commas.prospects[0].buildsOn, undefined);
});

test("a rule between blocks and a stray fence line are layout; a closing fence is not a question", () => {
  const ruled = parseCourse([fine().trimEnd(), "---", courseProspect("b"), "***", "```", "=== DROP ===", "x"].join("\n"));
  assert.deepEqual(ruled.findings, []); assert.deepEqual(ruled.prospects.map((p) => p.id), ["p1", "b"]); assert.deepEqual(ruled.drops, ["x"]);
  const statusAbove = "COURSE: QUESTIONS\n```\n=== QUESTIONS ===\n```\n";
  assert.equal(parseCourse(statusAbove).questions, ""); assert.deepEqual(check(statusAbove), ["the course asks questions but says none"]);
  const kept = parseCourse(fine({ questions: "run this:\n```\nnpm test\n```" }));
  assert.equal(kept.questions, "run this:\n```\nnpm test\n```", "a fenced example inside the text stays whole");
});

test("more shapes of a field that is not written as one; 'none' beside ids", () => {
  for (const line of ["### Sector: g", "> Sector: h", "1. Sector: i", "2) Builds on: x"]) {
    const p = parseCourse(courseReply({ prospects: [`=== PROSPECT a ===\nTitle: A\nPurpose:\nbuild a\n${line}\n=== END PROSPECT ===`] }));
    assert.deepEqual(p.findings, [`prospect a: '${line}' looks like a field and is not written as one`], line);
  }
  const mixed = parseCourse(courseReply({ prospects: ["=== PROSPECT a ===\nTitle: A\nPurpose: p\nBuilds on: b, none\n=== END PROSPECT ==="] }));
  assert.deepEqual(mixed.findings, ["prospect a: 'Builds on' says 'none' beside prospect ids"]); assert.equal(mixed.prospects[0].buildsOn, undefined);
});

test("a second block of a plain kind is a finding", () => {
  for (const kind of ["DEBRIEF", "OVERVIEW", "DROP", "ORDER", "QUESTIONS"]) {
    assert.deepEqual(parseCourse(fine() + `=== ${kind} ===\nx\n=== ${kind} ===\ny\n`).findings.filter((f) => f.startsWith("the text has two")),
      kind === "OVERVIEW" ? ["the text has two overview blocks"] : [`the text has two ${kind.toLowerCase()} blocks`], kind);
  }
});

test("a status line inside a block is that block's text; outside it counts and is not part of the section", () => {
  const inside = parseCourse(["=== OVERVIEW ===", "o", "=== PROSPECT a ===", "Title: A", "Purpose:", "COURSE: QUESTIONS", "=== END PROSPECT ==="].join("\n"));
  assert.equal(inside.status, null); assert.equal(inside.prospects[0].purpose, "COURSE: QUESTIONS");
  const outside = parseCourse(["=== OVERVIEW ===", "before", "COURSE: PLOTTED", "after"].join("\n"));
  assert.equal(outside.status, "PLOTTED"); assert.equal(outside.overview, "before\nafter");
});

test("two status lines that agree are one; two that disagree are a finding and the first stands", () => {
  assert.deepEqual(parseCourse("COURSE: PLOTTED\n" + fine()).findings, []);
  const p = parseCourse("COURSE: QUESTIONS\n" + fine());
  assert.equal(p.status, "QUESTIONS"); assert.deepEqual(p.findings, ["the text has two status lines that disagree"]);
});

test("a marker that is not one is a finding, never prose", () => {
  for (const line of ["=== SECTORS ===", "=== END ===", "=== PROSPECT ===", "=== PROSPECT a b ===", "  === DROP ===", "**=== ORDER ===**", "=== EXPEDITION === p1"]) {
    const p = parseCourse(fine() + "\n" + line + "\n");
    assert.deepEqual(p.findings, [`unknown marker line: ${line.trim()}`], line);
  }
});

test("an end marker with no block open, or for the other kind, is a finding", () => {
  assert.deepEqual(parseCourse(fine() + "\n=== END SECTOR ===").findings, ["unknown marker line: === END SECTOR ==="]);
  const p = parseCourse(["COURSE: PLOTTED", "=== OVERVIEW ===", "o", "=== SECTOR s ===", "Title: S", "=== END PROSPECT ==="].join("\n"));
  assert.deepEqual(p.findings, ["unknown marker line: === END PROSPECT ===", "sector block s has no end marker (the text was cut short)"]);
  assert.deepEqual(p.sectors, []);
});

test("a block cut short, by the end of the text or by another marker, is a finding and is not read", () => {
  const end = parseCourse(["COURSE: PLOTTED", "=== OVERVIEW ===", "o", "=== PROSPECT a ===", "Title: A", "Purpose:", "half a purp"].join("\n"));
  assert.deepEqual(end.findings, ["prospect block a has no end marker (the text was cut short)"]); assert.deepEqual(end.prospects, []);
  const marker = parseCourse(["COURSE: PLOTTED", "=== OVERVIEW ===", "o", "=== PROSPECT a ===", "Title: A", "=== DROP ===", "x"].join("\n"));
  assert.deepEqual(marker.findings, ["prospect block a has no end marker (the text was cut short)"]); assert.deepEqual(marker.drops, ["x"]);
  const nested = parseCourse(["COURSE: PLOTTED", "=== OVERVIEW ===", "o", "=== SECTOR s ===", "Title: S", "=== PROSPECT a ===", "Title: A", "Purpose: p", "=== END PROSPECT ==="].join("\n"));
  assert.deepEqual(nested.findings, ["prospect block a starts inside sector block s"]);
});

test("a field given twice is a finding and the second is not mixed into the first", () => {
  const p = parseCourse(courseReply({ sectors: ["=== SECTOR s ===\nTitle: S\nGoal: first\nGoal: second\nmore\n=== END SECTOR ==="],
    prospects: ["=== PROSPECT a ===\nTitle: A\nPurpose: first\nSector: s\nSector: t\nBuilds on: none\nBuilds on: b\nTitle: again\n=== END PROSPECT ==="] }));
  assert.deepEqual(p.findings, ["sector s: 'Goal' is given twice", "prospect a: 'Sector' is given twice", "prospect a: 'Builds on' is given twice", "prospect a: 'Title' is given twice"]);
  assert.deepEqual(p.sectors, [{ id: "s", title: "S", goal: "first" }]);
  assert.deepEqual(p.prospects, [{ id: "a", title: "A", purpose: "first", sector: "s", buildsOn: [] }]);
  const why = parseCourse(courseReply({ prospects: [courseProspect("a")], expedition: { prospects: ["a"], why: "one\nWhy: two" } }));
  assert.equal(why.expedition.why, "one");
  assert.deepEqual(why.findings, ["expedition: 'Why' is given twice"]);
});

test("text that belongs to no field, a title over two lines, and a Sector or Builds on line that cannot be read are findings", () => {
  const p = parseCourse(courseReply({
    sectors: ["=== SECTOR s ===\nstray\nTitle: S\nsecond line\nGoal: g\n=== END SECTOR ==="],
    prospects: [
      "=== PROSPECT a ===\nstray\nTitle: A\nsecond line\nPurpose: p\nSector: s\nafter sector\nBuilds on: none\nafter builds\n=== END PROSPECT ===",
      "=== PROSPECT b ===\nTitle: B\nPurpose: p\nSector:\nBuilds on:\n=== END PROSPECT ===",
      "=== PROSPECT c ===\nTitle: C\nPurpose: p\nSector: s, t\nBuilds on: a b, c\n=== END PROSPECT ===",
    ],
    drops: ["two words"], order: ["a", "also two"],
  }));
  assert.deepEqual(p.findings, [
    "sector s: text that belongs to no field: stray", "sector s: the title is more than one line",
    "prospect a: text that belongs to no field: stray", "prospect a: the title is more than one line",
    "prospect a: text that belongs to no field: after sector", "prospect a: text that belongs to no field: after builds",
    "prospect b: 'Sector' names nothing: say a sector id or 'none'", "prospect b: 'Builds on' names nothing: say prospect ids or 'none'",
    "prospect c: 'Sector' must be one sector id or 'none'", "prospect c: 'Builds on' entry 'a b' is not one prospect id",
    "drop: 'two words' is not one prospect id", "order: 'also two' is not one prospect id",
  ]);
  assert.deepEqual(p.prospects[1], { id: "b", title: "B", purpose: "p", sector: undefined, buildsOn: undefined });
  assert.deepEqual(p.order, ["a"]);
});

test("an expedition block that is there and empty is not the same as none; a second one is a finding", () => {
  const empty = parseCourse(fine() + "\n=== EXPEDITION ===\n");
  assert.deepEqual(empty.expedition, { prospects: [], why: "" }); assert.deepEqual(empty.findings, []);
  const two = parseCourse(courseReply({ prospects: [courseProspect("a")], expedition: { prospects: ["a"], why: "w" } }) + "\n=== EXPEDITION ===\nb\n");
  assert.deepEqual(two.findings, ["the text has two expedition blocks", "expedition: text after the Why line: b"]);
});

test("the empty text and plain prose have no status and no parts", () => {
  for (const text of ["", "   \n\n", "I could not plot a course."]) {
    const p = parseCourse(text);
    assert.deepEqual(p, { status: null, debrief: "", overview: "", sectors: [], prospects: [], drops: [], order: [], expedition: null, questions: "", findings: [] });
  }
});

// ---- render

test("a full course survives render and parse", () => {
  const course = {
    debrief: "what happened\n\nand why", overview: "the overview",
    sectors: [{ id: "ops", title: "Operations", goal: "a goal\non two lines" }, { id: "old", title: "Renamed", goal: "" }],
    prospects: [
      { id: "p1", title: "First", purpose: "a purpose\n\nwith a gap", sector: "ops", buildsOn: [] },
      { id: "p2", title: "Second", purpose: "", sector: null, buildsOn: ["p1", "p0"] },
      { id: "p3", title: "Third", purpose: "p", sector: undefined, buildsOn: undefined },
    ],
    drops: ["d1", "d2"], order: ["p2", "p1"], expedition: { prospects: ["p1", "p2"], why: "because" }, questions: "a note",
  };
  // what the parser can give for a head line whose value reads like a head
  const odd = parseCourse(courseReply({ sectors: ["=== SECTOR s ===\nTitle: S\nGoal: Title: y\n=== END SECTOR ==="], prospects: ["=== PROSPECT a ===\nTitle: A\nPurpose: Sector: x\nmore\n=== END PROSPECT ==="] }));
  assert.deepEqual([odd.findings, odd.sectors[0].goal, odd.prospects[0].purpose], [[], "Title: y", "Sector: x\nmore"]);
  const { findings: _f, status: _s, ...oddCourse } = odd;
  assert.deepEqual(parseCourse(renderCourse({ ...oddCourse, status: "PLOTTED" })), odd);
  for (const status of ["PLOTTED", "QUESTIONS", undefined]) {
    const back = parseCourse(renderCourse({ ...course, ...(status ? { status } : {}) }));
    assert.deepEqual(back, { status: status ?? null, ...course, findings: [] });
  }
});

test("an empty course survives render and parse, and renders no empty list or expedition block", () => {
  const course = { debrief: "", overview: "o", sectors: [], prospects: [], drops: [], order: [], expedition: null, questions: "" };
  const text = renderCourse({ ...course, status: "PLOTTED" });
  assert.doesNotMatch(text, /DEBRIEF|DROP|ORDER|EXPEDITION/);
  assert.deepEqual(parseCourse(text), { status: "PLOTTED", ...course, findings: [] });
});

// ---- the check

test("a course with one new prospect passes", () => {
  assert.deepEqual(check(fine()), []);
});

test("rule 1: no status line, unless the text is an edited file; two that disagree", () => {
  assert.deepEqual(check(fine({ status: null })), ["no status line"]);
  assert.deepEqual(check(fine({ status: null }), { fromFile: true }), []);
  assert.deepEqual(check("COURSE: QUESTIONS\n" + fine({ questions: "q" })), ["the text has two status lines that disagree"]);
});

test("rule 2: a course that asks questions says them, and is checked for nothing else", () => {
  assert.deepEqual(check(courseReply({ status: "QUESTIONS", overview: null })), ["the course asks questions but says none"]);
  assert.deepEqual(check(courseReply({ status: "QUESTIONS", overview: null, questions: "Which market?" })), []);
  assert.deepEqual(check(courseReply({ status: "QUESTIONS", overview: null, questions: "Which market?" }), { factsGiven: true, applyFindings: ["never looked at"] }), []);
  assert.deepEqual(check(courseReply({ status: "QUESTIONS", questions: "q" }) + "\n=== NONSENSE ===\n"), ["unknown marker line: === NONSENSE ==="]);
});

test("in an edited file a status line decides nothing: everything is checked", () => {
  const file = courseReply({ status: "QUESTIONS", overview: null, prospects: [courseProspect("a", { title: null })], questions: "a note" });
  assert.deepEqual(check(file, { fromFile: true, applyFindings: ["from the dry run"] }), ["the course has no overview", "prospect a: no title", "from the dry run"]);
  assert.deepEqual(check(fine({ status: null, expedition: { prospects: ["p1"], why: "w" } }), { fromFile: true, expeditionOut: "E-2" }), ["expedition E-2 is out: this course may only change the frontier"]);
  assert.deepEqual(check("COURSE: QUESTIONS\n" + fine(), { fromFile: true }), [], "two status lines that disagree decide nothing in a file either");
});

test("rule 3: no overview", () => {
  assert.deepEqual(check(fine({ overview: null })), ["the course has no overview"]);
  assert.deepEqual(check(fine({ overview: "  " })), ["the course has no overview"]);
});

test("rule 4: titles, and a goal or a purpose for what is new", () => {
  const text = courseReply({
    sectors: [courseSector("new", { title: null, goal: null }), courseSector("old", { goal: null })],
    prospects: [courseProspect("fresh", { title: null, purpose: null }), courseProspect("known", { purpose: null })],
  });
  assert.deepEqual(check(text, { known: { sectors: ["old"], prospects: ["known"] } }),
    ["sector new: no title", "sector new: no goal", "prospect fresh: no title", "prospect fresh: no purpose"]);
});

test("rule 4: ids that are not ids", () => {
  const text = courseReply({ sectors: [courseSector("a/b")], prospects: [courseProspect("-x"), courseProspect("ok", { sector: "(none)", buildsOn: ["n/a", "fine"] })], drops: ["../y"], order: ["z!"], expedition: { prospects: ["q?"], why: "w" } });
  assert.deepEqual(check(text), [
    "sector 'a/b': not a valid id", "prospect '-x': not a valid id",
    "prospect ok: sector '(none)' is not a valid id", "prospect ok: builds on 'n/a', which is not a valid id",
    "drop: '../y' is not a valid id", "order: 'z!' is not a valid id", "expedition: 'q?' is not a valid id",
  ]);
});

test("rule 4: the same id twice in blocks of a kind or in a list; a sector and a prospect may share one", () => {
  const text = courseReply({
    sectors: [courseSector("s"), courseSector("s"), courseSector("p")],
    prospects: [courseProspect("p"), courseProspect("p"), courseProspect("q"), courseProspect("r")],
    drops: ["d", "d"], order: ["p", "q", "p"], expedition: { prospects: ["q", "q"], why: "w" },
  });
  assert.deepEqual(check(text, { known: { sectors: [], prospects: ["d"] } }), [
    "sector 's' has two blocks", "prospect 'p' has two blocks",
    "drop: 'd' is named twice", "order: 'p' is named twice", "expedition: 'q' is named twice",
  ]);
});

test("rule 4: a prospect both dropped and changed, ordered or sent", () => {
  const text = courseReply({ prospects: [courseProspect("a"), courseProspect("d")], drops: ["a", "b", "c"], order: ["b"], expedition: { prospects: ["c", "d"], why: "w" } });
  assert.deepEqual(check(text, { known: { sectors: [], prospects: ["a", "b", "c"] } }),
    ["prospect 'a' is dropped and also has a block", "prospect 'b' is dropped and also ordered", "prospect 'c' is dropped and also in the expedition"]);
});

test("rule 5: only new prospects count against planning.max_prospects", () => {
  const prospects = ["a", "b", "c", "d"].map((id) => courseProspect(id));
  assert.deepEqual(check(courseReply({ prospects }), { maxProspects: 3 }), ["the course sights 4 new prospects; at most 3 (planning.max_prospects)"]);
  assert.deepEqual(check(courseReply({ prospects }), { maxProspects: 3, known: { sectors: [], prospects: ["a"] } }), []);
  assert.deepEqual(check(courseReply({ prospects }), { maxProspects: 4 }), []);
});

test("rule 6: an expedition names prospects and says why, and none is sent while one is out", () => {
  assert.deepEqual(check(fine({ expedition: { prospects: [], why: "w" } })), ["the expedition block names no prospect"]);
  assert.deepEqual(check(fine({ expedition: { prospects: ["p1"] } })), ["the expedition block has no Why line"]);
  assert.deepEqual(check(fine({ expedition: { prospects: ["p1"], why: "" } })), ["the expedition block has no Why line"]);
  assert.deepEqual(check(fine({ expedition: { prospects: ["p1"], why: "w" } }), { expeditionOut: "E-3" }), ["expedition E-3 is out: this course may only change the frontier"]);
  assert.deepEqual(check(fine(), { expeditionOut: "E-3" }), []);
});

test("rule 7: a debrief exactly when an expedition returned; not asked of an edited file", () => {
  assert.deepEqual(check(fine(), { factsGiven: true }), ["an expedition returned: the course has no debrief"]);
  assert.deepEqual(check(fine({ debrief: "it went well" }), { factsGiven: true }), []);
  assert.deepEqual(check(fine({ debrief: "it went well" })), ["a debrief with no returned expedition to account for"]);
  assert.deepEqual(check(fine({ status: null }), { factsGiven: true, fromFile: true }), []);
  assert.deepEqual(check(fine({ status: null, debrief: "changed by hand" }), { fromFile: true }), []);
});

test("rule 8: a course that changes nothing, sends nothing and debriefs nothing", () => {
  assert.deepEqual(check(courseReply()), ["the course changes nothing"]);
  assert.deepEqual(check(courseReply({ questions: "only a remark" })), ["the course changes nothing"]);
  assert.deepEqual(check(courseReply({ debrief: "only the account" }), { factsGiven: true }), []);
  for (const part of [{ sectors: [courseSector("s")] }, { drops: ["x"] }, { order: ["x"] }, { expedition: { prospects: ["x"], why: "w" } }]) assert.deepEqual(check(courseReply(part)), []);
});

test("rule 8 for an edited file: the plotted course's debrief counts, the file's own does not", () => {
  const bare = courseReply({ status: null });
  assert.deepEqual(check(bare, { fromFile: true, factsGiven: true }), [], "everything deleted, the debrief stands");
  assert.deepEqual(check(bare, { fromFile: true }), ["the course changes nothing"]);
  assert.deepEqual(check(courseReply({ status: null, debrief: "written by hand" }), { fromFile: true }), ["the course changes nothing"]);
});

test("rule 9: what the dry run refused comes last, as it was given", () => {
  const text = fine({ overview: null });
  assert.deepEqual(check(text, { applyFindings: ["prospect p1: unknown sector 'zz'", "order: nothing"] }),
    ["the course has no overview", "prospect p1: unknown sector 'zz'", "order: nothing"]);
});

test("the empty reply: no status line, no overview, nothing changed", () => {
  assert.deepEqual(check(""), ["no status line", "the course has no overview", "the course changes nothing"]);
});

test("the check does not change what it was given", () => {
  const parsed = parseCourse(fine({ overview: null })); const before = structuredClone(parsed);
  const given = input({ applyFindings: ["x"] }); const givenBefore = structuredClone(given);
  courseCheck(parsed, given);
  assert.deepEqual(parsed, before); assert.deepEqual(given, givenBefore);
});

test("a new id is lower-case letters, digits and dashes; an id on record is taken as it is", () => {
  const two = courseReply({ sectors: [courseSector("Ops.2")], prospects: [courseProspect("New_One")] });
  assert.deepEqual(check(two), ["sector 'Ops.2': a new id uses lower-case letters, digits and dashes only", "prospect 'New_One': a new id uses lower-case letters, digits and dashes only"]);
  assert.deepEqual(check(two, { known: { prospects: ["New_One"], sectors: ["Ops.2"] } }), []);
  assert.deepEqual(check(courseReply({ prospects: [courseProspect("p-2")] })), []);
});
