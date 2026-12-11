import { test } from "node:test";
import assert from "node:assert/strict";
import { append, rowToEvent } from "../../dist/db/events.js";
import { startStreams } from "../fixtures/waterfall.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";

const streams = [mapStream("a"), mapStream("b", { deps: ["a"] })];
const reply = mapReply({ streams });
async function waitFor(x, predicate) {
  const deadline = Date.now() + 60000;
  for (;;) {
    const snapshot = (await x.api("/api/snapshot")).json;
    if (predicate(snapshot)) return snapshot;
    if (Date.now() >= deadline) throw new Error("timed out waiting for snapshot");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
async function draw(x) {
  scriptMap(x.w, x.w.systemId, reply);
  const response = await x.api("/api/commands/map.draw", { method: "POST", body: { systemId: x.w.systemId } });
  const snapshot = await waitFor(x, (value) => value.systems[0].map.status === "ready");
  return { response, snapshot };
}

test("1 map.draw launches and the snapshot carries the ready map", async () => {
  const x = await startStreams([], { map: true });
  try {
    const before = (await x.api("/api/snapshot")).json.systems[0];
    assert.equal(before.map.status, "none");
    assert.deepEqual(before.map_actions, ["draw_map"]);
    assert.equal(before.hq_line, "no map yet");
    assert.equal(before.waiting_on_fuel, null);
    const { response, snapshot } = await draw(x);
    assert.equal(response.status, 202);
    assert.equal(typeof response.json.voyageId, "string");
    const system = snapshot.systems[0];
    assert.equal(system.map.status, "ready");
    assert.deepEqual(system.map.streams.map((stream) => [stream.id, stream.stage, stream.mission, stream.territory, stream.dependsOn]), [["a", 1, "do a", ["src/a/**"], []], ["b", 2, "do b", ["src/b/**"], ["a"]]]);
    assert.deepEqual(new Set(system.map_actions), new Set(["approve_map", "redraw_map", "discard_map"]));
    assert.equal(system.hq_line, "map ready for approval");
  } finally { await x.close(); }
});

test("2 map.approve assigns one planet per stream", async () => {
  const x = await startStreams([], { map: true });
  try {
    await draw(x);
    const approved = await x.api("/api/commands/map.approve", { method: "POST", body: { systemId: x.w.systemId } });
    assert.equal(approved.status, 200);
    assert.deepEqual(approved.json.result.streams, ["a", "b"]);
    assert.deepEqual(approved.json.result.assigned, ["a", "b"]);
    const system = (await x.api("/api/snapshot")).json.systems[0];
    const assigned = system.planets.filter((planet) => planet.stage !== undefined);
    assert.equal(assigned.length, 2);
    assert.deepEqual(assigned.map((planet) => planet.stream_id).sort(), ["a", "b"]);
    assert.equal(system.map.status, "approved");
  } finally { await x.close(); }
});

test("3 an edited overlapping map is refused without changing the waiting map", async () => {
  const x = await startStreams([], { map: true });
  try {
    await draw(x);
    const text = mapReply({ streams: [mapStream("a", { territory: ["src/x/**"] }), mapStream("b", { territory: ["src/x/**"] })] });
    const refused = await x.api("/api/commands/map.approve", { method: "POST", body: { systemId: x.w.systemId, text } });
    assert.equal(refused.status, 409);
    assert.ok(refused.json.details.findings.length > 0);
    const system = (await x.api("/api/snapshot")).json.systems[0];
    assert.equal(system.planets.filter((planet) => planet.stage !== undefined).length, 0);
    assert.equal(system.map.status, "ready");
  } finally { await x.close(); }
});

test("4 map.redraw requires a note and launches another drawing", async () => {
  const x = await startStreams([], { map: true });
  try {
    await draw(x);
    const missing = await x.api("/api/commands/map.redraw", { method: "POST", body: { systemId: x.w.systemId } });
    assert.equal(missing.status, 400);
    assert.match(missing.json.error, /note/);
    scriptMap(x.w, x.w.systemId, mapReply({ overview: "again", streams }));
    const redrawn = await x.api("/api/commands/map.redraw", { method: "POST", body: { systemId: x.w.systemId, note: "try again" } });
    assert.equal(redrawn.status, 202);
    const snapshot = await waitFor(x, (value) => value.systems[0].map.status === "ready" && value.systems[0].map.overview === "again");
    assert.equal(snapshot.systems[0].map.overview, "again");
  } finally { await x.close(); }
});

test("5 map.discard restores the undrawn state", async () => {
  const x = await startStreams([], { map: true });
  try {
    await draw(x);
    const discarded = await x.api("/api/commands/map.discard", { method: "POST", body: { systemId: x.w.systemId } });
    assert.equal(discarded.status, 200);
    const system = (await x.api("/api/snapshot")).json.systems[0];
    assert.equal(system.map.status, "none");
    assert.deepEqual(system.map_actions, ["draw_map"]);
  } finally { await x.close(); }
});

test("6 map.show round trips through map.approve and refuses when there is no map", async () => {
  const x = await startStreams([], { map: true });
  try {
    const empty = await x.api("/api/commands/map.show", { method: "POST", body: { systemId: x.w.systemId } });
    assert.equal(empty.status, 409);
    await draw(x);
    const shown = await x.api("/api/commands/map.show", { method: "POST", body: { systemId: x.w.systemId } });
    assert.equal(shown.status, 200);
    assert.equal(typeof shown.json.result.text, "string");
    const approved = await x.api("/api/commands/map.approve", { method: "POST", body: { systemId: x.w.systemId, text: shown.json.result.text } });
    assert.equal(approved.status, 200);
    assert.deepEqual(approved.json.result.streams, ["a", "b"]);
  } finally { await x.close(); }
});

test("7 hand systems and planet provides pass through HTTP", async () => {
  const x = await startStreams([], { map: true });
  try {
    const created = await x.api("/api/commands/system.create", { method: "POST", body: { slug: "hand", title: "Hand", brief: "brief", byHand: true } });
    assert.equal(created.status, 200);
    const systemId = created.json.result.systemId;
    const createdSystem = (await x.api("/api/snapshot")).json.systems.find((entry) => entry.id === systemId);
    assert.equal(createdSystem.map.map_from, "hand");
    assert.deepEqual(createdSystem.map_actions, ["draw_map"]);
    const ordinary = (await x.api("/api/snapshot")).json.systems.find((entry) => entry.id === x.w.systemId);
    assert.equal(ordinary.map.map_from, "orchestrator");
    const assigned = await x.api("/api/commands/planet.assign", { method: "POST", body: { systemId, streamId: "x", mission: "x", territory: ["src/x/**"], provides: "an API", byHand: true } });
    assert.equal(assigned.status, 200);
    const system = (await x.api("/api/snapshot")).json.systems.find((entry) => entry.id === systemId);
    assert.equal(system.planets[0].provides, "an API");
  } finally { await x.close(); }
});

test("8 snapshot map fields, planning and the map role are exposed", async () => {
  const x = await startStreams([], { map: true });
  try {
    const snapshot = (await x.api("/api/snapshot")).json;
    assert.equal(snapshot.planning.max_streams, 6);
    assert.equal(snapshot.systems[0].map.status, "none");
    assert.deepEqual(snapshot.systems[0].map_actions, ["draw_map"]);
    assert.equal(snapshot.systems[0].hq_line, "no map yet");
    assert.equal(snapshot.systems[0].waiting_on_fuel, null);
    const roles = await x.api("/api/commands/config.roles", { method: "POST", body: { role: "map", order: ["fake"] } });
    assert.equal(roles.status, 200);
    assert.deepEqual((await x.api("/api/snapshot")).json.roles.map, ["fake"]);
  } finally { await x.close(); }
});

test("9 a second drawing while approval waits is a plain 409", async () => {
  const x = await startStreams([], { map: true });
  try {
    await draw(x);
    const refused = await x.api("/api/commands/map.draw", { method: "POST", body: { systemId: x.w.systemId } });
    assert.equal(refused.status, 409);
    assert.match(refused.json.error, /a map is waiting/);
    assert.equal(refused.json.details, undefined);
  } finally { await x.close(); }
});

test("23 snapshot reports dry map fuel", async () => {
  const x = await startStreams([], { map: true });
  try {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    append(x.w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until, voyage_id: "prior" } });
    const system = (await x.api("/api/snapshot")).json.systems[0];
    assert.equal(system.waiting_on_fuel.provider, "fake");
    assert.equal(system.waiting_on_fuel.reason, "dry");
    assert.equal(system.hq_line, "waiting on fake fuel");
  } finally { await x.close(); }
});

