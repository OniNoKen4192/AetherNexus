import { test } from "node:test";
import assert from "node:assert/strict";
import { makeGalaxy, read, writeSpec } from "../helpers.mjs";
import { createSystem } from "../../dist/server/commands/system.js";
import { assignMoon, assignPlanet } from "../../dist/server/commands/assign.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { mayResend, parkMoonOnly, replyMoon, resendDelivery } from "../../dist/server/commands/park.js";
import { rowToEvent } from "../../dist/db/events.js";
import { loadMoon } from "../../dist/server/dispatch.js";
import { plan } from "../../dist/server/scheduler/plan.js";

// A backend failure (the provider's process broke, its tools stalled) says nothing about the task. In the Goblin
// Ledger trial three of 47 deliveries ended that way and each waited for a person to type "try again".
const ctx = (rung) => ({ ownPid: process.pid, rung });
const names = (w, rung) => plan(w.g, ctx(rung)).map((a) => a.action);

async function world(script) {
  const w = await makeGalaxy((config) => { config.roles = { implement: ["fake"], review: ["fake"] }; });
  const { systemId } = createSystem(w.g, { slug: "s", title: "t", brief: "b", seed: 1 });
  const { planetId } = assignPlanet(w.g, { systemId, streamId: "P1", mission: "m", territory: ["src/**"] });
  const spec = read("tests/fixtures/specs/good-basic.md").replace("# TASK: thing-add-x", `# TASK: T1\n<!-- FAKE-SCRIPT: ${script} -->`);
  const specPath = writeSpec(w.dir, "T1", spec);
  w.git("add", "-A"); w.git("commit", "-qm", "specs");
  assignMoon(w.g, { planetId, specPath });
  return w;
}
const fail = async (w) => { const r = await sendDelivery(w.g, { taskId: "T1", provider: "fake" }); assert.equal(r.moonStatus, "adrift"); };
const kinds = (w) => w.g.db.all("events.byAssignment", { assignment_id: loadMoon(w.g, "T1").assignment_id }).map(rowToEvent);

test("after a backend failure the scheduler sends the delivery again once, then leaves it to a person", async () => {
  const w = await world("crash-midrun");
  try {
    await fail(w);
    assert.equal(loadMoon(w.g, "T1").park_reason, "backend_failure");
    assert.deepEqual(names(w, "manual"), [], "at manual nothing moves by itself");
    assert.deepEqual(names(w, "verdicts"), ["resend"]);
    assert.equal(mayResend(w.g, loadMoon(w.g, "T1")), true);

    resendDelivery(w.g, { taskId: "T1" });
    const after = kinds(w);
    assert.ok(after.some((e) => e.kind === "voyage.superseded"), "the adrift voyage stands down");
    assert.ok(after.some((e) => e.kind === "ship.released" && e.payload.outcome === "resent"), "its ship is released");
    assert.equal(after.filter((e) => e.kind === "human.message").length, 0, "nobody said anything: the spec is left alone");
    assert.equal(w.g.db.all("decisions.pendingByTarget", { target_id: "T1" }).length, 0, "the decision is resolved");
    assert.deepEqual(names(w, "verdicts"), ["send"], "the moon may be sent a delivery again");

    await fail(w);
    assert.equal(mayResend(w.g, loadMoon(w.g, "T1")), false);
    assert.deepEqual(names(w, "verdicts"), [], "a second failure in a row is a person's call");
    assert.throws(() => resendDelivery(w.g, { taskId: "T1" }), /only once, after a backend failure/);

    replyMoon(w.g, { taskId: "T1", note: "try again" });
    await fail(w);
    assert.deepEqual(names(w, "verdicts"), ["resend"], "after a person replied, the next failure gets its own second try");
  } finally { w.cleanup(); }
});

test("a park for any other reason is not sent again by the server", async () => {
  const w = await world("happy");
  try {
    parkMoonOnly(w.g, { taskId: "T1", reason: "scheduler_refused", details: "x" });
    assert.equal(mayResend(w.g, loadMoon(w.g, "T1")), false);
    assert.deepEqual(names(w, "roundabout"), []);
    assert.throws(() => resendDelivery(w.g, { taskId: "T1" }), /only once, after a backend failure/);
  } finally { w.cleanup(); }
});
