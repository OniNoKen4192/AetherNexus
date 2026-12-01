import { test } from "node:test";
import assert from "node:assert/strict";
import { startWorld } from "./helpers.mjs";

const waitFor = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() >= end) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

test("traffic.stop answers 200 with the stop and the ships in flight", async () => {
  const x = await startWorld();
  try {
    const r = await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "system", id: x.w.systemId } });
    assert.equal(r.status, 200); assert.equal(r.json.result.stop.target_id, x.w.systemId); assert.equal(r.json.result.inFlight, 0);
  } finally { await x.close(); }
});

test("a second traffic.stop on the same target is 409", async () => {
  const x = await startWorld();
  try {
    const body = { target: "planet", id: x.w.planetId };
    assert.equal((await x.api("/api/commands/traffic.stop", { method: "POST", body })).status, 200);
    assert.equal((await x.api("/api/commands/traffic.stop", { method: "POST", body })).status, 409);
  } finally { await x.close(); }
});

test("traffic.stop without an id for a system is 400", async () => {
  const x = await startWorld();
  try { assert.equal((await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "system" } })).status, 400); }
  finally { await x.close(); }
});

test("an unknown target value is 400", async () => {
  const x = await startWorld();
  try { assert.equal((await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "nope" } })).status, 400); }
  finally { await x.close(); }
});

test("traffic.resume answers 200, and 409 when nothing stands", async () => {
  const x = await startWorld();
  try {
    const body = { target: "galaxy" };
    await x.api("/api/commands/traffic.stop", { method: "POST", body });
    assert.equal((await x.api("/api/commands/traffic.resume", { method: "POST", body })).status, 200);
    assert.equal((await x.api("/api/commands/traffic.resume", { method: "POST", body })).status, 409);
  } finally { await x.close(); }
});

test("delivery.send to a stopped moon is 409 with the stop in details", async () => {
  const x = await startWorld();
  try {
    await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "moon", id: "T1" } });
    const r = await x.api("/api/commands/delivery.send", { method: "POST", body: { taskId: "T1" } });
    assert.equal(r.status, 409); assert.equal(r.json.details.stop.task_id, "T1");
  } finally { await x.close(); }
});

test("a slow delivery started through the server is recalled by traffic.stop and the moon is awaiting_pickup", async () => {
  const x = await startWorld("slow");
  const adapter = x.w.g.adapters.fake;
  x.w.g.adapters.fake = { ...adapter, async *dispatch(job, ctx) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    yield* adapter.dispatch(job, ctx);
  } };
  try {
    const launch = await x.api("/api/commands/delivery.send", { method: "POST", body: { taskId: "T1" } });
    assert.equal(launch.status, 202);
    const stopped = await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "moon", id: "T1" } });
    assert.equal(stopped.status, 200); assert.equal(stopped.json.result.inFlight, 1);
    await waitFor(() => x.w.g.db.get("voyages.byId", { id: launch.json.voyageId }).status === "recalled");
    assert.equal(x.w.g.db.get("moons.byTask", { task_id: "T1" }).status, "awaiting_pickup");
    assert.equal(x.w.g.db.all("decisions.pending").length, 0);
  } finally { await x.close(); }
});

test("the snapshot read carries stops", async () => {
  const x = await startWorld();
  try {
    await x.api("/api/commands/traffic.stop", { method: "POST", body: { target: "galaxy", note: "weather" } });
    const r = await x.api("/api/snapshot"); assert.equal(r.status, 200); assert.equal(r.json.stops[0].note, "weather");
  } finally { await x.close(); }
});
