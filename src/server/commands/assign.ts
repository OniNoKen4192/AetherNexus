import fs from "node:fs";
import path from "node:path";
import { append, appendAll, type NexusEvent } from "../../db/events.js";
import { discoverMoon, discoverPlanet } from "../../core/bodies.js";
import { SAFE_ID, idError, parseSpec, hashSpec } from "../../validate/spec.js";
import { attentionMatches } from "../../validate/attention.js";
import { normalizePath } from "../../validate/match.js";
import { refuseIfLanded } from "./landed.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { dependencyCycle } from "./planets.js";
import { mapView, setMapAside } from "./map-state.js";
import { setSurveyAside } from "./survey-state.js";
import { territoryOverlap, trackedAtHq } from "./territory.js";
import { viaOf, type Via } from "./via.js";

type SystemRow = { id: string; seed: number; theme: string; integration_branch: string };
type PlanetRow = { id: string; system_id: string; name: string; orbit_index: number; body_status: string; mission: string | null; territory: string | null; tasks_from: "survey" | "hand" | null; stream_id: string | null; depends_on: string | null; provides: string | null };
type MoonRow = { id: string; name: string; orbit_index: number; body_status: string };

export function assignPlanet(g: Galaxy, input: { systemId: string; streamId: string; mission: string; territory: string[]; dependsOn?: string[]; planetName?: string; byHand?: boolean; provides?: string; /** set only by the approval of a map: the stream is one of the approved map's */ via?: Via; fromMap?: true }): { planetId: string; branch: string; worktree: string; discovered: boolean } {
  const system = g.db.get<SystemRow>("systems.byId", { id: input.systemId });
  if (!system) throw new Refusal(`system '${input.systemId}' does not exist`);
  refuseIfLanded(g, input.systemId);
  if (!SAFE_ID.test(input.streamId)) throw new Refusal(idError(input.streamId));

  let planet: PlanetRow | undefined; let discovered = false;
  if (input.planetName !== undefined) {
    planet = g.db.get<PlanetRow>("planets.byId", { id: `${input.systemId}/${input.planetName}` });
    if (!planet) throw new Refusal(`planet '${input.planetName}' does not exist in system '${input.systemId}'`);
    if (planet.body_status !== "barren") throw new Refusal(`planet '${input.planetName}' is not barren`);
  } else {
    planet = g.db.get<PlanetRow>("planets.firstBarrenAny", { system_id: input.systemId });
    if (!planet) {
      const existing = g.db.all<PlanetRow>("planets.bySystem", { system_id: input.systemId });
      const found = discoverPlanet(system.seed, system.theme, existing);
      append(g.db, { kind: "planet.discovered", system_id: input.systemId, payload: { planet: found } });
      planet = g.db.get<PlanetRow>("planets.byId", { id: `${input.systemId}/${found.name}` })!;
      discovered = true;
    }
  }
  const planetId = planet.id; const planetName = planet.name;
  const branch = `system/${input.systemId}/${planetName}`;
  const worktree = `.nexus/worktrees/${input.systemId}/${planetName}`;
  const files = trackedAtHq(g, input.systemId);
  const tasksFrom = input.territory.length === 0 || input.byHand === true ? "hand" : "survey";
  const provides = input.provides?.trim();
  appendAll(g.db, () => {
    const dependsOn = input.dependsOn ?? [];
    // The map and the hand: a planet from an approved map must be one of its streams; a planet assigned by hand waits
    // while a map is being drawn or waits for approval, and otherwise sets aside whatever the map stood at.
    const map = mapView(g, input.systemId);
    let aside: NexusEvent[] = [];
    if (input.fromMap) {
      if (map.status !== "approved" || !map.streams.some((stream) => stream.id === input.streamId)) throw new Refusal(`stream '${input.streamId}' is not in the approved map of system '${input.systemId}'`);
    } else if (map.status !== "approved") {
      if (map.status === "drawing" || map.status === "ready") throw new Refusal("a map is waiting or being drawn: approve it, redraw it or discard it first");
      aside = setMapAside(g, input.systemId, "by_hand", viaOf(input));
    }
    // One stream, one planet: a dependency names a stream, and it must lead to exactly one place.
    const carrying = g.db.get<PlanetRow>("planets.byStream", { system_id: input.systemId, stream_id: input.streamId });
    if (carrying) throw new Refusal(`stream '${input.streamId}' is already assigned to planet '${carrying.name}'`);
    if (dependsOn.includes(input.streamId)) throw new Refusal(`stream '${input.streamId}' cannot depend on itself`);
    const cycle = dependencyCycle(g, input.systemId, input.streamId, dependsOn);
    if (cycle) throw new Refusal(`depends_on would close a cycle: ${cycle.join(" → ")}`);
    const overlap = territoryOverlap(g, input.systemId, null, input.territory, files);
    if (overlap) throw new Refusal(overlap);
    const cur = g.db.get<PlanetRow>("planets.byId", { id: planetId });
    if (!cur || cur.body_status !== "barren") throw new Refusal(`planet '${planetName}' is not barren`);
    return [
      ...aside,
      {
        kind: "planet.assigned", system_id: input.systemId, planet_id: planetId,
        payload: { stream_id: input.streamId, mission: input.mission, territory: input.territory, depends_on: input.dependsOn ?? [], branch, worktree, tasks_from: tasksFrom, ...(provides ? { provides } : {}) },
      },
    ];
  });
  // Side effects after commit.
  const integrationSha = g.git.revParse(system.integration_branch);
  if (!g.git.branchExists(branch)) g.git.createBranch(branch, integrationSha);
  g.git.worktreeAdd(path.join(g.repoRoot, worktree), branch, integrationSha);
  return { planetId, branch, worktree, discovered };
}

