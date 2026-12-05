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

type MoonView = Row & { stopped?: StopView | null; traffic_actions?: TrafficAction[] };
export type PlanetView = Row & { moons: MoonView[] } & (
  | { stage: number | null; blocked: string | null; state: PlanetState; survey: SurveyView & { overview: string | null }; actions: PlanetAction[]; traffic_actions: TrafficAction[] }
  | { stage?: undefined }
);
export type HqView = { delivered: number; streams: number };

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

export function showSystem(g: Galaxy, systemId: string): { system: Row & { stopped: StopView | null; traffic_actions: TrafficAction[] }; hq: HqView; planets: PlanetView[] } {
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
  return {
    system: { ...system, stopped: stopCovering(g, { systemId }), traffic_actions: trafficActions(g, "system", systemId) },
    hq: { delivered: assigned.filter((planet) => planet["delivered_event_id"] !== null).length, streams: assigned.length }, planets,
  };
}
