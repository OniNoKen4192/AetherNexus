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

// ---- worlds and scripts -------------------------------------------------------------------------------------------
import fs from "node:fs";
import path from "node:path";
import { landMoon, worldWithStreams } from "./waterfall.mjs";
import { sendTransfer } from "../../dist/server/commands/transfer.js";

/** A suite command that passes, and one that fails, each printing a line the tests look for. Run through the shell. */
export const GREEN_SUITE = `node -e "console.log('suite: all green')"`;
export const RED_SUITE = `node -e "console.log('not ok 3 - the seam');process.exit(1)"`;

/** Write a shakedown script that answers with `reply` into the world's own scripts folder (default name: shakedown-<system-id>). */
export function scriptShakedown(w, systemId, reply, name = `shakedown-${systemId}`, extra = {}) {
  fs.writeFileSync(path.join(w.scriptsDir, `${name}.json`), JSON.stringify({
    name, role: "shakedown", steps: [{ usage: { input_tokens: 4000, output_tokens: 900 } }, { done: { shakedown: reply } }], ...extra,
  }));
  return name;
}

/**
 * A world whose streams have all delivered: every moon flew, cleared customs and docked, and every planet's transfer
 * reached Fleet HQ. `streams` as for worldWithStreams (default: two streams with one task each). The suite command
 * passes and every role is pinned to the fake provider.
 */
export async function deliveredWorld(streams = [{ id: "a", moons: [{ id: "a.01" }] }, { id: "b", moons: [{ id: "b.01" }] }], patch) {
  const w = await worldWithStreams(streams, (config) => {
    config.roles = { implement: ["fake"], review: ["fake"], shakedown: ["fake"] };
    config.shakedown = { suite_command: GREEN_SUITE };
    patch?.(config);
  });
  for (const stream of streams) for (const moon of stream.moons ?? []) await landMoon(w, moon.id);
  for (const stream of streams) sendTransfer(w.g, { planetId: w.planetOf(stream.id) });
  return w;
}
