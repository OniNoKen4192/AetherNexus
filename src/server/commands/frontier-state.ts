import type { Galaxy } from "../galaxy.js";
import { mapView } from "./map-state.js";
import { landingUnfinished, landingView, pendingLand, shakedownView } from "./shakedown-state.js";

export type ProspectState = "sighted" | "in_expedition" | "opened" | "landed" | "dropped";
export type ProspectView = {
  id: string; title: string; purpose: string; sector_id: string | null; builds_on: string[];
  position: number; state: ProspectState; system_id: string | null; expedition_id: string | null;
  waits_for: string[];
};
export type SectorView = {
  id: string; title: string; goal: string; status: "open" | "closed"; prospects: number; landed: number;
};
export type ExpeditionView = {
  id: string; status: "out" | "returned"; set_out_ts: string; returned_ts: string | null;
  prospects: { id: string; title: string; state: ProspectState; system_id: string | null; put_back: string | null; waits_for: string[] }[];
  landed: number; waiting_on_owner: string[]; line: string;
};

type ProspectRow = {
  id: string; title: string; purpose: string; sector_id: string | null; builds_on: string; position: number;
  status: "sighted" | "dropped"; system_id: string | null; expedition_id: string | null;
};
type SectorRow = { id: string; title: string; goal: string; status: "open" | "closed" };
type ExpeditionRow = { id: string; status: "out" | "returned"; set_out_ts: string; returned_ts: string | null };
type ExpeditionProspectRow = { prospect_id: string; put_back_event_id: number | null; put_back_note: string | null };
type SystemRow = { id: string; title: string | null };
type PlanetRow = { id: string };
type MoonRow = { task_id: string | null };
type DecisionRow = { kind: string; target_kind: string; target_id: string };

function stateOf(g: Galaxy, row: ProspectRow): ProspectState {
  if (row.status === "dropped") return "dropped";
  if (row.system_id !== null) return g.db.get<{ status: "open" | "landed" }>("systems.byId", { id: row.system_id })?.status === "landed" ? "landed" : "opened";
  if (row.expedition_id !== null) return "in_expedition";
  return "sighted";
}

export function prospectState(g: Galaxy, id: string): ProspectState | null {
  const row = g.db.get<ProspectRow>("prospects.byId", { id });
  return row ? stateOf(g, row) : null;
}

export function frontierView(g: Galaxy): { sectors: SectorView[]; frontier: ProspectView[]; elsewhere: ProspectView[] } {
  const rows = g.db.all<ProspectRow>("prospects.all");
  const states = new Map(rows.map((row) => [row.id, stateOf(g, row)]));
  const views: ProspectView[] = rows.map((row) => {
    const buildsOn = JSON.parse(row.builds_on) as string[];
    return {
      id: row.id, title: row.title, purpose: row.purpose, sector_id: row.sector_id, builds_on: buildsOn,
      position: row.position, state: states.get(row.id)!, system_id: row.system_id, expedition_id: row.expedition_id,
      waits_for: buildsOn.filter((id) => states.get(id) !== "landed"),
    };
  });
  const sectors = g.db.all<SectorRow>("sectors.all").map((sector): SectorView => {
    const members = views.filter((prospect) => prospect.sector_id === sector.id && prospect.state !== "dropped");
    return {
      id: sector.id, title: sector.title, goal: sector.goal, status: sector.status,
      prospects: members.length, landed: members.filter((prospect) => prospect.state === "landed").length,
    };
  });
  return {
    sectors,
    frontier: views.filter((prospect) => prospect.state === "sighted"),
    elsewhere: views.filter((prospect) => prospect.state === "in_expedition" || prospect.state === "opened" || prospect.state === "landed"),
  };
}

const MAP_DECISION_KINDS = new Set(["approve_map", "map_rejected", "map_questions", "map_failed"]);
const QUESTION_EXCLUSIONS = new Set([...MAP_DECISION_KINDS, "land"]);

function decisionsOn(g: Galaxy, targetKind: string, targetId: string): DecisionRow[] {
  return g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: targetId })
    .filter((decision) => decision.target_kind === targetKind && decision.target_id === targetId);
}

function questionCount(g: Galaxy, systemId: string): number {
  let count = decisionsOn(g, "system", systemId).filter((decision) => !QUESTION_EXCLUSIONS.has(decision.kind)).length;
  for (const planet of g.db.all<PlanetRow>("planets.bySystem", { system_id: systemId })) {
    count += decisionsOn(g, "planet", planet.id).filter((decision) => !QUESTION_EXCLUSIONS.has(decision.kind)).length;
    for (const moon of g.db.all<MoonRow>("moons.byPlanet", { planet_id: planet.id })) {
      if (moon.task_id !== null) count += decisionsOn(g, "moon", moon.task_id).filter((decision) => !QUESTION_EXCLUSIONS.has(decision.kind)).length;
    }
  }
  return count;
}

