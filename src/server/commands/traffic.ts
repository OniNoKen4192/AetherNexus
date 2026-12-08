import { append, type NexusEvent } from "../../db/events.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";

export type StopKind = "galaxy" | "system" | "planet" | "moon";
export type StopView = { target_kind: StopKind; target_id: string; task_id: string | null; note: string; since: string };
export type Place = { systemId?: string | null; planetId?: string | null; moonId?: string | null };
export type TrafficAction = "stop_traffic" | "resume_traffic";

type StopRow = { target_kind: StopKind; target_id: string; task_id: string | null; note: string; since_ts: string };
type SystemRow = { id: string };
type PlanetRow = { id: string; system_id: string; name: string; stream_id: string | null };
type MoonRow = { id: string; planet_id: string; task_id: string | null };
type VoyageRow = { system_id: string | null; moon_id: string | null; planet_id: string | null };
type Target = { kind: StopKind; id: string; taskId: string | null; systemId: string | null; planetId: string | null; moonId: string | null };

function view(row: StopRow): StopView {
  return { target_kind: row.target_kind, target_id: row.target_id, task_id: row.task_id, note: row.note, since: row.since_ts };
}

export function standingStops(g: Galaxy): StopView[] {
  return g.db.all<StopRow>("stops.standing").map(view);
}

function placeIds(g: Galaxy, place: Place): { systemId: string | null; planetId: string | null; moonId: string | null } {
  const moonId = place.moonId ?? null;
  let planetId = place.planetId ?? null;
  let systemId = place.systemId ?? null;
  if (moonId) planetId ??= g.db.get<MoonRow>("moons.byId", { id: moonId })?.planet_id ?? null;
  if (planetId) systemId ??= g.db.get<PlanetRow>("planets.byId", { id: planetId })?.system_id ?? null;
  return { systemId, planetId, moonId };
}

export function stopCovering(g: Galaxy, place: Place): StopView | null {
  const ids = placeIds(g, place);
  const stops = standingStops(g);
  return stops.find((stop) => stop.target_kind === "moon" && stop.target_id === ids.moonId)
    ?? stops.find((stop) => stop.target_kind === "planet" && stop.target_id === ids.planetId)
    ?? stops.find((stop) => stop.target_kind === "system" && stop.target_id === ids.systemId)
    ?? stops.find((stop) => stop.target_kind === "galaxy")
    ?? null;
}

export function stopMessage(g: Galaxy, stop: StopView): string {
  let target: string;
  if (stop.target_kind === "galaxy") target = "all traffic";
  else if (stop.target_kind === "system") target = `system '${stop.target_id}'`;
  else if (stop.target_kind === "planet") {
    const planet = g.db.get<PlanetRow>("planets.byId", { id: stop.target_id });
    target = `planet '${planet?.name ?? stop.target_id}'`;
  } else target = `moon ${stop.task_id ?? stop.target_id}`;
  return `ground stop on ${target} since ${stop.since}${stop.note ? `: ${stop.note}` : ""}`;
}

export function refuseIfStopped(g: Galaxy, place: Place): void {
  const stop = stopCovering(g, place);
  if (stop) throw new Refusal(stopMessage(g, stop), { stop });
}

function ownPlace(kind: StopKind, id: string): Place {
  if (kind === "system") return { systemId: id };
  if (kind === "planet") return { planetId: id };
  if (kind === "moon") return { moonId: id };
  return {};
}

export function trafficActions(g: Galaxy, kind: StopKind, id: string): TrafficAction[] {
  if (standingStops(g).some((stop) => stop.target_kind === kind && stop.target_id === id)) return ["resume_traffic"];
  return stopCovering(g, ownPlace(kind, id)) ? [] : ["stop_traffic"];
}

function targetName(target: StopKind, id: string): string {
  if (target === "galaxy") return "all traffic";
  if (target === "moon") return `moon ${id}`;
  return `${target} '${id}'`;
}

function resolveTarget(g: Galaxy, target: StopKind, inputId: string | undefined, requireStream: boolean): Target {
  if (target === "galaxy") return { kind: target, id: "", taskId: null, systemId: null, planetId: null, moonId: null };
  if (!inputId) throw new Refusal(`an id is required for a ${target} ground stop`);
  if (target === "system") {
    const system = g.db.get<SystemRow>("systems.byId", { id: inputId });
    if (!system) throw new Refusal(`unknown system '${inputId}'`);
    return { kind: target, id: system.id, taskId: null, systemId: system.id, planetId: null, moonId: null };
  }
  if (target === "planet") {
    const planet = g.db.get<PlanetRow>("planets.byId", { id: inputId });
    if (!planet) throw new Refusal(`unknown planet '${inputId}'`);
    if (requireStream && planet.stream_id === null) throw new Refusal(`planet '${planet.name}' has no stream assigned`);
    return { kind: target, id: planet.id, taskId: null, systemId: planet.system_id, planetId: planet.id, moonId: null };
  }
  const moon = g.db.get<MoonRow>("moons.byTask", { task_id: inputId });
  if (!moon) throw new Refusal(`unknown task '${inputId}'`);
  const planet = g.db.get<PlanetRow>("planets.byId", { id: moon.planet_id });
  if (!planet) throw new Refusal(`unknown planet '${moon.planet_id}'`);
  return { kind: target, id: moon.id, taskId: inputId, systemId: planet.system_id, planetId: planet.id, moonId: moon.id };
}

