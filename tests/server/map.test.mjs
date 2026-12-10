// map.draw / map.redraw / map.approve / map.discard: the orchestrator at Fleet HQ draws the map of a system. What passes
// the map check waits for the owner and assigns nothing; the approval is recorded first and then one planet per stream
// is assigned. Drawing again is the reply to every map decision but approve_map.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { openGalaxy } from "../../dist/server/galaxy.js";
import { Refusal } from "../../dist/server/errors.js";
import { createFakeAdapter } from "../../dist/providers/fake/index.js";
import { approveMap, discardMap, drawMap, mapRefusal, redrawMap, showMap } from "../../dist/server/commands/map.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { mapView } from "../../dist/server/commands/map-state.js";
import { mapActions } from "../../dist/server/commands/system.js";
import { answerQuestion } from "../../dist/server/commands/answer.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";
import { parseMap } from "../../dist/validate/map-check.js";

const world = (patch) => worldWithStreams([], { map: true, ...(patch ? { patch } : {}) });
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const kinds = (w, id = 0) => since(w, id).map((e) => e.kind).filter((k) => k !== "voyage.event" && k !== "fuel.reading");
const pending = (w) => w.g.db.all("decisions.pending");
const drawings = (w) => w.g.db.all("voyages.mapBySystem", { system_id: w.systemId });
const planets = (w) => w.g.db.all("planets.bySystem", { system_id: w.systemId }).filter((p) => p.body_status === "assigned");
const view = (w) => mapView(w.g, w.systemId);
const untracked = (w) => w.git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean);
const refused = (re) => (e) => e instanceof Refusal && re.test(e.message);
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
/** The usual map: a, and b building on a. */
const AB = [mapStream("a", { provides: "src/a/index.js exports parse(text)" }), mapStream("b", { deps: ["a"] })];
const good = (w, streams = AB, more = {}) => scriptMap(w, w.systemId, mapReply({ streams, ...more }));
const overlapping = (w) => scriptMap(w, w.systemId, mapReply({ streams: [mapStream("a", { territory: ["src/x/**"] }), mapStream("b", { territory: ["src/x/**"] })] }));
function slow(w, ms) {
  const file = path.join(w.scriptsDir, `map-${w.systemId}.json`); const s = JSON.parse(fs.readFileSync(file, "utf8")); s.steps[0].delay_ms = ms; fs.writeFileSync(file, JSON.stringify(s));
}
/** Wrap the world's fake adapter: `seen` collects the prompt of every drawing. */
function watch(w) {
  const real = w.g.adapters.fake; const seen = [];
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { if (job.role === "map") seen.push(job.prompt); return real.dispatch(job, ctx); } };
  return seen;
}
const reading = (w, provider, used) => append(w.g.db, { kind: "fuel.reading", provider, payload: { window: "five_hour", used, source: "reported" } });
const windowPools = (c) => { c.providers.fake.pool = { kind: "window", reserve_floor: 0.2 }; c.providers.spare = { adapter: "fake", pool: { kind: "window", reserve_floor: 0.2 } }; };
/** A drawing left open by a process with this pid. */
function stranded(w, ownerPid) {
  const voyageId = `hq/${w.systemId}/map/${drawings(w).length + 1}`;
  append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, voyage_id: voyageId, provider: "fake", payload: { role: "map", round: 1, provider: "fake", worktree: "wt", owner_pid: ownerPid } });
  return voyageId;
}

// ---- a drawing that passes ----

test("a drawing that passes waits for approval and assigns nothing", async () => {
  const w = await world(); good(w);
  const head = w.g.git.headSha(); const start = maxId(w);
  const r = await drawMap(w.g, { systemId: w.systemId });
  const [decision] = pending(w);
  assert.deepEqual(r, { outcome: "drawn", voyageId: `hq/${w.systemId}/map/1`, streams: 2, notes: [], decisionId: decision.id, flew: true });
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["approve_map", "system", w.systemId]);
  assert.match(decision.reasoning, /the map of Waterfall is drawn: 2 streams \(a, b\)/);
  assert.deepEqual(pending(w).length, 1);
  const seen = kinds(w, start);
  assert.deepEqual(seen.slice(0, 1), ["voyage.launched"]); assert.deepEqual(seen.slice(-3), ["voyage.returned", "map.drawn", "decision.opened"]);
  assert.ok(!seen.some((k) => k.startsWith("ship.")), "no ship is taken for a drawing");
  const [voyage] = drawings(w);
  assert.deepEqual([voyage.ship_id, voyage.system_id, voyage.status, voyage.provider], [null, w.systemId, "docked", "fake"]);
  assert.deepEqual(planets(w), []); assert.deepEqual(untracked(w), []); assert.equal(w.g.git.headSha(), head);
  assert.deepEqual([view(w).status, view(w).streams.map((s) => [s.id, s.stage])], ["ready", [["a", 1], ["b", 2]]]);
  assert.deepEqual(mapActions(w.g, w.systemId), ["redraw_map", "approve_map", "discard_map"]);
  finish(w);
});

