import assert from "node:assert/strict";
import test from "node:test";
import { append, appendAll } from "../../dist/db/events.js";
import { dumpProjections, rebuild } from "../../dist/db/rebuild.js";
import { assignPlanet } from "../../dist/server/commands/assign.js";
import { clearMapTrouble, mapHistory, mapLine, mapView, setMapAside } from "../../dist/server/commands/map-state.js";
import { createSystem, mapActions, showSystem } from "../../dist/server/commands/system.js";
import { stopTraffic } from "../../dist/server/commands/traffic.js";
import { worldWithStreams } from "../fixtures/waterfall.mjs";

const stream = (id, dependsOn = []) => ({ id, mission: `mission ${id}`, territory: [`src/${id}/**`], dependsOn, provides: `provides ${id}` });
const scope = (w, voyageId) => ({ system_id: w.systemId, voyage_id: voyageId });
function launch(w, round = 1, ownerPid = process.pid) {
  const voyageId = `hq/${w.systemId}/map/${round}`;
  append(w.g.db, { kind: "voyage.launched", ...scope(w, voyageId), provider: "fake", payload: { role: "map", round, provider: "fake", worktree: "wt", owner_pid: ownerPid } });
  return voyageId;
}
function returned(w, voyageId) {
  append(w.g.db, { kind: "voyage.returned", ...scope(w, voyageId), payload: { role: "map", report: { status: "DRAWN", raw: "MAP: DRAWN\n" } } });
}
function drawn(w, voyageId, streams, overview = "overview", notes = []) {
  return append(w.g.db, { kind: "map.drawn", system_id: w.systemId, payload: { voyage_id: voyageId, streams, overview, notes } });
}
function rejected(w, voyageId, kind, findings) {
  return append(w.g.db, { kind: "map.rejected", system_id: w.systemId, payload: { voyage_id: voyageId, kind, findings } });
}
function stable(w) { const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before); }
async function withWorld(run) { const w = await worldWithStreams([], { map: true }); try { await run(w); stable(w); } finally { w.cleanup(); } }

test("1. a new system has no map and preserves who supplies it", () => withWorld((w) => {
  const view = mapView(w.g, w.systemId);
  assert.deepEqual([view.status, view.voyage_id, view.streams, view.map_from, view.discarded, mapLine(view)], ["none", null, [], "orchestrator", false, "no map yet"]);
  const hand = createSystem(w.g, { slug: "hand", title: "Hand", brief: "brief", byHand: true });
  assert.equal(mapView(w.g, hand.systemId).map_from, "hand");
}));

test("2. an open drawing reports its provider and stale process", () => withWorld((w) => {
  const first = launch(w); let view = mapView(w.g, w.systemId);
  assert.deepEqual([view.status, view.voyage_id, view.provider, view.stale, mapLine(view)], ["drawing", first, "fake", false, "drawing the map (fake)"]);
  append(w.g.db, { kind: "voyage.event", ...scope(w, first), payload: { event: { kind: "text" } } });
  assert.equal(mapView(w.g, w.systemId).status, "drawing");
  append(w.g.db, { kind: "voyage.recalled", ...scope(w, first), payload: {} });
  launch(w, 2, 2147483646); view = mapView(w.g, w.systemId); assert.equal(view.stale, true);
}));

test("2b. a standing split is included in unfinished map lines only", () => withWorld((w) => {
  const base = mapView(w.g, w.systemId);
  const split = { kept: ["a", "b"], note: null, prospect: null };
  for (const [status, extra] of [
    ["failed", { findings: ["timeout"] }],
    ["rejected", { findings: ["two streams share src/x"] }],
    ["questions", { findings: ["which one?"] }],
    ["drawing", { provider: "fake" }],
  ]) {
    const withoutSplit = { ...base, status, ...extra, split: null };
    const withSplit = { ...withoutSplit, split };
    assert.equal(mapLine(withSplit), `${mapLine(withoutSplit)} (split: keeps a, b)`);
  }
  assert.equal(mapLine({ ...base, status: "ready", split }), "map ready for approval");
  assert.equal(mapLine({ ...base, status: "approved", split }), "map approved");
}));

