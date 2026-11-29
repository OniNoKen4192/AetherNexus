import { test } from "node:test"; import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import "../guard.mjs";
import { buildEnv, makeTouchGate, mapMessage, createClaudeAdapter } from "../../dist/providers/claude-sdk/index.js";
import { buildAdapters } from "../../dist/providers/index.js";

const sig = { signal: new AbortController().signal };
const hookIn = (tool_name, file_path, extra = {}) => ({ hook_event_name: "PreToolUse", tool_name, tool_input: { file_path, ...extra }, tool_use_id: "1", session_id: "s", cwd: "/repo/wt" });

test("login mode deletes an inherited ANTHROPIC_API_KEY; api_key mode requires it", () => {
  const { env, mode } = buildEnv({ adapter: "claude-sdk", auth: "login" }, { PATH: "p", ANTHROPIC_API_KEY: "sk-leak", ANTHROPIC_AUTH_TOKEN: "t" });
  assert.equal(mode, "login"); assert.equal("ANTHROPIC_API_KEY" in env, false); assert.equal("ANTHROPIC_AUTH_TOKEN" in env, false); assert.equal(env.PATH, "p");
  assert.equal("Anthropic_Api_Key" in buildEnv({ adapter: "claude-sdk", auth: "login" }, { Anthropic_Api_Key: "x", anthropic_auth_token: "y", PATH: "p" }).env, false);
  assert.equal("anthropic_auth_token" in buildEnv({ adapter: "claude-sdk", auth: "login" }, { anthropic_auth_token: "y" }).env, false);
  assert.throws(() => buildEnv({ adapter: "claude-sdk", auth: "api_key", api_key_env: "MY_KEY", max_budget_usd: 1 }, { PATH: "p" }), /MY_KEY is not set/);
  assert.equal(buildEnv({ adapter: "claude-sdk", auth: "api_key", api_key_env: "MY_KEY", max_budget_usd: 1 }, { MY_KEY: "k" }).env.ANTHROPIC_API_KEY, "k");
  assert.throws(() => buildEnv({ adapter: "claude-sdk", auth: "api_key", api_key_env: "MY_KEY" }, { MY_KEY: "k" }), /api_key mode requires max_budget_usd/);
});
test("touch gate denies writes outside touch, allows inside, ignores non-write tools", async () => {
  const gate = makeTouchGate(["src/lib/**"], "/repo/wt");
  const deny = await gate(hookIn("Write", "/repo/wt/README.md"), "1", sig);
  assert.equal(deny.hookSpecificOutput.permissionDecision, "deny"); assert.equal(deny.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal((await gate(hookIn("Edit", "src/lib/x.ts"), "2", sig)).hookSpecificOutput.permissionDecision, "allow");
  assert.equal((await gate(hookIn("Write", "/elsewhere/src/lib/x.ts"), "3", sig)).hookSpecificOutput.permissionDecision, "deny");
  assert.equal((await gate(hookIn("Write", "../src/lib/x.ts"), "4", sig)).hookSpecificOutput.permissionDecision, "deny");
  assert.equal((await gate({ ...hookIn("NotebookEdit", undefined), tool_input: { notebook_path: "/repo/wt/n.ipynb" } }, "5", sig)).hookSpecificOutput.permissionDecision, "deny");
  assert.deepEqual(await gate(hookIn("Read", "/etc/passwd"), "6", sig), {});
});
test("mapMessage: assistant text/tool_use, result → usage + done with parsed report, rate limit rejected → error", () => {
  const asst = { type: "assistant", session_id: "s", uuid: "u", message: { role: "assistant", content: [{ type: "text", text: "hi" }, { type: "tool_use", id: "t", name: "Write", input: { file_path: "src/a.ts", content: "" } }] } };
  assert.deepEqual(mapMessage(asst, "implement").map((e) => e.kind), ["text", "tool_use", "file_changed"]);
  assert.equal(mapMessage(asst, "implement")[2].data.path, "src/a.ts");
  const res = { type: "result", subtype: "success", session_id: "s", num_turns: 2, total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 5 }, result: "STATUS: IMPLEMENTED\nFILES_CHANGED: a" };
  const ev = mapMessage(res, "implement"); assert.equal(ev[0].kind, "usage"); assert.equal(ev[0].data.cost_usd, 0.01); assert.equal(ev[1].kind, "done"); assert.equal(ev[1].data.report.status, "IMPLEMENTED"); assert.equal(ev[1].data.session_id, "s");
  assert.equal(mapMessage({ ...res, result: "VERDICT: APPROVE\nok" }, "review")[1].data.report.verdict, "APPROVE");
  const err = { type: "result", subtype: "error_max_turns", is_error: true, session_id: "s", num_turns: 1, total_cost_usd: 0, usage: {}, errors: ["max turns"] };
  assert.equal(mapMessage(err, "implement").at(-1).kind, "error"); assert.equal(mapMessage(err, "implement").at(-1).data.classification, "backend_failure");
  assert.equal(mapMessage({ ...err, subtype: "error_max_budget_usd" }, "implement").at(-1).data.classification, "capacity");
  assert.equal(mapMessage({ type: "rate_limit_event", rate_limit_info: { status: "rejected" }, session_id: "s", uuid: "u" }, "implement")[0].data.classification, "rate_limited");
  assert.equal(mapMessage({ type: "rate_limit_event", rate_limit_info: { status: "allowed" }, session_id: "s", uuid: "u" }, "implement")[0].kind, "text");
  assert.deepEqual(mapMessage({ type: "system", subtype: "thinking_tokens" }, "implement"), []);
  assert.match(mapMessage({ type: "system", subtype: "init", session_id: "s", model: "m", apiKeySource: "none" }, "implement")[0].data.text, /session s; model m; apiKeySource none/);
  const ur = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x".repeat(3000), is_error: true }] } };
  const tr = mapMessage(ur, "implement")[0]; assert.equal(tr.kind, "tool_result"); assert.equal(tr.data.ok, false); assert.equal(tr.data.output.length, 2000);
});

