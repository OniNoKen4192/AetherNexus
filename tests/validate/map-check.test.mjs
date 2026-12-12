// The map parser and the map check: pure, so every case is text in and findings out.
import assert from "node:assert/strict"; import test from "node:test";
import { mapCheck, parseMap, renderMap } from "../../dist/validate/map-check.js";
import { mapReply, mapStream } from "../fixtures/map.mjs";

const TRACKED = ["src/a/one.js", "src/a/two.js", "src/b/one.js", "src/shared/util.js", "docs/readme.md", "package.json"];
const input = (over = {}) => ({ maxStreams: 6, takenStreams: [], tracked: TRACKED, unsurveyable: () => null, mode: "plain", ...over });
const check = (text, over) => mapCheck(parseMap(text), input(over));
const one = (block, over) => check(mapReply({ streams: [block] }), over);
const ids = (parsed) => parsed.streams.map((s) => s.id);

// ---- the parser

test("a plain reply gives its status, overview and streams in order", () => {
  const p = parseMap(mapReply({ overview: "Cut in two.\n\nBecause b builds on a.", streams: [
    mapStream("a", { mission: "build a\nover two lines", territory: ["src/a/**", "docs/a.md"], provides: "src/a/index.js: parse()" }),
    mapStream("b", { deps: ["a"] }),
  ] }));
  assert.equal(p.status, "DRAWN"); assert.deepEqual(p.findings, []); assert.deepEqual(p.noDependsOn, []);
  assert.equal(p.overview, "Cut in two.\n\nBecause b builds on a."); assert.equal(p.questions, "");
  assert.deepEqual(p.streams, [
    { id: "a", mission: "build a\nover two lines", territory: ["src/a/**", "docs/a.md"], dependsOn: [], provides: "src/a/index.js: parse()" },
    { id: "b", mission: "do b", territory: ["src/b/**"], dependsOn: ["a"], provides: "what b exports" },
  ]);
});

test("field values on the head's own line, backticks, several dependencies and a bullet star are read", () => {
  const p = parseMap(["MAP: DRAWN", "=== STREAM c ===", "mission: one line", "Territory:", "* `src/c/**`", "-   src/c2/**", "Depends on: `a`, b ,", "Provides: the c module", "=== END STREAM ==="].join("\n"));
  assert.deepEqual(p.findings, []);
  assert.deepEqual(p.streams, [{ id: "c", mission: "one line", territory: ["src/c/**", "src/c2/**"], dependsOn: ["a", "b"], provides: "the c module" }]);
});

test("CRLF, a BOM, or one code fence round the text parses to the same streams", () => {
  const plain = mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })], questions: "" });
  const want = parseMap(plain);
  assert.deepEqual(want.findings, []); assert.deepEqual(ids(want), ["a", "b"]);
  for (const [name, text] of [
    ["CRLF", plain.replaceAll("\n", "\r\n")], ["CR", plain.replaceAll("\n", "\r")], ["BOM", `\uFEFF${plain}`],
    ["fence", "```\n" + plain + "\n```"], ["fence with a language and blank lines", "\n\n```text\n" + plain + "```\n\n"], ["BOM, CRLF and a fence", "\uFEFF```\r\n" + plain.replaceAll("\n", "\r\n") + "\r\n```\r\n"],
  ]) assert.deepEqual(parseMap(text), want, name);
});

test("a stream block cut short is a finding that names it", () => {
  const whole = mapReply({ streams: [mapStream("a"), mapStream("b")] });
  const cut = whole.slice(0, whole.lastIndexOf("=== END STREAM ==="));
  const p = parseMap(cut);
  assert.deepEqual(p.findings, ["stream block b has no end marker (the text was cut short)"]);
  assert.deepEqual(ids(p), ["a"], "the cut stream is not kept as if it were whole");
  assert.ok(check(cut).includes("stream block b has no end marker (the text was cut short)"));
  // cut by the next section instead of the end of the text
  assert.deepEqual(parseMap(["MAP: DRAWN", "=== STREAM a ===", "Mission:", "m", "=== QUESTIONS ===", "none"].join("\n")).findings, ["stream block a has no end marker (the text was cut short)"]);
  assert.deepEqual(parseMap(["MAP: DRAWN", "=== STREAM a ===", "Mission:", "m", "=== OVERVIEW ===", "o"].join("\n")).findings, ["stream block a has no end marker (the text was cut short)"]);
});

test("a stream header inside an open block is a finding", () => {
  const text = ["MAP: DRAWN", "=== STREAM a ===", "Mission:", "m", mapStream("b")].join("\n");
  assert.deepEqual(parseMap(text).findings, ["stream block b starts inside stream block a"]);
});

