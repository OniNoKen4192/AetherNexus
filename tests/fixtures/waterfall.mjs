import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeGalaxy, read, repoRoot, writeSpec } from "../helpers.mjs";
import { createSystem } from "../../dist/server/commands/system.js";
import { assignMoon, assignPlanet } from "../../dist/server/commands/assign.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { sendCustoms } from "../../dist/server/commands/customs.js";
import { dockCargo } from "../../dist/server/commands/dock.js";
import { createFakeAdapter } from "../../dist/providers/fake/index.js";
import { rawRequest } from "../http/helpers.mjs";

const defaults = (streamId, moon) => ({
  ...moon,
  deps: moon.deps ?? [],
  writes: moon.writes ?? [{ path: `src/${streamId}/${moon.id}.js`, content: `export const v = "${moon.id}";\n` }],
});

function specBody(repoDir, streamId, moon) {
  const rows = moon.writes.map((write) => `| \`${write.path}\` | ${fs.existsSync(path.join(repoDir, write.path)) ? "modify" : "create"} | fixture |`).join("\n");
  return read("tests/fixtures/specs/good-basic.md")
    .replace("# TASK: thing-add-x", `# TASK: thing-add-x\n<!-- FAKE-SCRIPT: w-${moon.id} -->`)
    .replace(/^- \*\*Depends on\*\*:.*$/m, `- **Depends on**: ${moon.deps.length ? moon.deps.join(", ") : "none"}`)
    .replace(/\| `src\/lib\/thing\.js`[\s\S]*?\| `src\/lib\/thing\.test\.js` \| create \| acceptance \|/, rows);
}

function writeMoon(w, streamId, input) {
  const moon = defaults(streamId, input);
  const specPath = writeSpec(w.dir, moon.id, specBody(w.dir, streamId, moon));
  fs.writeFileSync(path.join(w.scriptsDir, `w-${moon.id}.json`), JSON.stringify({
    name: `w-${moon.id}`, role: "implement",
    steps: [...moon.writes.map((write) => ({ write })), { done: { status: "IMPLEMENTED" } }],
  }));
  return { moon, specPath };
}

/** A galaxy with one system and one planet per stream, each moon owning its spec and implement script. */
export async function worldWithStreams(streams, patchOrOptions) {
  const patch = typeof patchOrOptions === "function" ? patchOrOptions : patchOrOptions?.patch;
  const map = typeof patchOrOptions === "object" && patchOrOptions?.map === true;
  const scriptsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-waterfall-"));
  fs.cpSync(path.join(repoRoot, "tests", "fixtures", "scripts"), scriptsDir, { recursive: true });
  const pin = (config) => { config.roles = { implement: ["fake"], review: ["fake"] }; patch?.(config); };
  const w = await makeGalaxy(pin); w.g.adapters.fake = createFakeAdapter(scriptsDir, { id: "fake" });
  const cleanup = w.cleanup; w.cleanup = () => { cleanup(); fs.rmSync(scriptsDir, { recursive: true, force: true }); };
  w.scriptsDir = scriptsDir;
  const { systemId } = createSystem(w.g, { slug: "waterfall", title: "Waterfall", brief: "fixture", seed: 1, byHand: !map });
  const planets = new Map();
  for (const stream of streams) {
    const { planetId } = assignPlanet(w.g, { systemId, streamId: stream.id, mission: stream.id,
      territory: stream.territory ?? (stream.survey === true ? [`src/${stream.id}/**`] : []), dependsOn: stream.dependsOn ?? [], byHand: stream.survey !== true, provides: stream.provides });
    planets.set(stream.id, planetId);
  }
  const specs = [];
  for (const stream of streams) for (const moon of stream.moons ?? []) specs.push({ streamId: stream.id, ...writeMoon(w, stream.id, moon) });
  if (specs.length) { w.git("add", "-A"); w.git("commit", "-qm", "specs"); }
  for (const entry of specs) assignMoon(w.g, { planetId: planets.get(entry.streamId), specPath: entry.specPath });
  return { ...w, systemId, scriptsDir, planetOf: (streamId) => planets.get(streamId) };
}

/** worldWithStreams plus a server on it, in the shape tests/http/helpers.mjs startWorld returns. */
export async function startStreams(streams, patchConfig, opts = {}) {
  const { startServer } = await import("../../dist/server/http/server.js");
  const w = await worldWithStreams(streams, patchConfig);
  const ownsWebRoot = opts.webRoot === undefined;
  const webRoot = opts.webRoot ?? fs.mkdtempSync(path.join(os.tmpdir(), "nexus-web-"));
  let srv;
  try { srv = await startServer(w.g, { port: 0, webRoot, ...opts.server }); }
  catch (error) { w.cleanup(); if (ownsWebRoot) fs.rmSync(webRoot, { recursive: true, force: true }); throw error; }
  const origin = `http://127.0.0.1:${srv.port}`;
  const api = (route, { method = "GET", body, headers = {} } = {}) => rawRequest(srv.port, {
    method, path: route,
    headers: { cookie: `nexus_token_${srv.port}=${srv.token}`, origin, ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let closed = false;
  const close = async () => {
    if (closed) return; closed = true;
    try { await srv.close(); } finally { w.cleanup(); if (ownsWebRoot) fs.rmSync(webRoot, { recursive: true, force: true }); }
  };
  return { w, srv, webRoot, origin, api, close };
}

/** Assign one more moon to a stream's planet after the world exists. */
export function addMoon(w, streamId, input) {
  const entry = writeMoon(w, streamId, input); w.git("add", "-A"); w.git("commit", "-qm", `spec ${entry.moon.id}`);
  return assignMoon(w.g, { planetId: w.planetOf(streamId), specPath: entry.specPath });
}

/** Delivery, customs and dock for one task on the fake provider. */
export async function landMoon(w, taskId) {
  await sendDelivery(w.g, { taskId }); await sendCustoms(w.g, { taskId }); return dockCargo(w.g, { taskId });
}
