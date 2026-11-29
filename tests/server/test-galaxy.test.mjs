import { test } from "node:test"; import assert from "node:assert/strict";
import path from "node:path"; import { execFileSync } from "node:child_process"; import { pathToFileURL } from "node:url";
import { makeGalaxy, repoRoot } from "../helpers.mjs";

test("a test galaxy never flies a real adapter, even when the config patch leaves the default roles", async () => {
  const w = await makeGalaxy(() => {});
  try {
    assert.deepEqual(w.g.config.roles.implement.slice(0, 1), ["codex"], "the default config names a real provider first");
    for (const [id, provider] of Object.entries(w.g.config.providers)) {
      if (provider.adapter === "fake") continue;
      assert.throws(() => w.g.adapters[id].dispatch({}, {}), /NEXUS_NO_REAL_ADAPTERS/, id);
    }
    assert.equal(typeof w.g.adapters.fake.dispatch, "function");
  } finally { w.cleanup(); }
});

test("a second handle on a test galaxy never flies a real adapter either", async () => {
  const w = await makeGalaxy(() => {});
  const { openGalaxy } = await import("../../dist/server/galaxy.js");
  const second = openGalaxy(w.dir);
  try {
    for (const [id, provider] of Object.entries(second.config.providers)) {
      if (provider.adapter === "fake") continue;
      assert.throws(() => second.adapters[id].dispatch({}, {}), /NEXUS_NO_REAL_ADAPTERS/, id);
    }
    assert.equal(typeof second.adapters.fake.dispatch, "function");
  } finally { second.close(); w.cleanup(); }
});

test("a child process started by a test never flies a real adapter", async () => {
  const w = await makeGalaxy(() => {});
  try {
    const script = `
      const { openGalaxy } = await import(${JSON.stringify(pathToFileURL(path.join(repoRoot, "dist", "server", "galaxy.js")).href)});
      const g = openGalaxy(process.argv[1]);
      const out = {};
      for (const [id, provider] of Object.entries(g.config.providers)) {
        if (provider.adapter === "fake") continue;
        try { g.adapters[id].dispatch({}, {}); out[id] = "would fly"; } catch (e) { out[id] = e.message; }
      }
      g.close();
      console.log(JSON.stringify(out));`;
    const out = JSON.parse(execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", script, w.dir], { encoding: "utf8" }));
    assert.ok(Object.keys(out).length > 0);
    for (const [id, message] of Object.entries(out)) assert.match(message, /NEXUS_NO_REAL_ADAPTERS/, id);
  } finally { w.cleanup(); }
});