test("an unknown === line is a finding, and so is a marker that is decorated or indented", () => {
  assert.deepEqual(parseMap(mapReply({ streams: [mapStream("a")] }) + "\n=== NOTES ===\nx").findings, ["unknown marker line: === NOTES ==="]);
  assert.deepEqual(parseMap("MAP: DRAWN\n=== END STREAM ===\n").findings, ["unknown marker line: === END STREAM ==="]);
  for (const line of ["  === STREAM b ===", "**=== STREAM b ===**", "> === END STREAM ===", "`=== QUESTIONS ===`", "===STREAM b==="]) {
    const p = parseMap(mapReply({ streams: [mapStream("a")] }) + `\n${line}\n`);
    assert.deepEqual(p.findings, [`unknown marker line: ${line.trim()}`], line);
  }
  assert.deepEqual(parseMap("MAP: DRAWN\n=== OVERVIEW ===\nTitle\n=====\ntext == more\n" + mapStream("a")).findings, [], "a row of equals signs is prose");
});

test("prose outside the blocks is ignored", () => {
  const text = ["Here is the map you asked for.", "", "MAP: DRAWN", "", "Some thoughts first.", "=== OVERVIEW ===", "the overview", mapStream("a"), "And a closing remark.", "Mission: not a field out here"].join("\n");
  const p = parseMap(text);
  assert.deepEqual(p.findings, []); assert.equal(p.overview, "the overview"); assert.deepEqual(ids(p), ["a"]); assert.equal(p.streams[0].mission, "do a");
});

test("a status line inside a stream block does not count", () => {
  const p = parseMap(mapReply({ status: null, streams: [mapStream("a", { mission: "decide between\nMAP: QUESTIONS\nand a drawing" })] }));
  assert.equal(p.status, null); assert.deepEqual(p.findings, ["no status line"]);
  assert.equal(p.streams[0].mission, "decide between\nMAP: QUESTIONS\nand a drawing");
  const q = parseMap(mapReply({ streams: [mapStream("a", { provides: "MAP: QUESTIONS" })] }));
  assert.equal(q.status, "DRAWN"); assert.deepEqual(q.findings, []);
});

test("two status lines that disagree are a finding; the first stands; two that agree are not", () => {
  const p = parseMap(mapReply({ streams: [mapStream("a")] }) + "\nMAP: QUESTIONS\n");
  assert.equal(p.status, "DRAWN"); assert.deepEqual(p.findings, ["the text has two status lines that disagree"]);
  const same = parseMap(mapReply({ overview: "o\nMAP: DRAWN\nmore", streams: [mapStream("a")] }));
  assert.deepEqual(same.findings, []); assert.equal(same.overview, "o\nmore", "the status line is not part of the overview");
  assert.equal(parseMap("MAP: MAYBE\n").status, null);
  assert.equal(parseMap("MAP:DRAWN  \n").status, "DRAWN");
});

test("a questions reply carries its questions and no finding", () => {
  const p = parseMap(mapReply({ status: "QUESTIONS", overview: "", questions: "Which of the two parsers stays?\n\nIs the CLI in scope?" }));
  assert.equal(p.status, "QUESTIONS"); assert.deepEqual(p.findings, []); assert.deepEqual(p.streams, []);
  assert.equal(p.questions, "Which of the two parsers stays?\n\nIs the CLI in scope?");
  const noted = parseMap(mapReply({ streams: [mapStream("a")], questions: "I assumed the CLI is out of scope." }));
  assert.equal(noted.status, "DRAWN"); assert.equal(noted.questions, "I assumed the CLI is out of scope.");
});

test("a field given twice is a finding, and the second is not mixed into the first", () => {
  const block = ["=== STREAM a ===", "Mission:", "first", "Mission:", "second", "Territory:", "- src/a/**", "Depends on: none", "Depends on: b", "Provides:", "p", "=== END STREAM ==="].join("\n");
  const p = parseMap(`MAP: DRAWN\n${block}`);
  assert.deepEqual(p.findings, ["stream a: 'Mission' is given twice", "stream a: 'Depends on' is given twice"]);
  assert.deepEqual(p.streams[0], { id: "a", mission: "first", territory: ["src/a/**"], dependsOn: [], provides: "p" });
});

test("a territory that is not a list of '- <glob>' lines is a finding", () => {
  const inline = parseMap(["MAP: DRAWN", "=== STREAM a ===", "Territory: src/a/**", "=== END STREAM ==="].join("\n"));
  assert.deepEqual(inline.findings, ["stream a: territory entry 'src/a/**' is not on a '- <glob>' line of its own"]);
  const loose = parseMap(["MAP: DRAWN", "=== STREAM a ===", "Territory:", "- src/a/**", "and the docs", "=== END STREAM ==="].join("\n"));
  assert.deepEqual(loose.findings, ["stream a: territory line 'and the docs' is not a '- <glob>' entry"]);
  const after = parseMap(["MAP: DRAWN", "=== STREAM a ===", "Depends on: b", "and maybe c", "=== END STREAM ==="].join("\n"));
  assert.deepEqual(after.findings, ["stream a: text after the 'Depends on' line that belongs to no field: and maybe c"]);
});

