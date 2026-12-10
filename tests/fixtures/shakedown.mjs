// Shakedowns for tests: the text the orchestrator replies with after reading a whole system.

/**
 * One finding block's text.
 *   severity      "blocking" (default) or "note"
 *   where         paths (joined with commas)
 *   ways          the ways forward, one `- ` line each
 *   drop          fields to leave out: "severity", "title", "where", "what", "implications", "ways", "recommended"
 */
export function finding(n, { severity = "blocking", title = `finding ${n}`, where = [], what = "w", implications = "", ways = ["a way"], recommended = "", drop = [] } = {}) {
  const has = (name) => !drop.includes(name);
  return [
    `=== FINDING ${n} ===`,
    ...(has("severity") ? [`Severity: ${severity}`] : []),
    ...(has("title") ? [`Title: ${title}`] : []),
    ...(has("where") ? [`Where: ${where.join(", ")}`] : []),
    ...(has("what") ? ["What:", what] : []),
    ...(has("implications") ? ["Implications:", implications] : []),
    ...(has("ways") ? ["Ways forward:", ...ways.map((way) => `- ${way}`)] : []),
    ...(has("recommended") ? [`Recommended: ${recommended}`] : []),
    "=== END FINDING ===",
  ].join("\n");
}

/** The reply text. findings: block texts (from finding). status null leaves the status line out. */
export function shakedownReply({ status = "PASSED", overview = "overview", findings = [] } = {}) {
  return [
    ...(status ? [`SHAKEDOWN: ${status}`, ""] : []),
    "=== OVERVIEW ===", overview, "",
    ...findings.flatMap((block) => [block, ""]),
  ].join("\n");
}
