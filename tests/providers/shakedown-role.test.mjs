import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseShakedownReport } from "../../dist/providers/adapter.js";
import { createClaudeAdapter } from "../../dist/providers/claude-sdk/index.js";
import { buildCodexArgs, createCodexAdapter } from "../../dist/providers/codex-exec/index.js";
import { createFakeAdapter } from "../../dist/providers/fake/index.js";
import { buildAdapters } from "../../dist/providers/index.js";
import { makeRepo } from "../helpers.mjs";
import { codexRun } from "../fixtures/codex-run.mjs";

const scripts = path.join(process.cwd(), "tests", "fixtures", "scripts");
const shakedownJob = (extra = {}) => ({ voyageId: "v", role: "shakedown", specPath: "", specText: "", prompt: "SHAKEDOWN OF SYSTEM: nexus\n", round: 1, ...extra });
const ctx = (cwd = process.cwd()) => ({ cwd, touch: [], timeoutMs: 5000, signal: new AbortController().signal });
async function collect(iterable) { const events = []; for await (const event of iterable) events.push(event); return events; }
const writeScript = (dir, name, value) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(value));

test("parseShakedownReport recognizes only exact status lines and preserves raw", () => {
  for (const [raw, status] of [
    ["SHAKEDOWN: PASSED\nresult", "PASSED"],
    ["SHAKEDOWN: PROBLEMS", "PROBLEMS"],
    ["result\r\nSHAKEDOWN:\tPASSED \t\r\nmore", "PASSED"],
    ["SHAKEDOWN: PROBLEMS\nSHAKEDOWN: PASSED", "PROBLEMS"],
    ["SHAKEDOWN: MAYBE", null],
    ["  SHAKEDOWN: PASSED", null],
    ["x SHAKEDOWN: PASSED", null],
    ["nothing here", null],
  ]) assert.deepEqual(parseShakedownReport(raw), { status, raw });
});

test("Claude shakedown uses its exact read-only tool list and parses problems", async () => {
  let options;
  const raw = "SHAKEDOWN: PROBLEMS\nA stream does not fit.";
  const query = ({ options: value }) => { options = value; return (async function* () { yield { type: "result", subtype: "success", session_id: "s", usage: {}, result: raw }; })(); };
  const events = await collect(createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query }).dispatch(shakedownJob({ previousSessionId: "old" }), ctx("/shakedown-root")));
  assert.deepEqual(options.tools, ["Read", "Grep", "Glob", "Bash"]);
  assert.deepEqual(options.allowedTools, ["Read", "Grep", "Glob", "Bash"]);
  assert.equal(options.resume, undefined);
  assert.deepEqual(events.find((event) => event.kind === "done").data.report, { status: "PROBLEMS", raw });
});

test("Claude map remains shell-free and shakedown has no write tools", async () => {
  const seen = [];
  const query = ({ options }) => { seen.push(options); return (async function* () { yield { type: "result", subtype: "success", session_id: "s", usage: {}, result: "SHAKEDOWN: PASSED" }; })(); };
  const adapter = createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query });
  await collect(adapter.dispatch({ ...shakedownJob(), role: "map", prompt: "MAP OF SYSTEM: nexus\n" }, ctx()));
  await collect(adapter.dispatch(shakedownJob(), ctx()));
  assert.equal(seen[0].tools.includes("Bash"), false);
  for (const tool of ["Edit", "Write", "MultiEdit"]) assert.equal(seen[1].tools.includes(tool), false);
});

test("Codex shakedown args are read-only, use only the job model, and start fresh", () => {
  const config = { adapter: "codex-exec", models: { sol: "x", default: "y" } };
  const job = shakedownJob({ model: "m1", specText: "- **Model hint**: sol", previousSessionId: "old" });
  assert.deepEqual(buildCodexArgs(job, config), ["exec", "--json", "-c", "sandbox_mode=read-only", "-c", "approval_policy=never", "-m", "m1", "-"]);
  const withoutModel = buildCodexArgs({ ...job, model: undefined }, config);
  assert.equal(withoutModel.includes("-m"), false);
  assert.equal(withoutModel.includes("resume"), false);
  assert.equal(withoutModel.includes("old"), false);
});

