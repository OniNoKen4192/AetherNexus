// The frontier and expedition commands over HTTP: each once on the happy path and once refused, and the snapshot's parts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rowToEvent } from "../../dist/db/events.js";
import { showExpedition } from "../../dist/server/commands/expedition.js";
import { showFrontier } from "../../dist/server/commands/frontier.js";
import { expeditionView, frontierView } from "../../dist/server/commands/frontier-state.js";
import { systemIdFor } from "../../dist/server/commands/system.js";
import { startStreams } from "../fixtures/waterfall.mjs";

async function world() {
  const x = await startStreams([]);
  const cmd = (name, body) => x.api(`/api/commands/${name}`, { method: "POST", body });
  const maxId = () => x.w.g.db.get("events.maxId").id;
  const since = (id) => x.w.g.db.all("events.since", { id }).map(rowToEvent);
  /** A command that must write exactly one event of this kind; answers the result and the event. */
  const ok = async (name, body, kind) => {
    const start = maxId(); const r = await cmd(name, body);
    assert.equal(r.status, 200, r.text);
    const written = since(start).filter((event) => event.kind === kind);
    assert.equal(written.length, 1, `${name} writes one ${kind}`);
    return { result: r.json.result, event: written[0] };
  };
  /** A command that must be refused with this status and message, and write nothing. */
  const no = async (name, body, status, message) => {
    const start = maxId(); const r = await cmd(name, body);
    assert.deepEqual([r.status, r.json.error], [status, message]);
    assert.equal(maxId(), start, `${name} refused writes nothing`);
  };
  return { ...x, cmd, ok, no, snapshot: async () => (await x.api("/api/snapshot")).json };
}

test("sectors over HTTP: added, amended, closed, and each refused once", async () => {
  const x = await world();
  try {
    let r = await x.ok("sector.add", { id: "core", title: "Core", goal: "The core works." }, "sector.added");
    assert.deepEqual(r.result, { id: "core" });
    assert.deepEqual(r.event.payload, { id: "core", title: "Core", goal: "The core works." });
    await x.no("sector.add", { id: "core", title: "Core", goal: "Again." }, 409, "sector 'core' already exists");
    await x.no("sector.add", { id: "edge", title: "Edge" }, 400, "missing field 'goal'");

    r = await x.ok("sector.amend", { id: "core", goal: "The core holds.", via: "page" }, "sector.amended");
    assert.deepEqual(r.result, { id: "core" });
    assert.deepEqual(r.event.payload, { id: "core", goal: "The core holds." });
    await x.no("sector.amend", { id: "nope", title: "T" }, 409, "unknown sector 'nope'");

    r = await x.ok("sector.close", { id: "core" }, "sector.closed");
    assert.deepEqual(r.result, { id: "core" });
    await x.no("sector.close", { id: "core" }, 409, "sector 'core' is already closed");
  } finally { await x.close(); }
});

test("prospects over HTTP: sighted, amended (a sector cleared with null), dropped, and each refused once", async () => {
  const x = await world();
  try {
    await x.ok("sector.add", { id: "core", title: "Core", goal: "The core works." }, "sector.added");
    let r = await x.ok("prospect.sight", { id: "p1", title: "First", purpose: "Do the first thing.", sectorId: "core" }, "prospect.sighted");
    assert.deepEqual(r.result, { id: "p1", position: 1 });
    assert.deepEqual(r.event.payload, { id: "p1", title: "First", purpose: "Do the first thing.", sector_id: "core", builds_on: [] });
    r = await x.ok("prospect.sight", { id: "p2", title: "Second", purpose: "Do the second.", buildsOn: ["p1"] }, "prospect.sighted");
    assert.deepEqual(r.event.payload.builds_on, ["p1"]);
    await x.no("prospect.sight", { id: "p1", title: "First", purpose: "Again." }, 409, "prospect 'p1' already exists");
    await x.no("prospect.sight", { id: "p9", title: "Nine", purpose: "No sector.", sectorId: null }, 400, "field 'sectorId' must be a non-empty string");
    await x.no("prospect.sight", { id: "p9", title: "Nine", purpose: "No sector.", sectorId: 5 }, 400, "field 'sectorId' must be a non-empty string");

    r = await x.ok("prospect.amend", { id: "p1", sectorId: null }, "prospect.amended");
    assert.deepEqual(r.result, { id: "p1" });
    assert.deepEqual(r.event.payload, { id: "p1", sector_id: null });
    assert.equal(x.w.g.db.get("prospects.byId", { id: "p1" }).sector_id, null);
    r = await x.ok("prospect.amend", { id: "p1", sectorId: "core", title: "The first" }, "prospect.amended");
    assert.deepEqual(r.event.payload, { id: "p1", title: "The first", sector_id: "core" });
    r = await x.ok("prospect.amend", { id: "p2", buildsOn: [] }, "prospect.amended");
    assert.deepEqual(r.event.payload, { id: "p2", builds_on: [] });
    await x.no("prospect.amend", { id: "zz", title: "T" }, 409, "unknown prospect 'zz'");
    await x.no("prospect.amend", { id: "p1", sectorId: 5 }, 400, "field 'sectorId' must be a non-empty string or null");
    await x.no("prospect.amend", { id: "p1", title: null }, 400, "field 'title' must be a non-empty string");

    r = await x.ok("prospect.drop", { id: "p2" }, "prospect.dropped");
    assert.deepEqual(r.result, { id: "p2" });
    await x.no("prospect.drop", { id: "p2" }, 409, "prospect 'p2' has been dropped");
  } finally { await x.close(); }
});