test("a map that draws and still says something under QUESTIONS is drawn, and what it said is kept as notes", async () => {
  const w = await world(); good(w, AB, { questions: "Is v1 still supported?\n\nI assumed yes." });
  const r = await drawMap(w.g, { systemId: w.systemId });
  assert.deepEqual([r.outcome, r.notes], ["drawn", ["Is v1 still supported?", "I assumed yes."]]);
  assert.deepEqual(view(w).notes, ["Is v1 still supported?", "I assumed yes."]);
  finish(w);
});

test("the prompt carries the system, the title, the brief, the base commit, the exclusions and the cap; a first drawing has no history", async () => {
  const w = await world((c) => { c.planning = { ...c.planning, max_streams: 4 }; c.routing.security_routed = ["src/auth.ts"]; c.routing.do_not_touch = [".env"]; });
  good(w); const seen = watch(w);
  await drawMap(w.g, { systemId: w.systemId });
  const [prompt] = seen;
  assert.equal(prompt.split("\n")[0], `MAP OF SYSTEM: ${w.systemId}`);
  for (const part of ["Title: Waterfall", "Brief:\nfixture", `at commit ${w.g.db.get("systems.byId", { id: w.systemId }).base_sha}`, "- src/auth.ts", "- .env", "At most 4 streams"]) assert.ok(prompt.includes(part), part);
  assert.ok(!prompt.includes("What came before")); assert.ok(!/\{\{\w+\}\}/.test(prompt));
  finish(w);
});

// ---- approving ----

test("approving assigns one planet per stream, in dependency order, with what each provides; the planets get their tasks by survey; the decision is resolved approved", async () => {
  const w = await world();
  // drawn out of order: c builds on b, b on a
  good(w, [mapStream("c", { deps: ["b"] }), mapStream("b", { deps: ["a"], provides: "src/b/api.js exports run()" }), mapStream("a", { mission: "lay the ground", provides: "src/a/index.js exports parse(text)" })]);
  const drawn = await drawMap(w.g, { systemId: w.systemId });
  const start = maxId(w);
  const r = approveMap(w.g, { systemId: w.systemId });
  assert.deepEqual(r, { systemId: w.systemId, streams: ["c", "b", "a"], assigned: ["a", "b", "c"], edited: false, finished: false });
  const events = since(w, start);
  assert.deepEqual(events.slice(0, 2).map((e) => e.kind), ["map.approved", "decision.resolved"], "the approval is on record before anything is created");
  assert.deepEqual([events[0].payload.voyage_id, events[0].payload.edited, events[0].payload.streams.map((s) => s.id)], [drawn.voyageId, false, ["c", "b", "a"]]);
  assert.deepEqual(events.filter((e) => e.kind === "planet.assigned").map((e) => e.payload.stream_id), ["a", "b", "c"]);
  const rows = Object.fromEntries(planets(w).map((p) => [p.stream_id, p]));
  assert.deepEqual([rows.a.mission, rows.a.provides, JSON.parse(rows.a.territory), JSON.parse(rows.a.depends_on), rows.a.tasks_from], ["lay the ground", "src/a/index.js exports parse(text)", ["src/a/**"], [], "survey"]);
  assert.deepEqual([rows.b.provides, JSON.parse(rows.b.depends_on), rows.b.tasks_from], ["src/b/api.js exports run()", ["a"], "survey"]);
  assert.deepEqual([rows.c.provides, JSON.parse(rows.c.depends_on), rows.c.tasks_from], ["what c exports", ["b"], "survey"]);
  for (const p of planets(w)) assert.ok(fs.existsSync(path.join(w.dir, p.worktree)), p.worktree);
  assert.deepEqual(pending(w), []);
  assert.equal(w.g.db.get("decisions.byId", { id: drawn.decisionId }).outcome, "approved");
  assert.deepEqual([view(w).status, view(w).assigned, view(w).edited], ["approved", 3, false]);
  assert.deepEqual(mapActions(w.g, w.systemId), []);
  finish(w);
});

test("two approvals: the second finds nothing to approve and assigns nothing twice", async () => {
  const w = await world(); good(w);
  await drawMap(w.g, { systemId: w.systemId });
  approveMap(w.g, { systemId: w.systemId });
  const start = maxId(w);
  assert.throws(() => approveMap(w.g, { systemId: w.systemId }), refused(/is approved and every stream has its planet/));
  assert.equal(maxId(w), start);
  assert.equal(since(w, 0).filter((e) => e.kind === "planet.assigned").length, 2);
  assert.equal(since(w, 0).filter((e) => e.kind === "map.approved").length, 1);
  finish(w);
});

