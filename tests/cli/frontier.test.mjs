// The frontier and expedition commands in the terminal: what is printed, what --json prints, and that a refusal exits 2.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { repoRoot } from "../helpers.mjs";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { rowToEvent } from "../../dist/db/events.js";
import { showExpedition } from "../../dist/server/commands/expedition.js";
import { showFrontier } from "../../dist/server/commands/frontier.js";
import { expeditionView, frontierView } from "../../dist/server/commands/frontier-state.js";

const CLI = path.join(repoRoot, "dist", "cli", "main.js");
const normalize = (text) => text.replaceAll("\r\n", "\n");
const nexus = (w, ...args) => {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: w.dir, encoding: "utf8", env: { ...process.env, NEXUS_FAKE_SCRIPTS: w.scriptsDir } });
  return { code: result.status, out: normalize(result.stdout), err: normalize(result.stderr) };
};
const good = (w, ...args) => { const r = nexus(w, ...args); assert.equal(r.code, 0, r.err); return r.out; };
const refused = (w, message, ...args) => { const r = nexus(w, ...args); assert.deepEqual([r.code, r.err, r.out], [2, `${message}\n`, ""]); };
const last = (w, kind) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent).filter((event) => event.kind === kind).at(-1);
const count = (w) => w.g.db.get("events.maxId").id;

test("sectors and prospects in the terminal: sighted from a purpose file, amended with `none`, ordered, dropped", async () => {
  const w = await worldWithStreams([]);
  const files = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-frontier-cli-"));
  try {
    assert.equal(good(w, "frontier"), "Sectors\n  (none)\nThe frontier\n  (none)\nElsewhere\n  (none)\n");
    assert.equal(good(w, "expedition"), "no expedition has set out\n");
    assert.equal(good(w, "expedition", "--json"), "null\n");

    assert.equal(good(w, "sector", "add", "core", "--title", "Core", "--goal", "The core works."), "added sector core\n");
    refused(w, "sector 'core' already exists", "sector", "add", "core", "--title", "Core", "--goal", "Again.");
    refused(w, "missing --goal", "sector", "add", "edge", "--title", "Edge");
    assert.equal(good(w, "sector", "amend", "core", "--goal", "The core holds."), "amended sector core\n");
    assert.deepEqual(last(w, "sector.amended").payload, { id: "core", goal: "The core holds." });

    const purpose = path.join(files, "purpose.md");
    fs.writeFileSync(purpose, "﻿Do the \"first\" thing,\r\nand say `why`.\r\n\r\n");
    assert.equal(good(w, "prospect", "sight", "p1", "--title", "First", "--purpose-file", purpose, "--sector", "core"), "sighted prospect p1: 1 on the frontier\n");
    assert.deepEqual(last(w, "prospect.sighted").payload, { id: "p1", title: "First", purpose: "Do the \"first\" thing,\nand say `why`.", sector_id: "core", builds_on: [] });
    const before = count(w);
    refused(w, "give at most one of --purpose or --purpose-file", "prospect", "sight", "p2", "--title", "Second", "--purpose", "x", "--purpose-file", purpose);
    const empty = path.join(files, "empty.md"); fs.writeFileSync(empty, "  \r\n");
    refused(w, `the purpose file '${empty}' is empty`, "prospect", "sight", "p2", "--title", "Second", "--purpose-file", empty);
    const missing = path.join(files, "missing.md");
    { const r = nexus(w, "prospect", "sight", "p2", "--title", "Second", "--purpose-file", missing); assert.equal(r.code, 2); assert.match(r.err, /^cannot read the purpose file '.*missing\.md': /); }
    refused(w, "missing --purpose or --purpose-file", "prospect", "sight", "p2", "--title", "Second");
    assert.equal(count(w), before, "a refusal writes nothing");

    assert.equal(good(w, "prospect", "sight", "p2", "--title", "Second", "--purpose", "Do the second.", "--builds-on", "p1", "--sector", "core"), "sighted prospect p2: 2 on the frontier\n");
    assert.deepEqual(last(w, "prospect.sighted").payload.builds_on, ["p1"]);
    assert.equal(good(w, "prospect", "sight", "p3", "--title", "Third", "--purpose", "Do the third."), "sighted prospect p3: 3 on the frontier\n");

    assert.equal(good(w, "prospect", "amend", "p2", "--sector", "none", "--builds-on", "none"), "amended prospect p2\n");
    assert.deepEqual(last(w, "prospect.amended").payload, { id: "p2", sector_id: null, builds_on: [] });
    assert.equal(good(w, "prospect", "amend", "p2", "--builds-on", "p1", "--builds-on", "p3", "--title", "The second"), "amended prospect p2\n");
    assert.deepEqual(last(w, "prospect.amended").payload, { id: "p2", title: "The second", builds_on: ["p1", "p3"] });
    assert.equal(good(w, "prospect", "amend", "p2", "--purpose-file", purpose, "--builds-on", "p1"), "amended prospect p2\n");
    assert.deepEqual(last(w, "prospect.amended").payload, { id: "p2", purpose: "Do the \"first\" thing,\nand say `why`.", builds_on: ["p1"] });
    refused(w, "prospect 'p2' has nothing to change", "prospect", "amend", "p2");
    refused(w, "unknown prospect 'zz'", "prospect", "amend", "zz", "--title", "T");

    assert.equal(good(w, "frontier", "order", "p3", "p1"), "the frontier is ordered: p3, p1, p2\n");
    refused(w, "unknown prospect 'zz'", "frontier", "order", "zz");
    refused(w, "missing <prospect-id>...", "frontier", "order");
    const shown = good(w, "frontier");
    assert.equal(shown, `${showFrontier(w.g)}\n`);
    assert.equal(shown, "Sectors\n  core  Core (1 prospect, 0 landed)\nThe frontier\n  1. p3  Third\n  2. p1  First [core]\n  3. p2  The second  waits for: p1\nElsewhere\n  (none)\n");
    const json = good(w, "frontier", "--json");
    assert.deepEqual(JSON.parse(json), frontierView(w.g));
    assert.deepEqual(Object.keys(JSON.parse(json)), ["sectors", "frontier", "elsewhere"]);

    assert.equal(good(w, "prospect", "drop", "p3"), "dropped prospect p3\n");
    refused(w, "prospect 'p3' has been dropped", "prospect", "drop", "p3");
    assert.equal(good(w, "sector", "close", "core"), "closed sector core\n");
    refused(w, "sector 'core' is already closed", "sector", "close", "core");
    { const r = nexus(w, "prospect", "wander", "p1"); assert.equal(r.code, 1); assert.match(r.err, /^usage: nexus/); }
  } finally { w.cleanup(); fs.rmSync(files, { recursive: true, force: true }); }
});