test("24 map.split validates keep, refuses unknown streams, launches, and carries via", async () => {
  const x = await startStreams([], { map: true });
  try {
    await x.api("/api/commands/prospect.sight", { method: "POST", body: { id: "one", title: "One", purpose: "p" } });
    await x.api("/api/commands/expedition.set_out", { method: "POST", body: { prospects: ["one"] } });
    const opened = await x.api("/api/commands/prospect.open", { method: "POST", body: { id: "one" } });
    const systemId = opened.json.result.systemId;
    const whole = mapReply({ brief: "Build all four.", streams: [
      mapStream("a"), mapStream("b", { deps: ["a"] }), mapStream("c"), mapStream("d", { deps: ["c"] }),
    ] });
    scriptMap(x.w, systemId, whole);
    const drawn = await x.api("/api/commands/map.draw", { method: "POST", body: { systemId } });
    assert.equal(drawn.status, 202);
    await waitFor(x, (value) => value.systems.find((system) => system.id === systemId)?.map.status === "ready");

    const missing = await x.api("/api/commands/map.split", { method: "POST", body: { systemId } });
    assert.equal(missing.status, 400);
    assert.match(missing.json.error, /keep/);
    const unknown = await x.api("/api/commands/map.split", { method: "POST", body: { systemId, keep: ["a", "zz"] } });
    assert.equal(unknown.status, 409);
    assert.match(unknown.json.error, /'zz' is not a stream of this map/);

    scriptMap(x.w, systemId, mapReply({ brief: "Build a and b.", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })],
      prospect: { id: "one-rest", title: "The rest", purpose: "what is left" } }));
    const split = await x.api("/api/commands/map.split", { method: "POST", body: { systemId, keep: ["a", "b"], via: "page" } });
    assert.equal(split.status, 202);
    assert.equal(typeof split.json.voyageId, "string");
    const snapshot = await waitFor(x, (value) => value.systems.find((system) => system.id === systemId)?.map.split?.prospect?.id === "one-rest");
    assert.deepEqual(snapshot.systems.find((system) => system.id === systemId).map.split.kept, ["a", "b"]);
    const resolved = x.w.g.db.all("events.since", { id: 0 }).map(rowToEvent)
      .find((event) => event.kind === "decision.resolved" && event.payload.outcome === "redrawn" && event.system_id === systemId);
    assert.equal(resolved.payload.via, "page");
  } finally { await x.close(); }
});