test("an approval after a redraw began is refused", async () => {
  const w = await world(); good(w);
  await drawMap(w.g, { systemId: w.systemId });
  slow(w, 400);
  const redrawing = redrawMap(w.g, { systemId: w.systemId, note: "again" }); await sleep(100);
  assert.equal(view(w).status, "drawing");
  assert.throws(() => approveMap(w.g, { systemId: w.systemId }), refused(/no map of Waterfall is waiting for approval/));
  assert.deepEqual(planets(w), []);
  assert.equal((await redrawing).outcome, "drawn");
  finish(w);
});

test("a file that changes nothing is approved as drawn, not as edited", async () => {
  const w = await world(); good(w);
  await drawMap(w.g, { systemId: w.systemId });
  const r = approveMap(w.g, { systemId: w.systemId, text: showMap(w.g, w.systemId) });
  assert.equal(r.edited, false);
  assert.equal(view(w).edited, false);
  finish(w);
});

test("approve --file replaces the streams and records edited; a file needs no status line", async () => {
  const w = await world(); good(w);
  await drawMap(w.g, { systemId: w.systemId });
  const text = mapReply({ status: "", overview: "my cut", streams: [mapStream("a"), mapStream("z", { deps: ["a"], mission: "the owner's stream" })] });
  const r = approveMap(w.g, { systemId: w.systemId, text });
  assert.deepEqual([r.streams, r.assigned, r.edited], [["a", "z"], ["a", "z"], true]);
  const approved = since(w, 0).find((e) => e.kind === "map.approved");
  assert.deepEqual([approved.payload.edited, approved.payload.overview, approved.payload.streams.map((s) => s.id)], [true, "my cut", ["a", "z"]]);
  assert.deepEqual(planets(w).map((p) => [p.stream_id, p.mission]), [["a", "do a"], ["z", "the owner's stream"]]);
  assert.equal(view(w).edited, true);
  finish(w);
});

test("an edited file with overlapping territories, or with a removed stream another depends on, is refused with every finding, and the waiting map is unchanged", async () => {
  const w = await world(); good(w);
  await drawMap(w.g, { systemId: w.systemId });
  const before = view(w); const start = maxId(w);
  const bad = mapReply({ streams: [mapStream("b", { deps: ["a"], territory: ["src/x/**"] }), mapStream("c", { territory: ["src/x/**"] })] });
  assert.throws(() => approveMap(w.g, { systemId: w.systemId, text: bad }), (e) => e instanceof Refusal && /the map in the file does not pass the map check/.test(e.message)
    && e.details.findings.some((f) => /territory 'src\/x\/\*\*' is given to b and c/.test(f)) && e.details.findings.some((f) => /b: depends on 'a', which is not in this map/.test(f)));
  assert.throws(() => approveMap(w.g, { systemId: w.systemId, text: "nothing here\n" }), (e) => e instanceof Refusal && e.details.findings.includes("the map has no stream"));
  assert.equal(maxId(w), start); assert.deepEqual(view(w), before); assert.deepEqual(planets(w), []);
  finish(w);
});

