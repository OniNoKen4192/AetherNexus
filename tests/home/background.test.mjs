import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { repoRoot } from "../helpers.mjs";

const url = JSON.stringify(pathToFileURL(path.join(repoRoot, "dist", "home", "background.js")).href);
async function launcher(code) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "inherit", "inherit"], windowsHide: true });
  return (await once(child, "exit"))[0];
}

test("what a program passes on arrives although its launcher ends right after", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-hand-"));
  const file = path.join(dir, "passed-on");
  try {
    // Stands in for the program that opens the browser: it needs a moment before it has passed the URL on.
    const slow = `setTimeout(() => require("node:fs").writeFileSync(process.argv[1], "x"), 500)`;
    assert.equal(await launcher(`const { handOver } = await import(${url}); await handOver(process.execPath, ["-e", ${JSON.stringify(slow)}, ${JSON.stringify(file)}]);`), 0);
    for (const end = Date.now() + 5_000; Date.now() < end && !fs.existsSync(file);) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(fs.existsSync(file));
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
});

test("a program that is not there is no error", async () => {
  assert.equal(await launcher(`const { handOver } = await import(${url}); await handOver(${JSON.stringify(path.join(os.tmpdir(), "no-such-program"))}, []);`), 0);
});
