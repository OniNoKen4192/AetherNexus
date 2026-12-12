// The orchestrator's notes: one log-only event per note, read back from the log by place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addMoon, worldWithStreams } from "../fixtures/waterfall.mjs";
import { addNote, listNotes, NOTE_MAX } from "../../dist/server/commands/notes.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { cancelDelivery } from "../../dist/server/commands/park.js";
import { append, rowToEvent } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";

const world = () => worldWithStreams([{ id: "a", moons: [{ id: "a.01" }] }, { id: "b", moons: [] }]);
const texts = (notes) => notes.map((note) => note.text);
const noted = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent).filter((event) => event.kind === "hq.noted");
const refuses = (fn, message) => assert.throws(fn, (error) => error instanceof Refusal && message.test(error.message));

test("a note on a planet is listed for the planet and for its system, newest first", async () => {
  const w = await world();
  try {
    addNote(w.g, { target: "planet", id: w.planetOf("a"), text: "first" });
    addNote(w.g, { target: "system", id: w.systemId, text: "second" });
    addNote(w.g, { target: "planet", id: w.planetOf("b"), text: "third" });
    assert.deepEqual(texts(listNotes(w.g, { target: "system", id: w.systemId })), ["third", "second", "first"]);
    assert.deepEqual(texts(listNotes(w.g, { target: "planet", id: w.planetOf("a") })), ["first"]);
  } finally { w.cleanup(); }
});

test("a note on a moon carries its planet and system and is listed for all three", async () => {
  const w = await world();
  try {
    const note = addNote(w.g, { target: "moon", id: "a.01", text: "about the task" });
    assert.deepEqual([note.target_kind, note.target_id, note.text, note.via], ["moon", "a.01", "about the task", "command"]);
    const event = noted(w).at(-1);
    assert.deepEqual([event.system_id, event.planet_id, event.task_id], [w.systemId, w.planetOf("a"), "a.01"]);
    assert.ok(event.moon_id);
    for (const place of [{ target: "moon", id: "a.01" }, { target: "planet", id: w.planetOf("a") }, { target: "system", id: w.systemId }]) assert.deepEqual(texts(listNotes(w.g, place)), ["about the task"]);
    assert.deepEqual(listNotes(w.g, { target: "planet", id: w.planetOf("b") }), []);
  } finally { w.cleanup(); }
});

test("listNotes with no target includes a galaxy note, and a galaxy note belongs to no system", async () => {
  const w = await world();
  try {
    const note = addNote(w.g, { target: "galaxy", text: "about everything" });
    assert.deepEqual([note.target_kind, note.target_id], ["galaxy", ""]);
    addNote(w.g, { target: "system", id: w.systemId, text: "about one" });
    assert.deepEqual(texts(listNotes(w.g, {})), ["about one", "about everything"]);
    assert.deepEqual(texts(listNotes(w.g, { target: "galaxy" })), ["about everything"]);
    assert.deepEqual(texts(listNotes(w.g, { target: "system", id: w.systemId })), ["about one"]);
  } finally { w.cleanup(); }
});

test("the text is trimmed and its line ends normalised", async () => {
  const w = await world();
  try {
    assert.equal(addNote(w.g, { target: "galaxy", text: "  a\r\nb \n" }).text, "a\nb");
  } finally { w.cleanup(); }
});

test("an empty note and a note over 4000 characters are refused", async () => {
  const w = await world();
  try {
    assert.equal(NOTE_MAX, 4000);
    refuses(() => addNote(w.g, { target: "galaxy", text: " \n " }), /^a note needs some text$/);
    refuses(() => addNote(w.g, { target: "galaxy", text: "x".repeat(4001) }), /^a note is at most 4000 characters \(got 4001\)$/);
    assert.equal(addNote(w.g, { target: "galaxy", text: "x".repeat(4000) }).text.length, 4000);
    assert.equal(noted(w).length, 1);
  } finally { w.cleanup(); }
});

test("a place that does not exist is refused", async () => {
  const w = await world();
  try {
    for (const target of ["system", "planet", "moon"]) refuses(() => addNote(w.g, { target, id: "nope", text: "x" }), /^nothing called 'nope' to note$/);
    refuses(() => addNote(w.g, { target: "system", text: "x" }), /^a note on a system needs its id$/);
    refuses(() => listNotes(w.g, { target: "planet", id: "nope" }), /^nothing called 'nope'$/);
    assert.equal(noted(w).length, 0);
  } finally { w.cleanup(); }
});

test("a note is added under a ground stop and on a landed system", async () => {
  const w = await world();
  try {
    stopTraffic(w.g, { target: "galaxy" });
    addNote(w.g, { target: "planet", id: w.planetOf("a"), text: "under a stop" });
    append(w.g.db, { kind: "system.landed", system_id: w.systemId, payload: { via: "merge", head_before: "x", head_after: "x" } });
    addNote(w.g, { target: "system", id: w.systemId, text: "after landing" });
    assert.deepEqual(texts(listNotes(w.g, {})), ["after landing", "under a stop"]);
  } finally { w.cleanup(); }
});

test("via is stored when given", async () => {
  const w = await world();
  try {
    assert.equal(addNote(w.g, { target: "galaxy", text: "x", via: "conversation" }).via, "conversation");
    assert.equal(listNotes(w.g, {})[0].via, "conversation");
    assert.equal(noted(w)[0].payload.via, "conversation");
  } finally { w.cleanup(); }
});

test("the log replays with notes in it", async () => {
  const w = await world();
  try {
    addNote(w.g, { target: "moon", id: "a.01", text: "kept" });
    const before = dumpProjections(w.g.db); const listed = listNotes(w.g, {});
    rebuild(w.g.db);
    assert.equal(dumpProjections(w.g.db), before);
    assert.deepEqual(listNotes(w.g, {}), listed);
  } finally { w.cleanup(); }
});

test("a cancelled task is no place for a note, and its notes are not the next task's on that moon", async () => {
  const w = await world();
  try {
    addNote(w.g, { target: "moon", id: "a.01", text: "about a.01" });
    const { moonId } = cancelDelivery(w.g, { taskId: "a.01" });
    refuses(() => addNote(w.g, { target: "moon", id: "a.01", text: "too late" }), /^nothing called 'a\.01' to note$/);
    assert.equal(noted(w).length, 1);
    assert.equal(addMoon(w, "a", { id: "a.02" }).moonId, moonId, "the fixture's next task lands on the moon the cancel freed");
    assert.deepEqual(listNotes(w.g, { target: "moon", id: "a.02" }), []);
    assert.deepEqual(texts(listNotes(w.g, { target: "planet", id: w.planetOf("a") })), ["about a.01"]);
  } finally { w.cleanup(); }
});

test("a byte-order mark at the start of a note is dropped", async () => {
  const w = await world();
  try {
    assert.equal(addNote(w.g, { target: "galaxy", text: "﻿kept" }).text, "kept");
  } finally { w.cleanup(); }
});
