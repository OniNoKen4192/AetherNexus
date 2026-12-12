// The orchestrator's notes over HTTP: note.add writes one, note.list reads them by place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startWorld } from "./helpers.mjs";

const post = (x, name, body) => x.api(`/api/commands/${name}`, { method: "POST", body });

test("note.add answers 200 with the note and stores via; note.list reads it back by place", async () => {
  const x = await startWorld();
  try {
    const added = await post(x, "note.add", { target: "planet", id: x.w.planetId, text: "  from the page \r\n", via: "page" });
    assert.equal(added.status, 200);
    assert.deepEqual([added.json.result.target_kind, added.json.result.target_id, added.json.result.text, added.json.result.via], ["planet", x.w.planetId, "from the page", "page"]);
    await post(x, "note.add", { target: "galaxy", text: "everything" });
    assert.deepEqual((await post(x, "note.list", {})).json.result.notes.map((note) => note.text), ["everything", "from the page"]);
    assert.deepEqual((await post(x, "note.list", { target: "system", id: x.w.systemId })).json.result.notes.map((note) => note.text), ["from the page"]);
  } finally { await x.close(); }
});

test("note.add is 400 without an id for a place or without text, and 409 for a place that does not exist", async () => {
  const x = await startWorld();
  try {
    const noId = await post(x, "note.add", { target: "system", text: "x" });
    assert.deepEqual([noId.status, noId.json.error], [400, "missing field 'id'"]);
    assert.equal((await post(x, "note.add", { target: "galaxy" })).status, 400);
    const missing = await post(x, "note.add", { target: "moon", id: "nope", text: "x" });
    assert.deepEqual([missing.status, missing.json.error], [409, "nothing called 'nope' to note"]);
    assert.deepEqual((await post(x, "note.list", {})).json.result.notes, []);
  } finally { await x.close(); }
});