test("empty and whitespace-only text has no status and no stream", () => {
  for (const text of ["", "  \n\n", "```\n```"]) { const p = parseMap(text); assert.equal(p.status, null); assert.deepEqual(p.streams, []); assert.deepEqual(p.findings, ["no status line"]); }
});

// ---- the check, one rule at a time

test("a one-stream map passes", () => { assert.deepEqual(one(mapStream("a")), []); });

test("three streams, two depending on the first, pass", () => {
  assert.deepEqual(check(mapReply({ streams: [mapStream("core", { territory: ["src/shared/**"] }), mapStream("a", { deps: ["core"] }), mapStream("b", { deps: ["core"] })] })), []);
});

test("rule 1: no stream, and more streams than the limit", () => {
  assert.deepEqual(check(mapReply({ streams: [] })), ["the map has no stream"]);
  const three = mapReply({ streams: ["x", "y", "z"].map((id) => mapStream(id)) });
  assert.deepEqual(check(three, { maxStreams: 2 }), ["the map has 3 streams; the limit is 2 (planning.max_streams)"]);
  assert.deepEqual(check(three, { maxStreams: 3 }), []);
});

test("rule 2: an id that is not safe, drawn twice, or held by a planet", () => {
  assert.deepEqual(one(mapStream("../up", { territory: ["src/up/**"] })), ["'../up': not a valid stream id"]);
  assert.deepEqual(one(mapStream("a/b", { territory: ["src/ab/**"] })), ["'a/b': not a valid stream id"]);
  assert.deepEqual(check(mapReply({ streams: [mapStream("a"), mapStream("A", { territory: ["src/other/**"] })] })), ["'A': drawn twice"]);
  assert.deepEqual(one(mapStream("a"), { takenStreams: ["A"] }), ["'a': a planet of this system already holds that stream"]);
  assert.deepEqual(one(mapStream("a"), { takenStreams: ["b"] }), []);
});

test("rule 3: an id a survey would refuse", () => {
  const asked = [];
  const unsurveyable = (id) => { asked.push(id); return id === "a" ? "a spec file named a.01.md exists" : null; };
  assert.deepEqual(check(mapReply({ streams: [mapStream("a"), mapStream("b")] }), { unsurveyable }), ["a: a spec file named a.01.md exists"]);
  assert.deepEqual(asked, ["a", "b"]);
  // an id that is not safe is never handed on, and a stream drawn twice is asked about once
  asked.length = 0;
  check(mapReply({ streams: [mapStream("a!b"), mapStream("c"), mapStream("c")] }), { unsurveyable });
  assert.deepEqual(asked, ["c"]);
});

test("rule 4: a mission, a territory, a Depends on line and a Provides section", () => {
  assert.deepEqual(one(mapStream("a", { drop: ["mission"] })), ["a: no mission"]);
  assert.deepEqual(one(mapStream("a", { drop: ["territory"] })), ["a: no territory"]);
  assert.deepEqual(one(mapStream("a", { drop: ["dependsOn"] })), ["a: no Depends on line"]);
  assert.deepEqual(one(mapStream("a", { drop: ["provides"] })), ["a: no Provides section"]);
  assert.deepEqual(one(mapStream("a", { mission: "  ", provides: "" })), ["a: no mission", "a: no Provides section"]);
  assert.deepEqual(one("=== STREAM a ===\nMission:\nm\nTerritory:\n- src/a/**\nDepends on:\nProvides:\np\n=== END STREAM ==="), ["a: no Depends on line"], "an empty line says nothing");
  assert.deepEqual(one(mapStream("a", { drop: ["mission", "territory", "dependsOn", "provides"] })), ["a: no mission", "a: no territory", "a: no Depends on line", "a: no Provides section"]);
});

test("rule 5: a territory entry must be a glob inside the repository", () => {
  for (const entry of ["/etc/**", "C:/work/**", "../other/**", "src/../../x", "c:\\x"]) {
    assert.deepEqual(one(mapStream("a", { territory: [entry] })), [`a: territory entry '${entry}' is not a glob inside the repository`], entry);
  }
  assert.deepEqual(one(mapStream("a", { territory: ["src/a/**", "./docs/**", "src\\win\\**", "*.md"] })), []);
});

