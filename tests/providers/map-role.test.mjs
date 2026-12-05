import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseMapReport } from "../../dist/providers/adapter.js";
import { createClaudeAdapter } from "../../dist/providers/claude-sdk/index.js";
import { buildCodexArgs, createCodexAdapter } from "../../dist/providers/codex-mcp/index.js";
import { createFakeAdapter } from "../../dist/providers/fake/index.js";
import { buildAdapters } from "../../dist/providers/index.js";
import { parseMap } from "../../dist/validate/map-check.js";
import { makeRepo } from "../helpers.mjs";

const scripts = path.join(process.cwd(), "tests", "fixtures", "scripts");
const mapJob = (extra = {}) => ({ voyageId: "v", role: "map", specPath: "", specText: "", prompt: "MAP OF SYSTEM: nexus\n", round: 1, ...extra });
const ctx = (cwd = process.cwd()) => ({ cwd, touch: [], timeoutMs: 5000, signal: new AbortController().signal });
async function collect(iterable) { const events = []; for await (const event of iterable) events.push(event); return events; }
const writeScript = (dir, name, value) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(value));

test("parseMapReport recognizes only exact status lines and preserves raw", () => {
  for (const [raw, status] of [
    ["MAP: DRAWN\nresult", "DRAWN"],
    ["MAP: QUESTIONS", "QUESTIONS"],
    ["result\r\nMAP:\tDRAWN \t\r\nmore", "DRAWN"],
    ["MAP: QUESTIONS\nMAP: DRAWN", "QUESTIONS"],
    ["MAP: MAYBE", null],
    ["  MAP: DRAWN", null],
    ["x MAP: DRAWN", null],
    ["nothing here", null],
  ]) assert.deepEqual(parseMapReport(raw), { status, raw });
});

test("Claude map uses read-only tools and parses its map reply", async () => {
  let options;
  const raw = "MAP: DRAWN\nresult";
  const query = ({ options: value }) => { options = value; return (async function* () { yield { type: "result", subtype: "success", session_id: "s", usage: {}, result: raw }; })(); };
  const events = await collect(createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query }).dispatch(mapJob(), ctx("/map-root")));
  assert.deepEqual(options.tools, ["Read", "Grep", "Glob"]);
  assert.deepEqual(options.allowedTools, ["Read", "Grep", "Glob"]);
  assert.equal(options.cwd, "/map-root");
  assert.deepEqual(events.find((event) => event.kind === "done").data.report, { status: "DRAWN", raw });
});

test("Claude review retains Bash in its tool list for map support", async () => {
  let options;
  const query = ({ options: value }) => { options = value; return (async function* () { yield { type: "result", subtype: "success", session_id: "s", usage: {}, result: "VERDICT: APPROVE\nok" }; })(); };
  await collect(createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query }).dispatch({ ...mapJob(), role: "review" }, ctx()));
  assert.deepEqual(options.tools, ["Read", "Grep", "Glob", "Bash"]);
});

test("Codex map args are read-only, use only the job model, and ignore a previous session", () => {
  const schema = { properties: { prompt: {}, cwd: {}, sandbox: {}, "approval-policy": {}, model: {}, threadId: {} } };
  const config = { adapter: "codex-mcp", models: { sol: "x", default: "y" } };
  const job = mapJob({ model: "m1", specText: "- **Model hint**: sol", previousSessionId: "old" });
  const args = buildCodexArgs(job, ctx("/map-root"), schema, config);
  assert.equal(args.sandbox, "read-only");
  assert.equal(args.model, "m1");
  assert.equal(args.prompt, job.prompt);
  assert.equal(args.cwd, "/map-root");
  assert.equal("threadId" in args, false);
  assert.equal("model" in buildCodexArgs({ ...job, model: undefined }, ctx(), schema, config), false);
});