const rateLimit = (rate_limit_info) => mapMessage({ type: "rate_limit_event", rate_limit_info, session_id: "s", uuid: "u" }, "implement");

test("rate limit fuel identifies each window and per-model family", () => {
  for (const [window, family] of [["five_hour", undefined], ["seven_day", undefined], ["seven_day_opus", "opus"], ["seven_day_sonnet", "sonnet"]]) {
    const fuel = rateLimit({ status: "allowed", rateLimitType: window, utilization: 0.4 })[0];
    assert.equal(fuel.kind, "fuel"); assert.equal(fuel.data.window, window); assert.equal(fuel.data.model_family, family);
  }
});

test("rate limit fuel uses unknown for an absent type and excludes overage", () => {
  assert.equal(rateLimit({ status: "allowed", utilization: 0.4 })[0].data.window, "unknown");
  assert.deepEqual(rateLimit({ status: "allowed", rateLimitType: "overage", utilization: 0.4 }).map((e) => e.kind), ["text"]);
});

test("rate limit fuel accepts finite nonnegative fractional or percentage utilization", () => {
  for (const utilization of [undefined, NaN, -0.1, "0.4", Infinity]) {
    assert.equal(rateLimit({ status: "allowed", utilization }).some((e) => e.kind === "fuel"), false, String(utilization));
  }
  for (const [utilization, used] of [[0.4, 0.4], [1, 1], [40, 0.4], [140, 1]]) {
    assert.equal(rateLimit({ status: "allowed", utilization })[0].data.used, used);
  }
});

test("rate limit reset accepts seconds or milliseconds and drops invalid values", () => {
  const expected = new Date(1795186480000).toISOString();
  for (const resetsAt of [1795186480, 1795186480000]) assert.equal(rateLimit({ status: "allowed", utilization: 0.4, resetsAt })[0].data.resets_at, expected);
  for (const resetsAt of [0, -5, NaN]) assert.equal("resets_at" in rateLimit({ status: "allowed", utilization: 0.4, resetsAt })[0].data, false);
});

