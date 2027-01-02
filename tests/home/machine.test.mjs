import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { checkMachine, claudeProgram } from "../../dist/home/machine.js";

const gitVersion = "git version 2.48.1.windows.1\n";
const claudeVersion = "2.1.299 (Claude Code)\n";
const codexVersion = "codex-cli 0.153.4\n";
const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" });
const no = (stdout = "") => ({ status: 1, stdout, stderr: "" });
const unknown = (stdout = "") => ({ status: null, stdout, stderr: "" });

function runner(replies, calls = []) {
  return async (file, args, opts) => { calls.push({ file, args, opts }); return replies[`${file}:${args.join(" ")}`] ?? replies[args.join(" ")] ?? unknown(); };
}
function base(over = {}) {
  return {
    "--version": ok(gitVersion),
    "claude:--version": ok(claudeVersion),
    "codex:--version": ok(codexVersion),
    "config --global user.name": ok("Ada\n"),
    "config --global user.email": ok("ada@example.test\n"),
    "auth status": ok('{"loggedIn":true}'),
    "login status": ok("Signed in\n"),
    ...over,
  };
}
async function rows(replies, extra = {}) { return checkMachine({ run: runner(replies), claude: "claude", env: {}, ...extra }); }

test("the twelve machine states have their exact wording and versions", async () => {
  const cases = [
    [base(), 0, "ready", "2.48.1"],
    [base({ "config --global user.email": no() }), 0, "attention", "2.48.1; no name or e-mail set, so nothing can be committed"],
    [base({ "--version": no() }), 0, "missing", "not found: a galaxy cannot run without it"],
    [base(), 1, "ready", "2.1.299, signed in"],
    [base({ "auth status": no('{"loggedIn":false}') }), 1, "attention", "2.1.299, not signed in; an API key is set", { ANTHROPIC_API_KEY: "key" }],
    [base({ "auth status": no('{"loggedIn":false}') }), 1, "attention", "2.1.299, not signed in: sign in with Claude Code first"],
    [base(), 1, "missing", "not found: run npm install in the Aether Nexus folder", undefined, { claude: null }],
    [base({ "auth status": unknown("half") }), 1, "not_checked", "2.1.299, sign-in not checked"],
    [base(), 2, "ready", "0.153.4, signed in"],
    [base({ "login status": no("No login") }), 2, "attention", "0.153.4, not signed in: run codex login"],
    [base({ "login status": unknown() }), 2, "not_checked", "0.153.4, sign-in not checked"],
    [base({ "codex:--version": no() }), 2, "missing", "not found: deliveries need another provider"],
  ];
  for (const [replies, index, state, detail, env, deps] of cases) {
    const result = await rows(replies, { ...(env ? { env } : {}), ...(deps ?? {}) });
    assert.equal(result[index].state, state); assert.equal(result[index].detail, detail);
  }
});

test("rows are ordered and never expose Claude account fields", async () => {
  for (const auth of ['{"loggedIn":true,"email":"someone@example.com","orgName":"Example Org"}', '{"loggedIn":true,"email":"someone@example.com","orgName":"Example']) {
    const result = await rows(base({ "auth status": ok(auth) }));
    assert.deepEqual(result.map(({ id, name }) => ({ id, name })), [{ id: "git", name: "git" }, { id: "claude", name: "Claude" }, { id: "codex", name: "Codex" }]);
    assert.doesNotMatch(JSON.stringify(result), /someone@example\.com|Example Org/);
  }
});

test("Claude gets a copied environment without Anthropic credentials", async () => {
  const env = { Anthropic_Api_Key: "key", ANTHROPIC_AUTH_TOKEN: "token", KEEP: "yes" }; const calls = [];
  await checkMachine({ run: runner(base({ "--version": ok(codexVersion) }), calls), claude: "claude", env });
  const claudeCalls = calls.filter((call) => call.file === "claude");
  assert.equal(claudeCalls.length, 2);
  for (const call of claudeCalls) assert.deepEqual(call.opts.env, { KEEP: "yes" });
  assert.equal(env.Anthropic_Api_Key, "key"); assert.equal(env.ANTHROPIC_AUTH_TOKEN, "token");
});