test("Codex shakedown parses a pass and emits no file changes", async () => {
  const repo = makeRepo();
  const standIn = codexRun({ reply: "SHAKEDOWN: PASSED\nEverything fits." });
  try {
    repo.write("uncommitted.txt", "dirty\n");
    const events = await collect(createCodexAdapter("codex", { adapter: "codex-exec" }, { run: standIn.run }).dispatch(shakedownJob({ previousSessionId: "old" }), ctx(repo.dir)));
    assert.equal(events.some((event) => event.kind === "file_changed"), false);
    assert.equal(events.find((event) => event.kind === "done").data.report.status, "PASSED");
  } finally { repo.cleanup(); }
});

test("fake shakedown uses the default reply and fills in the named or fallback system", async () => {
  for (const [prompt, system] of [["SHAKEDOWN OF SYSTEM: nexus\n", "nexus"], ["run it\n", "system"]]) {
    const events = await collect(createFakeAdapter(scripts).dispatch(shakedownJob({ prompt }), ctx()));
    const report = events.find((event) => event.kind === "done").data.report;
    assert.equal(report.status, "PASSED");
    assert.match(report.raw, new RegExp(`streams of ${system} fit together`));
    assert.doesNotMatch(report.raw, /\{\{system\}\}/);
  }
});

test("fake shakedown selects only its named system script unless explicitly overridden", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shakedown-scripts-"));
  try {
    writeScript(dir, "shakedown", { name: "shakedown", role: "shakedown", steps: [{ done: { shakedown: "SHAKEDOWN: PASSED\ndefault choice" } }] });
    writeScript(dir, "shakedown-nexus", { name: "shakedown-nexus", role: "shakedown", steps: [{ done: { shakedown: "SHAKEDOWN: PROBLEMS\nsystem choice" } }] });
    writeScript(dir, "shakedown-other", { name: "shakedown-other", role: "shakedown", steps: [{ done: { shakedown: "SHAKEDOWN: PROBLEMS\nwrong choice" } }] });
    writeScript(dir, "explicit", { name: "explicit", role: "shakedown", steps: [{ done: { shakedown: "SHAKEDOWN: PASSED\nexplicit choice" } }] });
    const adapter = createFakeAdapter(dir);
    const selected = await collect(adapter.dispatch(shakedownJob(), ctx()));
    assert.equal(selected.at(-1).data.report.raw, "SHAKEDOWN: PROBLEMS\nsystem choice");
    const explicit = await collect(adapter.dispatch(shakedownJob({ prompt: "SHAKEDOWN OF SYSTEM: nexus\nFAKE-SCRIPT: explicit\n" }), ctx()));
    assert.equal(explicit.at(-1).data.report.raw, "SHAKEDOWN: PASSED\nexplicit choice");
    const other = await collect(adapter.dispatch(shakedownJob({ prompt: "SHAKEDOWN OF SYSTEM: absent\n" }), ctx()));
    assert.equal(other.at(-1).data.report.raw, "SHAKEDOWN: PASSED\ndefault choice");
    const mapOnly = await collect(adapter.dispatch(shakedownJob({ prompt: "MAP OF SYSTEM: nexus\n" }), ctx()));
    assert.equal(mapOnly.at(-1).data.report.raw, "SHAKEDOWN: PASSED\ndefault choice");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("fake shakedown follows a round redirect for a second reading", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shakedown-rounds-"));
  try {
    writeScript(dir, "base", { name: "base", role: "shakedown", rounds: { "2": "next" }, steps: [{ done: { shakedown: "SHAKEDOWN: PROBLEMS\nbase" } }] });
    writeScript(dir, "next", { name: "next", role: "shakedown", steps: [{ done: { shakedown: "SHAKEDOWN: PASSED\nredirected" } }] });
    const events = await collect(createFakeAdapter(dir).dispatch(shakedownJob({ prompt: "FAKE-SCRIPT: base\n", round: 2 }), ctx()));
    assert.equal(events.at(-1).data.report.raw, "SHAKEDOWN: PASSED\nredirected");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("all configured provider adapters list the shakedown role", () => {
  const config = { providers: {
    fake: { adapter: "fake" }, claude: { adapter: "claude-sdk", auth: "login" }, codex: { adapter: "codex-exec" },
  } };
  for (const adapter of Object.values(buildAdapters(config, { scriptsDir: scripts }))) assert.ok(adapter.roles.includes("shakedown"), adapter.id);
});