test("a spec file that appeared for a stream refuses the approval; the map still waits", async () => {
  const w = await world(); good(w);
  await drawMap(w.g, { systemId: w.systemId });
  fs.mkdirSync(w.g.paths.specs, { recursive: true });
  const stray = path.join(w.g.paths.specs, "a.01.md"); fs.writeFileSync(stray, "leftover\n");
  const start = maxId(w);
  assert.throws(() => approveMap(w.g, { systemId: w.systemId }), (e) => e instanceof Refusal && /no longer passes the map check: a: .*a\.01\.md' already exists/.test(e.message) && e.details.findings.length === 1);
  assert.equal(maxId(w), start); assert.equal(view(w).status, "ready"); assert.deepEqual(planets(w), []);
  fs.rmSync(stray);
  assert.deepEqual(approveMap(w.g, { systemId: w.systemId }).assigned, ["a", "b"]);
  finish(w);
});

// ---- a map that does not pass ----

test("a map that fails the check is rejected; the next drawing is told why; a second in a row opens one decision; drawing again resolves it", async () => {
  const w = await world(); overlapping(w); const seen = watch(w);
  const first = await drawMap(w.g, { systemId: w.systemId });
  assert.deepEqual([first.outcome, first.kind, first.decision], ["rejected", "check", false]);
  assert.ok(first.findings.some((f) => /territory 'src\/x\/\*\*' is given to a and b/.test(f)));
  assert.deepEqual(pending(w), []); assert.deepEqual(planets(w), []);
  assert.deepEqual([view(w).status, view(w).rejectionsInARow], ["rejected", 1]);
  assert.deepEqual(mapActions(w.g, w.systemId), ["draw_map", "redraw_map", "discard_map"]);

  const second = await drawMap(w.g, { systemId: w.systemId });
  assert.deepEqual([second.outcome, second.kind, second.decision], ["rejected", "check", true]);
  assert.ok(seen[1].includes("What came before") && seen[1].includes("- territory 'src/x/**' is given to a and b"), "the second drawing is told the findings");
  const [decision] = pending(w);
  assert.deepEqual([pending(w).length, decision.kind, decision.target_kind, decision.target_id], [1, "map_rejected", "system", w.systemId]);
  assert.match(decision.reasoning, /two maps of Waterfall in a row were turned away at the map check: .*Drawing it again is the reply\.$/);

  good(w);
  const third = await drawMap(w.g, { systemId: w.systemId });
  assert.equal(third.outcome, "drawn");
  assert.deepEqual(pending(w).map((d) => d.kind), ["approve_map"]);
  assert.equal(w.g.db.get("decisions.byId", { id: decision.id }).outcome, "redrawn");
  assert.equal(view(w).rejectionsInARow, 0);
  finish(w);
});

test("no status line, a reply cut short and an empty reply are check rejections", async () => {
  const w = await world();
  scriptMap(w, w.systemId, mapReply({ status: "", streams: AB }));
  const none = await drawMap(w.g, { systemId: w.systemId });
  assert.deepEqual([none.outcome, none.kind, none.findings], ["rejected", "check", ["no status line"]]);
  scriptMap(w, w.systemId, "MAP: DRAWN\n\n=== OVERVIEW ===\no\n\n=== STREAM a ===\nMission:\nm\n");
  const cut = await drawMap(w.g, { systemId: w.systemId });
  assert.ok(cut.findings.some((f) => /stream block a has no end marker/.test(f)), cut.findings.join("; "));
  discardMap(w.g, { systemId: w.systemId });
  scriptMap(w, w.systemId, "  \n");
  const empty = await drawMap(w.g, { systemId: w.systemId });
  assert.deepEqual([empty.outcome, empty.findings], ["rejected", ["the drawing came back empty"]]);
  finish(w);
});

test("questions open a decision at once; a redraw with a note answers them", async () => {
  const w = await world(); const seen = watch(w);
  scriptMap(w, w.systemId, mapReply({ status: "QUESTIONS", streams: [], questions: "Which API version?\nKeep the old client?" }));
  const asked = await drawMap(w.g, { systemId: w.systemId });
  assert.deepEqual(asked, { outcome: "rejected", voyageId: asked.voyageId, kind: "questions", findings: ["Which API version?", "Keep the old client?"], decision: true });
  const [decision] = pending(w);
  assert.deepEqual([pending(w).length, decision.kind, decision.target_kind], [1, "map_questions", "system"]);
  assert.match(decision.reasoning, /Which API version\?; Keep the old client\?/);
  assert.deepEqual([view(w).status, view(w).findings], ["questions", ["Which API version?", "Keep the old client?"]]);
  await assert.rejects(redrawMap(w.g, { systemId: w.systemId, note: "  " }), refused(/a redraw needs a note/));

  good(w);
  const drawn = await redrawMap(w.g, { systemId: w.systemId, note: "v2 only; drop the old client" });
  assert.equal(drawn.outcome, "drawn");
  for (const part of ["### The owner's note\n\nv2 only; drop the old client", "- Which API version?", "- Keep the old client?"]) assert.ok(seen[1].includes(part), part);
  assert.deepEqual(pending(w).map((d) => d.kind), ["approve_map"]);
  assert.equal(w.g.db.get("decisions.byId", { id: decision.id }).outcome, "redrawn");
  finish(w);
});

// ---- redrawing and discarding ----

test("a redraw sets the waiting map aside and the new drawing is told the old map and the note", async () => {
  const w = await world(); good(w); const seen = watch(w);
  const first = await drawMap(w.g, { systemId: w.systemId });
  await assert.rejects(drawMap(w.g, { systemId: w.systemId }), refused(/a map is waiting: approve it, redraw it with a note, or discard it/));
  good(w, [mapStream("a"), mapStream("b1", { deps: ["a"] }), mapStream("b2", { deps: ["a"] })]);
  const start = maxId(w);
  const second = await redrawMap(w.g, { systemId: w.systemId, note: " split b in two " });
  assert.deepEqual([second.outcome, second.streams], ["drawn", 3]);
  const events = since(w, start);
  assert.deepEqual(events.slice(0, 3).map((e) => e.kind), ["map.set_aside", "decision.resolved", "voyage.launched"]);
  assert.deepEqual(events[0].payload, { outcome: "redrawn", note: "split b in two" });
  assert.equal(w.g.db.get("decisions.byId", { id: first.decisionId }).outcome, "redrawn");
  for (const part of ["### The last map that came back", "=== STREAM b ===", "### The owner's note\n\nsplit b in two", "This map must answer all of it."]) assert.ok(seen[1].includes(part), part);
  assert.deepEqual(pending(w).map((d) => d.kind), ["approve_map"]);
  assert.deepEqual(view(w).streams.map((s) => s.id), ["a", "b1", "b2"]);
  finish(w);
});

test("there is nothing to redraw before a drawing has come back", async () => {
  const w = await world(); good(w);
  await assert.rejects(redrawMap(w.g, { systemId: w.systemId, note: "n" }), refused(/there is no map to redraw — draw one first/));
  assert.deepEqual(drawings(w), []);
  finish(w);
});

test("a note is not lost when the redraw runs out of fuel", async () => {
  const w = await world(); good(w);
  await drawMap(w.g, { systemId: w.systemId });
  fs.writeFileSync(path.join(w.scriptsDir, `map-${w.systemId}.json`), JSON.stringify({ name: "wall", role: "map", steps: [{ error: { classification: "rate_limited", message: "usage limit reached", resets_in_ms: 200 } }] }));
  const dry = await redrawMap(w.g, { systemId: w.systemId, note: "keep the parser in one stream" });
  assert.deepEqual([dry.outcome, dry.reason], ["out_of_fuel", "out_of_fuel"]);
  assert.deepEqual(pending(w), [], "the waiting map was set aside with the launch; a wall hit opens nothing");
  assert.deepEqual([view(w).status, view(w).ended, view(w).note], ["none", "out_of_fuel", "keep the parser in one stream"]);
  await assert.rejects(drawMap(w.g, { systemId: w.systemId }), (e) => e instanceof Refusal && /^Fleet HQ is waiting on fake fuel \(dry\), resets /.test(e.message));
  const clock = w.g.now; w.g.now = () => clock() + 120_000;   // past the 60 s floor
  good(w); const seen = watch(w);
  const again = await drawMap(w.g, { systemId: w.systemId });
  assert.equal(again.outcome, "drawn");
  assert.ok(seen[0].includes("### The owner's note\n\nkeep the parser in one stream"), "the drawing after it still carries the note");
  assert.ok(seen[0].includes("### The last map that came back"));
  finish(w);
});

test("a second wall hit in a row opens rate_limited on the system; drawing again is the reply", async () => {
  const w = await world();
  fs.writeFileSync(path.join(w.scriptsDir, `map-${w.systemId}.json`), JSON.stringify({ name: "wall", role: "map", steps: [{ error: { classification: "rate_limited", message: "usage limit reached", resets_in_ms: 200 } }] }));
  assert.equal((await drawMap(w.g, { systemId: w.systemId })).outcome, "out_of_fuel");
  const clock = w.g.now; w.g.now = () => clock() + 120_000;
  const second = await drawMap(w.g, { systemId: w.systemId });
  assert.deepEqual([second.outcome, second.reason], ["failed", "rate_limited"]);
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["rate_limited", "system", w.systemId]);
  w.g.now = () => clock() + 400_000; good(w);
  assert.equal((await drawMap(w.g, { systemId: w.systemId })).outcome, "drawn");
  assert.deepEqual(pending(w).map((d) => d.kind), ["approve_map"]);
  assert.equal(w.g.db.get("voyages.byId", { id: second.voyageId }).status, "superseded");
  finish(w);
});