test("rejected rate limits emit fuel before error and retain reset and family without fuel", () => {
  const resets_at = new Date(1795186480000).toISOString();
  const withFuel = rateLimit({ status: "rejected", rateLimitType: "seven_day_opus", utilization: 40, resetsAt: 1795186480 });
  assert.deepEqual(withFuel.map((e) => e.kind), ["fuel", "error"]); assert.equal(withFuel[1].data.classification, "rate_limited");
  assert.equal(withFuel[1].data.resets_at, resets_at); assert.equal(withFuel[1].data.model_family, "opus");
  const withoutFuel = rateLimit({ status: "rejected", rateLimitType: "seven_day_sonnet", resetsAt: 1795186480000 });
  assert.deepEqual(withoutFuel.map((e) => e.kind), ["error"]); assert.equal(withoutFuel[0].data.resets_at, resets_at); assert.equal(withoutFuel[0].data.model_family, "sonnet");
});

test("allowed rate limits emit fuel before status text", () => {
  const events = rateLimit({ status: "allowed", utilization: 0.4 });
  assert.deepEqual(events.map((e) => e.kind), ["fuel", "text"]); assert.equal(events[1].data.text, "rate limit status: allowed");
});

const okResult = { type: "result", subtype: "success", session_id: "s", num_turns: 1, total_cost_usd: 0, usage: {}, result: "STATUS: IMPLEMENTED" };

test("text completion runs one isolated tool-free turn using the provider's existing configuration", async () => {
  let seen;
  const query = ({ prompt, options }) => {
    seen = { prompt, options };
    assert.deepEqual(readdirSync(options.cwd), []);
    return (async function* () { yield { ...okResult, result: '{"cargo":[]}' }; })();
  };
  const adapter = createClaudeAdapter("claude", { adapter: "claude-sdk", max_turns: 7, max_budget_usd: 1 }, { query });
  assert.equal(await adapter.completeText("cargo prompt", { model: "cheap", ...sig }), '{"cargo":[]}');
  assert.equal(seen.prompt, "cargo prompt");
  const { cwd, model, tools, settingSources, mcpServers, strictMcpConfig, persistSession, maxTurns, maxBudgetUsd } = seen.options;
  assert.deepEqual({ model, tools, settingSources, mcpServers, strictMcpConfig, persistSession, maxTurns, maxBudgetUsd }, {
    model: "cheap", tools: [], settingSources: [], mcpServers: {}, strictMcpConfig: true, persistSession: false, maxTurns: 1, maxBudgetUsd: 1,
  });
  assert.equal(existsSync(cwd), false);
});

test("the real-adapter guard covers text completion along with voyage dispatch", { skip: !!process.env.NEXUS_LIVE }, () => {
  const { claude } = buildAdapters({ providers: { claude: { adapter: "claude-sdk" } } }, { scriptsDir: "" });
  assert.throws(() => claude.completeText("prompt", { model: "cheap", ...sig }), /NEXUS_NO_REAL_ADAPTERS/);
});
const job = { voyageId: "v", role: "implement", specPath: "s", specText: "", prompt: "P", round: 2, previousSessionId: "prev" };
const ctx = (signal = new AbortController().signal) => ({ cwd: "/wt", touch: ["src/**"], timeoutMs: 1000, signal });
async function run(a, j = job, c = ctx()) { const events = []; for await (const e of a.dispatch(j, c)) events.push(e); return events; }