test("an expedition in the terminal: sets out, a prospect opens, status leads with its line, one is put back", async () => {
  const w = await worldWithStreams([]);
  try {
    good(w, "prospect", "sight", "p1", "--title", "First", "--purpose", "Do the first thing.");
    good(w, "prospect", "sight", "p2", "--title", "Second", "--purpose", "Do the second.", "--builds-on", "p1");
    const quiet = good(w, "status");
    assert.doesNotMatch(quiet, /expedition/);
    assert.equal(JSON.parse(good(w, "status", "--json")).expedition, null);

    refused(w, "missing <prospect-id>...", "expedition", "set-out");
    assert.equal(good(w, "expedition", "set-out", "p1", "p2"), "expedition E-1 has set out: p1, p2\n");
    assert.deepEqual(last(w, "expedition.set_out").payload, { id: "E-1", prospects: ["p1", "p2"], via: "command" });
    refused(w, "prospect 'p1' is not on the frontier: it is in the expedition", "expedition", "set-out", "p1");

    refused(w, "prospect 'p2' builds on 'p1', which has not landed", "prospect", "open", "p2");
    const opened = good(w, "prospect", "open", "p1");
    assert.match(opened, /^opened prospect p1 as system S-\d{8}-p1, cut from the main tree at [0-9a-f]{8}\n$/);
    assert.deepEqual(last(w, "prospect.opened").payload, { id: "p1", expedition_id: "E-1", via: "command" });
    const systemId = last(w, "prospect.opened").system_id;
    assert.ok(opened.includes(`${systemId}, cut from the main tree at ${w.git("rev-parse", "HEAD").slice(0, 8)}`));
    assert.deepEqual(Object.keys(JSON.parse(good(w, "expedition", "--json"))), ["id", "status", "set_out_ts", "returned_ts", "prospects", "landed", "waiting_on_owner", "line"]);
    assert.deepEqual(JSON.parse(good(w, "expedition", "--json")), expeditionView(w.g));

    const line = expeditionView(w.g).line;
    assert.match(line, /^expedition E-1: 0 of 2 landed/);
    const status = good(w, "status");
    assert.equal(status.split("\n")[0], line);
    assert.equal(status.split("\n")[1], quiet.split("\n")[0], "then the status as it was");
    assert.equal(JSON.parse(good(w, "status", "--json")).expedition.line, line);

    const shown = good(w, "expedition");
    assert.equal(shown, `${showExpedition(w.g)}\n`);
    assert.match(shown, /^expedition E-1: 0 of 2 landed.*\n {2}1\. p1 {2}First: open\n {2}2\. p2 {2}Second: waiting to be opened\n/);

    refused(w, "missing --note", "prospect", "put-back", "p2");
    assert.equal(good(w, "prospect", "put-back", "p2", "--note", "not this time"), "put prospect p2 back\n");
    assert.deepEqual(last(w, "prospect.put_back").payload, { id: "p2", expedition_id: "E-1", note: "not this time" });
    refused(w, "prospect 'p2' is not in expedition 'E-1'", "prospect", "put-back", "p2", "--note", "again");
    const back = JSON.parse(good(w, "prospect", "put-back", "p1", "--note", "nor this", "--json"));
    assert.deepEqual(back, { id: "p1", expeditionId: "E-1", returned: true });
    assert.match(good(w, "expedition"), /^expedition E-1 returned \d{4}-\d{2}-\d{2}: 0 landed, 2 put back\n/);
    const afterReturn = good(w, "status");
    assert.doesNotMatch(afterReturn, /^expedition E-1 (returned|:)/m, "a returned expedition's own line is not in the way of the status");
    assert.equal(afterReturn.split("\n")[0], "expedition E-1 has returned: plot a course when you like", "what the status leads with is the course's line");
  } finally { w.cleanup(); }
});

test("putting the last prospect back says the expedition has returned", async () => {
  const w = await worldWithStreams([]);
  try {
    good(w, "prospect", "sight", "p1", "--title", "First", "--purpose", "Do the first thing.");
    good(w, "expedition", "set-out", "p1");
    assert.equal(good(w, "prospect", "put-back", "p1", "--note", "later"), "put prospect p1 back; expedition E-1 has returned\n");
  } finally { w.cleanup(); }
});
