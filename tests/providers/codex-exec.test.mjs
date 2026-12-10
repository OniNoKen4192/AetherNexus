import { after, test } from "node:test"; import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
import { createCodexAdapter, buildCodexArgs } from "../../dist/providers/codex-exec/index.js";
import { makeRepo } from "../helpers.mjs";
import { codexRun, flightLines } from "../fixtures/codex-run.mjs";

const isolatedCodexHome = mkdtempSync(path.join(tmpdir(), "codex-home-"));
process.env.CODEX_HOME = isolatedCodexHome;
after(() => rmSync(isolatedCodexHome, { recursive: true, force: true }));

const baseJob = { voyageId: "v", role: "implement", specPath: "s", specText: "- **Model hint**: terra\n", prompt: "NEXUS-SPEC: do it", round: 1 };
const round2 = { ...baseJob, round: 2, previousSessionId: "th-0" };
const mkCtx = (cwd, signal = new AbortController().signal) => ({ cwd, touch: ["src/**"], timeoutMs: 5000, signal });
async function run(a, j, c) { const ev = []; for await (const e of a.dispatch(j, c)) ev.push(e); return ev; }
const bare = (events) => events.map(({ ts, ...event }) => event);
const cfg = { adapter: "codex-exec", models: { default: "m-def", terra: "m-terra" }, ratelimit_signal: ["usage limit"] };
const fixtureRoot = path.join(process.cwd(), "tests", "fixtures", "codex-sessions");
const fixtureId = "01a1e11a-deaf-7e60-a634-bf3cc2f96ec0";
const FRESH = ["exec", "--json", "-c", "sandbox_mode=workspace-write", "-c", "approval_policy=never", "-m", "m-terra", "-"];
const failed = (message) => [{ type: "thread.started", thread_id: fixtureId }, { type: "turn.started" }, { type: "turn.failed", error: { message } }];

