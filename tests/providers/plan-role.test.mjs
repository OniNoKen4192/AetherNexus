import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseSurveyReport } from "../../dist/providers/adapter.js";
import { createClaudeAdapter } from "../../dist/providers/claude-sdk/index.js";
import { buildCodexArgs, createCodexAdapter } from "../../dist/providers/codex-mcp/index.js";
import { createFakeAdapter } from "../../dist/providers/fake/index.js";
import { buildAdapters } from "../../dist/providers/index.js";
import { makeRepo } from "../helpers.mjs";

const scripts = path.join(process.cwd(), "tests", "fixtures", "scripts");
const planJob = (extra = {}) => ({ voyageId: "v", role: "plan", specPath: "", specText: "", prompt: "SURVEY OF STREAM: b\n", round: 1, ...extra });
const ctx = (cwd = process.cwd()) => ({ cwd, touch: [], timeoutMs: 5000, signal: new AbortController().signal });
async function collect(iterable) { const events = []; for await (const event of iterable) events.push(event); return events; }
const writeScript = (dir, name, value) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(value));

test("parseSurveyReport recognizes only exact status lines and preserves raw", () => {
  for (const [raw, status] of [
    ["SURVEY: CHARTED\n…", "CHARTED"],
    ["…\r\nSURVEY:\tCONCERNS \t\r\n…", "CONCERNS"],
    ["SURVEY: MAYBE", null],
    ["nothing here", null],
    ["prefix SURVEY: CHARTED", null],
  ]) assert.deepEqual(parseSurveyReport(raw), { status, raw });
});

test("Claude plan uses read-only tools and parses its survey reply", async () => {
  let options;
  const raw = "SURVEY: CHARTED\nresult";
  const query = ({ options: value }) => { options = value; return (async function* () { yield { type: "result", subtype: "success", session_id: "s", usage: {}, result: raw }; })(); };
  const events = await collect(createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query }).dispatch(planJob(), ctx("/survey-root")));
  assert.deepEqual(options.tools, ["Read", "Grep", "Glob"]);
  assert.deepEqual(options.allowedTools, ["Read", "Grep", "Glob"]);
  assert.equal(options.cwd, "/survey-root");
  assert.deepEqual(events.find((event) => event.kind === "done").data.report, { status: "CHARTED", raw });
});

test("Claude review retains Bash in its tool list", async () => {
  let options;
  const query = ({ options: value }) => { options = value; return (async function* () { yield { type: "result", subtype: "success", session_id: "s", usage: {}, result: "VERDICT: APPROVE\nok" }; })(); };
  await collect(createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query }).dispatch({ ...planJob(), role: "review" }, ctx()));
  assert.deepEqual(options.tools, ["Read", "Grep", "Glob", "Bash"]);
});

test("Codex plan args are read-only, use only the job model, and ignore a previous session", () => {
  const schema = { properties: { prompt: {}, cwd: {}, sandbox: {}, "approval-policy": {}, model: {}, threadId: {} } };
  const config = { adapter: "codex-mcp", models: { sol: "x", default: "y" } };
  const job = planJob({ model: "m1", specText: "- **Model hint**: sol", previousSessionId: "old" });
  const args = buildCodexArgs(job, ctx("/survey-root"), schema, config);
  assert.equal(args.sandbox, "read-only"); assert.equal(args.model, "m1"); assert.equal(args.cwd, "/survey-root"); assert.equal("threadId" in args, false);
  assert.equal("model" in buildCodexArgs({ ...job, model: undefined }, ctx(), schema, config), false);
});

test("Codex plan dispatch parses concerns and emits no file changes", async () => {
  const calls = [];
  const client = {
    async connect() {},
    async listTools() { return { tools: [{ name: "codex", inputSchema: { properties: { prompt: {}, cwd: {}, sandbox: {}, "approval-policy": {} } } }] }; },
    async callTool(call) { calls.push(call); return { content: [{ type: "text", text: "SURVEY: CONCERNS\ncheck this" }] }; },
    async close() {},
  };
  const events = await collect(createCodexAdapter("codex", { adapter: "codex-mcp" }, { makeClient: async () => client }).dispatch(planJob({ previousSessionId: "old" }), ctx()));
  assert.equal(calls[0].name, "codex");
  assert.equal(events.some((event) => event.kind === "file_changed"), false);
  assert.equal(events.at(-1).data.report.status, "CONCERNS");
});

test("fake plan uses the default survey and fills in the stream", async () => {
  const events = await collect(createFakeAdapter(scripts).dispatch(planJob(), ctx()));
  const report = events.at(-1).data.report;
  assert.equal(report.status, "CHARTED"); assert.match(report.raw, /=== SPEC b\.01 ===/); assert.match(report.raw, /src\/b\/charted\.js/); assert.doesNotMatch(report.raw, /\{\{stream\}\}/);
});

