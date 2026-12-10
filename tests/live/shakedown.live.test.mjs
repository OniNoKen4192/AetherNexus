// Spends the user's pool: ONE real reading of a shakedown on the Claude SDK provider. Runs only with NEXUS_LIVE set; never in CI.
// The deliveries are fake (two streams, one file each) and the suite is a one-line command; the only real ship is the
// orchestrator reading the system at Fleet HQ. It answers whether a real model, given prompts/shakedown.md, brings back
// a reply the shakedown check accepts: the result, how many findings, every check finding, and how long it took. It
// asserts only that the round ended; a rejected reply or found problems are things to read, not failures. The raw
// reply is kept in a temp folder whose path is printed.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { deliveredWorld, GREEN_SUITE } from "../fixtures/shakedown.mjs";

const live = !!process.env.NEXUS_LIVE;
const say = (label, value) => console.log(`[shakedown-live] ${label}: ${typeof value === "string" ? value : JSON.stringify(value)}`);

test("live: one real reading of a delivered two-stream system on the Claude SDK", { skip: !live, timeout: 900_000 }, async () => {
  const { runShakedown } = await import("../../dist/server/commands/shakedown.js");
  const { shakedownView } = await import("../../dist/server/commands/shakedown-state.js");
  const w = await deliveredWorld(undefined, (c) => { c.roles.shakedown = ["claude"]; c.shakedown = { suite_command: GREEN_SUITE }; });
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-shakedown-live-"));
  try {
    const started = Date.now();
    const result = await runShakedown(w.g, { systemId: w.systemId, timeoutMs: 840_000 });
    say("elapsed seconds", Math.round((Date.now() - started) / 1000));
    say("outcome", result.outcome);

    const voyage = w.g.db.all("voyages.shakedownBySystem", { system_id: w.systemId }).at(-1);
    if (voyage) {
      say("voyage", { id: voyage.id, status: voyage.status, provider: voyage.provider, model: voyage.model });
      let raw = "";
      try { raw = String(JSON.parse(voyage.report ?? "null")?.raw ?? ""); } catch { /* a failed reading stores no reply */ }
      fs.writeFileSync(path.join(keep, "reply.txt"), raw);
      say("raw reply kept at", path.join(keep, "reply.txt"));
      say("status line", raw.split(/\r?\n/).find((line) => line.startsWith("SHAKEDOWN:")) ?? "(none)");
    }
    if (result.outcome === "passed" || result.outcome === "problems" || result.outcome === "suite_failed") {
      say("suite", { passed: result.suite.passed, seconds: Math.round(result.suite.duration_ms / 1000) });
      say("findings", result.findings.length);
      for (const finding of result.findings) say("finding", { n: finding.n, severity: finding.severity, title: finding.title, where: finding.where });
    }
    if (result.outcome === "rejected") for (const finding of result.findings) say("check finding", finding);
    if (result.outcome === "failed" || result.outcome === "out_of_fuel" || result.outcome === "recalled") say("reason", result.reason);

    const view = shakedownView(w.g, w.systemId);
    say("status", view.status);
    assert.ok(!["taking_in", "suite", "reading"].includes(view.status), "the round ended");
  } finally { w.cleanup(); }
});
