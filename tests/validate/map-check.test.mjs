// The map parser and the map check: pure, so every case is text in and findings out.
import assert from "node:assert/strict"; import test from "node:test";
import { mapCheck, parseMap, renderMap } from "../../dist/validate/map-check.js";
import { mapReply, mapStream } from "../fixtures/map.mjs";

const TRACKED = ["src/a/one.js", "src/a/two.js", "src/b/one.js", "src/shared/util.js", "docs/readme.md", "package.json"];
const input = (over = {}) => ({ maxStreams: 6, takenStreams: [], tracked: TRACKED, unsurveyable: () => null, ...over });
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