test("fake plan prefers a stream script unless an explicit script is named", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "survey-scripts-"));
  try {
    writeScript(dir, "survey-b", { name: "survey-b", role: "plan", steps: [{ done: { survey: "SURVEY: CONCERNS\nstream choice" } }] });
    writeScript(dir, "other", { name: "other", role: "plan", steps: [{ done: { survey: "SURVEY: CHARTED\nexplicit choice" } }] });
    assert.match((await collect(createFakeAdapter(dir).dispatch(planJob(), ctx()))).at(-1).data.report.raw, /stream choice/);
    const explicit = planJob({ prompt: "SURVEY OF STREAM: b\nFAKE-SCRIPT: other\n" });
    assert.match((await collect(createFakeAdapter(dir).dispatch(explicit, ctx()))).at(-1).data.report.raw, /explicit choice/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("fake plan follows a round redirect", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "survey-rounds-"));
  try {
    writeScript(dir, "base", { name: "base", role: "plan", rounds: { "2": "next" }, steps: [{ done: { survey: "SURVEY: CONCERNS\nbase" } }] });
    writeScript(dir, "next", { name: "next", role: "plan", steps: [{ done: { survey: "SURVEY: CHARTED\nredirected" } }] });
    const events = await collect(createFakeAdapter(dir).dispatch(planJob({ prompt: "FAKE-SCRIPT: base\n", round: 2 }), ctx()));
    assert.match(events.at(-1).data.report.raw, /redirected/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("all adapters built from config list the plan role", () => {
  const config = { providers: {
    fake: { adapter: "fake" }, claude: { adapter: "claude-sdk", auth: "login" }, codex: { adapter: "codex-mcp" }, placeholder: { adapter: "future" },
  } };
  for (const adapter of Object.values(buildAdapters(config, { scriptsDir: scripts }))) assert.ok(adapter.roles.includes("plan"), adapter.id);
});

test("parseSurveyReport reads the literal CRLF reply", () => {
  const raw = "…\r\nSURVEY: CONCERNS\r\n…";
  assert.deepEqual(parseSurveyReport(raw), { status: "CONCERNS", raw });
});

test("fake plan prefers the stream script over a default survey script in the same folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "survey-precedence-"));
  try {
    writeScript(dir, "survey", { name: "survey", role: "plan", steps: [{ done: { survey: "SURVEY: CHARTED\ndefault choice" } }] });
    writeScript(dir, "survey-b", { name: "survey-b", role: "plan", steps: [{ done: { survey: "SURVEY: CONCERNS\nstream choice" } }] });
    const stream = await collect(createFakeAdapter(dir).dispatch(planJob(), ctx()));
    assert.equal(stream.at(-1).data.report.raw, "SURVEY: CONCERNS\nstream choice");
    const fallback = await collect(createFakeAdapter(dir).dispatch(planJob({ prompt: "SURVEY OF STREAM: c\n" }), ctx()));
    assert.equal(fallback.at(-1).data.report.raw, "SURVEY: CHARTED\ndefault choice");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Codex plan emits no file_changed in a repository with uncommitted files", async () => {
  const repo = makeRepo();
  const sessionsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "codex-sessions-"));
  const replies = ["VERDICT: APPROVE\nok", "SURVEY: CONCERNS\ncheck this"];
  const client = {
    async connect() {},
    async listTools() { return { tools: [{ name: "codex", inputSchema: { properties: { prompt: {}, cwd: {}, sandbox: {}, "approval-policy": {} } } }] }; },
    async callTool() { return { content: [{ type: "text", text: replies.shift() }] }; },
    async close() {},
  };
  try {
    repo.write("uncommitted.txt", "dirty\n");
    const adapter = createCodexAdapter("codex", { adapter: "codex-mcp" }, { makeClient: async () => client, sessionsRoot });
    const reviewEvents = await collect(adapter.dispatch({ ...planJob(), role: "review" }, ctx(repo.dir)));
    assert.ok(reviewEvents.some((event) => event.kind === "file_changed" && event.data.path === "uncommitted.txt"));
    const planEvents = await collect(adapter.dispatch(planJob(), ctx(repo.dir)));
    assert.equal(planEvents.some((event) => event.kind === "file_changed"), false);
    assert.equal(planEvents.find((event) => event.kind === "done").data.report.status, "CONCERNS");
  } finally {
    repo.cleanup();
    fs.rmSync(sessionsRoot, { recursive: true, force: true });
  }
});
