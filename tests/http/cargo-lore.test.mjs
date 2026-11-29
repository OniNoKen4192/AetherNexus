import assert from "node:assert/strict";
import test from "node:test";
import { startServer } from "../../dist/server/http/server.js";
import { openGalaxy } from "../../dist/server/galaxy.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { worldWithMoon } from "../fixtures/world.mjs";
import { rawRequest, readFeed } from "./helpers.mjs";

test("Bridge publishes resolved lore in place and completes deliveries while lore is pending or failing", { timeout: 10000 }, async (t) => {
  const w = await worldWithMoon("happy", (config) => {
    config.roles = { implement: ["fake"], review: ["fake"] };
    config.automation.level = "roundabout";
    config.cargo_lore = { provider: "fake", model: "test-fast" };
  });
  const requested = Promise.withResolvers();
  const modelReply = Promise.withResolvers();
  const revised = Promise.withResolvers();
  let calls = 0;
  w.g.adapters.fake.completeText = async (prompt, { model }) => {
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
  server = await startServer(w.g, { port: 0, pollMs: 15, schedulerTickMs: 50 });
  feed = readFeed(server, { since: 0 });
  assert.equal(await feed.status, 200);
  const read = async (path) => {
    const response = await rawRequest(server.port, { path, headers: { cookie: `nexus_token=${server.token}` } });
    assert.equal(response.status, 200);
    return response.json;
  };

  assert.equal(await requested.promise, "test-fast");
  await feed.waitFor((rows) => rows.some((row) => row.kind === "voyage.docked" && row.task_id === "T1"));
  const pending = await read("/api/moons/T1");
  assert.equal(pending.moon.status, "merged");
  const delivery = pending.voyages.find((row) => row.role === "implement");
  assert.match(delivery.stream_cargo.label, /cargo lot$/);
  assert.equal(pending.voyages.find((row) => row.role === "review").stream_cargo, null);

  const product = { stream_id: "P1", label: "Calibrated lens blanks", description: "Precision optics for deep-space survey instruments.", manufacturer: "Atlas Optical", designation: "AO-14" };
  modelReply.resolve(JSON.stringify({ cargo: [product] }));
  await feed.waitFor((rows) => rows.filter((row) => row.kind === "cargo.lore_recorded").length === 1);
  const settled = await read("/api/moons/T1");
  assert.deepEqual(settled.voyages.find((row) => row.id === delivery.id), { ...delivery, stream_cargo: product });

  // A separate handle, as used by CLI assignment. Its downstream lore fails without changing its dependency.
  const cli = openGalaxy(w.dir);
  let next;
  try {
    next = assignPlanet(cli, { systemId: w.systemId, streamId: "P2", mission: "m", territory: ["docs/**"], dependsOn: ["P1"] });
  } finally { cli.close(); }
  assert.deepEqual((await revised.promise).retained, [product]);
  await feed.waitFor((rows) => rows.filter((row) => row.kind === "cargo.lore_recorded").length === 2);
  const snapshot = await read("/api/snapshot");
  const planets = snapshot.systems[0].planets;
  const downstream = planets.find((planet) => planet.id === next.planetId);
  assert.deepEqual(JSON.parse(downstream.depends_on), ["P1"]);
  assert.deepEqual(downstream.stream_cargo.incoming, [product]);
  assert.match(downstream.stream_cargo.outgoing.label, /cargo lot$/);
  assert.deepEqual(planets.find((planet) => planet.id === w.planetId).stream_cargo.outgoing, product);
  assert.equal(calls, 3);
});