test("rule 6: no two territories overlap, by glob or by tracked files", () => {
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { territory: ["src/shared/**"] }), mapStream("b", { territory: ["src/b/**", "src/shared/**"] })] })),
    ["territory 'src/shared/**' is given to a and b"]);
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { territory: ["src/**"] }), mapStream("b")] })),
    ["1 tracked file would belong to both a and b: src/b/one.js"]);
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { territory: ["src/a/**"] }), mapStream("b", { territory: ["src/*/one.js", "src/a/two.js"] })] })),
    ["2 tracked files would belong to both a and b: src/a/one.js, src/a/two.js"]);
  const many = Array.from({ length: 7 }, (_, i) => `lib/f${i}.js`);
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { territory: ["lib/**"] }), mapStream("b", { territory: ["lib/*.js"] })] }), { tracked: many }),
    ["7 tracked files would belong to both a and b: lib/f0.js, lib/f1.js, lib/f2.js, lib/f3.js, lib/f4.js …"]);
  // three streams: every pair is reported
  assert.deepEqual(check(mapReply({ streams: ["a", "b", "c"].map((id) => mapStream(id, { territory: ["docs/**"] })) })),
    ["territory 'docs/**' is given to a and b", "territory 'docs/**' is given to a and c", "territory 'docs/**' is given to b and c"]);
});

test("two spellings of one glob are the same territory", () => {
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { territory: ["src/a/**"] }), mapStream("b", { territory: ["./SRC/a/**"] })] })), ["territory 'src/a/**' is given to a and b"]);
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { territory: ["src\\new\\"] }), mapStream("b", { territory: ["SRC/new"] })] })), ["territory 'src\\new\\' is given to a and b"]);
});

test("a territory matching no tracked file is accepted", () => {
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { territory: ["src/brand-new/**"] }), mapStream("b", { territory: ["src/also-new/**"] })] })), []);
  assert.deepEqual(one(mapStream("a"), { tracked: [] }), []);
});

test("rule 7: dependencies stay inside the map, name no stream itself and close no cycle", () => {
  assert.deepEqual(one(mapStream("a", { deps: ["ghost"] })), ["a: depends on 'ghost', which is not in this map"]);
  assert.deepEqual(one(mapStream("a", { deps: ["a"] })), ["a: depends on itself"]);
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { deps: ["b"] }), mapStream("b", { deps: ["a"] })] })), ["dependency cycle: a → b → a"]);
  assert.deepEqual(check(mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["d"] }), mapStream("c", { deps: ["b"] }), mapStream("d", { deps: ["c"] })] })), ["dependency cycle: b → d → c → b"]);
});

test("a stream removed that another depends on is a finding", () => {
  const drawn = parseMap(mapReply({ streams: [mapStream("core", { territory: ["src/shared/**"] }), mapStream("a", { deps: ["core"] })] }));
  assert.deepEqual(mapCheck(drawn, input()), []);
  // the owner's edited file: the core block deleted
  const edited = renderMap({ status: "DRAWN", overview: drawn.overview, streams: drawn.streams.filter((s) => s.id !== "core"), questions: "" });
  assert.deepEqual(check(edited), ["a: depends on 'core', which is not in this map"]);
});

test("rule 8: a stream another depends on must say what it provides", () => {
  const real = "src/a/index.js: parse(text) returns a list of rows";
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { provides: real }), mapStream("b", { deps: ["a"] })] })), [], "a real Provides passes, and nobody depends on b");
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { provides: "nothing" }), mapStream("b", { provides: "nothing" })] })), [], "nothing is right for a stream nobody depends on");
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { provides: "nothing" }), mapStream("b", { deps: ["a"] })] })),
    ["a: provides nothing, but b depends on it: name the paths and functions they may rely on"]);
  for (const said of ["Nothing.", "none", "N/A", "-"]) {
    assert.deepEqual(check(mapReply({ streams: [mapStream("a", { provides: said }), mapStream("b", { deps: ["a"] }), mapStream("c", { deps: ["a"], provides: real })] })),
      ["a: provides nothing, but b, c depend on it: name the paths and functions they may rely on"], said);
  }
  assert.deepEqual(check(mapReply({ streams: [mapStream("a", { provides: "nothing new: the existing src/a/index.js exports" }), mapStream("b", { deps: ["a"] })] })), [], "a sentence that starts with the word is not an empty promise");
});

test("all findings are collected, not just the first, in rule order after the text's own", () => {
  const text = mapReply({ streams: [
    mapStream("a", { territory: ["src/**"], deps: ["ghost"] }),
    mapStream("b", { drop: ["provides"], territory: ["src/b/**", "/abs"] }),
    mapStream("a", { territory: ["docs/**"] }),
    mapStream("bad!id"),
  ] }) + "\n=== EXTRA ===\n";
  assert.deepEqual(check(text, { maxStreams: 3, unsurveyable: (id) => (id === "b" ? "its overview file exists" : null) }), [
    "unknown marker line: === EXTRA ===",
    "the map has 4 streams; the limit is 3 (planning.max_streams)",
    "'a': drawn twice", "'bad!id': not a valid stream id",
    "b: its overview file exists",
    "b: no Provides section",
    "b: territory entry '/abs' is not a glob inside the repository",
    "1 tracked file would belong to both a and b: src/b/one.js",
    "a: depends on 'ghost', which is not in this map",
  ]);
});

