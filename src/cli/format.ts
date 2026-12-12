import type { Row } from "../db/open.js";
import type { HqView, PlanetView } from "../server/commands/system.js";
import type { MapView } from "../server/commands/map-state.js";
import { moonStatusWord, shipStatusWord, voyageStatusWord } from "../core/words.js";
import { reasonLine, reasonWord } from "../core/words.js";
import type { ShakedownResult } from "../server/commands/shakedown.js";
import type { LandResult } from "../server/commands/landing.js";
import type { CourseResult, SetCourseResult } from "../server/commands/course.js";

/** Fixed-width table: header row, then one row per entry, columns padded to their widest cell. */
export function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join("  ").trimEnd();
  return [line(headers), ...rows.map(line)].join("\n");
}

const s = (v: unknown): string => (v === null || v === undefined ? "-" : String(v));

export { moonStatusWord, voyageStatusWord } from "../core/words.js";

export function statusTable(st: { moons: Row[]; voyages: Row[] }, shipName: (id: string) => string): string {
  const rows = st.moons.map((m) => {
    const vs = st.voyages.filter((v) => v["moon_id"] === m["id"]);
    const latest = vs[vs.length - 1];
    return [s(m["task_id"]), s(m["id"]), moonStatusWord(m["status"] ?? m["body_status"]), s(m["round"]), latest ? `${voyageStatusWord(latest["status"], latest["role"])} (${shipName(String(latest["ship_id"]))})` : "-"];
  });
  return table(["task", "body", "status", "round", "latest voyage"], rows);
}

/** One line per assigned planet of a shown system, then the Fleet HQ line; barren planets are not listed. */
export function waterfallLines(shown: { hq: HqView; planets: PlanetView[]; hq_line?: string; map?: MapView; systemId?: string }): string[] {
  const lines = shown.planets.flatMap((planet) => {
    if (planet.stage === undefined) return [];
    return [planet.stage === null
      ? `Blocked  ${String(planet["name"])}  ${String(planet["stream_id"])}  ${String(planet.blocked)}`
      : `Stage ${planet.stage}  ${String(planet["name"])}  ${String(planet["stream_id"])}  ${planet.state.line}`];
  });
  const hq = `Fleet HQ: ${shown.hq_line ?? `${shown.hq.delivered} of ${shown.hq.streams} streams delivered`}`;
  const streams = shown.map?.status === "ready" ? shown.map.streams.map((stream) =>
    `  ${stream.id}  stage ${stream.stage}  ${stream.territory.join(", ")}  depends on ${stream.dependsOn.length ? stream.dependsOn.join(", ") : "nothing"}`) : [];
  const splits = shown.map?.status === "ready" ? shown.map.split_choices.map((choice) =>
    `  could be split: keep ${choice.keep.join(", ")} (${choice.why === "group" ? "a group of its own" : (choice.reason ?? "").trim() === "" ? "suggested" : `suggested: ${choice.reason}`})`) : [];
  const splitCommand = splits.length > 0 && shown.systemId !== undefined ? [`  nexus map split ${shown.systemId} --keep <stream>...`] : [];
  const prospect = shown.map?.status === "ready" && shown.map.split?.prospect
    ? [`  split: keeps ${shown.map.split.kept.join(", ")}; the rest becomes prospect ${shown.map.split.prospect.id} (${shown.map.split.prospect.title})`]
    : [];
  // A split whose map is not waiting (its drawing hit the wall, failed or was rejected) still stands: say so, and how to go back.
  const standing = shown.map && shown.map.status !== "ready" && shown.map.status !== "approved" && shown.map.split
    ? [`  split standing: the drawing keeps ${shown.map.split.kept.join(", ")}${shown.systemId !== undefined ? ` (nexus map discard ${shown.systemId} goes back to the whole prospect)` : ""}`]
    : [];
  return [...lines, hq, ...streams, ...splits, ...splitCommand, ...prospect, ...standing];
}

export function fleetTable(ships: Row[]): string {
  const formationName = (value: unknown): string => {
    try {
      const parsed = typeof value === "string" ? JSON.parse(value) : value;
      return parsed !== null && typeof parsed === "object" && typeof (parsed as { name?: unknown }).name === "string" ? (parsed as { name: string }).name : "-";
    } catch { return "-"; }
  };
  return table(["name", "fleet", "faction", "job", "weight", "formation", "status", "voyages"], ships.map((r) => [s(r["name"]), s(r["fleet"]), s(r["faction"]), s(r["job"]), s(r["weight"]), formationName(r["formation"]), shipStatusWord(r["status"]), s(r["voyage_count"])]));
}

export function eventsTable(evs: { id: number; ts: string; kind: string; moon_id?: string | null; payload: Record<string, unknown> }[]): string {
  return table(["id", "ts", "kind", "moon", "payload"], evs.map((e) => [String(e.id), e.ts, e.kind, s(e.moon_id), summarize(e.payload)]));
}

function summarize(p: Record<string, unknown>): string {
  const t = JSON.stringify(p);
  return t.length > 60 ? t.slice(0, 57) + "..." : t;
}

const findingLine = (finding: { severity: "blocking" | "note" | null; title: string; where: string[] }): string =>
  `  - [${finding.severity ?? "note"}] ${finding.title}${finding.where.length ? ` (${finding.where.join(", ")})` : ""}`;

