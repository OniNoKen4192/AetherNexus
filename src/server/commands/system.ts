import fs from "node:fs";
import path from "node:path";
import { appendAll, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import { generateSystem } from "../../core/bodies.js";
import { landingSettings } from "../../config/schema.js";
import { SAFE_ID, idError } from "../../validate/spec.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { planetActions, planetState, systemStages, type PlanetAction, type PlanetState } from "./planets.js";
import { stopCovering, trafficActions, type StopView, type TrafficAction } from "./traffic.js";
import type { SurveyView } from "./survey-state.js";
import { MAP_DECISIONS, mapLine, mapView, pendingSystemTree, type MapView } from "./map-state.js";
import { landingUnfinished } from "./landing.js";
import { landingView, shakedownLine, shakedownView, type LandingView, type ShakedownView } from "./shakedown-state.js";
import { putBackSystem } from "./frontier-state.js";

type MoonView = Row & { stopped?: StopView | null; traffic_actions?: TrafficAction[] };
export type PlanetView = Row & { moons: MoonView[] } & (
  | { stage: number | null; blocked: string | null; state: PlanetState; survey: SurveyView & { overview: string | null }; actions: PlanetAction[]; traffic_actions: TrafficAction[] }
  | { stage?: undefined }
);
export type HqView = { delivered: number; streams: number };
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "split_map" | "discard_map";
/** `check_landing`: a pull request is open; landing again asks after it. */
export type SystemAction = "shakedown" | "land" | "land_anyway" | "check_landing";

function actionsForSystem(view: ShakedownView, landing: LandingView): SystemAction[] {
  if (landing.status === "awaiting_merge") return ["check_landing"];
  const actions: SystemAction[] = [];
  if (view.refusal === null) actions.push("shakedown");
  if (view.status === "passed" && !view.stale) actions.push("land");
  if (view.status === "problems" && !view.stale) actions.push("land_anyway");
  return actions;
}

/** What the owner may do about the system's shakedown and landing now, in this order. */
export function systemActions(g: Galaxy, systemId: string): SystemAction[] {
  const system = g.db.get<Row>("systems.byId", { id: systemId });
  if (system?.["status"] === "landed") return landingUnfinished(g, systemId) ? ["land"] : [];   // the move was cut short: landing again finishes it
  if (!system || system["status"] !== "open" || stopCovering(g, { systemId })) return [];
  const landing = landingView(g, systemId);
  return actionsForSystem(shakedownView(g, systemId), landing);
}

export { refuseIfLanded } from "./landed.js";

/** What a person may do about the system's map right now, in this order: draw_map, redraw_map, approve_map, split_map, discard_map. */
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
  if (view.status === "ready" && system["prospect_id"] != null && view.split === null && view.streams.length >= 2 && !tree) actions.push("split_map");
  if (view.status === "ready" || view.status === "rejected" || view.status === "questions" || view.status === "failed"
    || (view.status === "none" && (view.ended !== null || view.unrecorded || pendingMapDecision))) actions.push("discard_map");
  return actions;
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** The id a system created now from this slug gets. */
export function systemIdFor(slug: string): string {
  return `S-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${slug}`;
}

/**
 * `prospectId` records which prospect the system was opened from; `baseSha` replaces the main tree's head as the
 * commit the system is cut from; `alsoAppend`'s events are written in the same transaction, after `system.created`
 * (it runs inside that transaction, so it may refuse).
 */
export function createSystem(g: Galaxy, input: { slug: string; kind?: "feature" | "bug"; title: string; brief: string; seed?: number; byHand?: boolean;
  prospectId?: string; baseSha?: string; alsoAppend?: (systemId: string) => NexusEvent[] }): { systemId: string; baseSha: string; planets: number; moons: number } {
  if (!SAFE_ID.test(input.slug)) throw new Refusal(idError(input.slug));
  if (input.baseSha === undefined) {
    const landing = landingSettings(g.config);
    if (landing.via === "merge" && !g.git.branchExists(landing.branch)) {
      // A repository with no commit has its branch in name only.
      if (g.git.currentBranch() === landing.branch) throw new Refusal(`the galaxy's branch '${landing.branch}' has no commit yet, so no system is created: make the first commit`);
      throw new Refusal(`the galaxy's branch '${landing.branch}' does not exist, so no system is created: rename your branch (git branch -m ${landing.branch}) or set landing.branch to the branch systems land on`);
    }
  }
  const systemId = systemIdFor(input.slug);
  const baseSha = input.baseSha ?? g.git.headSha();
  const integration = `system/${systemId}/integration`;
  const seed = input.seed ?? fnv1a(systemId);
  const theme = g.config.fleet.name_theme;
  const gen = generateSystem(seed, theme);
  appendAll(g.db, () => {
    if (g.db.get("systems.byId", { id: systemId })) throw new Refusal(`system '${systemId}' already exists`);
    return [{
      kind: "system.created", system_id: systemId,
      payload: { kind: input.kind ?? "feature", title: input.title, brief: input.brief, base_sha: baseSha, integration_branch: integration, seed, theme, planets: gen.planets,
        map_from: input.byHand === true ? "hand" : "orchestrator", ...(input.prospectId !== undefined ? { prospect_id: input.prospectId } : {}) },
    }, ...(input.alsoAppend?.(systemId) ?? [])];
  });
  // Side effect after commit; tolerate a branch left by a crashed earlier run.
  if (!g.git.branchExists(integration)) g.git.createBranch(integration, baseSha);
  return { systemId, baseSha, planets: gen.planets.length, moons: gen.planets.reduce((n, p) => n + p.moons.length, 0) };
}

export function showSystem(g: Galaxy, systemId: string): { system: Row & { stopped: StopView | null; traffic_actions: TrafficAction[] }; hq: HqView; planets: PlanetView[]; map: MapView; map_actions: MapAction[]; shakedown: ShakedownView; landing: LandingView; system_actions: SystemAction[]; hq_line: string } {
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
  const shakedown = shakedownView(g, systemId);
  const landing = landingView(g, systemId);
  const shakedown_line = shakedownLine(shakedown, landing);
  const unfinished = system["status"] === "landed" && landingUnfinished(g, systemId);
  return {
    system: { ...system, stopped, traffic_actions: trafficActions(g, "system", systemId) },
    hq, planets, map, map_actions: mapActions(g, systemId), shakedown, landing,
    system_actions: unfinished ? ["land"] : system["status"] === "open" && !stopped ? actionsForSystem(shakedown, landing) : [],
    hq_line: unfinished ? "landing on record, the branch has not moved: land again" : landing.status === "landed" ? shakedown_line! : stopped ? "ground stop" : `${shakedown_line
      ?? (assigned.length === 0 || halfAssigned ? mapLine(map) : `${hq.delivered} of ${hq.streams} streams delivered`)}${system["status"] === "open" && putBackSystem(g, systemId)
      ? "; put back: the fleet starts nothing new here" : ""}`,
  };
}
