import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();

async function pageScript(page) {
  const html = await readFile(path.join(root, "dist", "web", page), "utf8");
  const match = html.match(/<script[^>]+src="(\/assets\/[^"?]+)"/);
  assert.ok(match, `${page} has an asset script`);
  assert.ok(existsSync(path.join(root, "dist", "web", match[1])), `${page} script exists`);
  return match[1];
}

async function homeBundle() {
  const first = await pageScript("home.html");
  const pending = [first];
  const seen = new Set();
  let bundle = "";
  while (pending.length > 0) {
    const asset = pending.pop();
    if (asset === undefined || seen.has(asset)) continue;
    seen.add(asset);
    const source = await readFile(path.join(root, "dist", "web", asset), "utf8");
    bundle += source;
    for (const match of source.matchAll(/from["']\.\/([^"']+\.js)["']/g)) pending.push(`/assets/${match[1]}`);
  }
  return bundle;
}

test("the build has separate Bridge and start-page entries", async () => {
  const indexScript = await pageScript("index.html");
  const homeScript = await pageScript("home.html");
  assert.notEqual(indexScript, homeScript);
});

test("the start page carries its routes and owner-facing copy", async () => {
  const source = await homeBundle();
  for (const copy of [
    "/api/galaxies", "/api/machine", "/api/folders", "/api/galaxies/add", "/api/galaxies/remove", "/api/galaxies/open", "/api/galaxies/stop", "/api/home/close",
    "Check again", "Checking…", "Opening…", "Stopping…", "Stop anyway", "Keep running", "Files stay where they are.", "Open a galaxy folder", "Add this galaxy", "Add this folder", "No galaxies yet.", "Close Aether Nexus", "Running galaxies keep flying.", "Aether Nexus is closed. Open it again from its icon.", "Open Aether Nexus from its icon, or run nexus home.", "Aether Nexus is not answering. Open it again from its icon.", "folder not found", "not reachable", "1 ship in flight", " ships in flight", "Remove from list", "Folder path",
  ]) assert.ok(source.includes(copy), `source lacks ${copy}`);
  for (const copy of ["running", "stopped", "Open", "Stop", "Up", "Go", "Cancel"]) assert.match(source, new RegExp(`["'\\\`]${copy}["'\\\`]`));
});

test("only the home API module fetches and the page has no browser prompts", async () => {
  const directory = path.join(root, "web", "src", "home");
  for (const name of await readdir(directory)) {
    const source = await readFile(path.join(directory, name), "utf8");
    assert.doesNotMatch(source, /(?:confirm|alert|prompt)\s*\(/);
    if (name !== "api.ts") assert.doesNotMatch(source, /fetch\s*\(/);
  }
});

test("buttonsFor chooses actions by galaxy state", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "aether-home-buttons-"));
  try {
    await writeFile(path.join(temporary, "buttons.mts"), await readFile(path.join(root, "web", "src", "home", "buttons.ts"), "utf8"));
    await writeFile(path.join(temporary, "api.ts"), "export type GalaxyState = 'running' | 'stopped' | 'missing' | 'unreachable';\n");
    await writeFile(path.join(temporary, "tsconfig.json"), JSON.stringify({ compilerOptions: { module: "esnext", target: "es2022", skipLibCheck: true, noCheck: true, outDir: "out" }, files: ["buttons.mts", "api.ts"] }));
    execFileSync(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(temporary, "tsconfig.json")]);
    const { buttonsFor } = await import(`${pathToFileURL(path.join(temporary, "out", "buttons.mjs"))}?v=${Date.now()}`);
    assert.deepEqual(buttonsFor({ state: "running" }), ["open", "stop"]);
    assert.deepEqual(buttonsFor({ state: "stopped" }), ["open", "remove"]);
    assert.deepEqual(buttonsFor({ state: "missing" }), ["remove"]);
    assert.deepEqual(buttonsFor({ state: "unreachable" }), []);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test("home API turns absent answers into the owner-facing message", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "aether-home-api-"));
  const originalFetch = globalThis.fetch;
  try {
    await writeFile(path.join(temporary, "api.mts"), await readFile(path.join(root, "web", "src", "home", "api.ts"), "utf8"));
    await writeFile(path.join(temporary, "tsconfig.json"), JSON.stringify({ compilerOptions: { module: "esnext", target: "es2022", skipLibCheck: true, noCheck: true, outDir: "out" }, files: ["api.mts"] }));
    execFileSync(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(temporary, "tsconfig.json")]);
    const api = await import(`${pathToFileURL(path.join(temporary, "out", "api.mjs"))}?v=${Date.now()}`);
    const notAnswering = "Aether Nexus is not answering. Open it again from its icon.";
    globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
    await assert.rejects(api.openGalaxy("key"), { message: notAnswering });
    await assert.rejects(api.listGalaxies(), { message: notAnswering });
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("no JSON"); } });
    await assert.rejects(api.listGalaxies(), { message: notAnswering });
    const options = [];
    globalThis.fetch = async (_url, init) => { options.push(init); return { ok: true, status: 200, json: async () => ({ galaxies: [] }) }; };
    await api.listGalaxies();
    await api.openGalaxy("key");
    assert.ok(options[0].signal instanceof AbortSignal);
    assert.equal(options[1].signal, undefined);
    globalThis.fetch = async () => ({ ok: false, status: 409, json: async () => ({ error: "S", inFlight: 2 }) });
    await assert.rejects(api.stopGalaxy("key"), (error) => error.status === 409 && error.message === "S" && error.body.inFlight === 2);
  } finally {
    globalThis.fetch = originalFetch;
    rmSync(temporary, { recursive: true, force: true });
  }
});

test("the Bridge unauthorized message points back to Aether Nexus", async () => {
  const source = await readFile(path.join(root, "web", "src", "App.tsx"), "utf8");
  assert.doesNotMatch(source, /printed in your terminal/);
  assert.match(source, /Open this galaxy from Aether Nexus/);
});