test("Codex map dispatch uses codex, parses questions, and emits no file changes", async () => {
  const repo = makeRepo();
  const calls = [];
  const client = {
    async connect() {},
    async listTools() { return { tools: [{ name: "codex", inputSchema: { properties: { prompt: {}, cwd: {}, sandbox: {}, "approval-policy": {} } } }] }; },
    async callTool(call) { calls.push(call); return { content: [{ type: "text", text: "MAP: QUESTIONS\ncheck this" }] }; },
    async close() {},
  };
  try {
    repo.write("uncommitted.txt", "dirty\n");
    const events = await collect(createCodexAdapter("codex", { adapter: "codex-mcp" }, { makeClient: async () => client }).dispatch(mapJob({ previousSessionId: "old" }), ctx(repo.dir)));
    assert.equal(calls[0].name, "codex");
    assert.equal(events.some((event) => event.kind === "file_changed"), false);
    assert.equal(events.find((event) => event.kind === "done").data.report.status, "QUESTIONS");
  } finally { repo.cleanup(); }
});

test("fake map uses the default reply, fills in the system, and parses cleanly", async () => {
  for (const [prompt, system] of [["MAP OF SYSTEM: nexus\n", "nexus"], ["draw it\n", "system"]]) {
    const events = await collect(createFakeAdapter(scripts).dispatch(mapJob({ prompt }), ctx()));
    const report = events.find((event) => event.kind === "done").data.report;
    assert.equal(report.status, "DRAWN");
    assert.match(report.raw, new RegExp(`enough for ${system}:`));
    assert.doesNotMatch(report.raw, /\{\{system\}\}/);
    const parsed = parseMap(report.raw);
    assert.equal(parsed.status, "DRAWN");
    assert.equal(parsed.streams.length, 1);
    assert.equal(parsed.streams[0].id, "core");
    assert.deepEqual(parsed.streams[0].territory, ["src/core/**"]);
    assert.deepEqual(parsed.findings, []);
  }
});

test("fake map prefers its system script and honors an explicit script", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "map-scripts-"));
  try {
    writeScript(dir, "map", { name: "map", role: "map", steps: [{ done: { map: "MAP: DRAWN\ndefault choice" } }] });
    writeScript(dir, "map-nexus", { name: "map-nexus", role: "map", steps: [{ done: { map: "MAP: QUESTIONS\nsystem choice" } }] });
    writeScript(dir, "map-other", { name: "map-other", role: "map", steps: [{ done: { map: "MAP: DRAWN\nwrong choice" } }] });
    writeScript(dir, "explicit", { name: "explicit", role: "map", steps: [{ done: { map: "MAP: DRAWN\nexplicit choice" } }] });
    const selected = await collect(createFakeAdapter(dir).dispatch(mapJob(), ctx()));
    assert.equal(selected.at(-1).data.report.raw, "MAP: QUESTIONS\nsystem choice");
    const explicit = await collect(createFakeAdapter(dir).dispatch(mapJob({ prompt: "MAP OF SYSTEM: nexus\nFAKE-SCRIPT: explicit\n" }), ctx()));
    assert.equal(explicit.at(-1).data.report.raw, "MAP: DRAWN\nexplicit choice");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("fake map follows a round redirect for a second drawing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "map-rounds-"));
  try {
    writeScript(dir, "base", { name: "base", role: "map", rounds: { "2": "next" }, steps: [{ done: { map: "MAP: QUESTIONS\nbase" } }] });
    writeScript(dir, "next", { name: "next", role: "map", steps: [{ done: { map: "MAP: DRAWN\nredirected" } }] });
    const events = await collect(createFakeAdapter(dir).dispatch(mapJob({ prompt: "FAKE-SCRIPT: base\n", round: 2 }), ctx()));
    assert.equal(events.at(-1).data.report.raw, "MAP: DRAWN\nredirected");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("all configured provider adapters list the map role", () => {
  const config = { providers: {
    fake: { adapter: "fake" }, claude: { adapter: "claude-sdk", auth: "login" }, codex: { adapter: "codex-mcp" },
  } };
  for (const adapter of Object.values(buildAdapters(config, { scriptsDir: scripts }))) assert.ok(adapter.roles.includes("map"), adapter.id);
});
