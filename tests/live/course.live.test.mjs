// Spends the user's pool: ONE real plotting of a course on the Claude SDK provider. Runs only with NEXUS_LIVE set; never in CI.
// It answers whether a real model, given prompts/course.md, a small landed codebase and a short product description on
// an empty frontier, brings back a reply the course check accepts: the status line, what it sighted, whether it named
// an expedition, every finding, and how long it took. It asserts only that the plotting came back; a rejected course
// or a list of questions is a finding to read, not a failure. The raw reply is kept in a temp folder whose path is
// printed.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const live = !!process.env.NEXUS_LIVE;
const say = (label, value) => console.log(`[course-live] ${label}: ${typeof value === "string" ? value : JSON.stringify(value)}`);

const FILES = {
  "src/config/parse.js": "/** Parse `key = value` lines into an object. */\nexport function parseConfig(text) {\n  return Object.fromEntries(text.split(/\\r?\\n/).filter(Boolean).map((line) => line.split(\"=\").map((part) => part.trim())));\n}\n",
  "src/cli/main.js": "import fs from \"node:fs\";\nimport { parseConfig } from \"../config/parse.js\";\n\nconst config = parseConfig(fs.readFileSync(process.argv[2], \"utf8\"));\nconsole.log(config.name ?? \"(no name)\");\n",
  "docs/config.md": "# Config\n\nOne `key = value` per line.\n",
};
const TEXT = "This is the start of a small command-line tool that reads a config file and acts on it. Next I want: comments and quoted values in the config file; a `check` command that reports every problem in a file with its line number; and after that a `set` command that changes one key in place without disturbing the rest of the file. Keep it small.";

test("live: one real plotting of a course from a short product description on the Claude SDK", { skip: !live, timeout: 900_000 }, async () => {
  const { plotCourse } = await import("../../dist/server/commands/course.js");
  const { courseView, courseLine } = await import("../../dist/server/commands/course-state.js");
  const { parseCourse } = await import("../../dist/validate/course-check.js");
  const w = await worldWithStreams([], { patch: (c) => { c.roles.course = ["claude"]; } });
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-course-live-"));
  try {
    // The orchestrator reads a checkout of the galaxy's branch: the fixture's files are committed there first.
    for (const [rel, text] of Object.entries(FILES)) { fs.mkdirSync(path.dirname(path.join(w.dir, rel)), { recursive: true }); fs.writeFileSync(path.join(w.dir, rel), text); }
    w.git("add", "-A"); w.git("commit", "-qm", "fixture: three folders");

    const started = Date.now();
    const result = await plotCourse(w.g, { text: TEXT, timeoutMs: 840_000 });
    say("elapsed seconds", Math.round((Date.now() - started) / 1000));
    say("outcome", result.outcome);

    const voyage = w.g.db.get("voyages.byId", { id: result.voyageId });
    say("voyage", { id: voyage.id, status: voyage.status, provider: voyage.provider, model: voyage.model });
    let raw = "";
    try { raw = String(JSON.parse(voyage.report ?? "null")?.raw ?? ""); } catch { /* a failed plotting stores no reply */ }
    fs.writeFileSync(path.join(keep, "reply.txt"), raw);
    say("raw reply kept at", path.join(keep, "reply.txt"));
    say("reply characters", raw.length);
    say("status line", raw.split(/\r?\n/).find((line) => line.startsWith("COURSE:")) ?? "(none)");
    if (raw) {
      const parsed = parseCourse(raw);
      say("sectors in the reply", parsed.sectors.map((s) => s.id));
      say("prospects in the reply", parsed.prospects.map((p) => ({ id: p.id, title: p.title, sector: p.sector, buildsOn: p.buildsOn, purposeCharacters: p.purpose.length })));
      say("order", parsed.order);
      say("expedition", parsed.expedition);
    }
    if (result.outcome === "plotted") {
      const view = courseView(w.g);
      say("line", courseLine(view, { rung: "manual" }));
      say("counts", result.counts);
      for (const note of result.notes) say("note", note);
    }
    if (result.outcome === "rejected") { say("rejected for", result.kind); for (const finding of result.findings) say("finding", finding); }
    if (result.outcome === "failed" || result.outcome === "out_of_fuel" || result.outcome === "recalled") say("reason", result.reason);

    assert.equal(voyage.status, "docked", "the plotting came back");
  } finally { w.cleanup(); }
});
