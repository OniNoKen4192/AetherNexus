// Courses for tests: the text the orchestrator replies with.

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
