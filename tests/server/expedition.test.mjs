import test from "node:test";
import assert from "node:assert/strict";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { sentWorld, sight } from "../fixtures/frontier.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";
import { deliveredWorld, finding, scriptShakedown, shakedownReply } from "../fixtures/shakedown.mjs";
import { append, appendAll, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { Refusal } from "../../dist/server/errors.js";
import { dropProspect } from "../../dist/server/commands/frontier.js";
import { expeditionDue, expeditionView, frontierView, prospectState } from "../../dist/server/commands/frontier-state.js";
import { settleExpedition } from "../../dist/server/commands/expedition-return.js";
import { putBackProspect, setOutExpedition, showExpedition } from "../../dist/server/commands/expedition.js";
import { landSystem } from "../../dist/server/commands/landing.js";
import { drawMap } from "../../dist/server/commands/map.js";
import { runShakedown } from "../../dist/server/commands/shakedown.js";
import { showSystem } from "../../dist/server/commands/system.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";

const events = (w) => w.g.db.all("events.all").map(rowToEvent);
const last = (w) => events(w).at(-1);
function finish(w) {
  const before = dumpProjections(w.g.db);
  rebuild(w.g.db);
  assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
function refused(w, action, message) {
  const before = events(w).length;
  assert.throws(action, (error) => error instanceof Refusal && error.message === message);
  assert.equal(events(w).length, before, "a refusal appends no event");
}
function systemCreated(id, prospectId, title = id) {
  return { kind: "system.created", system_id: id, payload: { kind: "feature", title, brief: id, base_sha: "abc", integration_branch: `system/${id}`,
    seed: 1, theme: "test", planets: [], prospect_id: prospectId } };
}
function open(w, prospectId, systemId = w.systemId) {
  append(w.g.db, { kind: "prospect.opened", system_id: systemId, payload: { id: prospectId, expedition_id: w.expedition?.id ?? "E-1" } });
}
function landed(w, systemId = w.systemId) {
  append(w.g.db, { kind: "system.landed", system_id: systemId, payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } });
}

test("setting out writes one event and exposes the ordered expedition", async () => {
  const w = await worldWithStreams([]);
  sight(w, "p1"); sight(w, "p2", { buildsOn: ["p1"] });
  const before = events(w).length;
  assert.deepEqual(setOutExpedition(w.g, { prospects: ["p1", "p2"], via: "page" }), { id: "E-1", prospects: ["p1", "p2"] });
  assert.equal(events(w).length, before + 1);
  assert.deepEqual(last(w).payload, { id: "E-1", prospects: ["p1", "p2"], via: "page" });
  const row = w.g.db.get("expeditions.byId", { id: "E-1" });
  assert.deepEqual(expeditionView(w.g), {
    id: "E-1", status: "out", set_out_ts: row.set_out_ts, returned_ts: null,
    prospects: [
      { id: "p1", title: "Title p1", state: "in_expedition", system_id: null, put_back: null, waits_for: [] },
      { id: "p2", title: "Title p2", state: "in_expedition", system_id: null, put_back: null, waits_for: ["p1"] },
    ], landed: 0, waiting_on_owner: [], line: "expedition E-1: 0 of 2 landed",
  });
  finish(w);
});

test("setting out refusals are exact and dependency checks accept the same expedition", async () => {
  const w = await worldWithStreams([]);
  sight(w, "base"); sight(w, "next", { buildsOn: ["base"] }); sight(w, "spare"); sight(w, "gone"); dropProspect(w.g, { id: "gone" });
  refused(w, () => setOutExpedition(w.g, { prospects: [] }), "an expedition needs at least one prospect");
  refused(w, () => setOutExpedition(w.g, { prospects: ["base", "base"] }), "prospect 'base' is named more than once");
  refused(w, () => setOutExpedition(w.g, { prospects: ["missing"] }), "unknown prospect 'missing'");
  refused(w, () => setOutExpedition(w.g, { prospects: ["gone"] }), "prospect 'gone' is not on the frontier: it is dropped");
  refused(w, () => setOutExpedition(w.g, { prospects: ["next"] }), "prospect 'next' builds on 'base', which is not landed and not in this expedition");
  assert.deepEqual(setOutExpedition(w.g, { prospects: ["base", "next"] }), { id: "E-1", prospects: ["base", "next"] });
  refused(w, () => setOutExpedition(w.g, { prospects: ["spare"] }), "expedition 'E-1' is out: one expedition at a time");
  refused(w, () => setOutExpedition(w.g, { prospects: ["base"] }), "prospect 'base' is not on the frontier: it is in the expedition");
  finish(w);
});

test("a landed dependency permits setting out and returned expeditions increment their id", async () => {
  const w = await worldWithStreams([]);
  sight(w, "base"); sight(w, "next", { buildsOn: ["base"] });
  appendAll(w.g.db, () => [systemCreated("S-base", "base"), { kind: "prospect.opened", system_id: "S-base", payload: { id: "base", expedition_id: "old" } },
    { kind: "system.landed", system_id: "S-base", payload: {} }]);
  assert.deepEqual(setOutExpedition(w.g, { prospects: ["next"] }), { id: "E-1", prospects: ["next"] });
  assert.equal(putBackProspect(w.g, { id: "next", note: "later" }).returned, true);
  sight(w, "another");
  assert.equal(setOutExpedition(w.g, { prospects: ["another"] }).id, "E-2");
  finish(w);
});

test("putting back before and after opening preserves the right state", async () => {
  const w = await sentWorld();
  const position = w.g.db.get("prospects.byId", { id: "p1" }).position;
  assert.deepEqual(putBackProspect(w.g, { id: "p1", note: "  not now  " }), { id: "p1", expeditionId: "E-1", returned: false });
  assert.deepEqual(last(w).payload, { id: "p1", expedition_id: "E-1", note: "not now" });
  assert.equal(prospectState(w.g, "p1"), "sighted");
  assert.equal(frontierView(w.g).frontier.find((entry) => entry.id === "p1").position, position);
  open(w, "p2");
  assert.doesNotMatch(showSystem(w.g, w.systemId).hq_line, /put back/);
  const systemBefore = { ...w.g.db.get("systems.byId", { id: w.systemId }) };
  assert.equal(putBackProspect(w.g, { id: "p2", note: "opened already" }).returned, true);
  assert.match(showSystem(w.g, w.systemId).hq_line, /; put back: the fleet starts nothing new here$/);
  assert.equal(prospectState(w.g, "p2"), "opened");
  assert.equal(frontierView(w.g).frontier.some((entry) => entry.id === "p2"), false);
  assert.deepEqual({ ...w.g.db.get("systems.byId", { id: w.systemId }) }, systemBefore);
  stopTraffic(w.g, { target: "system", id: w.systemId });
  assert.equal(showSystem(w.g, w.systemId).hq_line, "ground stop");
  assert.match(expeditionView(w.g).line, /: 0 landed, 2 put back$/);
  finish(w);
});

test("put back refusals are exact", async () => {
  const empty = await worldWithStreams([]);
  sight(empty, "p");
  refused(empty, () => putBackProspect(empty.g, { id: "p", note: "x" }), "no expedition is out");
  refused(empty, () => putBackProspect(empty.g, { id: "missing", note: "x" }), "unknown prospect 'missing'");
  refused(empty, () => putBackProspect(empty.g, { id: "p", note: "  " }), "a note is needed to put 'p' back");
  finish(empty);

  const w = await sentWorld(); sight(w, "other");
  refused(w, () => putBackProspect(w.g, { id: "other", note: "x" }), "prospect 'other' is not in expedition 'E-1'");
  putBackProspect(w.g, { id: "p1", note: "x" });
  refused(w, () => putBackProspect(w.g, { id: "p1", note: "again" }), "prospect 'p1' is not in expedition 'E-1'");
  open(w, "p2"); landed(w);
  refused(w, () => putBackProspect(w.g, { id: "p2", note: "x" }), "prospect 'p2' has landed");
  finish(w);
});

test("an expedition returns once after every active prospect lands", async () => {
  const w = await sentWorld();
  appendAll(w.g.db, () => [systemCreated("S-p1", "p1"), { kind: "prospect.opened", system_id: "S-p1", payload: { id: "p1", expedition_id: "E-1" } },
    systemCreated("S-p2", "p2"), { kind: "prospect.opened", system_id: "S-p2", payload: { id: "p2", expedition_id: "E-1" } }]);
  landed(w, "S-p1");
  assert.equal(expeditionDue(w.g), null); assert.equal(settleExpedition(w.g), null);
  landed(w, "S-p2"); assert.equal(expeditionDue(w.g), "E-1");
  const before = events(w).length;
  assert.deepEqual(settleExpedition(w.g), { id: "E-1" });
  assert.equal(events(w).length, before + 1); assert.equal(last(w).kind, "expedition.returned");
  assert.equal(settleExpedition(w.g), null); assert.equal(events(w).length, before + 1);
  const view = expeditionView(w.g);
  assert.equal(view.status, "returned");
  assert.equal(view.line, `expedition E-1 returned ${view.returned_ts.slice(0, 10)}: 2 landed, 0 put back`);
  finish(w);
});

test("a real landing returns its expedition after recording the landing", async () => {
  const w = await deliveredWorld();
  sight(w, "p"); const expedition = setOutExpedition(w.g, { prospects: ["p"] });
  append(w.g.db, { kind: "prospect.opened", system_id: w.systemId, payload: { id: "p", expedition_id: expedition.id } });
  assert.equal((await runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20 })).outcome, "passed");
  assert.equal((await landSystem(w.g, { systemId: w.systemId })).outcome, "landed");
  const all = events(w); const landingAt = all.findIndex((event) => event.kind === "system.landed");
  const returningAt = all.findIndex((event) => event.kind === "expedition.returned");
  assert.ok(returningAt > landingAt);
  assert.equal(all.filter((event) => event.kind === "expedition.returned").length, 1);
  assert.equal(settleExpedition(w.g), null);
  finish(w);
});