// ---- the text form

test("renderMap round-trips", () => {
  const m = {
    status: "DRAWN", overview: "First paragraph.\n\nSecond paragraph, with a - dash line:\n- not a territory",
    streams: [
      { id: "core", mission: "Build the core.\nKeep it small.\n\nA second paragraph.", territory: ["src/core/**", "docs/core.md"], dependsOn: [], provides: "src/core/index.js exports parse(text)\nand ParseError\n\n- a list item" },
      { id: "cli.v2", mission: "one line", territory: ["src/cli/**"], dependsOn: ["core"], provides: "src/cli/main.js: run(argv)" },
      { id: "web", mission: "the page", territory: ["web/**"], dependsOn: ["core", "cli.v2"], provides: "nothing" },
    ],
    questions: "I assumed the old parser goes.",
  };
  const text = renderMap(m);
  const p = parseMap(text);
  assert.equal(p.status, "DRAWN"); assert.deepEqual(p.findings, []); assert.deepEqual(p.noDependsOn, []);
  assert.deepEqual(p.streams, m.streams); assert.equal(p.overview, m.overview); assert.equal(p.questions, m.questions);
  assert.equal(renderMap({ status: "DRAWN", overview: p.overview, streams: p.streams, questions: p.questions }), text, "and writing it again gives the same text");
  assert.deepEqual(mapCheck(p, input({ tracked: [] })), []);
  const q = parseMap(renderMap({ status: "QUESTIONS", overview: "", streams: [], questions: "Which parser?" }));
  assert.deepEqual([q.status, q.questions, q.findings, q.streams], ["QUESTIONS", "Which parser?", [], []]);
});

// ---- the brief, the split suggestion and the prospect block

const { streamGroups, keepRefusal } = await import("../../dist/validate/map-check.js");
const four = () => [mapStream("a"), mapStream("b", { deps: ["a"] }), mapStream("c"), mapStream("d", { deps: ["c"] })];
const splitInput = (over = {}) => ({ mode: "split", splitFrom: { kept: ["a", "b"], patterns: ["src/a/**", "src/b/**"] }, prospectTaken: () => false, ...over });
const splitMapText = (over = {}) => mapReply({ brief: "Build a and b.", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })], prospect: { id: "rest" }, ...over });

test("parseMap reads a brief, a split suggestion and a prospect block", () => {
  const p = parseMap(mapReply({
    brief: "Build the thing.\n\nIn two paragraphs.", streams: four(),
    split: { keep: ["a", "b"], reason: "a and b are useful alone" },
    prospect: { id: "rest", title: "The rest", purpose: "two\nlines", buildsOn: "this" },
  }));
  assert.deepEqual(p.findings, []);
  assert.equal(p.brief, "Build the thing.\n\nIn two paragraphs.");
  assert.deepEqual(p.split, { keep: ["a", "b"], reason: "a and b are useful alone" });
  assert.deepEqual(p.prospect, { id: "rest", title: "The rest", purpose: "two\nlines", buildsOnThis: true });
  assert.deepEqual(ids(p), ["a", "b", "c", "d"]); assert.equal(p.overview, "overview");
});

test("a text without the three blocks parses to an empty brief, no split and no prospect", () => {
  const p = parseMap(mapReply({ streams: [mapStream("a")] }));
  assert.equal(p.brief, ""); assert.equal(p.split, null); assert.equal(p.prospect, null);
});

test("renderMap writes the three blocks and parseMap reads them back; without them the text is as before", () => {
  const streams = parseMap(mapReply({ streams: four() })).streams;
  const m = { status: "DRAWN", overview: "why", streams, questions: "", brief: "Build it.", split: { keep: ["a", "b"], reason: "useful alone" }, prospect: { id: "rest", title: "The rest", purpose: "what is left\nover two lines", buildsOnThis: false } };
  const back = parseMap(renderMap(m));
  assert.deepEqual(back.findings, []);
  assert.equal(back.brief, m.brief); assert.deepEqual(back.split, m.split); assert.deepEqual(back.prospect, m.prospect); assert.deepEqual(back.streams, streams);
  const plain = { status: "DRAWN", overview: "why", streams, questions: "" };
  assert.equal(renderMap({ ...plain, brief: "", split: null, prospect: null }), renderMap(plain));
  assert.ok(!renderMap(plain).includes("BRIEF") && !renderMap(plain).includes("SPLIT") && !renderMap(plain).includes("PROSPECT"));
});

