import fs from "node:fs";
import path from "node:path";
import { append } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import { generateSystem } from "../../core/bodies.js";
import { SAFE_ID, idError } from "../../validate/spec.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { planetActions, planetState, systemStages, type PlanetAction, type PlanetState } from "./planets.js";
import { stopCovering, trafficActions, type StopView, type TrafficAction } from "./traffic.js";
import type { SurveyView } from "./survey-state.js";
import { MAP_DECISIONS, mapLine, mapView, pendingSystemTree, type MapView } from "./map-state.js";

type MoonView = Row & { stopped?: StopView | null; traffic_actions?: TrafficAction[] };
export type PlanetView = Row & { moons: MoonView[] } & (
  | { stage: number | null; blocked: string | null; state: PlanetState; survey: SurveyView & { overview: string | null }; actions: PlanetAction[]; traffic_actions: TrafficAction[] }
  | { stage?: undefined }
);
export type HqView = { delivered: number; streams: number };
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "discard_map";

/** What a person may do about the system's map right now, in this order: draw_map, redraw_map, approve_map, discard_map. */
export function mapActions(g: Galaxy, systemId: string): MapAction[] {
  const system = g.db.get<Row>("systems.byId", { id: systemId });
  if (!system) return [];
  const view = mapView(g, systemId);
  const assigned = g.db.all<Row>("planets.bySystem", { system_id: systemId }).filter((planet) => planet["body_status"] === "assigned");
  const halfAssigned = view.status === "approved" && view.assigned < view.streams.length;
  if (stopCovering(g, { systemId })) return halfAssigned ? ["approve_map"] : [];
  if (view.status === "approved") return halfAssigned ? ["approve_map"] : [];
  const tree = pendingSystemTree(g, systemId);
  const pendingMapDecision = g.db.all<{ kind: string; target_kind: string; target_id: string }>("decisions.pendingByTarget", { target_id: systemId })
    .some((decision) => decision.target_kind === "system" && decision.target_id === systemId && MAP_DECISIONS.has(decision.kind));
  const actions: MapAction[] = [];
  const mayDraw = view.status === "none" || view.status === "rejected" || view.status === "questions" || view.status === "failed" || (view.status === "drawing" && view.stale);
  if (mayDraw && assigned.length === 0 && String(system["brief"] ?? "").trim() !== "" && !tree) actions.push("draw_map");
  if ((view.status === "ready" || view.status === "rejected" || view.status === "questions") && !tree) actions.push("redraw_map");
  if (view.status === "ready") actions.push("approve_map");
  if (view.status === "ready" || view.status === "rejected" || view.status === "questions" || view.status === "failed"
    || (view.status === "none" && (view.ended !== null || view.unrecorded || pendingMapDecision))) actions.push("discard_map");
  return actions;
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

export function createSystem(g: Galaxy, input: { slug: string; kind?: "feature" | "bug"; title: string; brief: string; seed?: number; byHand?: boolean }): { systemId: string; baseSha: string; planets: number; moons: number } {
  if (!SAFE_ID.test(input.slug)) throw new Refusal(idError(input.slug));
  const systemId = `S-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${input.slug}`;
  const baseSha = g.git.headSha();
  const integration = `system/${systemId}/integration`;
  const seed = input.seed ?? fnv1a(systemId);
  const theme = g.config.fleet.name_theme;
  const gen = generateSystem(seed, theme);
  append(g.db, {
    kind: "system.created", system_id: systemId,
    payload: { kind: input.kind ?? "feature", title: input.title, brief: input.brief, base_sha: baseSha, integration_branch: integration, seed, theme, planets: gen.planets, map_from: input.byHand === true ? "hand" : "orchestrator" },
  }, () => { if (g.db.get("systems.byId", { id: systemId })) throw new Refusal(`system '${systemId}' already exists`); });
  // Side effect after commit; tolerate a branch left by a crashed earlier run.
  if (!g.git.branchExists(integration)) g.git.createBranch(integration, baseSha);
  return { systemId, baseSha, planets: gen.planets.length, moons: gen.planets.reduce((n, p) => n + p.moons.length, 0) };
}

export function showSystem(g: Galaxy, systemId: string): { system: Row & { stopped: StopView | null; traffic_actions: TrafficAction[] }; hq: HqView; planets: PlanetView[]; map: MapView; map_actions: MapAction[]; hq_line: string } {
  const system = g.db.get("systems.byId", { id: systemId });
  if (!system) throw new Refusal(`system '${systemId}' does not exist`);
  const stages = new Map(systemStages(g, systemId).map((entry) => [entry.planetId, entry]));
  const planets: PlanetView[] = g.db.all("planets.bySystem", { system_id: systemId }).map((p) => {
    const planetId = String(p["id"]);
    const moons = g.db.all("moons.byPlanet", { planet_id: p["id"] }).map((moon) => moon["task_id"] === null || moon["task_id"] === undefined ? moon : {
      ...moon,
      stopped: stopCovering(g, { systemId, planetId, moonId: String(moon["id"]) }),
      traffic_actions: trafficActions(g, "moon", String(moon["id"])),
    });
    const base = { ...p, moons };
    const stage = stages.get(String(p["id"]));
    if (stage === undefined) return base;
    const state = planetState(g, stage.planetId); let overview: string | null = null;
    if (state.survey.overview_path) {
      try { overview = fs.readFileSync(path.join(g.repoRoot, state.survey.overview_path), "utf8"); } catch { overview = null; }
    }
    return { ...base, stage: stage.stage, blocked: stage.blocked, state, survey: { ...state.survey, overview }, actions: planetActions(g, stage.planetId), traffic_actions: trafficActions(g, "planet", stage.planetId) };
  });
  const assigned = planets.filter((planet) => planet.stage !== undefined);
  const hq = { delivered: assigned.filter((planet) => planet["delivered_event_id"] !== null).length, streams: assigned.length };
  const map = mapView(g, systemId);
  const halfAssigned = map.status === "approved" && map.assigned < map.streams.length;
  const stopped = stopCovering(g, { systemId });
  return {
    system: { ...system, stopped, traffic_actions: trafficActions(g, "system", systemId) },
    hq, planets, map, map_actions: mapActions(g, systemId),
    hq_line: stopped ? "ground stop" : assigned.length === 0 || halfAssigned ? mapLine(map) : `${hq.delivered} of ${hq.streams} streams delivered`,
  };
}