test("3. a drawn map has ordered streams, stages, overview and notes", () => withWorld((w) => {
  const id = launch(w); returned(w, id); drawn(w, id, [stream("a"), stream("b", ["a"]), stream("c", ["a", "b", "missing"])], "the whole", ["ask"]);
  const view = mapView(w.g, w.systemId);
  assert.deepEqual(view.streams.map((x) => [x.id, x.stage]), [["a", 1], ["b", 2], ["c", 3]]);
  assert.deepEqual([view.status, view.overview, view.notes, mapLine(view)], ["ready", "the whole", ["ask"], "map ready for approval"]);
}));

test("4. check findings, questions and consecutive rejections are readable", () => withWorld((w) => {
  const id = launch(w); returned(w, id); rejected(w, id, "check", ["first"]);
  let view = mapView(w.g, w.systemId); assert.deepEqual([view.status, view.findings, view.rejectionsInARow, mapLine(view)], ["rejected", ["first"], 1, "map rejected: first"]);
  rejected(w, id, "check", ["second"]); assert.equal(mapView(w.g, w.systemId).rejectionsInARow, 2);
  view = mapView(w.g, w.systemId);
  assert.deepEqual([view.status, view.findings, mapLine(view)], ["rejected", ["second"], "map rejected: second"]);
  append(w.g.db, { kind: "map.set_aside", system_id: w.systemId, payload: { outcome: "redrawn" } });
  view = mapView(w.g, w.systemId);
  assert.deepEqual([view.status, view.rejectionsInARow, mapLine(view)], ["none", 0, "no map yet"]);
  rejected(w, id, "questions", ["which one?"]); view = mapView(w.g, w.systemId);
  assert.deepEqual([view.status, view.rejectionsInARow, mapLine(view)], ["questions", 0, "the orchestrator has questions: which one?"]);
  drawn(w, id, []); assert.equal(mapView(w.g, w.systemId).rejectionsInARow, 0);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "map ready for approval");
}));

test("5. the newest map fact wins when a drawing fails", () => withWorld((w) => {
  const first = launch(w); append(w.g.db, { kind: "voyage.adrift", ...scope(w, first), payload: { reason: "bad output" } });
  let view = mapView(w.g, w.systemId); assert.deepEqual([view.status, view.findings, mapLine(view)], ["failed", ["bad output"], "the drawing failed: bad output"]);
  drawn(w, first, [stream("a")]); assert.equal(mapView(w.g, w.systemId).status, "ready");
  assert.equal(mapLine(mapView(w.g, w.systemId)), "map ready for approval");
  const second = launch(w, 2); append(w.g.db, { kind: "voyage.adrift", ...scope(w, second), payload: { reason: "again" } });
  assert.equal(mapView(w.g, w.systemId).status, "failed");
  assert.equal(mapLine(mapView(w.g, w.systemId)), "the drawing failed: again");
}));

