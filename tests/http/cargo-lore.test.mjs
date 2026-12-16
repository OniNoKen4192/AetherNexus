import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout } from "node:timers/promises";
import { startServer } from "../../dist/server/http/server.js";
import { openGalaxy } from "../../dist/server/galaxy.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { sendSupplies, sendTransfer } from "../../dist/server/commands/transfer.js";
import { recordReading } from "../../dist/server/limiter/pool.js";
import { landMoon, worldWithStreams } from "../fixtures/waterfall.mjs";
import { rawRequest, readFeed } from "./helpers.mjs";

test("Bridge waits for healthy fuel and adds lore to carry manifests as deliveries and transfers complete", { timeout: 90000 }, async (t) => {
  const w = await worldWithStreams([
    { id: "P1", moons: [{ id: "T1" }] }, { id: "P2", dependsOn: ["P1"] },
  ], (config) => {
    config.providers.lore = { adapter: "fake", pool: { kind: "window", reserve_floor: 0.2 } };
    config.cargo_lore = { provider: "lore", model: "test-fast" };
  });
  const requested = Promise.withResolvers();
  const modelReply = Promise.withResolvers();
  const revised = Promise.withResolvers();
  let calls = 0;
  w.g.adapters.lore.completeText = async (prompt, { model }) => {
    if (++calls === 1) {
      requested.resolve(model);
      return modelReply.promise;
    }
    revised.resolve(JSON.parse(prompt.slice(prompt.lastIndexOf("\n\n") + 2)));
    throw new Error("mock backend failure");
  };
  let server;
  let feed;
  t.after(async () => { feed?.close(); try { await server?.close(); } finally { w.cleanup(); } });
  server = await startServer(w.g, { port: 0, pollMs: 15 });
  feed = readFeed(server, { since: 0 });
  assert.equal(await feed.status, 200);
  const read = async (path) => {
    const response = await rawRequest(server.port, { path, headers: { cookie: `nexus_token_${server.port}=${server.token}` } });
    assert.equal(response.status, 200);
    return response.json;
  };

  await setTimeout(650);
  assert.equal(calls, 0, "the lore provider has no fuel reading at startup");

  // The slow work happens while lore is still waiting for fuel, not while the model's reply is held: an attempt has a
  // real 8 s deadline, and a slow runner spends longer than that landing a moon.
  await landMoon(w, "T1");
  const transfer = sendTransfer(w.g, { planetId: w.planetOf("P1") });
  const supply = sendSupplies(w.g, { planetId: w.planetOf("P2") });
  assert.equal(transfer.outcome, "docked");
  assert.equal(supply.outcome, "docked");
  const pending = await read("/api/moons/T1");
  assert.equal(pending.moon.status, "merged");
  const before = await read("/api/snapshot");
  assert.ok(before.systems[0].planets.every((planet) => !Object.hasOwn(planet, "cargo_lore")));
  assert.ok(before.voyages.every((voyage) => !Object.hasOwn(voyage, "cargo_lore")));
  const ship = before.voyages.find((voyage) => voyage.id === transfer.voyageId);
  assert.ok(ship.cargo.label);
  assert.deepEqual(ship.cargo, JSON.parse(w.g.db.get("voyages.byId", { id: ship.id }).cargo));
  assert.equal(calls, 0, "deliveries and transfers completed with no lore requested");
  recordReading(w.g, {}, "lore", { window: "five-hour", used: 0.2 });
  assert.equal(await requested.promise, "test-fast");

  const product = { stream_id: "P1", label: "Calibrated lens blanks", description: "Precision optics for deep-space survey instruments.", manufacturer: "Atlas Optical", designation: "AO-14" };
  const instrument = { stream_id: "P2", label: "Survey camera heads", description: "Optical assemblies for glacier mapping." };
  modelReply.resolve(JSON.stringify({ cargo: [product, instrument] }));
  await feed.waitFor((rows) => rows.filter((row) => row.kind === "cargo.lore_recorded").length === 1);
  const after = await read("/api/snapshot");
  assert.deepEqual(after.voyages.find((voyage) => voyage.id === transfer.voyageId), { ...ship, cargo_lore: [product] });
  assert.deepEqual(after.voyages.find((voyage) => voyage.id === supply.voyageId).cargo_lore, [product]);
  assert.ok(after.voyages.filter((voyage) => voyage.role !== "carry").every((voyage) => !Object.hasOwn(voyage, "cargo_lore")));
  assert.deepEqual(await read("/api/moons/T1"), pending);

  // A separate handle, as used by CLI assignment. Failed generation preserves the waterfall and known inputs.
  const cli = openGalaxy(w.dir);
  let next;
  try {
    next = assignPlanet(cli, { systemId: w.systemId, streamId: "P3", mission: "m", territory: ["docs/**"], dependsOn: ["P2"] });
  } finally { cli.close(); }
  assert.deepEqual((await revised.promise).retained, [product, instrument]);
  await feed.waitFor((rows) => rows.filter((row) => row.kind === "cargo.lore_recorded").length === 2);
  const snapshot = await read("/api/snapshot");
  const planets = snapshot.systems[0].planets;
  const downstream = planets.find((planet) => planet.id === next.planetId);
  assert.deepEqual(JSON.parse(downstream.depends_on), ["P2"]);
  assert.equal(downstream.stage, 3);
  assert.deepEqual(downstream.cargo_lore, { outgoing: null, incoming: [instrument] });
  assert.deepEqual(planets.find((planet) => planet.id === w.planetOf("P1")).cargo_lore.outgoing, product);
  assert.equal(calls, 3);
});