function scope(target: Target): Omit<NexusEvent, "kind" | "payload"> {
  return {
    ...(target.systemId ? { system_id: target.systemId } : {}),
    ...(target.planetId ? { planet_id: target.planetId } : {}),
    ...(target.moonId ? { moon_id: target.moonId } : {}),
    ...(target.taskId ? { task_id: target.taskId } : {}),
  };
}

function carries(g: Galaxy, kind: StopKind, id: string): StopView | null {
  return standingStops(g).find((stop) => stop.target_kind === kind && stop.target_id === id) ?? null;
}

function voyageCovered(g: Galaxy, target: Target, voyage: VoyageRow): boolean {
  if (target.kind === "galaxy") return true;
  if (target.kind === "moon") return voyage.moon_id === target.id;
  if (target.kind === "planet") return voyage.planet_id === target.id;
  // A drawing of a map belongs to the system itself: it has no planet.
  if (!voyage.planet_id) return voyage.system_id === target.id;
  return g.db.get<PlanetRow>("planets.byId", { id: voyage.planet_id })?.system_id === target.id;
}

function cleanNote(note: string | undefined): string {
  return (note ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
}

export function stopTraffic(g: Galaxy, input: { target: StopKind; id?: string; note?: string }): { stop: StopView; inFlight: number } {
  const target = resolveTarget(g, input.target, input.id, true);
  const note = cleanNote(input.note);
  let inFlight = 0;
  const event = append(g.db, {
    kind: "traffic.stopped", ...scope(target),
    payload: { target_kind: target.kind, target_id: target.id, ...(target.taskId ? { task_id: target.taskId } : {}), note },
  }, () => {
    if (carries(g, target.kind, target.id)) throw new Refusal(`a ground stop already stands on ${targetName(target.kind, target.taskId ?? target.id)}`);
    inFlight = g.db.all<VoyageRow>("voyages.inFlight").filter((voyage) => voyageCovered(g, target, voyage)).length;
  });
  return { stop: { target_kind: target.kind, target_id: target.id, task_id: target.taskId, note, since: event.ts }, inFlight };
}

/**
 * A moon stop whose moon no longer answers to its task id: the delivery was cancelled by another process between the stop's
 * lookup and its write, so `moons.byTask` cannot find the place any more. The standing stop itself names it, by the task id
 * it was issued with or by its moon id, so it can always be lifted.
 */
function orphanedMoonStop(g: Galaxy, input: { target: StopKind; id?: string }): Target | null {
  if (input.target !== "moon" || !input.id) return null;
  if (g.db.get<MoonRow>("moons.byTask", { task_id: input.id })) return null;
  const stop = standingStops(g).find((s) => s.target_kind === "moon" && (s.task_id === input.id || s.target_id === input.id));
  if (!stop) return null;
  const planetId = g.db.get<MoonRow>("moons.byId", { id: stop.target_id })?.planet_id ?? null;
  const systemId = planetId ? g.db.get<PlanetRow>("planets.byId", { id: planetId })?.system_id ?? null : null;
  return { kind: "moon", id: stop.target_id, taskId: stop.task_id, systemId, planetId, moonId: stop.target_id };
}

export function resumeTraffic(g: Galaxy, input: { target: StopKind; id?: string }): { lifted: StopView } {
  const target = orphanedMoonStop(g, input) ?? resolveTarget(g, input.target, input.id, false);
  let lifted: StopView | null = null;
  append(g.db, {
    kind: "traffic.resumed", ...scope(target), payload: { target_kind: target.kind, target_id: target.id },
  }, () => {
    lifted = carries(g, target.kind, target.id);
    if (!lifted) throw new Refusal(`no ground stop on ${targetName(target.kind, target.taskId ?? target.id)}`);
  });
  return { lifted: lifted! };
}

export function liftMoonStop(g: Galaxy, moonId: string, because: string): NexusEvent[] {
  const stop = carries(g, "moon", moonId);
  if (!stop) return [];
  const moon = g.db.get<MoonRow>("moons.byId", { id: moonId });
  if (!moon) return [];
  const planet = g.db.get<PlanetRow>("planets.byId", { id: moon.planet_id });
  return [{
    kind: "traffic.resumed",
    ...(planet ? { system_id: planet.system_id, planet_id: planet.id } : { planet_id: moon.planet_id }),
    moon_id: moon.id, ...(moon.task_id ? { task_id: moon.task_id } : {}),
    payload: { target_kind: "moon", target_id: moon.id, because },
  }];
}
