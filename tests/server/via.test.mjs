// A resolved decision records where its answer came from: "command" unless the caller says otherwise. One decision of
// each family, answered once without saying and once as the page; an older event without the key replays to NULL.
import { test } from "node:test"; import assert from "node:assert/strict";
import { worldWithMoon } from "../fixtures/world.mjs";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { mapReply, mapStream, scriptMap } from "../fixtures/map.mjs";
import { chart, scriptSurvey, surveyReply, surveySpec } from "../fixtures/survey.mjs";
import { deliveredWorld, scriptShakedown, shakedownReply } from "../fixtures/shakedown.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { loadMoon, moonScope } from "../../dist/server/dispatch.js";
import { answerQuestion } from "../../dist/server/commands/answer.js";
import { viaOf } from "../../dist/server/commands/decision.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { approveMap, drawMap } from "../../dist/server/commands/map.js";
import { replyMoon } from "../../dist/server/commands/park.js";
import { runShakedown } from "../../dist/server/commands/shakedown.js";
import { sendSurvey } from "../../dist/server/commands/survey.js";
import { runCommand, BadRequest } from "../../dist/server/http/commands.js";

const pin = (c) => { c.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["fake"], shakedown: ["fake"] }; };
const pending = (w) => w.g.db.all("decisions.pending");
const resolvedEvents = (w) => w.g.db.all("events.all").map(rowToEvent).filter((e) => e.kind === "decision.resolved");
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
/** The decision was resolved with `outcome`, and both its row and its event say `via`. */
function answered(w, decisionId, outcome, via) {
  const row = w.g.db.get("decisions.byId", { id: decisionId });
  assert.deepEqual([row.status, row.outcome, row.via], ["resolved", outcome, via]);
  const ev = resolvedEvents(w).find((e) => e.payload.decision_id === decisionId);
  assert.equal(ev.payload.via, via, "the event carries it");
}
/** Run a scenario twice: saying nothing ("command") and as the page. */
const both = (name, scenario) => { for (const via of [undefined, "page"]) test(`${name} (${via ?? "not said"})`, () => scenario(via === undefined ? {} : { via }, via ?? "command")); };

test("viaOf reads the caller's word and falls back to command", () => {
  assert.equal(viaOf({}), "command"); assert.equal(viaOf({ via: "page" }), "page"); assert.equal(viaOf({ via: "conversation" }), "conversation");
});

both("a moon set adrift, answered by a reply", async (extra, via) => {
  const w = await worldWithMoon("crash-midrun", pin);
  await sendDelivery(w.g, { taskId: "T1" });
  const [d] = pending(w); assert.equal(d.target_id, "T1");
  replyMoon(w.g, { taskId: "T1", note: "try again", ...extra });
  answered(w, d.id, "reply", via);
  finish(w);
});

both("a main-tree question on a moon, answered mine", async (extra, via) => {
  const w = await worldWithMoon("happy", pin);
  const moon = loadMoon(w.g, "T1");
  append(w.g.db, { kind: "decision.opened", ...moonScope(w.g, moon), payload: { kind: "main_tree_changed", target_kind: "moon", target_id: "T1", reasoning: "changed" } });
  const [d] = pending(w);
  answerQuestion(w.g, { decisionId: d.id, answer: "mine", ...extra });
  answered(w, d.id, "mine", via);
  finish(w);
});

both("a map waiting for approval, answered by approving it", async (extra, via) => {
  const w = await worldWithStreams([], { map: true, patch: pin });
  scriptMap(w, w.systemId, mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] }));
  await drawMap(w.g, { systemId: w.systemId });
  const [d] = pending(w); assert.equal(d.kind, "approve_map");
  approveMap(w.g, { systemId: w.systemId, ...extra });
  answered(w, d.id, "approved", via);
  finish(w);
});

both("two surveys turned away, answered by sending a third", async (extra, via) => {
  const w = await worldWithStreams([{ id: "a", survey: true, moons: [] }], pin);
  scriptSurvey(w, "a", surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01", { touch: ["docs/outside.md"] }) }] }));
  await sendSurvey(w.g, { planetId: w.planetOf("a") }); await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const [d] = pending(w); assert.equal(d.kind, "survey_rejected");
  chart(w, "a", [{ id: "a.01" }]);
  const third = await sendSurvey(w.g, { planetId: w.planetOf("a"), ...extra });
  assert.equal(third.outcome, "charted");
  answered(w, d.id, "resent", via);
  finish(w);
});

both("two shakedown replies turned away, answered by running it again", async (extra, via) => {
  const w = await deliveredWorld(undefined, pin);
  scriptShakedown(w, w.systemId, shakedownReply({ status: "PROBLEMS", overview: "Nothing blocks." }));
  const run = (more = {}) => runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20, ...more });
  await run(); await run();
  const [d] = pending(w); assert.equal(d.kind, "shakedown_rejected");
  scriptShakedown(w, w.systemId, shakedownReply());
  const third = await run(extra);
  assert.equal(third.outcome, "passed");
  answered(w, d.id, "rerun", via);
  finish(w);
});

test("an older decision.resolved without via replays to NULL", async () => {
  const w = await worldWithMoon("happy", pin);
  const moon = loadMoon(w.g, "T1");
  append(w.g.db, { kind: "decision.opened", ...moonScope(w.g, moon), payload: { kind: "main_tree_changed", target_kind: "moon", target_id: "T1", reasoning: "changed" } });
  const [d] = pending(w);
  append(w.g.db, { kind: "decision.resolved", ...moonScope(w.g, moon), payload: { decision_id: d.id, outcome: "mine" } });
  assert.equal(w.g.db.get("decisions.byId", { id: d.id }).via, null);
  rebuild(w.g.db);
  assert.equal(w.g.db.get("decisions.byId", { id: d.id }).via, null);
  finish(w);
});

test("over HTTP every command takes via, stores it where it answers a decision, and refuses a word it does not know", async () => {
  const w = await worldWithMoon("happy", pin);
  const moon = loadMoon(w.g, "T1");
  append(w.g.db, { kind: "decision.opened", ...moonScope(w.g, moon), payload: { kind: "main_tree_changed", target_kind: "moon", target_id: "T1", reasoning: "changed" } });
  const [d] = pending(w);
  await assert.rejects(runCommand(w.g, null, "decision.answer", { decisionId: d.id, answer: "mine", via: "telepathy" }), (e) => e instanceof BadRequest && /field 'via' has an invalid value/.test(e.message));
  assert.equal(pending(w).length, 1, "nothing was answered");
  const out = await runCommand(w.g, null, "decision.answer", { decisionId: d.id, answer: "mine", via: "page" });
  assert.equal(out.status, 200);
  answered(w, d.id, "mine", "page");
  // a command that answers nothing takes the field and ignores it
  const stop = await runCommand(w.g, null, "traffic.stop", { target: "galaxy", via: "conversation" });
  assert.equal(stop.status, 200);
  finish(w);
});