test("a drawing that fails opens map_failed; drawing again supersedes it and resolves the decision", async () => {
  const w = await world();
  fs.writeFileSync(path.join(w.scriptsDir, `map-${w.systemId}.json`), JSON.stringify({ name: "crash", role: "map", steps: [{ crash: "socket hang up" }] }));
  const r = await drawMap(w.g, { systemId: w.systemId });
  assert.deepEqual([r.outcome, r.reason], ["failed", "backend_failure"]);
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind], ["map_failed", "system"]);
  assert.match(decision.reasoning, /^the drawing of the map of Waterfall failed .*Drawing it again is the reply\.$/);
  assert.deepEqual([view(w).status, view(w).findings], ["failed", ["backend_failure"]]);
  good(w);
  assert.equal((await drawMap(w.g, { systemId: w.systemId })).outcome, "drawn");
  assert.equal(w.g.db.get("voyages.byId", { id: r.voyageId }).status, "superseded");
  assert.deepEqual(pending(w).map((d) => d.kind), ["approve_map"]);
  finish(w);
});

test("discard leaves an empty system; the scheduler's condition reads discarded; the next drawing is told nothing of what was thrown away", async () => {
  const w = await world(); good(w);
  const drawn = await drawMap(w.g, { systemId: w.systemId });
  const start = maxId(w);
  assert.deepEqual(discardMap(w.g, { systemId: w.systemId }), { systemId: w.systemId });
  assert.deepEqual(kinds(w, start), ["map.set_aside", "decision.resolved"]);
  assert.deepEqual(since(w, start)[0].payload, { outcome: "discarded" });
  assert.equal(w.g.db.get("decisions.byId", { id: drawn.decisionId }).outcome, "discarded");
  assert.deepEqual([view(w).status, view(w).discarded, view(w).streams], ["none", true, []]);
  assert.deepEqual(pending(w), []); assert.deepEqual(planets(w), []);
  assert.ok(w.g.db.get("systems.byId", { id: w.systemId }));
  assert.deepEqual(mapActions(w.g, w.systemId), ["draw_map"]);
  assert.throws(() => discardMap(w.g, { systemId: w.systemId }), refused(/there is no map to discard/));
  const seen = watch(w);
  assert.equal((await drawMap(w.g, { systemId: w.systemId })).outcome, "drawn");
  assert.ok(!seen[0].includes("What came before"));
  assert.equal(view(w).discarded, false);
  finish(w);
});

