import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { makeGalaxy } from "../helpers.mjs";
import { Refusal } from "../../dist/server/errors.js";
import { runSuite, suiteBusy, suiteWorktree } from "../../dist/server/suite.js";

const markerSuite = "import fs from 'node:fs';fs.writeFileSync('marker','yes');console.log('suite output')\n";

async function endPidFile(file) {
  if (!fs.existsSync(file)) return;
  const pid = Number(fs.readFileSync(file, "utf8"));
  if (!Number.isInteger(pid) || pid <= 0) return;
  try { process.kill(pid, "SIGKILL"); } catch {}
  const limit = Date.now() + 5000;
  while (Date.now() < limit) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function fixture(t, files, shakedown = {}) {
  const made = await makeGalaxy((c) => {
    c.roles = { implement: ["fake"], review: ["fake"] };
    c.shakedown = { suite_command: "node suite.mjs", ...shakedown };
  });
  t.after(made.cleanup);
  for (const [name, body] of Object.entries(files)) made.write(name, body);
  made.git("add", "-A"); made.git("commit", "-qm", "suite fixture");
  return { ...made, sha: made.g.git.headSha() };
}

test("a passing suite returns its command, status, and duration", async (t) => {
  const x = await fixture(t, { "suite.mjs": "console.log('passed')\n" });
  const result = await runSuite(x.g, { systemId: "S1", sha: x.sha });
  assert.equal(result.command, "node suite.mjs"); assert.equal(result.exitCode, 0);
  assert.equal(result.passed, true); assert.equal(result.timedOut, false); assert.equal(result.aborted, false);
  assert.ok(Number.isFinite(result.durationMs) && result.durationMs >= 0);
});

test("a suite exiting 3 fails with exit code 3", async (t) => {
  const x = await fixture(t, { "suite.mjs": "process.exit(3)\n" });
  const result = await runSuite(x.g, { systemId: "S2", sha: x.sha });
  assert.equal(result.passed, false); assert.equal(result.exitCode, 3);
});

test("a suite that exits and leaves a process holding its output returns its result", async (t) => {
  const script = "import{spawn}from'node:child_process';import fs from'node:fs';const c=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'inherit',detached:true,windowsHide:true});fs.writeFileSync('child.pid',String(c.pid));c.unref();console.log('suite done');process.exit(0)";
  const x = await fixture(t, { "suite.mjs": script });
  const running = runSuite(x.g, { systemId: "F1", sha: x.sha, timeoutMs: 60000 });
  let timer;
  try {
    const result = await Promise.race([
      running,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("runSuite was still pending 20000 ms after the start")), 20000); }),
    ]);
    assert.equal(result.exitCode, 0); assert.equal(result.passed, true);
    assert.equal(result.timedOut, false); assert.equal(result.aborted, false);
    assert.match(result.tail, /suite done/);
    assert.equal(suiteBusy(x.g), null);
    assert.equal(fs.existsSync(path.join(x.g.paths.stateDir, "suite.json")), false);
  } finally {
    clearTimeout(timer);
    await endPidFile(path.join(suiteWorktree(x.g, "F1"), "child.pid"));
    await running;
  }
});

test("a failing suite that exits and leaves a process holding its output returns its result", async (t) => {
  const script = "import{spawn}from'node:child_process';import fs from'node:fs';const c=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'inherit',detached:true,windowsHide:true});fs.writeFileSync('child.pid',String(c.pid));c.unref();console.log('suite done');process.exit(4)";
  const x = await fixture(t, { "suite.mjs": script });
  const running = runSuite(x.g, { systemId: "F2", sha: x.sha, timeoutMs: 60000 });
  let timer;
  try {
    const result = await Promise.race([
      running,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("runSuite was still pending 20000 ms after the start")), 20000); }),
    ]);
    assert.equal(result.exitCode, 4); assert.equal(result.passed, false);
    assert.equal(result.timedOut, false); assert.equal(result.aborted, false);
    assert.match(result.tail, /suite done/);
    assert.equal(suiteBusy(x.g), null);
    assert.equal(fs.existsSync(path.join(x.g.paths.stateDir, "suite.json")), false);
  } finally {
    clearTimeout(timer);
    await endPidFile(path.join(suiteWorktree(x.g, "F2"), "child.pid"));
    await running;
  }
});

test("the tail combines stdout and stderr and keeps the configured last lines", async (t) => {
  const script = "for(let i=1;i<=20;i++) console.log(`line ${i}`); setTimeout(()=>process.stderr.write('stderr last\\n'),20)\n";
  const x = await fixture(t, { "suite.mjs": script }, { suite_tail_lines: 5 });
  const result = await runSuite(x.g, { systemId: "S3", sha: x.sha });
  assert.equal(result.tail.split("\n").length, 5); assert.equal(result.tail.split("\n").at(-1), "stderr last");
});