test("adapter wires query options: cwd, env, strictMcpConfig, settingSources, hooks, resume, tools; emits mode as first event", async () => {
  let seen; const fakeQuery = ({ prompt, options }) => { seen = { prompt, options }; return (async function* () { yield okResult; })(); };
  const a = createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login", max_turns: 7, models: { frontier: "m1" } }, { query: fakeQuery });
  const events = await run(a);
  assert.equal(events[0].kind, "text"); assert.match(events[0].data.text, /auth mode: login/);
  assert.equal(seen.options.cwd, "/wt"); assert.equal(seen.options.strictMcpConfig, true); assert.deepEqual(seen.options.settingSources, ["project"]); assert.equal(seen.options.maxTurns, 7); assert.equal(seen.options.resume, "prev"); assert.equal(seen.options.permissionMode, "dontAsk"); assert.equal(seen.options.model, "m1");
  assert.deepEqual(seen.options.tools, ["Read", "Grep", "Glob", "Bash", "Edit", "Write", "MultiEdit"]); assert.deepEqual(seen.options.allowedTools, seen.options.tools);
  assert.deepEqual(seen.options.hooks.PreToolUse.map((h) => h.matcher), ["Write|Edit|MultiEdit|NotebookEdit", "Bash"]); assert.equal("ANTHROPIC_API_KEY" in seen.options.env, false);
  await run(a, { ...job, role: "review" }); assert.deepEqual(seen.options.tools, ["Read", "Grep", "Glob", "Bash"]); assert.deepEqual(seen.options.allowedTools, seen.options.tools);
  assert.equal(a.classify(new Error("rate limit exceeded (429)")), "rate_limited"); assert.equal(a.classify(new Error("ECONNRESET")), "backend_failure");
  assert.equal(a.classify(new Error("overloaded")), "capacity"); assert.equal(a.classify(new Error("???")), "unknown");
});
test("adapter prefers the job model, falls back to frontier, and omits an absent model", async () => {
  const optionsFor = async (config, dispatchedJob = job) => {
    let options; const fakeQuery = (args) => { options = args.options; return (async function* () { yield okResult; })(); };
    await run(createClaudeAdapter("claude", config, { query: fakeQuery }), dispatchedJob);
    return options;
  };
  assert.equal((await optionsFor({ adapter: "claude-sdk", auth: "login", models: { frontier: "m1" } }, { ...job, model: "m-cheap" })).model, "m-cheap");
  assert.equal((await optionsFor({ adapter: "claude-sdk", auth: "login", models: { frontier: "m1" } })).model, "m1");
  assert.equal("model" in await optionsFor({ adapter: "claude-sdk", auth: "login" }), false);
});
test("iterator that yields a result then throws yields exactly one done and no extra error", async () => {
  const fakeQuery = () => (async function* () { yield okResult; throw new Error("Claude Code returned an error result: boom"); })();
  const events = await run(createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query: fakeQuery }));
  assert.equal(events.filter((e) => e.kind === "done").length, 1); assert.equal(events.filter((e) => e.kind === "error").length, 0);
  const errResult = { ...okResult, subtype: "error_max_turns", is_error: true, errors: ["Reached maximum number of turns (1)"] };
  const e2 = await run(createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query: () => (async function* () { yield errResult; throw new Error("Claude Code returned an error result: x"); })() }));
  assert.equal(e2.filter((e) => e.kind === "error").length, 1);
});
test("iterator that throws before any result yields one classified error", async () => {
  const e = await run(createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query: () => (async function* () { throw new Error("spawn ENOENT"); })() }));
  const errs = e.filter((x) => x.kind === "error"); assert.equal(errs.length, 1); assert.equal(errs[0].data.classification, "backend_failure");
});
test("abort calls interrupt and stops", async () => {
  const ac = new AbortController(); let interrupted = false;
  const q = (async function* () { yield { type: "system", subtype: "init", session_id: "s", model: "m", apiKeySource: "none" }; await new Promise((r) => setTimeout(r, 50)); yield okResult; })();
  q.interrupt = async () => { interrupted = true; };
  const p = run(createClaudeAdapter("claude", { adapter: "claude-sdk", auth: "login" }, { query: () => q }), job, ctx(ac.signal));
  setTimeout(() => ac.abort(), 10); await p; assert.equal(interrupted, true);
});

test("I4c: the Bash hook denies git state changes and passes inspection and other commands", async () => {
  const { makeBashGitGate } = await import("../../dist/providers/claude-sdk/index.js");
  const hook = makeBashGitGate(); const bash = (command) => hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, tool_use_id: "1", session_id: "s", cwd: "/wt" }, "1", sig);
  for (const c of ["git commit -m x", "cd sub && git push origin main", "git checkout main", "git switch -c x", "git reset --hard", "git rebase main", "git merge x", "git stash", "git branch -D x", "git branch -m a b", "git worktree add ../x", "git clean -fdx", "git  commit --amend"]) {
    const r = await bash(c); assert.equal(r.hookSpecificOutput?.permissionDecision, "deny", c); assert.equal(r.hookSpecificOutput.permissionDecisionReason, "git state is owned by the Nexus");
  }
  for (const c of ["git status", "git log --oneline", "git diff HEAD", "git branch --list", "git show HEAD:src/a.js", "npm test", "echo committed"]) assert.deepEqual(await bash(c), {}, c);
  assert.deepEqual(await hook({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { command: "git commit" }, tool_use_id: "1", session_id: "s", cwd: "/wt" }, "1", sig), {});
});