test("first flight: codex exec --json with sandbox, approval and the tier's model; the prompt goes in on stdin, the cwd is the process's; session_id is the thread id", async () => {
  const repo = makeRepo(); const s = codexRun();
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run }), baseJob, mkCtx(repo.dir));
    assert.equal(s.calls.length, 1);
    assert.deepEqual(s.calls[0].args, FRESH); assert.equal(s.calls[0].cwd, repo.dir); assert.equal(s.calls[0].prompt, "NEXUS-SPEC: do it");
    assert.ok(!s.calls[0].args.includes("NEXUS-SPEC: do it"), "the prompt is never on the command line");
    assert.match(ev[0].data.text, /dispatching to codex exec \(new session, sandbox workspace-write\)/);
    const done = ev.at(-1); assert.equal(done.kind, "done"); assert.equal(done.data.report.status, "IMPLEMENTED"); assert.equal(done.data.session_id, "th-1");
  } finally { repo.cleanup(); }
});
test("model falls back to default when no tier hint matches; omitted when none configured; an id a shell could misread is refused", () => {
  assert.deepEqual(buildCodexArgs({ ...baseJob, specText: "- **Model hint**: nope\n" }, cfg).slice(-3), ["-m", "m-def", "-"]);
  assert.equal(buildCodexArgs(baseJob, { adapter: "codex-exec" }).includes("-m"), false);
  assert.throws(() => buildCodexArgs(baseJob, { adapter: "codex-exec", models: { default: "m & calc" } }), /is not a model id/);
  assert.throws(() => buildCodexArgs({ ...round2, previousSessionId: "x; rm" }, cfg), /is not a session id/);
});
test("a model id that cannot go on the command line ends the flight as an error before any process starts", async () => {
  const repo = makeRepo(); const s = codexRun();
  try {
    const ev = await run(createCodexAdapter("codex", { adapter: "codex-exec", models: { default: "a b" } }, { run: s.run }), baseJob, mkCtx(repo.dir));
    assert.equal(s.calls.length, 0); assert.equal(ev.at(-1).kind, "error"); assert.match(ev.at(-1).data.message, /is not a model id/);
  } finally { repo.cleanup(); }
});
test("the feed shows what Codex does: commands, file changes, messages and usage, in order; unknown lines are passed over", async () => {
  const repo = makeRepo(); const long = "x".repeat(5000);
  const s = codexRun({ lines: [
    "not json at all", "null", { type: "something.new", payload: 1 },
    { type: "thread.started", thread_id: "th-7" }, { type: "turn.started" },
    { type: "item.completed", item: { id: "r1", type: "reasoning", text: "thinking" } },
    { type: "item.started", item: { id: "c1", type: "command_execution", command: "node --test", status: "in_progress" } },
    { type: "item.completed", item: { id: "c1", type: "command_execution", command: "node --test", aggregated_output: long, exit_code: 1, status: "failed" } },
    { type: "item.completed", item: { id: "f1", type: "file_change", changes: [{ path: "src/a.js", kind: "add" }], status: "completed" } },
    { type: "item.completed", item: { id: "m1", type: "agent_message", text: "working on it" } },
    { type: "item.completed", item: { id: "e1", type: "error", message: "a warning" } },
    { type: "item.completed", item: { id: "m2", type: "agent_message", text: "STATUS: IMPLEMENTED" } },
    { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 90, output_tokens: 7 } },
  ] });
  try {
    const ev = bare(await run(createCodexAdapter("codex", cfg, { run: s.run, sessionsRoot: mkdtempSync(path.join(tmpdir(), "codex-empty-")) }), baseJob, mkCtx(repo.dir)));
    assert.deepEqual(ev.slice(1), [
      { kind: "tool_use", data: { name: "shell", input: { command: "node --test" }, id: "c1" } },
      { kind: "tool_result", data: { id: "c1", ok: false, output: `${"x".repeat(2000)}…` } },
      { kind: "tool_use", data: { name: "file_change", input: { changes: [{ path: "src/a.js", kind: "add" }] }, id: "f1" } },
      { kind: "tool_result", data: { id: "f1", ok: true } },
      { kind: "text", data: { text: "working on it" } },
      { kind: "text", data: { text: "codex: a warning" } },
      { kind: "text", data: { text: "STATUS: IMPLEMENTED" } },
      { kind: "usage", data: { input_tokens: 100, output_tokens: 7 } },
      { kind: "done", data: { report: { status: "IMPLEMENTED", raw: "STATUS: IMPLEMENTED" }, session_id: "th-7" } },
    ], "the last message is the report");
  } finally { repo.cleanup(); }
});
test("file_changed for files written during the flight", async () => {
  const repo = makeRepo(); const s = codexRun({ onRun: () => { repo.write("src/lib/new.js", "x\n"); repo.write("README.md", "changed\n"); } });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run }), baseJob, mkCtx(repo.dir));
    assert.deepEqual(ev.filter((e) => e.kind === "file_changed").map((e) => e.data.path).sort(), ["README.md", "src/lib/new.js"]);
    assert.ok(ev.findIndex((e) => e.kind === "file_changed") < ev.findIndex((e) => e.kind === "done"));
  } finally { repo.cleanup(); }
});
test("a failed turn with the rate-limit signal -> rate_limited error, no done", async () => {
  const repo = makeRepo(); const s = codexRun({ lines: [{ type: "turn.started" }, { type: "turn.failed", error: { message: "You hit the Usage Limit" } }], code: 1 });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run }), baseJob, mkCtx(repo.dir));
    const e = ev.at(-1); assert.equal(e.kind, "error"); assert.equal(e.data.classification, "rate_limited"); assert.equal(e.data.message, "You hit the Usage Limit"); assert.equal(ev.some((x) => x.kind === "done"), false);
  } finally { repo.cleanup(); }
});
test("an error event, a non-zero exit with stderr, and a process that cannot start are errors with their reason", async () => {
  const repo = makeRepo();
  try {
    const fatal = await run(createCodexAdapter("codex", cfg, { run: codexRun({ lines: [{ type: "error", message: "stream broke" }], code: 1 }).run }), baseJob, mkCtx(repo.dir));
    assert.equal(fatal.at(-1).kind, "error"); assert.equal(fatal.at(-1).data.message, "stream broke");
    const exit = await run(createCodexAdapter("codex", cfg, { run: codexRun({ lines: [], code: 1, stderr: ["failed to load models cache", "'codex' is not recognized as an internal or external command"] }).run }), baseJob, mkCtx(repo.dir));
    assert.equal(exit.at(-1).kind, "error"); assert.equal(exit.at(-1).data.classification, "backend_failure");
    assert.equal(exit.at(-1).data.message, "codex exec exited with code 1: 'codex' is not recognized as an internal or external command", "the models-cache noise is left out");
    assert.ok(exit.some((e) => e.kind === "text" && e.data.text === "codex: 'codex' is not recognized as an internal or external command"));
    const spawn = await run(createCodexAdapter("codex", cfg, { run: codexRun({ lines: [], spawnError: "spawn codex ENOENT" }).run }), baseJob, mkCtx(repo.dir));
    assert.equal(spawn.at(-1).kind, "error"); assert.equal(spawn.at(-1).data.classification, "backend_failure"); assert.equal(spawn.at(-1).data.message, "spawn codex ENOENT");
    const thrown = await run(createCodexAdapter("codex", cfg, { run: codexRun({ throws: "spawn EPERM" }).run }), baseJob, mkCtx(repo.dir));
    assert.equal(thrown.at(-1).kind, "error"); assert.equal(thrown.at(-1).data.classification, "backend_failure");
    const silent = await run(createCodexAdapter("codex", cfg, { run: codexRun({ lines: [{ type: "turn.started" }, { type: "turn.completed", usage: {} }] }).run }), baseJob, mkCtx(repo.dir));
    assert.equal(silent.at(-1).kind, "done"); assert.equal(silent.at(-1).data.report.status, "BACKEND_FAILURE", "a flight that says nothing is not an implemented task");
  } finally { repo.cleanup(); }
});
test("classify: defaults, capacity, backend_failure, unknown", () => {
  const a = createCodexAdapter("codex", { adapter: "codex-exec" });
  assert.equal(a.classify(new Error("HTTP 429")), "rate_limited"); assert.equal(a.classify("insufficient_quota"), "capacity");
  assert.equal(a.classify(new Error("spawn codex ENOENT")), "backend_failure"); assert.equal(a.classify("???"), "unknown");
});
test("round 2 with previousSessionId -> codex exec resume <id>, with the sandbox and approval as -c settings and no model", async () => {
  const repo = makeRepo(); const s = codexRun({ threadId: undefined });
  try {
    await run(createCodexAdapter("codex", cfg, { run: s.run }), round2, mkCtx(repo.dir));
    assert.deepEqual(s.calls.map((c) => c.args), [["exec", "resume", "--json", "-c", "sandbox_mode=workspace-write", "-c", "approval_policy=never", "th-0", "-"]]);
    assert.equal(s.calls[0].prompt, "NEXUS-SPEC: do it");
  } finally { repo.cleanup(); }
});
test("a session Codex cannot take up again: the round starts a fresh session with the whole prompt", async () => {
  const repo = makeRepo(); const s = codexRun({ lines: [], code: 1, stderr: ["Error: no rollout found for thread id th-0"] }, { threadId: "th-9" });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run }), round2, mkCtx(repo.dir));
    assert.deepEqual(s.calls.map((c) => c.args[1]), ["resume", "--json"]);
    assert.deepEqual(s.calls[1].args, FRESH); assert.equal(s.calls[1].prompt, "NEXUS-SPEC: do it");
    assert.ok(ev.some((e) => e.kind === "text" && /could not resume session th-0 .*no rollout found.*fresh session/.test(e.data.text)), "the event stream says why a fresh session was started");
    assert.equal(ev.filter((e) => e.kind === "error").length, 0);
    const done = ev.at(-1); assert.equal(done.kind, "done"); assert.equal(done.data.report.status, "IMPLEMENTED"); assert.equal(done.data.session_id, "th-9");
  } finally { repo.cleanup(); }
});
test("a resumed round that fails after its turn began, or at the wall, is reported with no second process", async () => {
  const repo = makeRepo();
  try {
    const broke = codexRun({ lines: [{ type: "turn.started" }, { type: "turn.failed", error: { message: "something else broke" } }], code: 1 });
    const ev = await run(createCodexAdapter("codex", cfg, { run: broke.run }), round2, mkCtx(repo.dir));
    assert.equal(broke.calls.length, 1); assert.equal(ev.at(-1).kind, "error"); assert.equal(ev.at(-1).data.message, "something else broke");
    const wall = codexRun({ lines: [{ type: "error", message: "usage limit reached" }], code: 1 });
    const hit = await run(createCodexAdapter("codex", cfg, { run: wall.run }), round2, mkCtx(repo.dir));
    assert.equal(wall.calls.length, 1, "a wall hit before the turn is not a lost session"); assert.equal(hit.at(-1).data.classification, "rate_limited");
  } finally { repo.cleanup(); }
});
test("abort: the process is killed and no done is emitted; a signal aborted before the flight kills it at once", async () => {
  const repo = makeRepo(); const s = codexRun({ lines: [{ type: "turn.started" }], hang: true }); const ac = new AbortController();
  try {
    const p = run(createCodexAdapter("codex", cfg, { run: s.run }), baseJob, mkCtx(repo.dir, ac.signal));
    setTimeout(() => ac.abort(), 50); const ev = await p;
    assert.ok(s.calls[0].killed >= 1); assert.equal(ev.some((e) => e.kind === "done" || e.kind === "error"), false);
    const gone = new AbortController(); gone.abort(); const early = codexRun({ hang: true });
    const none = await run(createCodexAdapter("codex", cfg, { run: early.run }), baseJob, mkCtx(repo.dir, gone.signal));
    assert.ok(early.calls[0].killed >= 1); assert.equal(none.some((e) => e.kind === "done" || e.kind === "error"), false);
  } finally { repo.cleanup(); }
});
test("customs runs in Codex's read-only sandbox", async () => {
  const repo = makeRepo(); const s = codexRun({ reply: "VERDICT: APPROVE\nfine" });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run }), { ...baseJob, role: "review" }, mkCtx(repo.dir));
    assert.ok(s.calls[0].args.includes("sandbox_mode=read-only")); assert.match(ev[0].data.text, /sandbox read-only/);
    assert.equal(ev.at(-1).data.report.verdict, "APPROVE");
    assert.ok(buildCodexArgs(baseJob, cfg).includes("sandbox_mode=workspace-write"));
  } finally { repo.cleanup(); }
});

