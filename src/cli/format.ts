import type { Row } from "../db/open.js";
import type { HqView, PlanetView } from "../server/commands/system.js";
import type { MapView } from "../server/commands/map-state.js";
import { moonStatusWord, shipStatusWord, voyageStatusWord } from "../core/words.js";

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
export function waterfallLines(shown: { hq: HqView; planets: PlanetView[]; hq_line?: string; map?: MapView }): string[] {
  const lines = shown.planets.flatMap((planet) => {
    if (planet.stage === undefined) return [];
    return [planet.stage === null
      ? `Blocked  ${String(planet["name"])}  ${String(planet["stream_id"])}  ${String(planet.blocked)}`
      : `Stage ${planet.stage}  ${String(planet["name"])}  ${String(planet["stream_id"])}  ${planet.state.line}`];
  });
  const hq = `Fleet HQ: ${shown.hq_line ?? `${shown.hq.delivered} of ${shown.hq.streams} streams delivered`}`;
  const streams = shown.map?.status === "ready" ? shown.map.streams.map((stream) =>
    `  ${stream.id}  stage ${stream.stage}  ${stream.territory.join(", ")}  depends on ${stream.dependsOn.length ? stream.dependsOn.join(", ") : "nothing"}`) : [];
  return [...lines, hq, ...streams];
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
