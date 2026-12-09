import { after, test } from "node:test"; import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
import { createCodexAdapter, buildCodexArgs, textOf } from "../../dist/providers/codex-mcp/index.js";
import { makeRepo } from "../helpers.mjs";

const isolatedCodexHome = mkdtempSync(path.join(tmpdir(), "codex-home-"));
process.env.CODEX_HOME = isolatedCodexHome;
after(() => rmSync(isolatedCodexHome, { recursive: true, force: true }));

const SCHEMA = { properties: { prompt: {}, cwd: {}, sandbox: {}, "approval-policy": {}, model: {}, threadId: {} } };
const baseJob = { voyageId: "v", role: "implement", specPath: "s", specText: "- **Model hint**: terra\n", prompt: "NEXUS-SPEC: do it", round: 1 };
const mkCtx = (cwd, signal = new AbortController().signal) => ({ cwd, touch: ["src/**"], timeoutMs: 5000, signal });
async function run(a, j, c) { const ev = []; for await (const e of a.dispatch(j, c)) ev.push(e); return ev; }
function stub({ schema = SCHEMA, result, onCall, hang } = {}) {
  const s = { calls: [], closed: 0, connected: 0 };
  s.client = {
    async connect() { s.connected++; },
    async listTools() { return { tools: [{ name: "codex", inputSchema: schema }, { name: "codex-reply", inputSchema: schema }] }; },
    async callTool(a) { s.calls.push(a); if (hang) return new Promise(() => {}); onCall?.(a); return result ?? { content: [{ type: "text", text: "STATUS: IMPLEMENTED" }], structuredContent: { threadId: "th-1", content: "STATUS: IMPLEMENTED" } }; },
    async close() { s.closed++; },
  };
  return s;
}
const cfg = { adapter: "codex-mcp", models: { default: "m-def", terra: "m-terra" }, ratelimit_signal: ["usage limit"] };
const fixtureRoot = path.join(process.cwd(), "tests", "fixtures", "codex-sessions");
const fixtureId = "01a1e11a-deaf-7e60-a634-bf3cc2f96ec0";