test("session log fuel readings are yielded before done", async () => {
  const repo = makeRepo(); const s = codexRun({ threadId: fixtureId });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run, sessionsRoot: fixtureRoot }), baseJob, mkCtx(repo.dir));
    assert.deepEqual(ev.slice(-3).map((e) => e.kind), ["fuel", "fuel", "done"]);
  } finally { repo.cleanup(); }
});

test("empty sessions root: the exact events of a plain flight", async () => {
  const repo = makeRepo(); const empty = mkdtempSync(path.join(tmpdir(), "codex-empty-")); const s = codexRun();
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run, sessionsRoot: empty }), baseJob, mkCtx(repo.dir));
    assert.deepEqual(bare(ev), [
      { kind: "text", data: { text: "dispatching to codex exec (new session, sandbox workspace-write)" } },
      { kind: "text", data: { text: "STATUS: IMPLEMENTED" } },
      { kind: "usage", data: { input_tokens: 10, output_tokens: 5 } },
      { kind: "done", data: { report: { status: "IMPLEMENTED", raw: "STATUS: IMPLEMENTED" }, session_id: "th-1" } },
    ]);
  } finally { repo.cleanup(); rmSync(empty, { recursive: true, force: true }); }
});

test("a resumed round that reports no thread id uses the previous session only for fuel", async () => {
  const repo = makeRepo(); const s = codexRun({ threadId: undefined });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run, sessionsRoot: fixtureRoot }), { ...round2, previousSessionId: fixtureId }, mkCtx(repo.dir));
    assert.deepEqual(ev.slice(-3).map((e) => e.kind), ["fuel", "fuel", "done"]);
    assert.equal("session_id" in ev.at(-1).data, false);
    assert.match(ev[0].data.text, new RegExp(`resuming session ${fixtureId}, sandbox workspace-write`));
  } finally { repo.cleanup(); }
});