test("6. fuel and recall endings leave the prior map fact standing", () => withWorld((w) => {
  const first = launch(w); append(w.g.db, { kind: "voyage.out_of_fuel", ...scope(w, first), payload: {} });
  assert.deepEqual([mapView(w.g, w.systemId).status, mapView(w.g, w.systemId).ended], ["none", "out_of_fuel"]);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "no map yet");
  const second = launch(w, 2); append(w.g.db, { kind: "voyage.recalled", ...scope(w, second), payload: {} });
  assert.equal(mapView(w.g, w.systemId).ended, "recalled");
  assert.equal(mapLine(mapView(w.g, w.systemId)), "no map yet");
  launch(w, 3); assert.equal(mapView(w.g, w.systemId).ended, null);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "drawing the map (fake)");
  const prior = { ...w, systemId: createSystem(w.g, { slug: "prior", title: "Prior", brief: "brief" }).systemId };
  rejected(prior, "v", "check", ["F1"]);
  const fuel = launch(prior);
  append(w.g.db, { kind: "voyage.out_of_fuel", ...scope(prior, fuel), payload: {} });
  let view = mapView(w.g, prior.systemId);
  assert.deepEqual([view.status, view.findings, view.ended, mapLine(view)], ["rejected", ["F1"], "out_of_fuel", "map rejected: F1"]);
  const recall = launch(prior, 2);
  append(w.g.db, { kind: "voyage.recalled", ...scope(prior, recall), payload: {} });
  view = mapView(w.g, prior.systemId);
  assert.deepEqual([view.status, view.findings, view.ended, mapLine(view)], ["rejected", ["F1"], "recalled", "map rejected: F1"]);
  launch(prior, 3);
  view = mapView(w.g, prior.systemId);
  assert.deepEqual([view.status, view.ended, mapLine(view)], ["drawing", null, "drawing the map (fake)"]);
}));

test("7. approval reports stages, edits and assigned planets", () => withWorld((w) => {
  const streams = [stream("a"), stream("b", ["a"])];
  append(w.g.db, { kind: "map.approved", system_id: w.systemId, payload: { voyage_id: null, streams, overview: "final", edited: true } });
  let view = mapView(w.g, w.systemId); assert.deepEqual([view.status, view.edited, view.assigned, mapLine(view)], ["approved", true, 0, "map approved, 0 of 2 planets assigned"]);
  assert.deepEqual(view.streams.map((s) => [s.id, s.stage]), [["a", 1], ["b", 2]]);
  assert.deepEqual(view.streams.map((s) => [s.mission, s.territory, s.dependsOn, s.provides]), streams.map((s) => [s.mission, s.territory, s.dependsOn, s.provides]));
  assert.deepEqual([view.overview, view.voyage_id], ["final", null]);
  assignPlanet(w.g, { systemId: w.systemId, streamId: "a", mission: "a", territory: [], byHand: true });
  view = mapView(w.g, w.systemId); assert.equal(view.assigned, 1);
  assert.equal(mapLine(view), "map approved, 1 of 2 planets assigned");
  assignPlanet(w.g, { systemId: w.systemId, streamId: "b", mission: "b", territory: [], byHand: true });
  assert.equal(mapLine(mapView(w.g, w.systemId)), "map approved");
  assignPlanet(w.g, { systemId: w.systemId, streamId: "other", mission: "other", territory: [], byHand: true });
  assert.equal(mapView(w.g, w.systemId).assigned, 2);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "map approved");
}));

test("8. discard stands until another drawing is sent", () => withWorld((w) => {
  const id = launch(w); returned(w, id); drawn(w, id, []);
  append(w.g.db, { kind: "map.set_aside", system_id: w.systemId, payload: { outcome: "discarded" } });
  assert.deepEqual([mapView(w.g, w.systemId).status, mapView(w.g, w.systemId).discarded], ["none", true]);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "no map yet");
  const next = launch(w, 2); assert.equal(mapView(w.g, w.systemId).discarded, false);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "drawing the map (fake)");
  append(w.g.db, { kind: "voyage.recalled", ...scope(w, next), payload: {} }); assert.equal(mapView(w.g, w.systemId).discarded, false);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "no map yet");
}));

test("8b. discarding a failed drawing stands too, until another drawing is sent", () => withWorld((w) => {
  const failed = launch(w);
  append(w.g.db, { kind: "voyage.adrift", ...scope(w, failed), payload: { reason: "boom" } });
  appendAll(w.g.db, () => setMapAside(w.g, w.systemId, "discarded", "command"));
  const view = mapView(w.g, w.systemId);
  assert.deepEqual([view.status, view.discarded], ["none", true]);
  assert.equal(w.g.db.get("voyages.byId", { id: failed }).status, "superseded");
  launch(w, 2);
  assert.equal(mapView(w.g, w.systemId).discarded, false);
}));

