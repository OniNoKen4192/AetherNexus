// Maps for tests: the text the orchestrator replies with, and fake-provider scripts that return it.
import fs from "node:fs";
import path from "node:path";
import { chart } from "./survey.mjs";

/**
 * One stream block's text.
 *   territory  globs (default: src/<id>/**)
 *   provides   what the stream promises (default: `what <id> exports`; say "nothing" to test an empty promise)
 *   deps       stream ids for "Depends on" (none → `none`)
 *   drop       fields to leave out: "mission", "territory", "dependsOn", "provides"
 */
export function mapStream(id, { mission = `do ${id}`, territory = [`src/${id}/**`], deps = [], provides = `what ${id} exports`, drop = [] } = {}) {
  const has = (name) => !drop.includes(name);
  return [
    `=== STREAM ${id} ===`,
    ...(has("mission") ? ["Mission:", mission, ""] : []),
    ...(has("territory") ? ["Territory:", ...territory.map((glob) => `- ${glob}`), ""] : []),
    ...(has("dependsOn") ? [`Depends on: ${deps.length ? deps.join(", ") : "none"}`, ""] : []),
    ...(has("provides") ? ["Provides:", provides] : []),
    "=== END STREAM ===",
  ].join("\n");
}

/**
 * The reply text. streams: block texts (from mapStream).
 *   brief     text for a `=== BRIEF ===` block before the overview
 *   split     { keep: string[], reason } for a `=== SPLIT ===` suggestion
 *   prospect  { id, title?, purpose?, buildsOn?: "this" | "none" } for the prospect block of a split map
 * Left out, each writes nothing.
 */
export function mapReply({ status = "DRAWN", overview = "overview", streams = [], questions, brief, split, prospect } = {}) {
  return [
    ...(status ? [`MAP: ${status}`, ""] : []),
    ...(brief !== undefined ? ["=== BRIEF ===", brief, ""] : []),
    "=== OVERVIEW ===", overview, "",
    ...streams.flatMap((block) => [block, ""]),
    ...(split !== undefined ? ["=== SPLIT ===", `Keep: ${split.keep.join(", ")}`, `Reason: ${split.reason ?? ""}`, ""] : []),
    ...(prospect !== undefined ? [`=== PROSPECT ${prospect.id} ===`, `Title: ${prospect.title ?? "The rest"}`, "Purpose:", prospect.purpose ?? "what is left", "", `Builds on: ${prospect.buildsOn ?? "none"}`, "=== END PROSPECT ===", ""] : []),
    ...(questions !== undefined ? ["=== QUESTIONS ===", questions, ""] : []),
  ].join("\n");
}

/** Write a map script that answers with `reply` into the world's own scripts folder (default name: map-<system-id>). */
export function scriptMap(w, systemId, reply, name = `map-${systemId}`, extra = {}) {
  fs.writeFileSync(path.join(w.scriptsDir, `${name}.json`), JSON.stringify({
    name, role: "map", steps: [{ usage: { input_tokens: 1200, output_tokens: 500 } }, { done: { map: reply } }], ...extra,
  }));
  return name;
}

/**
 * A map of `streams` ({ id, deps?, tasks? }[]) for the system, plus, per stream, a survey that charts its tasks
 * (default: one task `<id>.01`) and an implement script per task, so a whole waterfall runs on the fake provider.
 * Each stream's territory is `src/<id>/**`. The reply carries a brief, so it serves a prospect's system too. Returns the reply text.
 */
export function drawnWorld(w, systemId, streams) {
  // The brief is what a system opened from a prospect must be told; a hand-made system's map ignores the block.
  const reply = mapReply({
    brief: `Build ${streams.map((stream) => stream.id).join(", ")}.`,
    overview: `${streams.length} ${streams.length === 1 ? "stream" : "streams"}.`,
    streams: streams.map((stream) => mapStream(stream.id, { deps: stream.deps ?? [], provides: `src/${stream.id}/ and what it exports` })),
  });
  scriptMap(w, systemId, reply);
  for (const stream of streams) chart(w, stream.id, stream.tasks ?? [{ id: `${stream.id}.01` }]);
  return reply;
}