test("a status line inside a prospect block decides nothing", () => {
  const p = parseMap(mapReply({ streams: [mapStream("a")], prospect: { id: "rest", purpose: "MAP: QUESTIONS\nis only text here" } }));
  assert.equal(p.status, "DRAWN"); assert.deepEqual(p.findings, []);
  assert.equal(p.prospect.purpose, "MAP: QUESTIONS\nis only text here");
});

test("the prospect block's own shape: two blocks, a block cut short, a Builds on that says neither", () => {
  const block = (id, builds = "none") => [`=== PROSPECT ${id} ===`, "Title: T", "Purpose:", "p", `Builds on: ${builds}`, "=== END PROSPECT ==="].join("\n");
  const base = mapReply({ streams: [mapStream("a")] });
  const two = parseMap(`${base}\n${block("one")}\n${block("two")}\n`);
  assert.deepEqual(two.findings, ["the text has two prospect blocks"]); assert.equal(two.prospect.id, "one");
  const cut = parseMap(`${base}\n=== PROSPECT rest ===\nTitle: T\nPurpose:\np\nBuilds on: none\n`);
  assert.deepEqual(cut.findings, ["prospect block rest has no end marker (the text was cut short)"]);
  assert.deepEqual(parseMap(`${base}\n${block("rest", "the first one")}\n`).findings, ["prospect rest: 'Builds on' must be 'this' or 'none'"]);
  assert.deepEqual(parseMap(`${base}\n=== PROSPECT rest ===\nTitle: T\nPurpose:\np\n=== END PROSPECT ===\n`).findings, ["prospect rest: 'Builds on' must be 'this' or 'none'"]);
  assert.deepEqual(parseMap(`${base}\n  === BRIEF ===\n`).findings, ["unknown marker line: === BRIEF ==="]);
});