// The shape the real SDK sent on an ordinary run (live check 2026-11-19): no top-level utilization, the readings sit
// under unifiedWindows, utilization is a fraction and resetsAt is epoch seconds. Rate-limit numbers only.
const REAL_RATE_LIMIT_INFO = {
  status: "allowed", resetsAt: 1795586400, rateLimitType: "seven_day", overageStatus: "allowed", overageResetsAt: 1796083200,
  isUsingOverage: false, unifiedWindows: { seven_day: { utilization: 0.11, resetsAt: 1795586400 } },
};

test("rate limit fuel is read from unifiedWindows, as the real SDK sends it", () => {
  const events = rateLimit(REAL_RATE_LIMIT_INFO);
  assert.deepEqual(events.map((e) => e.kind), ["fuel", "text"]);
  assert.deepEqual(events[0].data, { window: "seven_day", used: 0.11, resets_at: new Date(1795586400 * 1000).toISOString() });
});

test("every unified window gives one reading, with its own reset and model family", () => {
  const events = rateLimit({
    status: "allowed", rateLimitType: "five_hour", resetsAt: 1795186480,
    unifiedWindows: {
      five_hour: { utilization: 0.5, resetsAt: 1795186480 }, seven_day: { utilization: 0.11, resetsAt: 1795586400 },
      seven_day_opus: { utilization: 0.9 }, seven_day_sonnet: { utilization: 20, resetsAt: 1795586400000 },
      overage: { utilization: 0.3 }, broken: { utilization: "0.4" }, empty: null,
    },
  }).filter((e) => e.kind === "fuel").map((e) => e.data);
  assert.deepEqual(events, [
    { window: "five_hour", used: 0.5, resets_at: new Date(1795186480 * 1000).toISOString() },
    { window: "seven_day", used: 0.11, resets_at: new Date(1795586400 * 1000).toISOString() },
    { window: "seven_day_opus", used: 0.9, model_family: "opus" },
    { window: "seven_day_sonnet", used: 0.2, resets_at: new Date(1795586400 * 1000).toISOString(), model_family: "sonnet" },
  ]);
});

test("a top-level utilization is still read, and not twice when unifiedWindows names the same window", () => {
  assert.deepEqual(rateLimit({ status: "allowed", rateLimitType: "five_hour", utilization: 0.4 }).filter((e) => e.kind === "fuel").map((e) => e.data), [{ window: "five_hour", used: 0.4 }]);
  const both = rateLimit({ status: "allowed", rateLimitType: "seven_day", utilization: 0.4, unifiedWindows: { seven_day: { utilization: 0.11 }, five_hour: { utilization: 0.5 } } }).filter((e) => e.kind === "fuel").map((e) => e.data);
  assert.deepEqual(both, [{ window: "seven_day", used: 0.11 }, { window: "five_hour", used: 0.5 }]);
  const other = rateLimit({ status: "allowed", rateLimitType: "five_hour", utilization: 0.4, unifiedWindows: { seven_day: { utilization: 0.11 } } }).filter((e) => e.kind === "fuel").map((e) => e.data);
  assert.deepEqual(other, [{ window: "five_hour", used: 0.4 }, { window: "seven_day", used: 0.11 }]);
});

test("a rejection carries the reset of the window that rejected", () => {
  const events = rateLimit({ ...REAL_RATE_LIMIT_INFO, status: "rejected" });
  assert.deepEqual(events.map((e) => e.kind), ["fuel", "error"]);
  assert.equal(events[1].data.classification, "rate_limited");
  assert.equal(events[1].data.resets_at, new Date(1795586400 * 1000).toISOString());
});