test("the frontier over HTTP: ordered and shown", async () => {
  const x = await world();
  try {
    for (const id of ["p1", "p2", "p3"]) await x.ok("prospect.sight", { id, title: `Title ${id}`, purpose: `Purpose of ${id}.` }, "prospect.sighted");
    const r = await x.ok("frontier.order", { order: ["p3", "p1"] }, "frontier.ordered");
    assert.deepEqual(r.result, { order: ["p3", "p1", "p2"] });
    assert.deepEqual(r.event.payload, { order: ["p3", "p1", "p2"] });
    await x.no("frontier.order", { order: ["zz"] }, 409, "unknown prospect 'zz'");
    await x.no("frontier.order", { order: "p1" }, 400, "field 'order' must be an array of non-empty strings");
    const shown = await x.cmd("frontier.show", {});
    assert.equal(shown.status, 200);
    assert.deepEqual(shown.json.result, { text: showFrontier(x.w.g) });
    assert.match(shown.json.result.text, /The frontier\n {2}1\. p3 {2}Title p3\n {2}2\. p1 {2}Title p1\n {2}3\. p2 {2}Title p2/);
    assert.equal((await x.cmd("frontier.show", { id: "p1" })).status, 400);
  } finally { await x.close(); }
});

test("an expedition over HTTP: sets out, a prospect opens and one is put back; where the order came from is stored", async () => {
  const x = await world();
  try {
    await x.ok("prospect.sight", { id: "p1", title: "First", purpose: "Do the first thing." }, "prospect.sighted");
    await x.ok("prospect.sight", { id: "p2", title: "Second", purpose: "Do the second.", buildsOn: ["p1"] }, "prospect.sighted");
    await x.ok("prospect.sight", { id: "p3", title: "Third", purpose: "Do the third." }, "prospect.sighted");
    const none = await x.cmd("expedition.show", {});
    assert.deepEqual([none.status, none.json.result], [200, { text: "no expedition has set out" }]);
    await x.no("expedition.set_out", { prospects: ["p1"], via: "letter" }, 400, "field 'via' has an invalid value");

    let r = await x.ok("expedition.set_out", { prospects: ["p1", "p2"], via: "page" }, "expedition.set_out");
    assert.deepEqual(r.result, { id: "E-1", prospects: ["p1", "p2"] });
    assert.deepEqual(r.event.payload, { id: "E-1", prospects: ["p1", "p2"], via: "page" });
    await x.no("expedition.set_out", { prospects: ["p3"] }, 409, "expedition 'E-1' is out: one expedition at a time");

    await x.no("prospect.open", { id: "p2", via: "page" }, 409, "prospect 'p2' builds on 'p1', which has not landed");
    r = await x.ok("prospect.open", { id: "p1", via: "page" }, "prospect.opened");
    const systemId = systemIdFor("p1");
    assert.deepEqual(r.result, { id: "p1", systemId, baseSha: x.w.git("rev-parse", "HEAD"), from: "main tree" });
    assert.deepEqual(r.event.payload, { id: "p1", expedition_id: "E-1", via: "page" });
    assert.equal(x.w.g.db.get("systems.byId", { id: systemId }).prospect_id, "p1");

    const shown = await x.cmd("expedition.show", {});
    assert.deepEqual([shown.status, shown.json.result], [200, { text: showExpedition(x.w.g) }]);
    assert.match(shown.json.result.text, /^expedition E-1: 0 of 2 landed/);

    await x.no("prospect.put_back", { id: "p2" }, 400, "missing field 'note'");
    r = await x.ok("prospect.put_back", { id: "p2", note: "not this time" }, "prospect.put_back");
    assert.deepEqual(r.result, { id: "p2", expeditionId: "E-1", returned: false });
    assert.deepEqual(r.event.payload, { id: "p2", expedition_id: "E-1", note: "not this time" });
    await x.no("prospect.put_back", { id: "p2", note: "again" }, 409, "prospect 'p2' is not in expedition 'E-1'");
  } finally { await x.close(); }
});