test("first call: args carry cwd/prompt/sandbox/approval, tier model, no unknown keys; session_id = threadId", async () => {
  const repo = makeRepo(); const s = stub();
  try {
    const a = createCodexAdapter("codex", cfg, { makeClient: async () => s.client });
    const ev = await run(a, baseJob, mkCtx(repo.dir));
    assert.equal(s.calls[0].name, "codex");
    const args = s.calls[0].arguments;
    assert.equal(args.cwd, repo.dir); assert.match(args.prompt, /^NEXUS-SPEC:/); assert.equal(args.sandbox, "workspace-write"); assert.equal(args["approval-policy"], "never"); assert.equal(args.model, "m-terra");
    assert.ok(Object.keys(args).every((k) => k in SCHEMA.properties));
    assert.match(ev[0].data.text, /dispatching to codex mcp-server \(tool codex, sandbox workspace-write\)/);
    const done = ev.at(-1); assert.equal(done.kind, "done"); assert.equal(done.data.report.status, "IMPLEMENTED"); assert.equal(done.data.session_id, "th-1");
    assert.ok(s.closed >= 1);
  } finally { repo.cleanup(); }
});
test("the tool call outlasts the voyage's own deadline, so the MCP client's 60 s default never ends a flight", async () => {
  const repo = makeRepo(); const s = stub(); const seen = [];
  s.client.callTool = async (a, schema, options) => { seen.push({ schema, options }); return { content: [{ type: "text", text: "STATUS: IMPLEMENTED" }] }; };
  try {
    const a = createCodexAdapter("codex", cfg, { makeClient: async () => s.client });
    await run(a, baseJob, { ...mkCtx(repo.dir), timeoutMs: 30 * 60 * 1000 });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].schema, undefined);
    assert.ok(seen[0].options.timeout > 30 * 60 * 1000, `timeout ${seen[0].options?.timeout} must be longer than the voyage's 30 minutes`);
  } finally { repo.cleanup(); }
});
test("model falls back to default when no tier hint matches; omitted when none configured", () => {
  const ctx = mkCtx("/x");
  assert.equal(buildCodexArgs({ ...baseJob, specText: "- **Model hint**: nope\n" }, ctx, SCHEMA, cfg).model, "m-def");
  assert.equal("model" in buildCodexArgs(baseJob, ctx, SCHEMA, { adapter: "codex-mcp" }), false);
});
test("schema-driven key dropping logs a text event", async () => {
  const repo = makeRepo(); const s = stub({ schema: { properties: { prompt: {}, cwd: {}, sandbox: {}, "approval-policy": {} } } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client }), baseJob, mkCtx(repo.dir));
    assert.equal("model" in s.calls[0].arguments, false);
    assert.ok(ev.some((e) => e.kind === "text" && /does not advertise: model.*dropped/.test(e.data.text)));
  } finally { repo.cleanup(); }
});
test("file_changed for files written during the call", async () => {
  const repo = makeRepo(); const s = stub({ onCall: () => { repo.write("src/lib/new.js", "x\n"); repo.write("README.md", "changed\n"); } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client }), baseJob, mkCtx(repo.dir));
    const paths = ev.filter((e) => e.kind === "file_changed").map((e) => e.data.path).sort();
    assert.deepEqual(paths, ["README.md", "src/lib/new.js"]);
    assert.ok(ev.findIndex((e) => e.kind === "file_changed") < ev.findIndex((e) => e.kind === "done"));
  } finally { repo.cleanup(); }
});
test("isError + ratelimit signal -> rate_limited error, no done", async () => {
  const repo = makeRepo(); const s = stub({ result: { isError: true, content: [{ type: "text", text: "You hit the Usage Limit" }] } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client }), baseJob, mkCtx(repo.dir));
    const e = ev.at(-1); assert.equal(e.kind, "error"); assert.equal(e.data.classification, "rate_limited"); assert.equal(ev.some((x) => x.kind === "done"), false);
  } finally { repo.cleanup(); }
});
test("classify: defaults, capacity, backend_failure, unknown", () => {
  const a = createCodexAdapter("codex", { adapter: "codex-mcp" });
  assert.equal(a.classify(new Error("HTTP 429")), "rate_limited"); assert.equal(a.classify("insufficient_quota"), "capacity");
  assert.equal(a.classify(new Error("spawn codex ENOENT")), "backend_failure"); assert.equal(a.classify("???"), "unknown");
});
test("a session the codex server no longer knows: the round starts a fresh session with the whole prompt", async () => {
  const repo = makeRepo(); const s = stub();
  s.client.callTool = async (a) => {
    s.calls.push(a);
    if (a.name === "codex-reply") return { isError: true, content: [{ type: "text", text: "Session not found for thread_id: th-0" }] };
    return { content: [{ type: "text", text: "STATUS: IMPLEMENTED" }], structuredContent: { threadId: "th-9", content: "STATUS: IMPLEMENTED" } };
  };
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client }), { ...baseJob, round: 2, previousSessionId: "th-0" }, mkCtx(repo.dir));
    assert.deepEqual(s.calls.map((c) => c.name), ["codex-reply", "codex"]);
    const args = s.calls[1].arguments;
    assert.equal(args.prompt, "NEXUS-SPEC: do it"); assert.equal(args.cwd, repo.dir); assert.equal(args.sandbox, "workspace-write"); assert.equal(args.model, "m-terra");
    assert.equal("threadId" in args, false);
    assert.ok(ev.some((e) => e.kind === "text" && /th-0.*fresh session/.test(e.data.text)), "the event stream says why a fresh session was started");
    assert.equal(ev.filter((e) => e.kind === "error").length, 0);
    const done = ev.at(-1); assert.equal(done.kind, "done"); assert.equal(done.data.report.status, "IMPLEMENTED"); assert.equal(done.data.session_id, "th-9");
  } finally { repo.cleanup(); }
});
test("any other error from codex-reply is reported, with no second call", async () => {
  const repo = makeRepo(); const s = stub({ result: { isError: true, content: [{ type: "text", text: "something else broke" }] } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client }), { ...baseJob, round: 2, previousSessionId: "th-0" }, mkCtx(repo.dir));
    assert.deepEqual(s.calls.map((c) => c.name), ["codex-reply"]);
    assert.equal(ev.at(-1).kind, "error"); assert.equal(ev.at(-1).data.message, "something else broke");
  } finally { repo.cleanup(); }
});
test("round 2 with previousSessionId -> codex-reply with threadId", async () => {
  const repo = makeRepo(); const s = stub();
  try {
    await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client }), { ...baseJob, round: 2, previousSessionId: "th-0" }, mkCtx(repo.dir));
    assert.equal(s.calls[0].name, "codex-reply"); assert.deepEqual(s.calls[0].arguments, { prompt: "NEXUS-SPEC: do it", threadId: "th-0" });
  } finally { repo.cleanup(); }
});
test("abort: closes the client and emits no done", async () => {
  const repo = makeRepo(); const s = stub({ hang: true }); const ac = new AbortController();
  try {
    const p = run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client }), baseJob, mkCtx(repo.dir, ac.signal));
    setTimeout(() => ac.abort(), 50); const ev = await p;
    assert.ok(s.closed >= 1); assert.equal(ev.some((e) => e.kind === "done"), false);
  } finally { repo.cleanup(); }
});
test("textOf joins text blocks", () => assert.equal(textOf({ content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }] }), "ab"));