function ownerWaits(g: Galaxy, system: SystemRow): string[] {
  const title = system.title?.trim() || system.id;
  const waiting: string[] = [];
  const map = mapView(g, system.id);
  const systemDecisions = decisionsOn(g, "system", system.id);
  if (map.status === "ready") waiting.push(`${map.split_choices.length > 0 ? "approve or split" : "approve"} the map of ${title}`);
  else if (map.status === "questions" || map.status === "failed"
    || (map.status === "rejected" && systemDecisions.some((decision) => decision.kind === "map_rejected"))) waiting.push(`look at the map of ${title}`);
  const shakedown = shakedownView(g, system.id);
  if (pendingLand(g, system.id)) {
    // A request to land whose shakedown no longer stands cannot be answered by landing. At `highways` the fleet runs
    // the shakedown again by itself, so nothing waits for the owner there.
    if (!shakedown.stale) waiting.push(`land ${title}`);
    else if (!["highways", "autopilot"].includes(g.config.automation.level)) waiting.push(`run the shakedown of ${title} again`);
  } else if ((shakedown.status === "problems" || shakedown.status === "suite_failed") && !shakedown.stale) waiting.push(`look at the shakedown of ${title}`);
  if (landingView(g, system.id).status === "awaiting_merge") waiting.push(`merge the pull request of ${title}`);
  const questions = questionCount(g, system.id);
  if (questions > 0) waiting.push(`answer ${questions} ${questions === 1 ? "question" : "questions"} in ${title}`);
  return waiting;
}

export function expeditionView(g: Galaxy): ExpeditionView | null {
  const count = g.db.get<{ n: number }>("expeditions.count")?.n ?? 0;
  const expedition = g.db.get<ExpeditionRow>("expeditions.out")
    ?? (count > 0 ? g.db.get<ExpeditionRow>("expeditions.byId", { id: `E-${count}` }) : undefined);
  if (!expedition) return null;
  const rows = g.db.all<ExpeditionProspectRow>("expeditionProspects.byExpedition", { expedition_id: expedition.id });
  const prospects = rows.map((row) => {
    const prospect = g.db.get<ProspectRow>("prospects.byId", { id: row.prospect_id })!;
    const buildsOn = JSON.parse(prospect.builds_on) as string[];
    return {
      id: prospect.id, title: prospect.title, state: prospectState(g, prospect.id)!, system_id: prospect.system_id,
      put_back: row.put_back_event_id === null ? null : row.put_back_note,
      waits_for: buildsOn.filter((id) => prospectState(g, id) !== "landed"),
    };
  });
  const landed = prospects.filter((prospect) => prospect.put_back === null && prospect.state === "landed").length;
  const waiting_on_owner = expedition.status === "returned" ? [] : prospects.flatMap((prospect) => {
    if (prospect.put_back !== null) return [];
    // A member that builds on one the owner put back can never open while it stays in the expedition: nothing else
    // would say so, and the expedition would wait for ever.
    const gone = prospects.find((other) => other.put_back !== null && prospect.waits_for.includes(other.id));
    // Put back before it was opened, it is on the frontier again and cannot open while this expedition is out. Put back
    // after, its system is still there and the owner may see it through by hand; landing it lets the member open.
    if (gone) return [`${prospect.title} builds on ${gone.title}, which was put back: ${gone.system_id === null ? "" : `land ${gone.title} by hand, or `}put ${prospect.title} back too`];
    if (prospect.system_id === null) return [];
    const system = g.db.get<SystemRow>("systems.byId", { id: prospect.system_id });
    if (!system) return [];
    // A landing on record whose branch has not moved is the owner's to finish, and what builds on it waits for that.
    if (prospect.state === "landed") return landingUnfinished(g, system.id) ? [`land ${system.title?.trim() || system.id} again`] : [];
    return ownerWaits(g, system);
  });
  const active = prospects.filter((prospect) => prospect.put_back === null).length;
  const putBack = prospects.length - active;
  let line = expedition.status === "out"
    ? `expedition ${expedition.id}: ${landed} of ${active} landed`
    : `expedition ${expedition.id} returned ${(expedition.returned_ts ?? "").slice(0, 10)}: ${landed} landed, ${putBack} put back`;
  if (expedition.status === "out" && waiting_on_owner.length > 0) {
    line += `; waiting for you: ${waiting_on_owner[0]}`;
    if (waiting_on_owner.length > 1) line += ` (and ${waiting_on_owner.length - 1} more)`;
  }
  return {
    id: expedition.id, status: expedition.status, set_out_ts: expedition.set_out_ts, returned_ts: expedition.returned_ts,
    prospects, landed, waiting_on_owner, line,
  };
}

/**
 * A system whose prospect was put back after it was opened: it is outside every expedition, the owner's commands still
 * work there, and the scheduler starts nothing new in it.
 */
export function putBackSystem(g: Galaxy, systemId: string): boolean {
  const prospect = g.db.all<ProspectRow>("prospects.bySystem", { system_id: systemId })[0];
  return prospect !== undefined && prospect.expedition_id === null;
}

export function expeditionDue(g: Galaxy): string | null {
  const expedition = g.db.get<ExpeditionRow>("expeditions.out");
  if (!expedition) return null;
  const rows = g.db.all<ExpeditionProspectRow>("expeditionProspects.byExpedition", { expedition_id: expedition.id });
  return rows.every((row) => row.put_back_event_id !== null || prospectState(g, row.prospect_id) === "landed") ? expedition.id : null;
}
