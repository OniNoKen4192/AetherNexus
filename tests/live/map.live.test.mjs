// Spends the user's pool: ONE real drawing of a map on the Claude SDK provider. Runs only with NEXUS_LIVE set; never in CI.
// It answers whether a real model, given prompts/map.md, brings back a reply the map check accepts: the status line,
// how many streams it drew, every map-check finding, and how long it took. It asserts only that the drawing came back;
// a rejected map or a list of questions is a finding to read, not a failure. The raw reply is kept in a temp folder
// whose path is printed.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const live = !!process.env.NEXUS_LIVE;
const say = (label, value) => console.log(`[map-live] ${label}: ${typeof value === "string" ? value : JSON.stringify(value)}`);

const FILES = {
  "src/config/parse.js": "/** Parse `key = value` lines into an object. */\nexport function parseConfig(text) {\n  return Object.fromEntries(text.split(/\\r?\\n/).filter(Boolean).map((line) => line.split(\"=\").map((part) => part.trim())));\n}\n",
  "src/cli/main.js": "import fs from \"node:fs\";\nimport { parseConfig } from \"../config/parse.js\";\n\nconst config = parseConfig(fs.readFileSync(process.argv[2], \"utf8\"));\nconsole.log(config.name ?? \"(no name)\");\n",
  "docs/config.md": "# Config\n\nOne `key = value` per line.\n",
};
const BRIEF = "The config file gets comments (lines starting with #) and quoted values (name = \"two words\"). The parser must accept both and reject a line with no '='. The command line prints a clear error for a rejected file instead of a stack trace. The docs describe the new format.";

test("live: one real drawing of a three-folder brief on the Claude SDK", { skip: !live, timeout: 900_000 }, async () => {
  const { drawMap } = await import("../../dist/server/commands/map.js");
  const { createSystem } = await import("../../dist/server/commands/system.js");
  const { mapView } = await import("../../dist/server/commands/map-state.js");
  const { parseMap } = await import("../../dist/validate/map-check.js");
  const w = await worldWithStreams([], { map: true, patch: (c) => { c.roles.map = ["claude"]; } });
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-map-live-"));
  try {
    // The orchestrator reads Fleet HQ's worktree, which starts from the main tree's HEAD: the fixture's files go there
    // first, and the system that is drawn is created after them.
    for (const [rel, text] of Object.entries(FILES)) { fs.mkdirSync(path.dirname(path.join(w.dir, rel)), { recursive: true }); fs.writeFileSync(path.join(w.dir, rel), text); }
    w.git("add", "-A"); w.git("commit", "-qm", "fixture: three folders");
    const { systemId } = createSystem(w.g, { slug: "live-map", title: "Config comments and quotes", brief: BRIEF });

    const started = Date.now();
    const result = await drawMap(w.g, { systemId, timeoutMs: 840_000 });
    say("elapsed seconds", Math.round((Date.now() - started) / 1000));
    say("outcome", result.outcome);

    const voyage = w.g.db.get("voyages.byId", { id: result.voyageId });
    say("voyage", { id: voyage.id, status: voyage.status, provider: voyage.provider, model: voyage.model });
    let raw = "";
    try { raw = String(JSON.parse(voyage.report ?? "null")?.raw ?? ""); } catch { /* a failed drawing stores no reply */ }
    fs.writeFileSync(path.join(keep, "reply.txt"), raw);
    say("raw reply kept at", path.join(keep, "reply.txt"));
    say("status line", raw.split(/\r?\n/).find((line) => line.startsWith("MAP:")) ?? "(none)");
    say("streams in the reply", raw ? parseMap(raw).streams.length : 0);
    if (result.outcome === "drawn") {
      say("streams", mapView(w.g, systemId).streams.map((s) => ({ id: s.id, stage: s.stage, territory: s.territory, dependsOn: s.dependsOn, provides: s.provides })));
      for (const note of result.notes) say("note", note);
    }
    if (result.outcome === "rejected") { say("rejected for", result.kind); for (const finding of result.findings) say("finding", finding); }
    if (result.outcome === "failed" || result.outcome === "out_of_fuel" || result.outcome === "recalled") say("reason", result.reason);

    assert.equal(voyage.status, "docked", "the drawing came back");
  } finally { w.cleanup(); }
});