test("I3: review-role calls run in Codex's read-only sandbox", async () => {
  const repo = makeRepo(); const s = stub({ result: { content: [{ type: "text", text: "VERDICT: APPROVE\nfine" }] } });
  try {
    const a = createCodexAdapter("codex", cfg, { makeClient: async () => s.client });
    const ev = await run(a, { ...baseJob, role: "review" }, mkCtx(repo.dir));
    assert.equal(s.calls[0].arguments.sandbox, "read-only"); assert.match(ev[0].data.text, /sandbox read-only/);
    assert.equal(buildCodexArgs({ ...baseJob, role: "review" }, mkCtx(repo.dir), SCHEMA, cfg).sandbox, "read-only");
    assert.equal(buildCodexArgs(baseJob, mkCtx(repo.dir), SCHEMA, cfg).sandbox, "workspace-write");
  } finally { repo.cleanup(); }
});

test("session log fuel readings are yielded before done", async () => {
  const repo = makeRepo(); const s = stub({ result: { content: [{ type: "text", text: "STATUS: IMPLEMENTED" }], structuredContent: { threadId: fixtureId } } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client, sessionsRoot: fixtureRoot }), baseJob, mkCtx(repo.dir));
    assert.deepEqual(ev.slice(-3).map((e) => e.kind), ["fuel", "fuel", "done"]);
  } finally { repo.cleanup(); }
});

test("empty sessions root preserves exact existing events", async () => {
  const repo = makeRepo(); const empty = mkdtempSync(path.join(tmpdir(), "codex-empty-")); const s = stub();
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client, sessionsRoot: empty }), baseJob, mkCtx(repo.dir));
    assert.deepEqual(ev.map(({ ts, ...event }) => event), [
      { kind: "text", data: { text: "dispatching to codex mcp-server (tool codex, sandbox workspace-write)" } },
      { kind: "done", data: { report: { status: "IMPLEMENTED", raw: "STATUS: IMPLEMENTED" }, session_id: "th-1" } },
    ]);
  } finally { repo.cleanup(); rmSync(empty, { recursive: true, force: true }); }
});

test("reply without a reported thread id uses the previous session only for fuel", async () => {
  const repo = makeRepo(); const s = stub({ result: { content: [{ type: "text", text: "STATUS: IMPLEMENTED" }] } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client, sessionsRoot: fixtureRoot }), { ...baseJob, round: 2, previousSessionId: fixtureId }, mkCtx(repo.dir));
    assert.deepEqual(ev.slice(-3).map((e) => e.kind), ["fuel", "fuel", "done"]);
    assert.equal("session_id" in ev.at(-1).data, false);
  } finally { repo.cleanup(); }
});

test("reply rate-limit error without a reported thread id uses previous-session fuel", async () => {
  const repo = makeRepo(); const s = stub({ result: { isError: true, content: [{ type: "text", text: "Usage Limit reached" }] } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client, sessionsRoot: fixtureRoot }), { ...baseJob, round: 2, previousSessionId: fixtureId }, mkCtx(repo.dir));
    assert.deepEqual(ev.slice(-3).map((e) => e.kind), ["fuel", "fuel", "error"]);
    assert.equal(ev.at(-1).data.classification, "rate_limited");
    assert.equal(ev.at(-1).data.resets_at, new Date(1794760000000).toISOString());
  } finally { repo.cleanup(); }
});

test("empty sessions root reply without a reported thread id preserves exact events", async () => {
  const repo = makeRepo(); const empty = mkdtempSync(path.join(tmpdir(), "codex-empty-")); const s = stub({ result: { content: [{ type: "text", text: "STATUS: IMPLEMENTED" }] } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client, sessionsRoot: empty }), { ...baseJob, round: 2, previousSessionId: "th-0" }, mkCtx(repo.dir));
    assert.deepEqual(ev.map(({ ts, ...event }) => event), [
      { kind: "text", data: { text: "dispatching to codex mcp-server (tool codex-reply, sandbox workspace-write)" } },
      { kind: "done", data: { report: { status: "IMPLEMENTED", raw: "STATUS: IMPLEMENTED" } } },
    ]);
  } finally { repo.cleanup(); rmSync(empty, { recursive: true, force: true }); }
});

test("rate-limit errors include fuel readings and reset of the fullest window", async () => {
  const repo = makeRepo(); const s = stub({ result: { isError: true, content: [{ type: "text", text: "Usage Limit reached" }], structuredContent: { threadId: fixtureId } } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client, sessionsRoot: fixtureRoot }), baseJob, mkCtx(repo.dir));
    assert.deepEqual(ev.slice(-3).map((e) => e.kind), ["fuel", "fuel", "error"]);
    assert.equal(ev.at(-1).data.classification, "rate_limited");
    assert.equal(ev.at(-1).data.resets_at, new Date(1794760000000).toISOString());
  } finally { repo.cleanup(); }
});

test("error without a thread id has no fuel reading or reset", async () => {
  const repo = makeRepo(); const s = stub({ result: { isError: true, content: [{ type: "text", text: "Usage Limit reached" }] } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { makeClient: async () => s.client, sessionsRoot: fixtureRoot }), baseJob, mkCtx(repo.dir));
    assert.equal(ev.some((e) => e.kind === "fuel"), false);
    assert.equal(ev.at(-1).kind, "error"); assert.equal("resets_at" in ev.at(-1).data, false);
  } finally { repo.cleanup(); }
});
