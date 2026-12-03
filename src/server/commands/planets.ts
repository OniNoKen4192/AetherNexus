import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { pendingTreeDecision } from "./decision.js";
import { pendingPlanetTree, surveyView, type SurveyView } from "./survey-state.js";
import { stopCovering, type StopView } from "./traffic.js";

export type PlanetAction = "transfer" | "supply" | "survey";
export type PlanetWait = { stream: string; reason: "unknown_stream" | "nothing_delivered" | "work_outstanding" | "cargo_waiting" };
export type PlanetState = {
  planetId: string; streamId: string;
  moons: { assigned: number; settled: number };
  holdsCargo: boolean; cargoUnits: number; cargoReady: boolean; delivered: boolean;
  waitingOn: PlanetWait[]; supplyDue: boolean;
  reconciling: { taskId: string; files: number } | null;
  adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null;
  stopped: StopView | null;
  line: string;
  survey: SurveyView;
  tasksFrom: "survey" | "hand";
  territory: string[];
};

type PlanetRow = {
  id: string; system_id: string; name: string; body_status: string; stream_id: string | null;
  depends_on: string | null; cargo_event_id: number | null; delivered_event_id: number | null; supplied_event_id: number | null;
  tasks_from: "survey" | "hand" | null; territory: string | null;
};
type MoonRow = { task_id: string | null; status: string | null; reconciles: string | null };
type VoyageRow = { id: string; status: string; direction: "hq" | "planet" | null; report: string | null };

function jsonValue(value: string | null): unknown {
  if (!value) return undefined;
  try { return JSON.parse(value); } catch { return undefined; }
}
function stringArray(value: string | null): string[] {
  const parsed = jsonValue(value);
  return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : [];
}
function assignedMoons(g: Galaxy, planetId: string): MoonRow[] {
  return g.db.all<MoonRow>("moons.byPlanet", { planet_id: planetId }).filter((moon) => moon.task_id !== null);
}
function holdsCargo(planet: PlanetRow): boolean {
  return planet.cargo_event_id !== null && (planet.delivered_event_id === null || planet.cargo_event_id > planet.delivered_event_id);
}
function waits(g: Galaxy, planet: PlanetRow): { waitingOn: PlanetWait[]; highestDelivered: number } {
  const waitingOn: PlanetWait[] = []; let highestDelivered = 0;
  for (const stream of stringArray(planet.depends_on)) {
    const upstream = g.db.get<PlanetRow>("planets.byStream", { system_id: planet.system_id, stream_id: stream });
    if (!upstream) { waitingOn.push({ stream, reason: "unknown_stream" }); continue; }
    if (upstream.delivered_event_id !== null) highestDelivered = Math.max(highestDelivered, upstream.delivered_event_id);
    if (assignedMoons(g, upstream.id).some((moon) => moon.status !== "merged")) waitingOn.push({ stream, reason: "work_outstanding" });
    else if (holdsCargo(upstream)) waitingOn.push({ stream, reason: "cargo_waiting" });
    else if (upstream.delivered_event_id === null) waitingOn.push({ stream, reason: "nothing_delivered" });
  }
  return { waitingOn, highestDelivered };
}

export function planetState(g: Galaxy, planetId: string): PlanetState {
  const planet = g.db.get<PlanetRow>("planets.byId", { id: planetId });
  if (!planet) throw new Refusal(`planet '${planetId}' does not exist`);
  if (planet.body_status === "barren" || !planet.stream_id) throw new Refusal(`planet '${planet.name}' has no stream assigned`);
  const moonRows = assignedMoons(g, planetId); const settled = moonRows.filter((moon) => moon.status === "merged").length;
  const cargoHeld = holdsCargo(planet);
  const cargoUnits = g.db.get<{ n: number }>("events.countKindByPlanetSince", { kind: "moon.merged", planet_id: planetId, id: planet.delivered_event_id ?? 0 })?.n ?? 0;
  const voyages = g.db.all<VoyageRow>("voyages.carryByPlanet", { planet_id: planetId });
  const active = voyages.some((voyage) => voyage.status === "launched" || voyage.status === "working");
  const cargoReady = cargoHeld && settled === moonRows.length && !active;
  const dependency = waits(g, planet); const dependencies = stringArray(planet.depends_on);
  const supplyDue = dependencies.length > 0 && dependency.waitingOn.length === 0 && !active
    && (planet.supplied_event_id === null || planet.supplied_event_id < dependency.highestDelivered);
  let reconciling: PlanetState["reconciling"] = null;
  for (const moon of moonRows) {
    if (moon.status === "merged") continue;
    const value = jsonValue(moon.reconciles);
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const files = (value as { files?: unknown }).files;
    reconciling = { taskId: moon.task_id!, files: Array.isArray(files) ? files.length : 0 }; break;
  }
  let adrift: PlanetState["adrift"] = null; const newest = voyages.at(-1);
  if (newest?.status === "adrift" && (newest.direction === "hq" || newest.direction === "planet")) {
    const report = jsonValue(newest.report);
    const raw = report && typeof report === "object" && !Array.isArray(report) ? (report as { adrift?: unknown }).adrift : undefined;
    const reason = raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as { reason?: unknown }).reason === "string"
      ? (raw as { reason: string }).reason : "unknown";
    adrift = { voyageId: newest.id, reason, to: newest.direction };
  }
  const stopped = stopCovering(g, { systemId: planet.system_id, planetId });
  const survey = surveyView(g, planetId); const tasksFrom = planet.tasks_from ?? "hand"; const territory = stringArray(planet.territory);
  const planetTree = pendingPlanetTree(g, planetId);
  let line: string;
  if (stopped) line = "ground stop";
  else if (adrift) line = `transfer adrift: ${adrift.reason}`;
  else if (reconciling) line = `reconciling with Fleet HQ (task ${reconciling.taskId}, ${reconciling.files} ${reconciling.files === 1 ? "file" : "files"})`;
  else if (dependency.waitingOn[0]) { const first = dependency.waitingOn[0]; line = `waiting on stream ${first.stream}${first.reason === "nothing_delivered" ? " (it has delivered nothing)" : ""}`; }
  else if (supplyDue) line = "waiting for supplies from Fleet HQ";
  else if (survey.status === "adrift") line = `survey adrift: ${survey.reason ?? "unknown"}`;
  else if (survey.status === "rejected" && survey.kind === "concerns") line = `survey raised concerns: ${survey.findings[0] ?? ""}`;
  else if (survey.status === "rejected") line = survey.findings[0] ? `survey rejected: ${survey.findings[0]}` : "survey rejected";
  else if (survey.status === "in_flight") line = `survey in flight (${survey.ship ?? "unknown"})`;
  else if (survey.unrecorded && planetTree) line = "survey returned: answer the main-tree question first";
  else if (tasksFrom === "survey" && moonRows.length === 0 && survey.status === "none" && territory.length > 0) line = "ready for survey";
  else if (cargoReady) line = "cargo ready for transfer";
  else if (moonRows.length > settled) line = `${settled} of ${moonRows.length} moons settled`;
  else if (planet.delivered_event_id !== null) line = "delivered to Fleet HQ";
  else line = "no moons assigned";
  return { planetId, streamId: planet.stream_id, moons: { assigned: moonRows.length, settled }, holdsCargo: cargoHeld, cargoUnits,
    cargoReady, delivered: planet.delivered_event_id !== null, waitingOn: dependency.waitingOn, supplyDue, reconciling, adrift, stopped, line,
    survey, tasksFrom, territory };
}

