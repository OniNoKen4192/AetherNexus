// Spends the user's Codex pool. Runs only with NEXUS_LIVE set; never in CI.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { worldWithMoon } from "../fixtures/world.mjs";
import { sendDelivery } from "../../dist/server/commands/delivery.js";

// The shared fixture says only "Add X to thing", and a careful model reports BLOCKED and writes nothing (seen
// 2026-12-09). A live flight has to say what it wants, so that it writes a file and runs a real test.
const OBJECTIVE = [
  "In `src/lib/thing.js`, keep the existing `thing` export and add a second one: `export const x = 2;`.",
  "Create `src/lib/thing.test.js`: a `node:test` file that imports `thing` and `x` from `./thing.js` and asserts `thing === 1` and `x === 2`.",
].join(" ");

test("live: codex implements, fake reviews", { skip: !process.env.NEXUS_LIVE }, async () => {
  const w = await worldWithMoon(
    "happy",
    (c) => { c.providers = { ...c.providers, codex: { adapter: "codex-exec", models: {} } }; c.roles = { implement: ["codex"], review: ["fake"] }; },
    (spec) => spec.replace("Add X to thing.", OBJECTIVE).replace(/node run-tests\.mjs/g, "node --test src/lib/thing.test.js"),
  );
  try {
    const r = await sendDelivery(w.g, { taskId: "T1" });
    const park = w.g.db.get("moons.byTask", { task_id: "T1" }).park_reason;
    assert.equal(r.moonStatus, "audited", `the delivery ended ${r.moonStatus}${park ? ` (${park})` : ""}`);
    const worktree = path.join(w.g.paths.worktrees, "T1");
    assert.match(fs.readFileSync(path.join(worktree, "src/lib/thing.js"), "utf8"), /export const x = 2/);
    assert.ok(fs.existsSync(path.join(worktree, "src/lib/thing.test.js")), "the ship wrote its test file");
  } finally { w.cleanup(); }
});