/** Human-readable terminal lines for every result of a system shakedown. */
export function shakedownLines(systemId: string, result: ShakedownResult): string[] {
  switch (result.outcome) {
    case "passed": {
      const notes = result.findings.filter((finding) => finding.severity !== "blocking");
      return [`shakedown passed for ${systemId}: suite green in ${Math.max(1, Math.round(result.suite.duration_ms / 1000))} s, ${notes.length} notes`, ...result.findings.map(findingLine)];
    }
    case "problems": {
      const blocking = result.findings.filter((finding) => finding.severity === "blocking");
      const notes = result.findings.filter((finding) => finding.severity !== "blocking");
      return [`shakedown found ${blocking.length} blocking ${blocking.length === 1 ? "problem" : "problems"} for ${systemId}:`, ...blocking.map(findingLine), ...notes.map(findingLine)];
    }
    case "suite_failed": {
      const ending = result.suite.timed_out ? "timed out" : result.suite.exit_code === null ? "no exit code" : `exit ${result.suite.exit_code}`;
      const tail = result.suite.tail.replace(/\r\n?/g, "\n").split("\n").slice(-20);
      return [`shakedown: the suite failed for ${systemId} (${ending})`, ...tail];
    }
    case "galaxy_conflict": return [`the galaxy conflicts with Fleet HQ: ${result.files.length} ${result.files.length === 1 ? "file" : "files"}`, ...result.files.map((file) => `  - ${file.path} (${file.kind.replaceAll("_", " ")})`), "a decision is open on the system"];
    case "rejected": return ["shakedown rejected:", ...result.findings.map((finding) => `  - ${finding}`), ...(result.decision ? ["a decision is open on the system"] : [])];
    case "failed": return [`the shakedown failed: ${reasonWord(result.reason)}`];
    case "recalled": return [`recalled: ${reasonWord(result.reason)}`];
    case "out_of_fuel": return ["out of fuel: the shakedown carries on after the reset"];
    case "tree_question": return [`the reading is back, but the main tree changed: nexus decision answer ${result.decisionId} --mine | --not-mine`];
  }
}

/** Human-readable terminal lines for every result of landing a system. */
export function landingLines(result: LandResult): string[] {
  switch (result.outcome) {
    case "landed": return result.via === "merge"
      ? [`landed ${result.systemId} in ${result.branch} at ${result.sha.slice(0, 7)}`]
      : [`landed ${result.systemId} in ${result.branch} at ${result.sha.slice(0, 7)}: the pull request was merged`, ...(result.pull?.length ? ["remove these before pulling:", ...result.pull.map((file) => `  ${file}`)] : [])];
    case "awaiting_merge": return [`opened ${result.url}: awaiting merge`];
    case "closed": return [`the pull request was closed without a merge (${result.url}): system ${result.systemId} is open again`];
  }
}

export function courseLines(result: CourseResult): string[] {
  switch (result.outcome) {
    case "plotted": {
      const parts = [
        result.counts.sighted ? `${result.counts.sighted} new prospect${result.counts.sighted === 1 ? "" : "s"}` : "",
        result.counts.changed ? `${result.counts.changed} changed` : "",
        result.counts.dropped ? `${result.counts.dropped} dropped` : "",
        result.counts.expedition ? `an expedition of ${result.counts.expedition}` : "",
      ].filter(Boolean);
      return [`${result.flew ? "" : "record finished, nothing flew: "}course plotted${parts.length ? `: ${parts.join(", ")}` : ""} — waiting for you (nexus course show)`,
        ...(result.notes.length ? ["the orchestrator also noted:", ...result.notes.map((note) => `  - ${note}`)] : [])];
    }
    case "rejected": return [result.kind === "check" ? "course rejected:" : "the orchestrator has questions:", ...result.findings.map((finding) => `  - ${finding}`), ...(result.decisionId !== null ? ["a decision is open on the galaxy"] : [])];
    case "tree_question": return [`the course is back; answer the main-tree question first: nexus decision answer ${result.decisionId} --mine | --not-mine`];
    case "out_of_fuel": return ["out of fuel — plot it again after the reset"];
    case "recalled": return ["recalled: a ground stop covers all traffic"];
    case "failed": return [`plotting the course failed: ${reasonLine(result.reason)}`];
  }
}

export function courseSetLine(result: SetCourseResult): string {
  const parts = [
    result.sectors.length ? `${result.sectors.length} sector${result.sectors.length === 1 ? "" : "s"}` : "",
    result.sighted.length ? `${result.sighted.length} prospect${result.sighted.length === 1 ? "" : "s"} sighted` : "",
    result.amended.length ? `${result.amended.length} amended` : "",
    result.dropped.length ? `${result.dropped.length} dropped` : "",
    result.ordered ? "the frontier reordered" : "",
  ].filter(Boolean);
  const expedition = result.expedition ? `${parts.length ? "; " : ""}expedition ${result.expedition.id} set out with ${result.expedition.prospects.join(", ")}` : "";
  if (parts.length === 0 && !result.expedition) return "course set: nothing changed";
  return `course set${result.edited ? " as edited" : ""}: ${parts.join(", ")}${expedition}`;
}