test("large output remains bounded", async (t) => {
  const x = await fixture(t, { "suite.mjs": "process.stdout.write('x'.repeat(5*1024*1024)+'\\nend\\n')\n" }, { suite_tail_lines: 10 });
  const result = await runSuite(x.g, { systemId: "S4", sha: x.sha });
  assert.ok(result.tail.length < 64 * 1024); assert.ok(result.tail.split("\n").length <= 10);
});

test("invalid UTF-8 is decoded leniently", async (t) => {
  const x = await fixture(t, { "suite.mjs": "process.stdout.write(Buffer.from([255,254,253,10])); console.log('done')\n" });
  const result = await runSuite(x.g, { systemId: "S5", sha: x.sha });
  assert.ok(result.tail.endsWith("done"));
});

test("a failing setup is returned and the suite does not start", async (t) => {
  const x = await fixture(t, {
    "setup.mjs": "process.exit(2)\n", "suite.mjs": markerSuite,
  }, { setup_command: "node setup.mjs" });
  const result = await runSuite(x.g, { systemId: "S6", sha: x.sha });
  assert.equal(result.command, "node setup.mjs"); assert.equal(result.exitCode, 2); assert.equal(result.passed, false);
  assert.equal(fs.existsSync(path.join(suiteWorktree(x.g, "S6"), "marker")), false);
});

test("a passing setup is followed by the suite and its output is excluded", async (t) => {
  const x = await fixture(t, { "setup.mjs": "console.log('setup output')\n", "suite.mjs": markerSuite }, { setup_command: "node setup.mjs" });
  const result = await runSuite(x.g, { systemId: "S7", sha: x.sha });
  assert.equal(result.passed, true); assert.equal(result.tail, "suite output");
  assert.equal(fs.existsSync(path.join(suiteWorktree(x.g, "S7"), "marker")), true);
});

test("the suite runs at the exact sha in its dedicated worktree", async (t) => {
  const x = await fixture(t, { "value.txt": "committed\n", "suite.mjs": "import{execFileSync}from'node:child_process';import fs from'node:fs';console.log(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim());console.log(fs.readFileSync('value.txt','utf8').trim())\n" });
  const result = await runSuite(x.g, { systemId: "S8", sha: x.sha });
  assert.deepEqual(result.tail.split("\n"), [x.sha, "committed"]);
  assert.equal(suiteWorktree(x.g, "S8"), path.join(x.g.paths.worktrees, "S8", "shakedown"));
  assert.equal(fs.existsSync(path.join(x.g.paths.worktrees, "S8", "hq")), false);
});

test("each run resets tracked and untracked files but keeps ignored files", async (t) => {
  const script = "import fs from'node:fs';if(fs.existsSync('ignored')){console.log(fs.readFileSync('value.txt','utf8').trim(),!fs.existsSync('untracked'))}else{fs.writeFileSync('untracked','x');fs.writeFileSync('value.txt','changed');fs.writeFileSync('ignored','keep')}\n";
  const x = await fixture(t, { ".gitignore": "ignored\n", "value.txt": "original\n", "suite.mjs": script });
  await runSuite(x.g, { systemId: "S9", sha: x.sha });
  const result = await runSuite(x.g, { systemId: "S9", sha: x.sha });
  assert.equal(result.tail, "original true");
});