test("the owner waiting entries and summary order are exact", async () => {
  const map = await sentWorld(["map"]); open(map, "map");
  append(map.g.db, { kind: "map.drawn", system_id: map.systemId, payload: { voyage_id: "v", streams: [], overview: "ready" } });
  assert.deepEqual(expeditionView(map.g).waiting_on_owner, ["approve the map of Waterfall"]); finish(map);

  const land = await sentWorld(["land"]); open(land, "land");
  append(land.g.db, { kind: "decision.opened", system_id: land.systemId, payload: { kind: "land", target_kind: "system", target_id: land.systemId, reasoning: "" } });
  assert.deepEqual(expeditionView(land.g).waiting_on_owner, ["land Waterfall"]); finish(land);

  const merge = await sentWorld(["merge"]); open(merge, "merge");
  append(merge.g.db, { kind: "landing.opened", system_id: merge.systemId, payload: { number: 7, url: "https://example.test/pull/7", overruled: [] } });
  assert.deepEqual(expeditionView(merge.g).waiting_on_owner, ["merge the pull request of Waterfall"]); finish(merge);

  const question = await sentWorld(["question"]); open(question, "question");
  append(question.g.db, { kind: "decision.opened", system_id: question.systemId, payload: { kind: "main_tree_changed", target_kind: "system", target_id: question.systemId, reasoning: "" } });
  assert.deepEqual(expeditionView(question.g).waiting_on_owner, ["answer 1 question in Waterfall"]); finish(question);
});

