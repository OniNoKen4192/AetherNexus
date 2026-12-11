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

test("3. unknown and still-out expeditions have no returned facts", () => withWorld((w) => {
  assert.throws(() => expeditionFacts(w.g, "E-404"), /expedition 'E-404' has not returned/);
  assert.throws(() => expeditionFacts(w.g, w.expedition.id), new RegExp(`expedition '${w.expedition.id}' has not returned`));
}));