test("rejected runs become missing rows", async () => {
  const result = await checkMachine({ run: async () => { throw new Error("no"); }, claude: "claude", env: {} });
  assert.deepEqual(result.map((row) => row.state), ["missing", "missing", "missing"]);
});

test("program checks begin concurrently and shell is only used for Windows Codex", async () => {
  const calls = []; let release; const gate = new Promise((resolve) => { release = resolve; });
  const run = async (file, args, opts) => {
    calls.push({ file, args, opts });
    if (args[0] === "--version") { if (calls.filter((call) => call.args[0] === "--version").length === 3) release(); await gate; }
    if (args.join(" ") === "--version") return ok(file === "codex" ? codexVersion : file === "claude" ? claudeVersion : gitVersion);
    if (args[0] === "auth") return ok('{"loggedIn":true}');
    return ok("set\n");
  };
  await checkMachine({ run, claude: "claude", env: {} });
  assert.equal(calls.filter((call) => call.args[0] === "--version").length, 3);
  const codex = calls.find((call) => call.file === "codex");
  assert.equal(codex.opts.shell, process.platform === "win32" ? true : undefined);
  assert.ok(calls.filter((call) => call.file !== "codex").every((call) => call.opts.shell === undefined));
});

test("claudeProgram is safe and only returns existing paths", () => {
  const value = claudeProgram(); assert.ok(value === null || fs.statSync(value).isFile());
});

test("other malformed Claude answers and empty git settings need attention", async () => {
  for (const auth of [ok('{"loggedIn":true'), no("not signed in"), ok("{}"), ok('{"loggedIn":"true"}')]) {
    const result = await rows(base({ "auth status": auth }));
    assert.equal(result[1].state, "not_checked"); assert.equal(result[1].detail, "2.1.299, sign-in not checked");
  }
  const absent = await rows(base({ "claude:--version": no() }));
  assert.equal(absent[1].state, "missing"); assert.equal(absent[1].detail, "not found: run npm install in the Aether Nexus folder");
  for (const setting of ["config --global user.name", "config --global user.email"]) {
    const result = await rows(base({ [setting]: ok() }));
    assert.equal(result[0].state, "attention"); assert.equal(result[0].detail, "2.48.1; no name or e-mail set, so nothing can be committed");
  }
});

test("a timed out codex and its child do not keep its caller alive", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-machine-"));
  const pidFile = path.join(folder, "child.pid"); const childFile = path.join(folder, "child.mjs");
  const codexFile = path.join(folder, process.platform === "win32" ? "codex.cmd" : "codex");
  fs.writeFileSync(childFile, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 40000);`);
  if (process.platform === "win32") fs.writeFileSync(codexFile, `@echo off\r\n"${process.execPath}" "${childFile}"\r\n`);
  else { fs.writeFileSync(codexFile, `#!/bin/sh\n"${process.execPath}" "${childFile}" &\nwait\n`); fs.chmodSync(codexFile, 0o755); }
  const code = `import { checkMachine } from ${JSON.stringify(new URL("../../dist/home/machine.js", import.meta.url).href)}; checkMachine({ claude: null, env: { PATH: ${JSON.stringify(folder)} } }).then((rows) => console.log(JSON.stringify(rows)));`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = ""; let stderr = "";
  child.stdout.on("data", (data) => { stdout += data; }); child.stderr.on("data", (data) => { stderr += data; });
  const began = Date.now();
  try {
    let timeout;
    try {
      await Promise.race([once(child, "close"), new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("timed out")), 20000); })]);
    } finally { clearTimeout(timeout); }
    assert.equal(child.exitCode, 0); assert.ok(Date.now() - began < 20000); assert.equal(stderr, "");
    const rows = JSON.parse(stdout); assert.deepEqual(rows[2], { id: "codex", name: "Codex", state: "missing", detail: "not found: deliveries need another provider" });
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) { try { process.kill(pid, 0); } catch { break; } await new Promise((resolve) => setTimeout(resolve, 50)); }
    assert.throws(() => process.kill(pid, 0));
  } finally {
    child.kill();
    try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 1 }); } catch { /* a failed cleanup is harmless */ }
  }
});