test("the child receives a cleaned environment and preserves other variables", async (t) => {
  const x = await fixture(t, { "suite.mjs": "console.log(JSON.stringify({a:process.env.NODE_TEST_CONTEXT,b:process.env.NEXUS_NO_REAL_ADAPTERS,c:process.env.SUITE_KEEP}))\n" });
  const old = [process.env.NODE_TEST_CONTEXT, process.env.NEXUS_NO_REAL_ADAPTERS, process.env.SUITE_KEEP];
  process.env.NODE_TEST_CONTEXT = "x"; process.env.NEXUS_NO_REAL_ADAPTERS = "y"; process.env.SUITE_KEEP = "yes";
  try {
    const result = await runSuite(x.g, { systemId: "S10", sha: x.sha });
    assert.deepEqual(JSON.parse(result.tail), { c: "yes" });
  } finally {
    for (const [key, value] of [["NODE_TEST_CONTEXT", old[0]], ["NEXUS_NO_REAL_ADAPTERS", old[1]], ["SUITE_KEEP", old[2]]]) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});

test("a timed out suite ends its process tree and releases the lock", { timeout: 30_000 }, async (t) => {
  const script = "import{spawn}from'node:child_process';import fs from'node:fs';const c=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{detached:false});fs.writeFileSync('child.pid',String(c.pid));setTimeout(()=>{},60000)\n";
  const x = await fixture(t, { "suite.mjs": script });
  const pidFile = path.join(suiteWorktree(x.g, "S11"), "child.pid");
  try {
    // 4 s, not 1: under the full suite's load the script needs more than a second to start its child and write the pid.
    const result = await runSuite(x.g, { systemId: "S11", sha: x.sha, timeoutMs: 4000 });
    assert.equal(result.timedOut, true); assert.equal(result.passed, false); assert.equal(result.exitCode, null);
    assert.equal(suiteBusy(x.g), null); assert.equal(fs.existsSync(path.join(x.g.paths.stateDir, "suite.json")), false);
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    const limit = Date.now() + 5000; let alive = true;
    while (alive && Date.now() < limit) { try { process.kill(pid, 0); await new Promise(r => setTimeout(r, 50)); } catch { alive = false; } }
    assert.equal(alive, false);
    x.write("suite.mjs", "console.log('now passes')\n"); x.git("add", "suite.mjs"); x.git("commit", "-qm", "passing suite");
    assert.equal((await runSuite(x.g, { systemId: "S11", sha: x.g.git.headSha() })).passed, true);
  } finally {
    await endPidFile(pidFile);
  }
});

test("abort ends a running suite and a pre-aborted signal starts nothing", async (t) => {
  const x = await fixture(t, { "suite.mjs": "import fs from'node:fs';fs.writeFileSync('started','yes');setTimeout(()=>{},60000)\n" });
  const controller = new AbortController();
  // Abort once the script has written its file, not after a fixed wait: on a loaded machine the script starts late.
  const startedFile = path.join(suiteWorktree(x.g, "S12"), "started");
  const abortTimer = setInterval(() => { if (fs.existsSync(startedFile)) controller.abort(); }, 25);
  const running = runSuite(x.g, { systemId: "S12", sha: x.sha, signal: controller.signal, timeoutMs: 15000 });
  try {
    const result = await running;
    assert.equal(result.aborted, true); assert.equal(result.timedOut, false); assert.equal(result.passed, false);
    const pre = new AbortController(); pre.abort();
    const before = fs.statSync(path.join(suiteWorktree(x.g, "S12"), "started")).mtimeMs;
    const never = "S12-never";
    const result2 = await runSuite(x.g, { systemId: never, sha: x.sha, signal: pre.signal });
    assert.equal(result2.aborted, true); assert.equal(result2.timedOut, false);
    assert.equal(result2.passed, false); assert.equal(result2.exitCode, null);
    assert.equal(fs.existsSync(suiteWorktree(x.g, never)), false);
    assert.equal(fs.statSync(path.join(suiteWorktree(x.g, "S12"), "started")).mtimeMs, before);
  } finally {
    clearInterval(abortTimer);
    controller.abort();
    await running;
  }
});

test("the galaxy lock reports the holder, refuses another suite, and is always released", async (t) => {
  const x = await fixture(t, { "suite.mjs": "setTimeout(()=>{},60000)\n" });
  const controller = new AbortController();
  const running = runSuite(x.g, { systemId: "S13", sha: x.sha, signal: controller.signal });
  const lock = path.join(x.g.paths.stateDir, "suite.json");
  const refusal = (error) => error instanceof Refusal && error.message === "the suite of system S13 is running; one suite runs at a time";
  try {
    while (!fs.existsSync(lock)) await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(suiteBusy(x.g), { systemId: "S13" });
    await assert.rejects(runSuite(x.g, { systemId: "S13", sha: x.sha }), refusal);
    await assert.rejects(runSuite(x.g, { systemId: "other", sha: x.sha }), refusal);
    controller.abort(); await running;
    assert.equal(suiteBusy(x.g), null); assert.equal(fs.existsSync(lock), false);
    x.write("suite.mjs", "process.exit(4)\n"); x.git("add", "suite.mjs"); x.git("commit", "-qm", "failure");
    await runSuite(x.g, { systemId: "S13", sha: x.g.git.headSha() });
    assert.equal(suiteBusy(x.g), null); assert.equal(fs.existsSync(lock), false);
  } finally {
    controller.abort();
    await running;
  }
});

test("dead and malformed lock files are taken over", async (t) => {
  const x = await fixture(t, { "suite.mjs": "console.log('ok')\n" });
  fs.mkdirSync(x.g.paths.stateDir, { recursive: true }); const lock = path.join(x.g.paths.stateDir, "suite.json");
  fs.writeFileSync(lock, JSON.stringify({ pid: 2147483647, system_id: "dead", started: new Date(Date.now() - 3600000).toISOString() }));
  assert.equal(suiteBusy(x.g), null); assert.equal((await runSuite(x.g, { systemId: "S14", sha: x.sha })).passed, true);
  fs.writeFileSync(lock, "not json"); assert.equal(suiteBusy(x.g), null);
  assert.equal((await runSuite(x.g, { systemId: "S14", sha: x.sha })).passed, true);
});