test("discard is refused during a drawing and after approval", async () => {
  const w = await world(); good(w);
  const live = stranded(w, process.ppid);
  let start = maxId(w);
  assert.throws(() => discardMap(w.g, { systemId: w.systemId }), refused(/is being drawn — issue a ground stop to end the drawing, then discard/));
  assert.equal(maxId(w), start);
  append(w.g.db, { kind: "voyage.returned", system_id: w.systemId, voyage_id: live, payload: { role: "map", report: { status: "DRAWN", raw: mapReply({ streams: AB }) } } });
  assert.equal((await drawMap(w.g, { systemId: w.systemId })).outcome, "drawn");
  approveMap(w.g, { systemId: w.systemId });
  start = maxId(w);
  assert.throws(() => discardMap(w.g, { systemId: w.systemId }), refused(/is approved — it cannot be discarded/));
  assert.equal(maxId(w), start);
  finish(w);
});

// ---- when no map is drawn ----

test("map draw is refused for a system with a planet assigned by hand, with an approved map, during a drawing and while a map waits", async () => {
  const hand = await world(); good(hand);
  assignPlanet(hand.g, { systemId: hand.systemId, streamId: "h", mission: "by hand", territory: [], byHand: true });
  let start = maxId(hand);
  await assert.rejects(drawMap(hand.g, { systemId: hand.systemId }), refused(/the system has planets assigned by hand — a map is drawn for an empty system/));
  assert.equal(maxId(hand), start); finish(hand);

  const w = await world(); good(w);
  await assert.rejects(drawMap(w.g, { systemId: "S-nope" }), refused(/system 'S-nope' does not exist/));
  const live = stranded(w, process.ppid); start = maxId(w);
  await assert.rejects(drawMap(w.g, { systemId: w.systemId }), refused(/the map of Waterfall is being drawn \(hq\//));
  assert.equal(maxId(w), start);
  append(w.g.db, { kind: "voyage.returned", system_id: w.systemId, voyage_id: live, payload: { role: "map", report: { status: "DRAWN", raw: mapReply({ streams: AB }) } } });
  await drawMap(w.g, { systemId: w.systemId });   // records the reply that came back; nothing flies
  start = maxId(w);
  await assert.rejects(drawMap(w.g, { systemId: w.systemId }), refused(/a map is waiting/));
  assert.equal(mapRefusal(w.g, w.systemId, { redraw: true }), null);
  assert.equal(maxId(w), start);
  approveMap(w.g, { systemId: w.systemId }); start = maxId(w);
  await assert.rejects(drawMap(w.g, { systemId: w.systemId }), refused(/the map of Waterfall is approved/));
  await assert.rejects(redrawMap(w.g, { systemId: w.systemId, note: "n" }), refused(/the map of Waterfall is approved/));
  assert.equal(maxId(w), start); assert.equal(drawings(w).length, 1);
  finish(w);
});

test("a planet assigned by hand resolves an open map decision as by_hand, and is refused while a map waits", async () => {
  const w = await world(); overlapping(w);
  await drawMap(w.g, { systemId: w.systemId }); await drawMap(w.g, { systemId: w.systemId });
  const [decision] = pending(w); assert.equal(decision.kind, "map_rejected");
  const start = maxId(w);
  assignPlanet(w.g, { systemId: w.systemId, streamId: "h", mission: "by hand", territory: [], byHand: true });
  const events = since(w, start).filter((e) => e.kind !== "planet.discovered");
  assert.deepEqual(events.map((e) => e.kind), ["map.set_aside", "decision.resolved", "planet.assigned"]);
  assert.deepEqual(events[0].payload, { outcome: "by_hand" });
  assert.equal(w.g.db.get("decisions.byId", { id: decision.id }).outcome, "by_hand");
  assert.deepEqual(pending(w), []); assert.equal(view(w).status, "none");
  assert.deepEqual(mapActions(w.g, w.systemId), []);
  finish(w);

  const waiting = await world(); good(waiting);
  await drawMap(waiting.g, { systemId: waiting.systemId });
  const before = maxId(waiting);
  assert.throws(() => assignPlanet(waiting.g, { systemId: waiting.systemId, streamId: "h", mission: "m", territory: [], byHand: true, planetName: planetName(waiting) }),
    refused(/a map is waiting or being drawn: approve it, redraw it or discard it first/));
  assert.equal(maxId(waiting), before);
  assert.throws(() => assignPlanet(waiting.g, { systemId: waiting.systemId, streamId: "zz", mission: "m", territory: [], fromMap: true, planetName: planetName(waiting) }),
    refused(/stream 'zz' is not in the approved map/));
  finish(waiting);
});
const planetName = (w) => w.g.db.all("planets.bySystem", { system_id: w.systemId })[0].name;

// ---- stops, fuel, two senders ----

test("a ground stop on the system refuses the drawing and recalls a drawing in flight, with no decision and no map", async () => {
  const w = await world(); good(w);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const start = maxId(w);
  await assert.rejects(drawMap(w.g, { systemId: w.systemId, override: true }), (e) => e instanceof Refusal && /^ground stop on system/.test(e.message) && e.details.stop.target_kind === "system");
  assert.equal(maxId(w), start);
  resumeTraffic(w.g, { target: "system", id: w.systemId });

  slow(w, 2000);
  const flying = drawMap(w.g, { systemId: w.systemId, recallPollMs: 20 }); await sleep(80);
  assert.equal(view(w).status, "drawing");
  assert.equal(stopTraffic(w.g, { target: "system", id: w.systemId }).inFlight, 1, "the stop counts the drawing it recalls");
  const r = await flying;
  assert.deepEqual([r.outcome, r.reason], ["recalled", "recalled"]);
  assert.deepEqual(pending(w), []); assert.deepEqual([view(w).status, view(w).ended], ["none", "recalled"]);
  assert.ok(!kinds(w).some((k) => k.startsWith("ship.") || k === "map.drawn"));
  assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  finish(w);
});

test("a held pool refuses with Fleet HQ is waiting on … fuel; override draws; a held drawing is rerouted down roles.map", async () => {
  const w = await world((c) => { windowPools(c); }); good(w);
  reading(w, "fake", 0.9);
  const start = maxId(w);
  await assert.rejects(drawMap(w.g, { systemId: w.systemId }), (e) => e instanceof Refusal && /^Fleet HQ is waiting on fake fuel \(low\)/.test(e.message)
    && e.details.provider === "fake" && e.details.reason === "low" && e.details.can_refuel === null);
  assert.equal(maxId(w), start, "a held drawing writes nothing");
  assert.equal((await drawMap(w.g, { systemId: w.systemId, override: true })).outcome, "drawn");
  finish(w);

  const r = await world((c) => { windowPools(c); c.roles.map = ["fake", "spare"]; });
  r.g.adapters.spare = createFakeAdapter(r.scriptsDir, { id: "spare" }); good(r);
  reading(r, "fake", 0.9); reading(r, "spare", 0.1);
  const drawn = await drawMap(r.g, { systemId: r.systemId });
  assert.equal(drawn.outcome, "drawn");
  assert.equal(r.g.db.get("voyages.byId", { id: drawn.voyageId }).provider, "spare");
  const rerouted = since(r, 0).find((e) => e.kind === "limiter.rerouted");
  assert.deepEqual([rerouted.system_id, rerouted.planet_id, rerouted.payload], [r.systemId, null, { system_id: r.systemId, from: "fake", to: "spare", reason: "low" }]);
  finish(r);
});

test("two senders: one drawing flies", async () => {
  const w = await world(); good(w); slow(w, 300);
  const other = openGalaxy(w.dir, { scriptsDir: w.scriptsDir });
  try {
    const results = await Promise.allSettled([drawMap(w.g, { systemId: w.systemId }), drawMap(other, { systemId: w.systemId })]);
    const ok = results.filter((r) => r.status === "fulfilled"), no = results.filter((r) => r.status === "rejected");
    assert.equal(ok.length, 1); assert.equal(no.length, 1);
    assert.equal(ok[0].value.outcome, "drawn");
    assert.ok(no[0].reason instanceof Refusal, String(no[0].reason)); assert.match(no[0].reason.message, /is being drawn|a map is waiting/);
    assert.equal(drawings(w).length, 1, "one drawing flew");
    assert.equal(since(w, 0).filter((e) => e.kind === "map.drawn").length, 1);
  } finally { other.close(); }
  finish(w);
});

// ---- the main tree ----

/** The world's fake adapter, with a stray file dropped into the main tree during every drawing. */
function strayDuringDrawing(w) {
  const real = w.g.adapters.fake;
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { if (job.role === "map") fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n"); return real.dispatch(job, ctx); } };
}

test("a change to the main tree during the drawing keeps the map back; mine records it", async () => {
  const w = await world(); good(w); strayDuringDrawing(w);
  const r = await drawMap(w.g, { systemId: w.systemId });
  assert.equal(r.outcome, "tree_question");
  const [decision] = pending(w);
  assert.deepEqual([pending(w).length, decision.id, decision.kind, decision.target_kind, decision.target_id], [1, r.decisionId, "main_tree_changed", "system", w.systemId]);
  assert.equal(since(w, 0).filter((e) => e.kind === "map.drawn").length, 0);
  await assert.rejects(drawMap(w.g, { systemId: w.systemId }), refused(new RegExp(`unanswered main-tree question \\(decision ${decision.id}\\)`)));
  assert.equal(drawings(w).length, 1);
  const answered = answerQuestion(w.g, { decisionId: decision.id, answer: "mine" });
  assert.deepEqual([answered.moonStatus, answered.parked, answered.map.outcome, answered.map.streams], [null, false, "drawn", 2]);
  assert.deepEqual(pending(w).map((d) => d.kind), ["approve_map"]);
  assert.equal(drawings(w).length, 1, "no second drawing");
  finish(w);
});

test("not mine discards the reply as a check rejection", async () => {
  const w = await world(); good(w); strayDuringDrawing(w);
  const r = await drawMap(w.g, { systemId: w.systemId });
  const start = maxId(w);
  const answered = answerQuestion(w.g, { decisionId: r.decisionId, answer: "not_mine" });
  assert.deepEqual(answered.map, { outcome: "rejected", voyageId: r.voyageId, kind: "check", findings: ["the main tree changed while the map was drawn"], decision: false });
  assert.deepEqual(kinds(w, start), ["map.rejected", "decision.resolved"]);
  assert.deepEqual(pending(w), []); assert.equal(view(w).status, "rejected");
  assert.throws(() => answerQuestion(w.g, { decisionId: r.decisionId, answer: "mine" }), refused(/only a pending decision can be answered/));
  finish(w);
});

// ---- reading the map back; Fleet HQ's checkout ----

test("a stream id that a planet of another system holds is a finding: its tasks would share ids", async () => {
  const w = await world(); good(w);
  await drawMap(w.g, { systemId: w.systemId });
  approveMap(w.g, { systemId: w.systemId });
  const other = createSystem(w.g, { slug: "second", title: "Second", brief: "another brief" }).systemId;
  scriptMap(w, other, mapReply({ streams: [mapStream("a", { territory: ["lib/a/**"] }), mapStream("z", { territory: ["lib/z/**"] })] }));
  const r = await drawMap(w.g, { systemId: other });
  assert.deepEqual([r.outcome, r.kind], ["rejected", "check"]);
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0], /^a: a planet of system Waterfall already holds stream a/);
  finish(w);
});

test("showMap prints the waiting map in the reply form, and parseMap reads it back", async () => {
  const w = await world(); good(w, AB, { overview: "two streams, a first", questions: "one note" });
  assert.throws(() => showMap(w.g, w.systemId), refused(/system Waterfall has no map to show/));
  await drawMap(w.g, { systemId: w.systemId });
  const text = showMap(w.g, w.systemId);
  const back = parseMap(text);
  assert.deepEqual([back.status, back.findings, back.overview, back.questions], ["DRAWN", [], "two streams, a first", "one note"]);
  assert.deepEqual(back.streams, view(w).streams.map(({ stage, ...stream }) => stream));
  approveMap(w.g, { systemId: w.systemId, text });
  assert.deepEqual(parseMap(showMap(w.g, w.systemId)).streams, back.streams, "the approved map is shown too");
  finish(w);
});

test("Fleet HQ's worktree deleted by hand is recreated before the drawing", async () => {
  const w = await world(); good(w);
  await drawMap(w.g, { systemId: w.systemId });
  const hq = path.join(w.g.paths.worktrees, w.systemId, "hq");
  assert.ok(fs.existsSync(hq));
  discardMap(w.g, { systemId: w.systemId });
  fs.rmSync(hq, { recursive: true, force: true });
  const r = await drawMap(w.g, { systemId: w.systemId });
  assert.equal(r.outcome, "drawn"); assert.ok(fs.existsSync(path.join(hq, ".git")));
  assert.equal(w.g.db.get("voyages.byId", { id: r.voyageId }).status, "docked");
  finish(w);
});
