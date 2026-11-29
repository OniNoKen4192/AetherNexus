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
export async function worldWithStreams(streams, patch) {
  const scriptsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-waterfall-"));
  fs.cpSync(path.join(repoRoot, "tests", "fixtures", "scripts"), scriptsDir, { recursive: true });
  const pin = (config) => { config.roles = { implement: ["fake"], review: ["fake"] }; patch?.(config); };
  const w = await makeGalaxy(pin); w.g.adapters.fake = createFakeAdapter(scriptsDir, { id: "fake" });
  const cleanup = w.cleanup; w.cleanup = () => { cleanup(); fs.rmSync(scriptsDir, { recursive: true, force: true }); };
  w.scriptsDir = scriptsDir;
  const { systemId } = createSystem(w.g, { slug: "waterfall", title: "Waterfall", brief: "fixture", seed: 1 });
  const planets = new Map();
  for (const stream of streams) {
    const { planetId } = assignPlanet(w.g, { systemId, streamId: stream.id, mission: stream.id,
      territory: stream.territory ?? [`src/${stream.id}/**`], dependsOn: stream.dependsOn ?? [] });
    planets.set(stream.id, planetId);
  }
  const specs = [];
  for (const stream of streams) for (const moon of stream.moons ?? []) specs.push({ streamId: stream.id, ...writeMoon(w, stream.id, moon) });
  if (specs.length) { w.git("add", "-A"); w.git("commit", "-qm", "specs"); }
  for (const entry of specs) assignMoon(w.g, { planetId: planets.get(entry.streamId), specPath: entry.specPath });
  return { ...w, systemId, scriptsDir, planetOf: (streamId) => planets.get(streamId) };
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
