import assert from "node:assert/strict";
import test from "node:test";
import { append } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { createSystem } from "../../dist/server/commands/system.js";
import { expeditionFacts, factsText } from "../../dist/server/commands/expedition-facts.js";
import { sentWorld } from "../fixtures/frontier.mjs";

let findingNumber = 0;
const finding = (severity, title) => ({ n: ++findingNumber, severity, title, where: [], what: "what", implications: "implications", waysForward: [], recommended: "recommendation" });
function reviewed(w, system_id, findings) { append(w.g.db, { kind: "system.reviewed", system_id, payload: { round: 1, result: "problems", hq_sha: "h", galaxy_sha: "g", overview: "review", findings, voyage_id: null } }); }
function landed(w, system_id, overruled, note = undefined, ts = "2026-12-05T00:00:00.000Z") { append(w.g.db, { kind: "system.landed", system_id, ts, payload: { via: "merge", overruled, ...(note === undefined ? {} : { note }) } }); }
function usage(w, system_id, voyage_id, provider, input, output) {
  append(w.g.db, { kind: "voyage.launched", system_id, voyage_id, provider, payload: { role: "map", round: 1, provider, owner_pid: process.pid } });
  append(w.g.db, { kind: "voyage.event", system_id, voyage_id, payload: { event: { kind: "usage", data: { input_tokens: input, output_tokens: output } } } });
}
async function withWorld(run) { const w = await sentWorld(["p1", "p2", "p3"]); try { await run(w); const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); } finally { w.cleanup(); } }

test("1-2. returned expedition facts preserve outcomes, splits and provider usage", () => withWorld((w) => {
  const one = createSystem(w.g, { slug: "one", title: "One", brief: "one", byHand: true }).systemId;
  const three = createSystem(w.g, { slug: "three", title: "Three", brief: "three", byHand: true }).systemId;
  append(w.g.db, { kind: "prospect.opened", system_id: one, payload: { id: "p1" } }); append(w.g.db, { kind: "prospect.opened", system_id: three, payload: { id: "p3" } });
  const block = finding("blocking", "broken gate"); reviewed(w, one, [block, finding("note", "note one"), finding("note", "note two")]); landed(w, one, [block], "accepted risk");
  reviewed(w, three, []); landed(w, three, [], undefined, "2026-12-06T00:00:00.000Z");
  append(w.g.db, { kind: "prospect.put_back", payload: { id: "p2", expedition_id: w.expedition.id, note: "try later" } });
  append(w.g.db, { kind: "prospect.sighted", payload: { id: "p1-split", title: "Split trail", purpose: "follow it", split_from: "p1" } });
  usage(w, one, "usage/z", "zeta", 3, 4); usage(w, one, "usage/a1", "alpha", 5, 6); usage(w, one, "usage/a2", "alpha", 7, 8);
  append(w.g.db, { kind: "expedition.returned", ts: "2026-12-07T00:00:00.000Z", payload: { id: w.expedition.id } });
  const facts = expeditionFacts(w.g, w.expedition.id);
  assert.deepEqual(facts.prospects, [
    { id: "p1", title: "Title p1", outcome: "landed", landed: "2026-12-05T00:00:00.000Z", shakedown: "problems", overruled: [{ finding: "broken gate", note: "accepted risk" }], notes: 2 },
    { id: "p2", title: "Title p2", outcome: "put_back", note: "try later" },
    { id: "p3", title: "Title p3", outcome: "landed", landed: "2026-12-06T00:00:00.000Z", shakedown: "passed", overruled: [], notes: 0 },
  ]);
  assert.deepEqual(facts.splits, [{ from: "p1", sighted: "p1-split", title: "Split trail" }]);
  assert.deepEqual(facts.tokens, [{ provider: "alpha", input: 12, output: 14 }, { provider: "zeta", input: 3, output: 4 }]);
  const text = factsText(facts); for (const value of ["Title p1", "try later", "broken gate", "accepted risk", "alpha", "zeta"]) assert.match(text, new RegExp(value));
  assert.doesNotMatch(text, /[a-z]_[a-z]/);
}));