test("owner work follows expedition order and summarizes additional entries", async () => {
  const w = await sentWorld();
  append(w.g.db, systemCreated("S-other", "p2", "Other"));
  open(w, "p1"); open(w, "p2", "S-other");
  appendAll(w.g.db, () => [
    { kind: "decision.opened", system_id: w.systemId, payload: { kind: "main_tree_changed", target_kind: "system", target_id: w.systemId, reasoning: "" } },
    { kind: "decision.opened", system_id: "S-other", payload: { kind: "main_tree_changed", target_kind: "system", target_id: "S-other", reasoning: "" } },
  ]);
  const view = expeditionView(w.g);
  assert.deepEqual(view.waiting_on_owner, ["answer 1 question in Waterfall", "answer 1 question in Other"]);
  assert.equal(view.line, "expedition E-1: 0 of 2 landed; waiting for you: answer 1 question in Waterfall (and 1 more)");
  finish(w);
});

test("plain text includes put-back rows and owner work, and has an empty form", async () => {
  const empty = await worldWithStreams([]);
  assert.equal(showExpedition(empty.g), "no expedition has set out"); finish(empty);
  const w = await sentWorld(); open(w, "p1");
  append(w.g.db, { kind: "decision.opened", system_id: w.systemId, payload: { kind: "main_tree_changed", target_kind: "system", target_id: w.systemId, reasoning: "" } });
  putBackProspect(w.g, { id: "p2", note: "later" });
  assert.equal(showExpedition(w.g), [
    "expedition E-1: 0 of 1 landed; waiting for you: answer 1 question in Waterfall",
    "  1. p1  Title p1: open",
    "  2. p2  Title p2: put back — later",
    "Waiting for you",
    "  answer 1 question in Waterfall",
  ].join("\n"));
  finish(w);
});

test("setting out with no via records the command", async () => {
  const w = await worldWithStreams([]);
  sight(w, "p1"); sight(w, "p2", { buildsOn: ["p1"] });
  const before = events(w).length;
  assert.deepEqual(setOutExpedition(w.g, { prospects: ["p1", "p2"] }), { id: "E-1", prospects: ["p1", "p2"] });
  assert.equal(events(w).length, before + 1);
  assert.equal(last(w).kind, "expedition.set_out");
  assert.deepEqual(last(w).payload, { id: "E-1", prospects: ["p1", "p2"], via: "command" });
  finish(w);
});