test("streamGroups gives the connected groups in map order", () => {
  const s = (text) => parseMap(mapReply({ streams: text })).streams;
  assert.deepEqual(streamGroups(s(four())), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(streamGroups(s([mapStream("a"), mapStream("b", { deps: ["a"] }), mapStream("c", { deps: ["b"] })])), [["a", "b", "c"]]);
  assert.deepEqual(streamGroups(s([mapStream("x"), mapStream("y"), mapStream("z", { deps: ["x", "nowhere"] })])), [["x", "z"], ["y"]]);
  assert.deepEqual(streamGroups([]), []);
});

test("keepRefusal says why a kept set is no split", () => {
  const streams = parseMap(mapReply({ streams: four() })).streams;
  assert.equal(keepRefusal(streams, []), "a split keeps at least one stream");
  assert.equal(keepRefusal(streams, ["a", "a"]), "stream 'a' is named more than once");
  assert.equal(keepRefusal(streams, ["a", "zz"]), "'zz' is not a stream of this map");
  assert.equal(keepRefusal(streams, ["a", "b", "c", "d"]), "a split that keeps every stream is no split");
  assert.equal(keepRefusal(streams, ["b"]), "b depends on a, which is not kept");
  assert.equal(keepRefusal(streams, ["a", "b"]), null);
  assert.equal(keepRefusal(streams, ["a"]), null, "a stream may be kept without what builds on it");
});

test("a prospect's map needs a brief, and its split suggestion must be one the owner could take", () => {
  const p = { mode: "prospect" };
  assert.deepEqual(check(mapReply({ streams: four() }), p), ["the map has no brief"]);
  assert.deepEqual(check(mapReply({ brief: "Build it.", streams: four() }), p), []);
  assert.deepEqual(check(mapReply({ brief: "Build it.", streams: four(), split: { keep: ["a", "b"], reason: "alone" } }), p), []);
  assert.deepEqual(check(mapReply({ brief: "Build it.", streams: four(), split: { keep: ["b"], reason: "alone" } }), p), ["split: b depends on a, which is not kept"]);
  assert.deepEqual(check(mapReply({ brief: "Build it.", streams: four(), split: { keep: [], reason: "alone" } }), p), ["the split block names no stream to keep"]);
  assert.deepEqual(check(mapReply({ brief: "Build it.", streams: four(), prospect: { id: "rest" } }), p), ["a prospect block belongs only to a split map"]);
});

test("a split map passes with its brief, the kept streams and the prospect block", () => {
  assert.deepEqual(check(splitMapText(), splitInput()), []);
  assert.deepEqual(check(splitMapText({ streams: [mapStream("a")] }), splitInput()), ["'b': a kept stream is missing from the split map"]);
});

test("a split map is turned away for each thing it gets wrong", () => {
  const kept = [mapStream("a"), mapStream("b", { deps: ["a"] })];
  assert.deepEqual(check(mapReply({ brief: "B.", streams: kept }), splitInput()), ["a split map names the prospect for the rest: the prospect block is missing"]);
  assert.deepEqual(check(splitMapText({ prospect: { id: "-rest" } }), splitInput()), ["prospect '-rest': not a valid id"]);
  assert.deepEqual(check(splitMapText({ prospect: { id: "rest", title: "" } }), splitInput()), ["prospect 'rest': no title"]);
  assert.deepEqual(check(splitMapText({ prospect: { id: "rest", purpose: "" } }), splitInput()), ["prospect 'rest': no purpose"]);
  assert.deepEqual(check(splitMapText(), splitInput({ prospectTaken: (id) => id === "rest" })), ["prospect 'rest': a prospect already holds that id"]);
  assert.deepEqual(check(splitMapText({ streams: [...kept, mapStream("c")] }), splitInput()), ["'c': not one of the kept streams (a, b)"]);
  assert.deepEqual(check(splitMapText({ streams: [mapStream("a", { territory: ["src/a/**", "src/extra/**"] }), mapStream("b", { deps: ["a"] })] }), splitInput()),
    ["a: territory 'src/extra/**' was not in the kept streams' territory"]);
  assert.deepEqual(check(splitMapText({ split: { keep: ["a"], reason: "again" } }), splitInput()), ["a split map cannot suggest another split"]);
  assert.deepEqual(check(mapReply({ streams: kept, prospect: { id: "rest" } }), splitInput()), ["the map has no brief"]);
});

test("a plain map with a brief and a split block has exactly the findings it has without them", () => {
  const streams = [mapStream("a"), mapStream("b", { deps: ["a"], provides: "" })];
  const without = check(mapReply({ streams }));
  assert.deepEqual(check(mapReply({ streams, brief: "A habit.", split: { keep: ["b"], reason: "wrong, and ignored" } })), without);
  assert.deepEqual(check(mapReply({ streams: four(), brief: "A habit.", split: { keep: [], reason: "" } })), []);
  assert.deepEqual(check(mapReply({ streams: four(), prospect: { id: "rest" } })), ["a prospect block belongs only to a split map"]);
});

test("a split block that cannot be read for certain is a finding where a split counts, and nothing in a plain map", () => {
  const withSplit = (lines) => `${mapReply({ brief: "B.", streams: four() })}\n=== SPLIT ===\n${lines.join("\n")}\n`;
  const p = { mode: "prospect" };
  assert.deepEqual(check(withSplit(["Keep: a, b", "Reason: first", "Keep: c, d"]), p), ["split: 'Keep' is given twice"]);
  assert.deepEqual(parseMap(withSplit(["Keep: a, b", "Reason: first", "Keep: c, d"])).split.keep, ["a", "b"], "the first Keep stands");
  assert.deepEqual(check(withSplit(["Keep: a,", "b", "Reason: r"]), p), ["split: text that belongs to no field: b"]);
  assert.deepEqual(check(withSplit(["Keep: a, b", "Reason: one", "Reason: two"]), p), ["split: 'Reason' is given twice"]);
  const twice = `${withSplit(["Keep: a, b", "Reason: r"])}=== SPLIT ===\nReason: again\n`;
  assert.deepEqual(check(twice, p), ["the text has two split blocks", "split: 'Reason' is given twice"]);
  for (const text of [withSplit(["Keep: a, b", "Reason: first", "Keep: c, d"]), withSplit(["Keep: a,", "b"]), twice]) assert.deepEqual(check(text), [], "plain");
  assert.equal(parseMap(withSplit(["Keep: a, b", "Reason: r", "MAP: QUESTIONS"])).status, "DRAWN", "a status line inside the split block decides nothing");
});

test("two brief blocks are a finding wherever a brief counts", () => {
  const text = `MAP: DRAWN\n=== BRIEF ===\none\n=== OVERVIEW ===\no\n${mapStream("a")}\n=== BRIEF ===\ntwo\n`;
  assert.deepEqual(check(text, { mode: "prospect" }), ["the text has two brief blocks"]);
  assert.deepEqual(check(text), []);
});

test("a prospect block that cannot be read for certain is a finding", () => {
  const block = (lines) => `${mapReply({ brief: "B.", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] })}\n=== PROSPECT rest ===\n${lines.join("\n")}\n=== END PROSPECT ===\n`;
  const f = (lines) => check(block(lines), splitInput());
  assert.deepEqual(f(["Title: T", "Purpose:", "p", "Builds on: none", "Builds on: this"]), ["prospect rest: 'Builds on' is given twice"]);
  assert.equal(parseMap(block(["Title: T", "Purpose:", "p", "Builds on: none", "Builds on: this"])).prospect.buildsOnThis, false, "the first stands");
  assert.deepEqual(f(["Title: T", "Purpose:", "It", "Builds on: this", "more purpose", "Builds on: none"]), ["prospect rest: text that belongs to no field: more purpose", "prospect rest: 'Builds on' is given twice"]);
  assert.deepEqual(f(["Title: T", "second line", "Purpose:", "p", "Builds on: none"]), ["prospect rest: the title is more than one line"]);
  assert.deepEqual(f(["Title: T", "Purpose:", "p", "Title: sneaky", "Builds on: none"]), ["prospect rest: 'Title' is given twice"]);
  assert.deepEqual(f(["loose text", "Title: T", "Purpose:", "p", "Builds on: none"]), ["prospect rest: text that belongs to no field: loose text"]);
  assert.deepEqual(f(["Title: T", "Purpose:", "p", "Builds on: none", "trailing"]), ["prospect rest: text that belongs to no field: trailing"]);
});

test("a purpose or a reason that holds a field head does not round-trip silently", () => {
  const streams = parseMap(mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] })).streams;
  const text = renderMap({ status: "DRAWN", overview: "o", streams, questions: "", brief: "B.", prospect: { id: "rest", title: "T", purpose: "first\nTitle: sneaky\nlast", buildsOnThis: false } });
  assert.deepEqual(check(text, splitInput()), ["prospect rest: 'Title' is given twice", "prospect rest: text that belongs to no field: last"]);
});