/**
 * Change what a planet is for, where it may work, what it builds on, what it promises, or who writes its tasks.
 * `dependsOn` replaces the whole list (an empty list: depends on nothing); `provides` replaces the text (empty: says nothing).
 */
export function amendPlanet(g: Galaxy, input: { planetId: string; mission?: string; territory?: string[]; dependsOn?: string[]; provides?: string; tasksFrom?: "survey" | "hand"; via?: Via }): { planetId: string; mission: string; territory: string[]; dependsOn: string[]; provides: string | null; tasksFrom: "survey" | "hand" } {
  const before = g.db.get<PlanetRow>("planets.byId", { id: input.planetId });
  refuseIfLanded(g, before?.system_id);
  const files = before && input.territory !== undefined ? trackedAtHq(g, before.system_id) : [];
  let result: { planetId: string; mission: string; territory: string[]; dependsOn: string[]; provides: string | null; tasksFrom: "survey" | "hand" } | undefined;
  appendAll(g.db, () => {
    const planet = g.db.get<PlanetRow>("planets.byId", { id: input.planetId });
    if (!planet) throw new Refusal(`planet '${input.planetId}' does not exist`);
    if (planet.body_status === "barren") throw new Refusal(`planet '${planet.name}' has no stream assigned`);
    if (input.mission === undefined && input.territory === undefined && input.tasksFrom === undefined && input.dependsOn === undefined && input.provides === undefined)
      throw new Refusal("give --mission, --mission-file, --territory, --depends-on, --provides, --by-survey or --by-hand");
    const inFlight = g.db.all<{ status: string }>("voyages.planByPlanet", { planet_id: input.planetId })
      .some((voyage) => voyage.status === "launched" || voyage.status === "working");
    if (inFlight) throw new Refusal(`a survey of planet ${planet.name} is in flight — amend it once the ship is back`);
    const territory = input.territory ?? JSON.parse(planet.territory ?? "[]") as string[];
    if (input.territory !== undefined) {
      const overlap = territoryOverlap(g, planet.system_id, planet.id, territory, files);
      if (overlap) throw new Refusal(overlap);
    }
    if (input.tasksFrom === "survey" && territory.length === 0)
      throw new Refusal("a planet with no territory gets its tasks by hand");
    const tasksFrom = territory.length === 0 ? "hand" : input.tasksFrom ?? planet.tasks_from ?? "hand";
    // What the planet builds on: every stream named must be a planet of this system, so a mistyped id cannot leave
    // the planet waiting for a stream that will never arrive; and the new list may close no cycle.
    const dependsOn = input.dependsOn === undefined ? undefined : [...new Set(input.dependsOn)];
    if (dependsOn !== undefined) {
      const stream = planet.stream_id!;
      if (dependsOn.includes(stream)) throw new Refusal(`stream '${stream}' cannot depend on itself`);
      for (const dependency of dependsOn)
        if (!g.db.get<PlanetRow>("planets.byStream", { system_id: planet.system_id, stream_id: dependency })) throw new Refusal(`no planet of this system holds stream '${dependency}': assign it first`);
      const cycle = dependencyCycle(g, planet.system_id, stream, dependsOn);
      if (cycle) throw new Refusal(`depends_on would close a cycle: ${cycle.join(" → ")}`);
    }
    const provides = input.provides === undefined ? undefined : input.provides.trim() || null;
    result = {
      planetId: planet.id, mission: input.mission ?? planet.mission ?? "", territory, tasksFrom,
      dependsOn: dependsOn ?? JSON.parse(planet.depends_on ?? "[]") as string[], provides: provides === undefined ? planet.provides : provides,
    };
    const scope = { system_id: planet.system_id, planet_id: planet.id };
    // Taking the tasks in hand is the owner's reply to whatever the last survey left open: that is settled here, in the
    // same transaction, because no survey may be sent once the planet has a moon.
    return [
      { kind: "planet.amended", ...scope, payload: { mission: result.mission, territory: result.territory, tasks_from: result.tasksFrom, ...(dependsOn !== undefined ? { depends_on: dependsOn } : {}), ...(provides !== undefined ? { provides } : {}) } },
      ...(result.tasksFrom === "hand" ? setSurveyAside(g, planet.id, scope, "by_hand", viaOf(input)) : []),
    ];
  });
  return result!;
}