export function planetActions(g: Galaxy, planetId: string): PlanetAction[] {
  const state = planetState(g, planetId); const moons = assignedMoons(g, planetId);
  if (state.stopped) return [];
  if (pendingPlanetTree(g, planetId)) return [];
  if (moons.some((moon) => pendingTreeDecision(g, moon.task_id!))) return [];
  if (state.adrift) return [state.adrift.to === "hq" ? "transfer" : "supply"];
  if (state.reconciling) return [];
  // A survey that came back and was not recorded (the process died mid-record) is finished by sending again, with no
  // second flight: that is on offer whatever was assigned before the cut.
  const maySurvey = state.survey.unrecorded || (state.territory.length > 0 && state.moons.assigned === 0
    && (state.survey.status === "none" || state.survey.status === "rejected" || state.survey.status === "adrift")
    && state.waitingOn.length === 0 && !state.supplyDue);
  return [...(state.cargoReady ? ["transfer" as const] : []), ...(state.supplyDue ? ["supply" as const] : []), ...(maySurvey ? ["survey" as const] : [])];
}

type StageResult = { stage: number | null; blocked: string | null };
export function systemStages(g: Galaxy, systemId: string): { planetId: string; stage: number | null; blocked: string | null }[] {
  const planets = g.db.all<PlanetRow>("planets.bySystem", { system_id: systemId }).filter((p) => p.body_status !== "barren" && p.stream_id !== null);
  const byStream = new Map(planets.map((p) => [p.stream_id!, p])); const memo = new Map<string, StageResult>();
  const visit = (planet: PlanetRow, path: string[]): StageResult => {
    const cached = memo.get(planet.stream_id!); if (cached) return cached;
    const cycleAt = path.indexOf(planet.stream_id!);
    if (cycleAt >= 0) return { stage: null, blocked: `dependency cycle: ${[...path.slice(cycleAt), planet.stream_id!].join(" → ")}` };
    let stage = 1;
    for (const dependency of stringArray(planet.depends_on)) {
      const upstream = byStream.get(dependency);
      if (!upstream) { const result = { stage: null, blocked: `unknown stream '${dependency}'` }; memo.set(planet.stream_id!, result); return result; }
      const result = visit(upstream, [...path, planet.stream_id!]);
      if (result.stage === null) { memo.set(planet.stream_id!, result); return result; }
      stage = Math.max(stage, result.stage + 1);
    }
    const result = { stage, blocked: null }; memo.set(planet.stream_id!, result); return result;
  };
  return planets.map((planet) => ({ planetId: planet.id, ...visit(planet, []) }));
}

export function dependencyCycle(g: Galaxy, systemId: string, streamId: string, dependsOn: string[]): string[] | null {
  const graph = new Map<string, string[]>();
  for (const planet of g.db.all<PlanetRow>("planets.bySystem", { system_id: systemId })) if (planet.stream_id) graph.set(planet.stream_id, stringArray(planet.depends_on));
  graph.set(streamId, dependsOn);
  const search = (current: string, path: string[], seen: Set<string>): string[] | null => {
    if (current === streamId) return [...path, streamId];
    if (seen.has(current)) return null;
    const nextSeen = new Set(seen); nextSeen.add(current);
    for (const next of graph.get(current) ?? []) { const found = search(next, [...path, current], nextSeen); if (found) return found; }
    return null;
  };
  for (const dependency of dependsOn) { const found = search(dependency, [streamId], new Set()); if (found) return found; }
  return null;
}