test("c01: returned expedition facts preserve the whole object", () => withWorld((w) => {
  const one = createSystem(w.g, { slug: "one-c01", title: "One", brief: "one", byHand: true }).systemId;
  const three = createSystem(w.g, { slug: "three-c01", title: "Three", brief: "three", byHand: true }).systemId;
  append(w.g.db, { kind: "prospect.opened", system_id: one, payload: { id: "p1" } });
  append(w.g.db, { kind: "prospect.opened", system_id: three, payload: { id: "p3" } });
  const block = finding("blocking", "broken gate");
  reviewed(w, one, [block, finding("note", "note one"), finding("note", "note two")]); landed(w, one, [block], "accepted risk");
  reviewed(w, three, []); landed(w, three, [], undefined, "2026-12-06T00:00:00.000Z");
  append(w.g.db, { kind: "prospect.put_back", payload: { id: "p2", expedition_id: w.expedition.id, note: "try later" } });
  append(w.g.db, { kind: "prospect.sighted", payload: { id: "p1-split", title: "Split trail", purpose: "follow it", split_from: "p1" } });
  usage(w, one, "c01/z", "zeta", 3, 4); usage(w, one, "c01/a1", "alpha", 5, 6); usage(w, one, "c01/a2", "alpha", 7, 8);
  const returned = "2026-12-07T00:00:00.000Z";
  append(w.g.db, { kind: "expedition.returned", ts: returned, payload: { id: w.expedition.id } });
  assert.deepEqual(expeditionFacts(w.g, w.expedition.id), {
    expedition_id: w.expedition.id,
    set_out: w.g.db.get("expeditions.byId", { id: w.expedition.id }).set_out_ts,
    returned,
    prospects: [
      { id: "p1", title: "Title p1", outcome: "landed", landed: "2026-12-05T00:00:00.000Z", shakedown: "problems", overruled: [{ finding: "broken gate", note: "accepted risk" }], notes: 2 },
      { id: "p2", title: "Title p2", outcome: "put_back", note: "try later" },
      { id: "p3", title: "Title p3", outcome: "landed", landed: "2026-12-06T00:00:00.000Z", shakedown: "passed", overruled: [], notes: 0 },
    ],
    splits: [{ from: "p1", sighted: "p1-split", title: "Split trail" }],
    tokens: [{ provider: "alpha", input: 12, output: 14 }, { provider: "zeta", input: 3, output: 4 }],
  });
}));

test("d01: token totals omit providers that used nothing and unrelated systems", () => withWorld((w) => {
  const landedSystem = createSystem(w.g, { slug: "landed-d01", title: "Landed", brief: "landed", byHand: true }).systemId;
  const putBackSystem = createSystem(w.g, { slug: "back-d01", title: "Back", brief: "back", byHand: true }).systemId;
  append(w.g.db, { kind: "prospect.opened", system_id: landedSystem, payload: { id: "p1" } });
  append(w.g.db, { kind: "prospect.opened", system_id: putBackSystem, payload: { id: "p2" } });
  reviewed(w, landedSystem, []); landed(w, landedSystem, []);
  append(w.g.db, { kind: "prospect.put_back", payload: { id: "p2", expedition_id: w.expedition.id } });
  const addUsage = (system_id, voyage_id, provider, data) => {
    append(w.g.db, { kind: "voyage.launched", system_id, voyage_id, provider, payload: { role: "map", round: 1, provider, owner_pid: process.pid } });
    if (data !== null) append(w.g.db, { kind: "voyage.event", system_id, voyage_id, payload: { event: { kind: "usage", data } } });
  };
  addUsage(landedSystem, "d01/nil", "nil", {});
  addUsage(landedSystem, "d01/quiet", "quiet", null);
  addUsage(landedSystem, "d01/zeta", "zeta", { input_tokens: 3, output_tokens: 4 });
  append(w.g.db, { kind: "voyage.event", system_id: landedSystem, voyage_id: "d01/zeta", payload: { event: { kind: "usage", data: { input_tokens: 10 } } } });
  addUsage(putBackSystem, "d01/beta", "beta", { input_tokens: 1, output_tokens: 2 });
  addUsage(w.systemId, "d01/alpha", "alpha", { input_tokens: 20, output_tokens: 30 });
  append(w.g.db, { kind: "expedition.returned", payload: { id: w.expedition.id } });
  assert.deepEqual(expeditionFacts(w.g, w.expedition.id).tokens, [
    { provider: "beta", input: 1, output: 2 },
    { provider: "zeta", input: 13, output: 4 },
  ]);
}));

test("d02: facts text uses exactly one nonempty line per fact", () => withWorld((w) => {
  const one = createSystem(w.g, { slug: "one-d02", title: "One", brief: "one", byHand: true }).systemId;
  append(w.g.db, { kind: "prospect.opened", system_id: one, payload: { id: "p1" } });
  const first = finding("blocking", "broken gate"); const second = finding("blocking", "unsafe latch");
  reviewed(w, one, [first, second, finding("note", "note one")]); landed(w, one, [first, second], "accepted risk");
  append(w.g.db, { kind: "prospect.put_back", payload: { id: "p2", expedition_id: w.expedition.id, note: "try later" } });
  append(w.g.db, { kind: "prospect.sighted", payload: { id: "p1-split-d02", title: "Split trail", purpose: "follow it", split_from: "p1" } });
  usage(w, one, "d02/alpha", "alpha", 5, 6);
  append(w.g.db, { kind: "expedition.returned", payload: { id: w.expedition.id } });
  const facts = expeditionFacts(w.g, w.expedition.id); const text = factsText(facts); const lines = text.split("\n");
  assert.equal(lines.length, 1 + facts.prospects.length + facts.splits.length + facts.tokens.length);
  assert.ok(lines.every((line) => line.length > 0));
  const landedLine = lines.find((line) => line.includes("Title p1"));
  assert.ok(landedLine.includes("broken gate")); assert.ok(landedLine.includes("unsafe latch")); assert.ok(landedLine.includes("accepted risk"));
  assert.doesNotMatch(text, /[a-z]_[a-z]/);
}));

test("3. unknown and still-out expeditions have no returned facts", () => withWorld((w) => {
  assert.throws(() => expeditionFacts(w.g, "E-404"), /expedition 'E-404' has not returned/);
  assert.throws(() => expeditionFacts(w.g, w.expedition.id), new RegExp(`expedition '${w.expedition.id}' has not returned`));
}));