test("a resumed round's rate-limit error without a reported thread id uses previous-session fuel", async () => {
  const repo = makeRepo(); const s = codexRun({ lines: [{ type: "turn.started" }, { type: "turn.failed", error: { message: "Usage Limit reached" } }], code: 1 });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run, sessionsRoot: fixtureRoot }), { ...round2, previousSessionId: fixtureId }, mkCtx(repo.dir));
    assert.deepEqual(ev.slice(-3).map((e) => e.kind), ["fuel", "fuel", "error"]);
    assert.equal(ev.at(-1).data.classification, "rate_limited");
    assert.equal(ev.at(-1).data.resets_at, new Date(1794760000000).toISOString());
  } finally { repo.cleanup(); }
});

test("rate-limit errors include fuel readings and reset of the fullest window", async () => {
  const repo = makeRepo(); const s = codexRun({ lines: failed("Usage Limit reached"), code: 1 });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run, sessionsRoot: fixtureRoot }), baseJob, mkCtx(repo.dir));
    assert.deepEqual(ev.slice(-3).map((e) => e.kind), ["fuel", "fuel", "error"]);
    assert.equal(ev.at(-1).data.classification, "rate_limited");
    assert.equal(ev.at(-1).data.resets_at, new Date(1794760000000).toISOString());
  } finally { repo.cleanup(); }
});

test("error without a thread id has no fuel reading or reset", async () => {
  const repo = makeRepo(); const s = codexRun({ lines: [{ type: "turn.started" }, { type: "turn.failed", error: { message: "Usage Limit reached" } }], code: 1 });
  try {
    const ev = await run(createCodexAdapter("codex", cfg, { run: s.run, sessionsRoot: fixtureRoot }), baseJob, mkCtx(repo.dir));
    assert.equal(ev.some((e) => e.kind === "fuel"), false);
    assert.equal(ev.at(-1).kind, "error"); assert.equal("resets_at" in ev.at(-1).data, false);
  } finally { repo.cleanup(); }
});

test("flightLines is what the other provider tests fly", () => assert.equal(flightLines("x", null).length, 3));
