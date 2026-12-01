import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { makeRepo, read, repoRoot, writeSpec } from "../helpers.mjs";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
const ENV = { ...process.env, NEXUS_FAKE_SCRIPTS: path.join(repoRoot, "tests", "fixtures", "scripts") };
const nexus = (dir, ...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8", env: ENV });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

function setup(script = "happy") {
  const w = makeRepo();
  assert.equal(nexus(w.dir, "init").code, 0); w.git("add", "-A"); w.git("commit", "-qm", "init");
  const system = JSON.parse(nexus(w.dir, "system", "create", "demo", "--title", "Demo", "--brief-text", "b", "--seed", "1", "--json").out);
  const planet = JSON.parse(nexus(w.dir, "planet", "assign", system.systemId, "--stream", "A", "--territory", "src/**", "--json").out);
  const body = `${read("tests/fixtures/specs/good-basic.md")}\n<!-- FAKE-SCRIPT: ${script} -->\n`;
  const spec = writeSpec(w.dir, "T1", body); w.git("add", "-A"); w.git("commit", "-qm", "spec");
  assert.equal(nexus(w.dir, "moon", "assign", planet.planetId, spec).code, 0);
  const shown = JSON.parse(nexus(w.dir, "system", "show", system.systemId, "--json").out);
  return { ...w, system, planet, planetName: shown.planets[0].name };
}

test("traffic stop resolves a system id, a planet id and a task id", () => {
  const w = setup();
  try {
    for (const [id, target] of [[w.system.systemId, `system '${w.system.systemId}'`], [w.planet.planetId, `planet '${w.planetName}'`], ["T1", "moon T1"]]) {
      const stopped = nexus(w.dir, "traffic", "stop", id); assert.equal(stopped.code, 0, stopped.err); assert.match(stopped.out, new RegExp(`ground stop issued on ${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      assert.equal(nexus(w.dir, "traffic", "resume", id).code, 0);
    }
  } finally { w.cleanup(); }
});

test("traffic stop --all then traffic resume --all", () => {
  const w = setup();
  try {
    const stopped = nexus(w.dir, "traffic", "stop", "--all"); assert.equal(stopped.code, 0, stopped.err); assert.match(stopped.out, /all traffic/);
    const resumed = nexus(w.dir, "traffic", "resume", "--all"); assert.equal(resumed.code, 0, resumed.err); assert.match(resumed.out, /all traffic/);
  } finally { w.cleanup(); }
});

test("an unknown id is refused", () => {
  const w = setup();
  try { const r = nexus(w.dir, "traffic", "stop", "nope"); assert.equal(r.code, 2); assert.match(r.err, /nothing called 'nope' to stop/); }
  finally { w.cleanup(); }
});

test("status prints standing stops first, and system show does too; with none standing the output is what it was", () => {
  const w = setup();
  try {
    const beforeStatus = nexus(w.dir, "status").out, beforeShow = nexus(w.dir, "system", "show", w.system.systemId).out;
    nexus(w.dir, "traffic", "stop", w.system.systemId);
    assert.match(nexus(w.dir, "status").out.split(/\r?\n/)[0], /^ground stop on system/);
    assert.match(nexus(w.dir, "system", "show", w.system.systemId).out.split(/\r?\n/)[0], /^ground stop on system/);
    nexus(w.dir, "traffic", "resume", w.system.systemId);
    assert.equal(nexus(w.dir, "status").out, beforeStatus); assert.equal(nexus(w.dir, "system", "show", w.system.systemId).out, beforeShow);
  } finally { w.cleanup(); }
});

test("--note is stored and shown", () => {
  const w = setup();
  try { nexus(w.dir, "traffic", "stop", "--all", "--note", "bad weather"); assert.match(nexus(w.dir, "status").out.split(/\r?\n/)[0], /bad weather/); }
  finally { w.cleanup(); }
});

test("--json prints the result object", () => {
  const w = setup();
  try { const r = nexus(w.dir, "traffic", "stop", "T1", "--json"); assert.equal(r.code, 0, r.err); assert.equal(JSON.parse(r.out).stop.task_id, "T1"); }
  finally { w.cleanup(); }
});

test("a recalled delivery send says so and exits 2", async () => {
  const w = setup("slow");
  const scriptsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-traffic-scripts-"));
  const slow = JSON.parse(fs.readFileSync(path.join(ENV.NEXUS_FAKE_SCRIPTS, "slow.json"), "utf8"));
  slow.steps[2].delay_ms = 1500;
  fs.writeFileSync(path.join(scriptsDir, "slow.json"), JSON.stringify(slow));
  const env = { ...ENV, NEXUS_FAKE_SCRIPTS: scriptsDir };
  const { openGalaxy } = await import("../../dist/server/galaxy.js");
  const { stopTraffic } = await import("../../dist/server/commands/traffic.js");
  const g = openGalaxy(w.dir, { scriptsDir });
  try {
    const child = spawn(process.execPath, [CLI, "delivery", "send", "T1", "--provider", "fake", "--quiet"], { cwd: w.dir, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = ""; child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8"); child.stdout.on("data", (x) => { out += x; }); child.stderr.on("data", (x) => { err += x; });
    const end = Date.now() + 5000;
    while (g.db.all("voyages.inFlight").length === 0 && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(g.db.all("voyages.inFlight").length, 1); stopTraffic(g, { target: "moon", id: "T1" });
    const code = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(code, 2, err); assert.match(out, /^recalled:.*cargo awaits pickup\r?\n$/s);
  } finally { g.close(); fs.rmSync(scriptsDir, { recursive: true, force: true }); w.cleanup(); }
});

test("an id together with --all is refused, and nothing is stopped", () => {
  const w = setup();
  try {
    for (const verb of ["stop", "resume"]) {
      const r = nexus(w.dir, "traffic", verb, "T1", "--all"); assert.equal(r.code, 2, r.out); assert.match(r.err, /either an id or --all, not both/);
    }
    assert.doesNotMatch(nexus(w.dir, "status").out, /ground stop/i);
  } finally { w.cleanup(); }
});