test("9. an unrecorded return is cleared by its result or being set aside", () => withWorld((w) => {
  const first = launch(w); returned(w, first); assert.equal(mapView(w.g, w.systemId).unrecorded, true);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "no map yet");
  rejected(w, first, "check", []); assert.equal(mapView(w.g, w.systemId).unrecorded, false);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "map rejected");
  const second = launch(w, 2); returned(w, second); assert.equal(mapView(w.g, w.systemId).unrecorded, true);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "map rejected");
  append(w.g.db, { kind: "map.set_aside", system_id: w.systemId, payload: { outcome: "discarded" } }); assert.equal(mapView(w.g, w.systemId).unrecorded, false);
  assert.equal(mapLine(mapView(w.g, w.systemId)), "no map yet");
  const recorded = { ...w, systemId: createSystem(w.g, { slug: "recorded", title: "Recorded", brief: "brief" }).systemId };
  const third = launch(recorded);
  returned(recorded, third);
  drawn(recorded, third, []);
  const view = mapView(w.g, recorded.systemId);
  assert.deepEqual([view.status, view.unrecorded, mapLine(view)], ["ready", false, "map ready for approval"]);
}));

test("10. drawing history keeps only unanswered facts since discard", () => withWorld((w) => {
  drawn(w, "v1", [stream("a")], "M1"); append(w.g.db, { kind: "map.set_aside", system_id: w.systemId, payload: { outcome: "redrawn", note: "N" } }); rejected(w, "v2", "check", ["F"]);
  assert.deepEqual(mapHistory(w.g, w.systemId), { lastMap: { overview: "M1", streams: [stream("a")] }, note: "N", findings: ["F"], questions: [], split: null });
  drawn(w, "v3", [], "M2"); assert.deepEqual(mapHistory(w.g, w.systemId).findings, []);
  rejected(w, "v3", "questions", ["Q"]); assert.deepEqual(mapHistory(w.g, w.systemId).questions, ["Q"]);
  append(w.g.db, { kind: "map.set_aside", system_id: w.systemId, payload: { outcome: "discarded" } }); assert.deepEqual(mapHistory(w.g, w.systemId), { lastMap: null, note: null, findings: [], questions: [], split: null });
  drawn(w, "v4", [stream("b")], "M3"); assert.equal(mapHistory(w.g, w.systemId).lastMap.overview, "M3");
}));

test("11. clearing map trouble supersedes failures and resolves only map decisions", () => withWorld((w) => {
  const id = launch(w); append(w.g.db, { kind: "voyage.adrift", ...scope(w, id), payload: { reason: "x" } });
  const second = launch(w, 2); append(w.g.db, { kind: "voyage.adrift", ...scope(w, second), payload: { reason: "y" } });
  for (const kind of ["map_failed", "approve_map", "main_tree_changed"]) append(w.g.db, { kind: "decision.opened", system_id: w.systemId, payload: { kind, target_kind: "system", target_id: w.systemId, reasoning: kind } });
  const decisionIds = w.g.db.all("decisions.pendingByTarget", { target_id: w.systemId }).filter((decision) => decision.kind !== "main_tree_changed").map((decision) => decision.id);
  const other = createSystem(w.g, { slug: "other", title: "Other", brief: "brief" });
  append(w.g.db, { kind: "decision.opened", system_id: other.systemId, payload: { kind: "map_failed", target_kind: "system", target_id: other.systemId, reasoning: "other" } });
  const events = clearMapTrouble(w.g, w.systemId, "redrawn", "page");
  assert.deepEqual(events.map((event) => event.kind), ["voyage.superseded", "voyage.superseded", "decision.resolved", "decision.resolved"]);
  assert.deepEqual(events.map(({ kind, voyage_id, payload }) => ({ kind, voyage_id, payload })), [
    { kind: "voyage.superseded", voyage_id: id, payload: {} },
    { kind: "voyage.superseded", voyage_id: second, payload: {} },
    { kind: "decision.resolved", voyage_id: undefined, payload: { decision_id: decisionIds[0], outcome: "redrawn", via: "page" } },
    { kind: "decision.resolved", voyage_id: undefined, payload: { decision_id: decisionIds[1], outcome: "redrawn", via: "page" } },
  ]);
  assert.equal(events.every((event) => event.system_id === w.systemId), true);
  appendAll(w.g.db, () => events); assert.equal(mapView(w.g, w.systemId).status, "none");
  assert.deepEqual(w.g.db.all("decisions.pendingByTarget", { target_id: w.systemId }).map((d) => d.kind), ["main_tree_changed"]);
  assert.deepEqual(w.g.db.all("decisions.pendingByTarget", { target_id: other.systemId }).map((d) => d.kind), ["map_failed"]);
}));

