// Spends the user's pool: ONE real split drawing on the Claude SDK provider. Runs only with NEXUS_LIVE set; never in CI.
// The first map of the prospect's system (three streams, two groups) comes from the fake provider, so the only real
// flight is the one this test is about: the owner splits (keep config and cli), and a real model, given prompts/map.md
// in split mode, must bring back a map of exactly the kept streams, a brief for them, and a prospect block for the rest.
// It reports the status line, the streams, the brief's length, the prospect, every map-check finding and the time taken.
// It asserts only that the drawing came back; a rejected map is a finding to read, not a failure. The raw reply and the
// prompt are kept in a temp folder whose path is printed.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";

const live = !!process.env.NEXUS_LIVE;
const say = (label, value) => console.log(`[map-split-live] ${label}: ${typeof value === "string" ? value : JSON.stringify(value)}`);

const FILES = {
  "src/config/parse.js": "/** Parse `key = value` lines into an object. */\nexport function parseConfig(text) {\n  return Object.fromEntries(text.split(/\\r?\\n/).filter(Boolean).map((line) => line.split(\"=\").map((part) => part.trim())));\n}\n",
  "src/cli/main.js": "import fs from \"node:fs\";\nimport { parseConfig } from \"../config/parse.js\";\n\nconst config = parseConfig(fs.readFileSync(process.argv[2], \"utf8\"));\nconsole.log(config.name ?? \"(no name)\");\n",
  "docs/config.md": "# Config\n\nOne `key = value` per line.\n",
};
const PURPOSE = "The config file gets comments (lines starting with #) and quoted values (name = \"two words\"). The parser must accept both and reject a line with no '='. The command line prints a clear error for a rejected file instead of a stack trace. The docs describe the new format.";
const WHOLE = mapReply({
  brief: "Comments and quoted values in the config file: the parser in src/config/parse.js, the error the command line prints, and the docs.",
  overview: "3 streams: the parser, the command line on top of it, and the docs on their own.",
  streams: [
    mapStream("config", { mission: "The parser accepts comments and quoted values and rejects a line with no '='.", territory: ["src/config/**"], provides: "parseConfig(text) in src/config/parse.js; it throws an Error whose message names the rejected line" }),
    mapStream("cli", { mission: "The command line prints a clear error for a rejected file instead of a stack trace.", territory: ["src/cli/**"], deps: ["config"], provides: "the command line's behaviour" }),
    mapStream("docs", { mission: "The docs describe comments and quoted values.", territory: ["docs/**"], provides: "docs/config.md" }),
  ],
});

test("live: one real split drawing of a prospect's map on the Claude SDK", { skip: !live, timeout: 900_000 }, async () => {
  const { drawMap, splitMap } = await import("../../dist/server/commands/map.js");
  const { sightProspect } = await import("../../dist/server/commands/frontier.js");
  const { openProspect } = await import("../../dist/server/commands/expedition.js");
  const { systemIdFor } = await import("../../dist/server/commands/system.js");
  const { mapView } = await import("../../dist/server/commands/map-state.js");
  const { parseMap } = await import("../../dist/validate/map-check.js");
  const w = await worldWithStreams([], { patch: (c) => { c.roles.map = ["claude"]; } });
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-map-split-live-"));
  try {
    // A prospect's system is cut from the galaxy's branch: the fixture's files go there before the prospect is opened.
    for (const [rel, text] of Object.entries(FILES)) { fs.mkdirSync(path.dirname(path.join(w.dir, rel)), { recursive: true }); fs.writeFileSync(path.join(w.dir, rel), text); }
    w.git("add", "-A"); w.git("commit", "-qm", "fixture: three folders");
    sightProspect(w.g, { id: "config", title: "Config comments and quotes", purpose: PURPOSE });
    openProspect(w.g, { id: "config" });
    const systemId = systemIdFor("config");

    // The first map, on the fake provider: no pool is spent on it.
    scriptMap(w, systemId, WHOLE);
    const first = await drawMap(w.g, { systemId, provider: "fake" });
    assert.equal(first.outcome, "drawn", JSON.stringify(first));
    say("choices offered", mapView(w.g, systemId).split_choices);

    // The one real flight: the split drawing.
    const real = w.g.adapters.claude; let prompt = "";
    w.g.adapters.claude = { ...real, dispatch: (job, context) => { if (job.role === "map") prompt = job.prompt; return real.dispatch(job, context); } };
    const started = Date.now();
    const result = await splitMap(w.g, { systemId, keep: ["config", "cli"], note: "The parser and the command line first; the docs can follow.", provider: "claude", timeoutMs: 840_000 });
    say("elapsed seconds", Math.round((Date.now() - started) / 1000));
    say("outcome", result.outcome);
    fs.writeFileSync(path.join(keep, "prompt.txt"), prompt);

    const voyage = w.g.db.get("voyages.byId", { id: result.voyageId });
    say("voyage", { id: voyage.id, status: voyage.status, provider: voyage.provider, model: voyage.model });
    let raw = "";
    try { raw = String(JSON.parse(voyage.report ?? "null")?.raw ?? ""); } catch { /* a failed drawing stores no reply */ }
    fs.writeFileSync(path.join(keep, "reply.txt"), raw);
    say("prompt and raw reply kept in", keep);
    say("status line", raw.split(/\r?\n/).find((line) => line.startsWith("MAP:")) ?? "(none)");
    if (raw) {
      const parsed = parseMap(raw);
      say("streams in the reply", parsed.streams.map((s) => s.id));
      say("brief, characters", parsed.brief.length);
      say("prospect block in the reply", parsed.prospect);
      say("split block in the reply", parsed.split);
    }
    if (result.outcome === "drawn") {
      const view = mapView(w.g, systemId);
      say("streams", view.streams.map((s) => ({ id: s.id, stage: s.stage, territory: s.territory, dependsOn: s.dependsOn })));
      say("split standing", view.split);
      for (const note of result.notes) say("note", note);
    }
    if (result.outcome === "rejected") { say("rejected for", result.kind); for (const finding of result.findings) say("finding", finding); }
    if (result.outcome === "failed" || result.outcome === "out_of_fuel" || result.outcome === "recalled") say("reason", result.reason);

    assert.equal(voyage.status, "docked", "the drawing came back");
  } finally { w.cleanup(); }
});