test("a split map is never checked without what was split and the prospects that exist", () => {
  assert.throws(() => check(splitMapText(), { mode: "split", splitFrom: { kept: ["a", "b"], patterns: ["src/a/**", "src/b/**"] } }), /checked against what was split/);
  assert.throws(() => check(splitMapText(), { mode: "split", prospectTaken: () => false }), /checked against what was split/);
});

test("a prospect block inside a stream block, and the reverse, are findings", () => {
  const inside = ["MAP: DRAWN", "=== STREAM a ===", "Mission: m", "=== PROSPECT rest ===", "Title: T", "=== END PROSPECT ===", "=== END STREAM ==="].join("\n");
  assert.ok(parseMap(inside).findings.includes("prospect block rest starts inside stream block a"));
  const reverse = ["MAP: DRAWN", "=== PROSPECT rest ===", "Title: T", "=== STREAM a ===", "Mission: m", "=== END STREAM ===", "=== END PROSPECT ==="].join("\n");
  assert.ok(parseMap(reverse).findings.includes("stream block a starts inside prospect block rest"));
});

test("a plain map with a stream after an ignored split block keeps that stream", () => {
  const text = `${mapReply({ streams: [mapStream("a")] })}\n=== SPLIT ===\nKeep: a\nReason: r\n${mapStream("b")}\n`;
  assert.deepEqual(ids(parseMap(text)), ["a", "b"]); assert.deepEqual(check(text), []);
});

test("a territory inside paths no task may touch is a finding; one that only also covers such paths is not", () => {
  const excluded = [".nexus/**", "src/secrets/**", "package.json"];
  assert.deepEqual(one(mapStream("a", { territory: [".nexus/**"] }), { excluded }), ["a: territory entry '.nexus/**' is inside paths no task may touch (.nexus/**)"]);
  assert.deepEqual(one(mapStream("a", { territory: ["src/secrets/keys/*.ts"] }), { excluded }), ["a: territory entry 'src/secrets/keys/*.ts' is inside paths no task may touch (src/secrets/**)"]);
  assert.deepEqual(one(mapStream("a", { territory: ["package.json"] }), { excluded }), ["a: territory entry 'package.json' is inside paths no task may touch (package.json)"]);
  for (const territory of [["**"], ["src/**"], ["src/a/**", "docs/**"], ["package.json5"]]) assert.deepEqual(one(mapStream("a", { territory }), { excluded }), [], territory.join());
  assert.deepEqual(one(mapStream("a", { territory: [".nexus/**"] })), [], "no exclusions given: nothing to refuse");
  // An exclusion of one folder level leaves the folders beneath it open, so a territory over the whole folder can hold a task.
  for (const territory of [["docs/**"], ["docs/*/**"], ["docs/guide/**"]]) assert.deepEqual(one(mapStream("a", { territory }), { excluded: ["docs/*", "**/*.env"] }), [], territory.join());
  // The exclusions of a default config are plain folders and files: only a territory under one of them is refused.
  const usual = [".nexus/specs", ".nexus/plans", "docs/nexus/manifest.md"];
  assert.deepEqual(one(mapStream("a", { territory: [".nexus/specs/**"] }), { excluded: usual }), ["a: territory entry '.nexus/specs/**' is inside paths no task may touch (.nexus/specs)"]);
  assert.deepEqual(one(mapStream("a", { territory: [".nexus/plans/old/*.md"] }), { excluded: usual }), ["a: territory entry '.nexus/plans/old/*.md' is inside paths no task may touch (.nexus/plans)"]);
  for (const territory of [[".nexus/**"], [".nexus/s*/**"], ["docs/**"], ["*.md"]]) assert.deepEqual(one(mapStream("a", { territory }), { excluded: usual }), [], territory.join());
});