test("12. setting a map aside records only when something stands", () => withWorld((w) => {
  assert.deepEqual(setMapAside(w.g, w.systemId, "discarded", "command"), []); assert.deepEqual(setMapAside(w.g, w.systemId, "by_hand", "command"), []);
  assert.deepEqual(setMapAside(w.g, w.systemId, "redrawn", "command", "  note  ")[0].payload, { outcome: "redrawn", note: "note" });
  assert.deepEqual(setMapAside(w.g, w.systemId, "redrawn", "command", "  ")[0].payload, { outcome: "redrawn" });
  const id = launch(w); append(w.g.db, { kind: "voyage.out_of_fuel", ...scope(w, id), payload: {} });
  const events = setMapAside(w.g, w.systemId, "discarded", "command"); assert.equal(events[0].kind, "map.set_aside"); appendAll(w.g.db, () => events); assert.equal(mapView(w.g, w.systemId).discarded, true);
  const waiting = createSystem(w.g, { slug: "waiting", title: "Waiting", brief: "brief" }); const at = { ...w, systemId: waiting.systemId };
  drawn(at, "v", [stream("a")]); append(w.g.db, { kind: "decision.opened", system_id: waiting.systemId, payload: { kind: "approve_map", target_kind: "system", target_id: waiting.systemId, reasoning: "approve" } });
  assert.deepEqual(setMapAside(w.g, waiting.systemId, "discarded", "command").map((event) => event.kind), ["map.set_aside", "decision.resolved"]);
}));

