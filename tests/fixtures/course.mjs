// Courses for tests: the text the orchestrator replies with.

import fs from "node:fs";
import path from "node:path";
import { append } from "../../dist/db/events.js";
import { putBackProspect } from "../../dist/server/commands/expedition.js";
import { sentWorld } from "./frontier.mjs";

/** Write the fake provider's course reply for one round, or its default reply. */
export function scriptCourse(w, reply, { round, extra } = {}) {
  const name = round === undefined ? "course.json" : `course-${round}.json`;
  const script = { name: round === undefined ? "course" : `course-${round}`, role: "course", steps: [{ done: { course: reply } }], ...extra };
  fs.writeFileSync(path.join(w.scriptsDir, name), JSON.stringify(script));
  return name;
}

/** An expedition whose first prospect landed on the fixture system and whose second was put back. */
export async function returnedWorld(patch) {
  const w = await sentWorld(["p1", "p2"], patch);
  append(w.g.db, { kind: "prospect.opened", system_id: w.systemId, payload: { id: "p1", expedition_id: "E-1", via: "command" } });
  append(w.g.db, { kind: "system.landed", system_id: w.systemId,
    payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } });
  putBackProspect(w.g, { id: "p2", note: "not now" });
  return w;
}

/** One sector block's text. `title` or `goal` given as null leaves that line out. */
export function courseSector(id, { title = `Sector ${id}`, goal = `the goal of ${id}` } = {}) {
  return [
    `=== SECTOR ${id} ===`,
    ...(title !== null ? [`Title: ${title}`] : []),
    ...(goal !== null ? ["Goal:", goal] : []),
    "=== END SECTOR ===",
  ].join("\n");
}

/**
 * One prospect block's text.
 *   title, purpose   null leaves the line out
 *   sector           a sector id or "none"; left out, the block has no Sector line
 *   buildsOn         prospect ids ([] → `none`); left out, the block has no Builds on line
 */
export function courseProspect(id, { title = `Prospect ${id}`, purpose = `build ${id}`, sector, buildsOn } = {}) {
  return [
    `=== PROSPECT ${id} ===`,
    ...(title !== null ? [`Title: ${title}`] : []),
    ...(purpose !== null ? ["Purpose:", purpose, ""] : []),
    ...(sector !== undefined ? [`Sector: ${sector}`] : []),
    ...(buildsOn !== undefined ? [`Builds on: ${buildsOn.length ? buildsOn.join(", ") : "none"}`] : []),
    "=== END PROSPECT ===",
  ].join("\n");
}

/**
 * The reply text. sectors, prospects: block texts (from courseSector, courseProspect).
 *   status      null leaves the status line out
 *   overview    null leaves the block out
 *   expedition  { prospects: string[], why? }; without `why` the block has no Why line
 * debrief, expedition and questions left out write nothing; an empty drops or order list writes no block.
 */
export function courseReply({ status = "PLOTTED", debrief, overview = "what changes", sectors = [], prospects = [], drops = [], order = [], expedition, questions } = {}) {
  return [
    ...(status ? [`COURSE: ${status}`, ""] : []),
    ...(debrief !== undefined ? ["=== DEBRIEF ===", debrief, ""] : []),
    ...(overview !== null ? ["=== OVERVIEW ===", overview, ""] : []),
    ...sectors.flatMap((block) => [block, ""]),
    ...prospects.flatMap((block) => [block, ""]),
    ...(drops.length ? ["=== DROP ===", ...drops, ""] : []),
    ...(order.length ? ["=== ORDER ===", ...order, ""] : []),
    ...(expedition !== undefined ? ["=== EXPEDITION ===", ...expedition.prospects, ...(expedition.why !== undefined ? [`Why: ${expedition.why}`] : []), ""] : []),
    ...(questions !== undefined ? ["=== QUESTIONS ===", questions, ""] : []),
  ].join("\n");
}