test("an order with no `via` reads as a command", async () => {
  const x = await world();
  try {
    await x.ok("prospect.sight", { id: "p1", title: "First", purpose: "Do the first thing." }, "prospect.sighted");
    const r = await x.ok("prospect.open", { id: "p1" }, "prospect.opened");
    assert.equal(r.event.payload.via, "command");
  } finally { await x.close(); }
});

const bare = ({ actions: _actions, ...rest }) => rest;
const actionsOf = (list) => Object.fromEntries(list.map((prospect) => [prospect.id, prospect.actions]));

test("the snapshot carries the frontier, the expedition and what may be done with each prospect", async () => {
  const x = await world();
  try {
    let snap = await x.snapshot();
    assert.deepEqual(snap.frontier, { sectors: [], frontier: [], elsewhere: [] });
    assert.equal(snap.expedition, null);
    assert.deepEqual(snap.frontier_actions, []);

    await x.ok("sector.add", { id: "core", title: "Core", goal: "The core works." }, "sector.added");
    await x.ok("prospect.sight", { id: "p1", title: "First", purpose: "Do the first thing.", sectorId: "core" }, "prospect.sighted");
    await x.ok("prospect.sight", { id: "p2", title: "Second", purpose: "Do the second.", buildsOn: ["p1"] }, "prospect.sighted");
    await x.ok("prospect.sight", { id: "p3", title: "Third", purpose: "Do the third." }, "prospect.sighted");
    await x.ok("prospect.sight", { id: "p4", title: "Fourth", purpose: "Do the fourth.", buildsOn: ["p3"] }, "prospect.sighted");

    snap = await x.snapshot();
    assert.deepEqual(snap.frontier_actions, ["set_out"]);
    assert.equal(snap.expedition, null);
    // p1 and p3 may be opened by hand (nothing is out) and others build on them; p2 and p4 wait and nothing builds on them.
    assert.deepEqual(actionsOf(snap.frontier.frontier), { p1: ["open"], p2: ["drop"], p3: ["open"], p4: ["drop"] });

    await x.ok("expedition.set_out", { prospects: ["p1", "p2"], via: "page" }, "expedition.set_out");
    await x.ok("prospect.open", { id: "p1", via: "page" }, "prospect.opened");
    snap = await x.snapshot();
    const view = frontierView(x.w.g);
    assert.deepEqual({ ...snap.frontier, frontier: snap.frontier.frontier.map(bare), elsewhere: snap.frontier.elsewhere.map(bare) }, view);
    assert.deepEqual(snap.frontier.sectors, [{ id: "core", title: "Core", goal: "The core works.", status: "open", prospects: 1, landed: 0 }]);
    assert.deepEqual(actionsOf(snap.frontier.frontier), { p3: [], p4: ["drop"] });
    assert.deepEqual(actionsOf(snap.frontier.elsewhere), { p1: ["put_back"], p2: ["put_back"] });
    assert.deepEqual(snap.frontier.elsewhere.map((prospect) => prospect.state), ["opened", "in_expedition"]);
    assert.deepEqual({ ...snap.expedition, prospects: snap.expedition.prospects.map(bare) }, expeditionView(x.w.g));
    assert.deepEqual(actionsOf(snap.expedition.prospects), { p1: ["put_back"], p2: ["put_back"] });
    assert.equal(snap.expedition.line, "expedition E-1: 0 of 2 landed");
    assert.deepEqual(snap.frontier_actions, []);
    const systemId = systemIdFor("p1");
    assert.equal(snap.systems.find((system) => system.id === systemId).prospect_id, "p1");
    assert.equal(snap.systems.find((system) => system.id === x.w.systemId).prospect_id, null);

    await x.ok("prospect.put_back", { id: "p2", note: "not this time" }, "prospect.put_back");
    snap = await x.snapshot();
    assert.deepEqual(snap.expedition.prospects.map((prospect) => [prospect.id, prospect.put_back, prospect.actions.includes("put_back")]),
      [["p1", null, true], ["p2", "not this time", false]]);
  } finally { await x.close(); }
});