test("13. map actions follow state, assignment, decisions and ground stops", () => withWorld((w) => {
  assert.deepEqual(mapActions(w.g, w.systemId), ["draw_map"]);
  const make = (slug, brief = "brief") => ({ ...w, systemId: createSystem(w.g, { slug, title: slug, brief }).systemId });
  assert.deepEqual(mapActions(w.g, make("blank", "").systemId), []);
  const id = launch(w); assert.deepEqual(mapActions(w.g, w.systemId), []);
  append(w.g.db, { kind: "voyage.recalled", ...scope(w, id), payload: {} });
  const stale = launch(w, 2, 2147483646); assert.deepEqual(mapActions(w.g, w.systemId), ["draw_map"]);
  append(w.g.db, { kind: "voyage.returned", ...scope(w, stale), payload: { role: "map", report: {} } }); drawn(w, stale, [stream("a")]);
  assert.deepEqual(mapActions(w.g, w.systemId), ["redraw_map", "approve_map", "discard_map"]);
  stopTraffic(w.g, { target: "system", id: w.systemId }); assert.deepEqual(mapActions(w.g, w.systemId), []);

  const checks = make("checks"); rejected(checks, "v", "check", ["F"]); assert.deepEqual(mapActions(w.g, checks.systemId), ["draw_map", "redraw_map", "discard_map"]);
  rejected(checks, "v", "questions", ["Q"]); assert.deepEqual(mapActions(w.g, checks.systemId), ["draw_map", "redraw_map", "discard_map"]);
  const failed = make("failed"); const failedId = launch(failed); append(w.g.db, { kind: "voyage.adrift", ...scope(failed, failedId), payload: { reason: "x" } }); assert.deepEqual(mapActions(w.g, failed.systemId), ["draw_map", "discard_map"]);
  const fuel = make("fuel"); const fuelId = launch(fuel); append(w.g.db, { kind: "voyage.out_of_fuel", ...scope(fuel, fuelId), payload: {} }); assert.deepEqual(mapActions(w.g, fuel.systemId), ["draw_map", "discard_map"]);
  append(w.g.db, { kind: "map.set_aside", system_id: fuel.systemId, payload: { outcome: "discarded" } }); assert.deepEqual(mapActions(w.g, fuel.systemId), ["draw_map"]);

  const approved = make("approved"); append(w.g.db, { kind: "map.approved", system_id: approved.systemId, payload: { voyage_id: null, streams: [stream("a"), stream("b")], overview: "o", edited: false } });
  assignPlanet(w.g, { systemId: approved.systemId, streamId: "a", mission: "a", territory: [], byHand: true }); assert.deepEqual(mapActions(w.g, approved.systemId), ["approve_map"]);
  stopTraffic(w.g, { target: "system", id: approved.systemId }); assert.deepEqual(mapActions(w.g, approved.systemId), ["approve_map"]);
  assignPlanet(w.g, { systemId: approved.systemId, streamId: "b", mission: "b", territory: [], byHand: true }); assert.deepEqual(mapActions(w.g, approved.systemId), []);

  const hand = make("assigned"); assignPlanet(w.g, { systemId: hand.systemId, streamId: "a", mission: "a", territory: [], byHand: true }); assert.deepEqual(mapActions(w.g, hand.systemId), []);
  const changed = make("changed"); rejected(changed, "v", "check", ["F"]); append(w.g.db, { kind: "decision.opened", system_id: changed.systemId, payload: { kind: "main_tree_changed", target_kind: "system", target_id: changed.systemId, reasoning: "changed" } }); assert.deepEqual(mapActions(w.g, changed.systemId), ["discard_map"]);
  const stopped = make("stopped"); stopTraffic(w.g, { target: "system", id: stopped.systemId }); assert.deepEqual(mapActions(w.g, stopped.systemId), []);
}));

test("14. system view includes map actions and Fleet HQ's state line without changing hq", () => withWorld((w) => {
  let shown = showSystem(w.g, w.systemId); assert.deepEqual([shown.map.status, shown.map_actions, shown.hq_line], ["none", ["draw_map"], "no map yet"]); assert.deepEqual(shown.hq, { delivered: 0, streams: 0 });
  assignPlanet(w.g, { systemId: w.systemId, streamId: "a", mission: "a", territory: [], byHand: true });
  shown = showSystem(w.g, w.systemId); assert.equal(shown.hq_line, "0 of 1 streams delivered"); assert.deepEqual(shown.hq, { delivered: 0, streams: 1 });
  stopTraffic(w.g, { target: "system", id: w.systemId }); assert.equal(showSystem(w.g, w.systemId).hq_line, "ground stop");
  const half = createSystem(w.g, { slug: "half", title: "Half", brief: "brief" }); append(w.g.db, { kind: "map.approved", system_id: half.systemId, payload: { voyage_id: null, streams: [stream("a"), stream("b")], overview: "o", edited: false } });
  assignPlanet(w.g, { systemId: half.systemId, streamId: "a", mission: "a", territory: [], byHand: true }); assert.equal(showSystem(w.g, half.systemId).hq_line, "map approved, 1 of 2 planets assigned");
}));