test("a prospect put back after opening is not counted while the expedition is out", async () => {
  const w = await sentWorld(["p1", "p2", "p3"]);
  open(w, "p1");
  assert.equal(expeditionView(w.g).line, "expedition E-1: 0 of 3 landed");
  const systemBefore = { ...w.g.db.get("systems.byId", { id: w.systemId }) };
  assert.deepEqual(putBackProspect(w.g, { id: "p1", note: "  not this time  " }), { id: "p1", expeditionId: "E-1", returned: false });
  const view = expeditionView(w.g);
  assert.equal(view.line, "expedition E-1: 0 of 2 landed; waiting for you: Title p2 builds on Title p1, which was put back: land Title p1 by hand, or put Title p2 back too");
  assert.equal(view.landed, 0);
  assert.deepEqual(view.prospects[0], { id: "p1", title: "Title p1", state: "opened", system_id: w.systemId, put_back: "not this time", waits_for: [] });
  assert.equal(frontierView(w.g).frontier.some((entry) => entry.id === "p1"), false);
  assert.deepEqual({ ...w.g.db.get("systems.byId", { id: w.systemId }) }, systemBefore);
  finish(w);
});

test("waiting: a drawn map asks for approval and is not counted as a question", async () => {
  const w = await worldWithStreams([], { map: true });
  scriptMap(w, w.systemId, mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] }));
  sight(w, "m"); w.expedition = setOutExpedition(w.g, { prospects: ["m"] }); open(w, "m");
  assert.equal((await drawMap(w.g, { systemId: w.systemId })).outcome, "drawn");
  assert.deepEqual(w.g.db.all("decisions.pendingByTarget", { target_id: w.systemId }).map((row) => row.kind), ["approve_map"]);
  const view = expeditionView(w.g);
  assert.deepEqual(view.waiting_on_owner, ["approve the map of Waterfall"]);
  assert.equal(view.line, "expedition E-1: 0 of 1 landed; waiting for you: approve the map of Waterfall");
  finish(w);
});

test("waiting: a map with questions or rejected twice asks the owner to look at it", async () => {
  const questions = await sentWorld(["m"]); open(questions, "m");
  append(questions.g.db, { kind: "map.rejected", system_id: questions.systemId, payload: { voyage_id: "v", kind: "questions", findings: ["which?"] } });
  assert.deepEqual(expeditionView(questions.g).waiting_on_owner, ["look at the map of Waterfall"]);
  append(questions.g.db, { kind: "decision.opened", system_id: questions.systemId, payload: { kind: "map_questions", target_kind: "system", target_id: questions.systemId, reasoning: "" } });
  assert.deepEqual(expeditionView(questions.g).waiting_on_owner, ["look at the map of Waterfall"]);
  finish(questions);

  const rejected = await sentWorld(["m"]); open(rejected, "m");
  append(rejected.g.db, { kind: "map.rejected", system_id: rejected.systemId, payload: { voyage_id: "v", kind: "check", findings: ["bad"] } });
  assert.deepEqual(expeditionView(rejected.g).waiting_on_owner, []);
  append(rejected.g.db, { kind: "decision.opened", system_id: rejected.systemId, payload: { kind: "map_rejected", target_kind: "system", target_id: rejected.systemId, reasoning: "" } });
  assert.deepEqual(expeditionView(rejected.g).waiting_on_owner, ["look at the map of Waterfall"]);
  finish(rejected);
});

test("waiting: a passed shakedown asks the owner to land", async () => {
  const w = await deliveredWorld();
  sight(w, "s"); w.expedition = setOutExpedition(w.g, { prospects: ["s"] }); open(w, "s");
  assert.equal((await runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20 })).outcome, "passed");
  const view = expeditionView(w.g);
  assert.deepEqual(view.waiting_on_owner, ["land Waterfall"]);
  assert.equal(view.line, "expedition E-1: 0 of 1 landed; waiting for you: land Waterfall");
  finish(w);
});

test("waiting: a shakedown that found problems asks the owner to look at it", async () => {
  const w = await deliveredWorld();
  sight(w, "s"); w.expedition = setOutExpedition(w.g, { prospects: ["s"] }); open(w, "s");
  scriptShakedown(w, w.systemId, shakedownReply({ status: "PROBLEMS", findings: [finding(1)] }));
  assert.equal((await runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20 })).outcome, "problems");
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, ["look at the shakedown of Waterfall"]);
  finish(w);
});