export function assignMoon(g: Galaxy, input: { planetId: string; specPath: string; moonName?: string; /** Set by the server for a reconciliation task: the turned-back voyage it answers. */ reconciles?: { voyage_id: string; hq_sha: string; files: { path: string; kind: string }[] } }): { moonId: string; taskId: string; discovered: boolean; attention: Record<string, string[]> } {
  const planet = g.db.get<PlanetRow>("planets.byId", { id: input.planetId });
  if (!planet) throw new Refusal(`planet '${input.planetId}' does not exist`);
  refuseIfLanded(g, planet.system_id);
  if (planet.body_status !== "assigned") throw new Refusal(`planet '${planet.name}' has no stream assigned yet`);
  const system = g.db.get<SystemRow>("systems.byId", { id: planet.system_id })!;

  const tasksDir = normalizePath(path.normalize(g.config.pipeline.tasks_dir)).replace(/\/+$/, "");
  const specRel = normalizePath(path.normalize(input.specPath));
  if (path.isAbsolute(input.specPath) || !specRel.startsWith(tasksDir + "/")) throw new Refusal(`spec '${input.specPath}' is not under the tasks directory '${tasksDir}'`);
  const abs = path.join(g.repoRoot, input.specPath);
  if (!fs.existsSync(abs)) throw new Refusal(`spec '${input.specPath}' does not exist`);
  const text = fs.readFileSync(abs, "utf8");
  const spec = parseSpec(text);
  if (!spec.taskId) throw new Refusal(`spec '${input.specPath}' has no Task ID`);
  const taskId = spec.taskId;
  if (!SAFE_ID.test(taskId)) throw new Refusal(idError(taskId));
  if (spec.touch.length === 0) throw new Refusal(`spec '${input.specPath}' declares no files to touch`);
  const check = (): void => {
    const dup = g.db.get<{ id: string }>("moons.byTask", { task_id: taskId });
    if (dup) throw new Refusal(`task '${taskId}' is already assigned to moon ${dup.id}`);
  };
  check();
  const attention = attentionMatches(spec.touch, g.config.routing.attention);

  const moons = g.db.all<MoonRow>("moons.byPlanet", { planet_id: input.planetId });
  let moon: MoonRow | undefined; let discovered = false;
  if (input.moonName !== undefined) {
    moon = moons.find((m) => m.name === input.moonName);
    if (!moon) throw new Refusal(`moon '${input.moonName}' does not exist on planet '${planet.name}'`);
    if (moon.body_status !== "barren") throw new Refusal(`moon '${input.moonName}' is not barren`);
  } else {
    moon = g.db.get<MoonRow>("moons.firstBarren", { planet_id: input.planetId });
    if (!moon) {
      const used = new Set<string>();
      for (const p of g.db.all<PlanetRow>("planets.bySystem", { system_id: planet.system_id }))
        for (const m of g.db.all<MoonRow>("moons.byPlanet", { planet_id: p.id })) used.add(m.name);
      const found = discoverMoon(system.seed, system.theme, planet.orbit_index, moons, used);
      append(g.db, { kind: "moon.discovered", system_id: planet.system_id, planet_id: input.planetId, payload: { moon: found } });
      moon = g.db.get<MoonRow>("moons.byId", { id: `${input.planetId}/${found.name}` })!;
      discovered = true;
    }
  }
  const moonId = moon.id;
  const assigned = append(g.db, {
    kind: "moon.assigned", system_id: planet.system_id, planet_id: input.planetId, moon_id: moonId, task_id: taskId,
    payload: { task_id: taskId, spec_path: specRel, spec_sha: hashSpec(text).bodySha, touch: spec.touch, depends_on: spec.dependsOn, tier: spec.modelHint ?? "", ...(input.reconciles ? { reconciles: input.reconciles } : {}) },
  }, check);

  const categories = Object.keys(attention);
  if (categories.length) {
    append(g.db, { kind: "moon.gate_failed", system_id: planet.system_id, planet_id: input.planetId, moon_id: moonId, task_id: taskId, assignment_id: assigned.id, payload: { check: "attention", reason: "restricted space", categories } });
    append(g.db, {
      kind: "decision.opened", system_id: planet.system_id, planet_id: input.planetId, moon_id: moonId, task_id: taskId, assignment_id: assigned.id,
      payload: { kind: "restricted", target_kind: "moon", target_id: taskId, reasoning: `task '${taskId}' touches restricted space: ${categories.join(", ")}` },
    });
  }
  return { moonId, taskId, discovered, attention };
}
