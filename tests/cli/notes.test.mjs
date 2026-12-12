// The orchestrator's notes in the terminal: `note add`, `notes`, and the newest note on `system show`.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { makeRepo, read, repoRoot, writeSpec } from "../helpers.mjs";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
const ENV = { ...process.env, NEXUS_FAKE_SCRIPTS: path.join(repoRoot, "tests", "fixtures", "scripts") };
const nexus = (dir, ...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8", env: ENV });
  return { code: r.status, out: r.stdout.replaceAll("\r\n", "\n"), err: r.stderr.replaceAll("\r\n", "\n") };
};
const good = (dir, ...args) => { const r = nexus(dir, ...args); assert.equal(r.code, 0, r.err); return r.out; };
const refused = (dir, message, ...args) => { const r = nexus(dir, ...args); assert.deepEqual([r.code, r.err, r.out], [2, `${message}\n`, ""]); };
const notes = (dir, ...args) => JSON.parse(good(dir, "notes", ...args, "--json"));

function setup() {
  const w = makeRepo();
  assert.equal(nexus(w.dir, "init").code, 0); w.git("add", "-A"); w.git("commit", "-qm", "init");
  const system = JSON.parse(good(w.dir, "system", "create", "demo", "--title", "Demo", "--brief-text", "b", "--seed", "1", "--by-hand", "--json"));
  const planet = JSON.parse(good(w.dir, "planet", "assign", system.systemId, "--stream", "A", "--territory", "src/**", "--json"));
  const spec = writeSpec(w.dir, "T1", `${read("tests/fixtures/specs/good-basic.md")}\n<!-- FAKE-SCRIPT: happy -->\n`); w.git("add", "-A"); w.git("commit", "-qm", "spec");
  good(w.dir, "moon", "assign", planet.planetId, spec);
  const shown = JSON.parse(good(w.dir, "system", "show", system.systemId, "--json"));
  return { ...w, systemId: system.systemId, planetId: planet.planetId, planetName: shown.planets.find((p) => p.id === planet.planetId).name };
}

test("note add resolves a system id, a planet id and a task id, and --galaxy", () => {
  const w = setup();
  try {
    assert.equal(good(w.dir, "note", "add", w.systemId, "--text", "one"), `noted on system '${w.systemId}'\n`);
    assert.equal(good(w.dir, "note", "add", w.planetId, "--text", "two"), `noted on planet '${w.planetName}'\n`);
    assert.equal(good(w.dir, "note", "add", "T1", "--text", "three"), "noted on moon T1\n");
    assert.equal(good(w.dir, "note", "add", "--galaxy", "--text", "four"), "noted on the galaxy\n");
    assert.deepEqual(notes(w.dir).map((note) => [note.target_kind, note.text]), [["galaxy", "four"], ["moon", "three"], ["planet", "two"], ["system", "one"]]);
    assert.deepEqual(notes(w.dir, w.planetId).map((note) => note.text), ["three", "two"]);
    refused(w.dir, "nothing called 'nope' to note", "note", "add", "nope", "--text", "x");
  } finally { w.cleanup(); }
});

test("note add takes --file, strips a BOM, and refuses an empty file", () => {
  const w = setup();
  try {
    const file = path.join(w.dir, "..", `note-${path.basename(w.dir)}.txt`);
    fs.writeFileSync(file, "﻿What was asked.\r\nWhat was sent.\r\n\r\n");
    good(w.dir, "note", "add", w.systemId, "--file", file);
    assert.equal(notes(w.dir)[0].text, "What was asked.\nWhat was sent.");
    fs.writeFileSync(file, " \r\n");
    refused(w.dir, `the note file '${file}' is empty`, "note", "add", w.systemId, "--file", file);
    fs.rmSync(file);
    const missing = nexus(w.dir, "note", "add", w.systemId, "--file", file);
    assert.equal(missing.code, 2); assert.match(missing.err, /^cannot read the note file /);
    assert.equal(notes(w.dir).length, 1);
  } finally { w.cleanup(); }
});

test("note add needs exactly one of --text or --file, and an id or --galaxy but not both", () => {
  const w = setup();
  try {
    refused(w.dir, "missing --text or --file", "note", "add", w.systemId);
    refused(w.dir, "give at most one of --text or --file", "note", "add", w.systemId, "--text", "x", "--file", "y");
    refused(w.dir, "missing <id> or --galaxy", "note", "add", "--text", "x");
    refused(w.dir, `give either an id or --galaxy, not both (got '${w.systemId}' and --galaxy)`, "note", "add", w.systemId, "--galaxy", "--text", "x");
    assert.equal(notes(w.dir).length, 0);
  } finally { w.cleanup(); }
});

test("notes prints each note's time, place, source and text", () => {
  const w = setup();
  try {
    assert.equal(good(w.dir, "notes"), "no notes\n");
    good(w.dir, "note", "add", w.planetId, "--text", "first line\nsecond line", "--via", "conversation");
    good(w.dir, "note", "add", "--galaxy", "--text", "later");
    const [later, first] = notes(w.dir);
    assert.equal(first.via, "conversation");
    assert.equal(good(w.dir, "notes"), `[${later.ts}] the galaxy (via command)\n  later\n\n[${first.ts}] planet '${w.planetName}' (via conversation)\n  first line\n  second line\n`);
    assert.equal(good(w.dir, "notes", w.systemId), `[${first.ts}] planet '${w.planetName}' (via conversation)\n  first line\n  second line\n`);
    refused(w.dir, "nothing called 'nope'", "notes", "nope");
  } finally { w.cleanup(); }
});

test("system show prints the newest note's first line", () => {
  const w = setup();
  try {
    assert.doesNotMatch(good(w.dir, "system", "show", w.systemId), /newest note/);
    good(w.dir, "note", "add", w.systemId, "--text", "old");
    good(w.dir, "note", "add", "T1", "--text", "the store contract is missing\nmore detail");
    good(w.dir, "note", "add", "--galaxy", "--text", "not this system's");
    const lines = good(w.dir, "system", "show", w.systemId).split("\n");
    const at = lines.findIndex((line) => line.startsWith("Fleet HQ: "));
    assert.equal(lines[at + 1], `newest note: the store contract is missing (nexus notes ${w.systemId})`);
  } finally { w.cleanup(); }
});

test("notes --galaxy lists only the galaxy's own notes, and takes no id with it", () => {
  const w = setup();
  try {
    good(w.dir, "note", "add", w.systemId, "--text", "one system");
    good(w.dir, "note", "add", "--galaxy", "--text", "everything");
    assert.deepEqual(notes(w.dir, "--galaxy").map((note) => note.text), ["everything"]);
    refused(w.dir, `give either an id or --galaxy, not both (got '${w.systemId}' and --galaxy)`, "notes", w.systemId, "--galaxy");
  } finally { w.cleanup(); }
});

test("system show cuts a long first line of the newest note to one terminal line", () => {
  const w = setup();
  try {
    good(w.dir, "note", "add", w.systemId, "--text", "x".repeat(150));
    const line = good(w.dir, "system", "show", w.systemId).split("\n").find((l) => l.startsWith("newest note: "));
    assert.equal(line, `newest note: ${"x".repeat(99)}… (nexus notes ${w.systemId})`);
    good(w.dir, "note", "add", w.systemId, "--text", "y".repeat(100));
    assert.match(good(w.dir, "system", "show", w.systemId), new RegExp(`^newest note: ${"y".repeat(100)} \\(nexus`, "m"));
  } finally { w.cleanup(); }
});
