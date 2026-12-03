// Spends the user's pool: ONE real survey on the Claude SDK provider. Runs only with NEXUS_LIVE set; never in CI.
// It answers whether a real model, given prompts/plan.md, brings back a reply the plan check accepts: the status line,
// how many specs it charted, every plan-check finding, and how long it took. It asserts only that the voyage docked;
// a rejected survey is a finding to read, not a failure. The raw reply is kept in a temp folder whose path is printed.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { execFileSync } from "node:child_process";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const live = !!process.env.NEXUS_LIVE;
const say = (label, value) => console.log(`[survey-live] ${label}: ${typeof value === "string" ? value : JSON.stringify(value)}`);

const FILES = {
  "src/a/slug.js": "/** Turn a title into a URL slug: lower case, words joined by single dashes. */\nexport function slug(title) {\n  return title.trim().toLowerCase().split(/\\s+/).join(\"-\");\n}\n",
  "src/a/slug.test.js": "import { test } from \"node:test\"; import assert from \"node:assert/strict\";\nimport { slug } from \"./slug.js\";\n\ntest(\"words are joined by dashes\", () => { assert.equal(slug(\"Hello Big World\"), \"hello-big-world\"); });\n",
  "src/a/README.md": "# slug\n\n`slug(title)` turns a title into a URL slug. Run the tests with `node --test src/a/`.\n",
};
const MISSION = "slug() must also strip punctuation (keep letters, digits and dashes) and collapse repeated dashes; cover both with tests and say so in the README.";

test("live: one real survey of a three-file stream on the Claude SDK", { skip: !live, timeout: 900_000 }, async () => {
  const { sendSurvey } = await import("../../dist/server/commands/survey.js");
  const { amendPlanet } = await import("../../dist/server/commands/assign.js");
  const { parseSurvey } = await import("../../dist/validate/plan-check.js");
  const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }], (c) => { c.roles.plan = ["claude"]; });
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-survey-live-"));
  try {
    const planetId = w.planetOf("a");
    // The survey ship reads the planet's own worktree, so the fixture's three files are committed on the planet's branch.
    const worktree = path.resolve(w.dir, String(w.g.db.get("planets.byId", { id: planetId }).worktree));
    for (const [rel, text] of Object.entries(FILES)) { fs.mkdirSync(path.dirname(path.join(worktree, rel)), { recursive: true }); fs.writeFileSync(path.join(worktree, rel), text); }
    execFileSync("git", ["add", "-A"], { cwd: worktree }); execFileSync("git", ["commit", "-qm", "fixture: three files"], { cwd: worktree });
    amendPlanet(w.g, { planetId, mission: MISSION });

    const started = Date.now();
    const result = await sendSurvey(w.g, { planetId, timeoutMs: 840_000 });
    say("elapsed seconds", Math.round((Date.now() - started) / 1000));
    say("outcome", result.outcome);

    const voyage = w.g.db.get("voyages.byId", { id: result.voyageId });
    say("voyage", { id: voyage.id, status: voyage.status, provider: voyage.provider, model: voyage.model });
    let raw = "";
    try { raw = String(JSON.parse(voyage.report ?? "null")?.raw ?? ""); } catch { /* an adrift voyage stores no reply */ }
    fs.writeFileSync(path.join(keep, "reply.txt"), raw);
    say("raw reply kept at", path.join(keep, "reply.txt"));
    say("status line", raw.split(/\r?\n/).find((line) => line.startsWith("SURVEY:")) ?? "(none)");
    say("specs in the reply", raw ? parseSurvey(raw).specs?.length ?? 0 : 0);
    if (result.outcome === "charted") say("charted tasks", result.tasks);
    if (result.outcome === "rejected") { say("rejected for", result.kind); for (const finding of result.findings) say("finding", finding); }
    if (result.outcome === "adrift" || result.outcome === "out_of_fuel" || result.outcome === "recalled") say("reason", result.reason);

    assert.equal(voyage.status, "docked", "the survey voyage came back");
  } finally { w.cleanup(); }
});