test("waiting: questions are counted on the system and its planets and its tasks", async () => {
  const w = await worldWithStreams([{ id: "a", moons: [{ id: "a.01" }] }]);
  sight(w, "p"); w.expedition = setOutExpedition(w.g, { prospects: ["p"] }); open(w, "p");
  append(w.g.db, { kind: "decision.opened", system_id: w.systemId, payload: { kind: "main_tree_changed", target_kind: "system", target_id: w.systemId, reasoning: "" } });
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, ["answer 1 question in Waterfall"]);
  append(w.g.db, { kind: "decision.opened", system_id: w.systemId, payload: { kind: "survey_rejected", target_kind: "planet", target_id: w.planetOf("a"), reasoning: "" } });
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, ["answer 2 questions in Waterfall"]);
  append(w.g.db, { kind: "decision.opened", system_id: w.systemId, payload: { kind: "adrift", target_kind: "moon", target_id: "a.01", reasoning: "" } });
  const view = expeditionView(w.g);
  assert.deepEqual(view.waiting_on_owner, ["answer 3 questions in Waterfall"]);
  assert.equal(view.line, "expedition E-1: 0 of 1 landed; waiting for you: answer 3 questions in Waterfall");
  finish(w);
});

// A return that was due and never written (a crash after the last landing): at `manual` no scheduler repeats it, so
// the next expedition command does.
function dueWorld(w) {
  append(w.g.db, systemCreated("S-p1", "p1"));
  appendAll(w.g.db, () => [
    { kind: "prospect.opened", system_id: "S-p1", payload: { id: "p1", expedition_id: "E-1" } },
    { kind: "system.landed", system_id: "S-p1", payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } },
  ]);
  assert.equal(expeditionDue(w.g), "E-1");
  assert.equal(events(w).filter((e) => e.kind === "expedition.returned").length, 0);
}

test("a missed return is written when the next expedition is sent", async () => {
  const w = await sentWorld(["p1"]);
  dueWorld(w);
  sight(w, "p9");
  assert.deepEqual(setOutExpedition(w.g, { prospects: ["p9"] }), { id: "E-2", prospects: ["p9"] });
  assert.deepEqual(events(w).filter((e) => e.kind === "expedition.returned").map((e) => e.payload.id), ["E-1"]);
  finish(w);
});

test("a missed return is written when the expedition is shown, once", async () => {
  const w = await sentWorld(["p1"]);
  dueWorld(w);
  assert.match(showExpedition(w.g), /^expedition E-1 returned \d{4}-\d\d-\d\d: 1 landed, 0 put back/);
  const before = events(w).length;
  showExpedition(w.g);
  assert.equal(events(w).length, before, "showing it again writes nothing");
  assert.equal(events(w).filter((e) => e.kind === "expedition.returned").length, 1);
  finish(w);
});

test("a stale request to land reads as a shakedown to run again, and at highways as nothing for the owner", async () => {
  const w = await deliveredWorld();
  sight(w, "p1");
  setOutExpedition(w.g, { prospects: ["p1"] });
  append(w.g.db, { kind: "prospect.opened", system_id: w.systemId, payload: { id: "p1", expedition_id: "E-1" } });
  assert.equal((await runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20 })).outcome, "passed");
  const title = w.g.db.get("systems.byId", { id: w.systemId }).title;
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, [`land ${title}`]);
  w.git("commit", "-q", "--allow-empty", "-m", "the galaxy moves on");   // the shakedown no longer tried what the galaxy holds
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, [`run the shakedown of ${title} again`]);
  await assert.rejects(landSystem(w.g, { systemId: w.systemId }), (error) => error instanceof Refusal
    && error.message === `the shakedown of ${title} is stale (Fleet HQ or the galaxy has moved since): run the shakedown again`);
  w.g.config.automation.level = "highways";
  assert.deepEqual(expeditionView(w.g).waiting_on_owner, [], "the fleet runs it again by itself");
  finish(w);
});

test("a member that builds on a prospect that was put back is the owner's to settle, and says so", async () => {
  const w = await sentWorld(["one", "two", "three"]);
  try {
    const title = (id) => expeditionView(w.g).prospects.find((p) => p.id === id).title;
    assert.deepEqual(expeditionView(w.g).waiting_on_owner, []);
    putBackProspect(w.g, { id: "one", note: "not now" });
    const view = expeditionView(w.g);
    assert.equal(view.status, "out");
    assert.deepEqual(view.waiting_on_owner, [`${title("two")} builds on ${title("one")}, which was put back: put ${title("two")} back too`]);
    assert.match(view.line, /; waiting for you: .* builds on .*, which was put back: put .* back too$/);
  } finally { w.cleanup(); }
});
