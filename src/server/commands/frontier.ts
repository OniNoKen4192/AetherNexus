import { append, appendAll } from "../../db/events.js";
import { SAFE_ID, idError } from "../../validate/spec.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { frontierView, prospectState, type ProspectState } from "./frontier-state.js";

type SectorRow = { id: string; status: "open" | "closed" };
type ProspectRow = {
  id: string; builds_on: string; status: "sighted" | "dropped"; system_id: string | null; expedition_id: string | null;
};

const has = (value: object, key: string): boolean => Object.hasOwn(value, key);
const given = (value: object, key: string): boolean => has(value, key) && (value as Record<string, unknown>)[key] !== undefined;
const clean = (value: string): string => value.trim();

function validId(id: string): void {
  if (!SAFE_ID.test(id)) throw new Refusal(idError(id));
}

function requireText(value: string, field: "title" | "goal" | "purpose", id: string): void {
  if (value === "") throw new Refusal(`${field} for '${id}' must not be empty`);
}

function prospect(g: Galaxy, id: string): ProspectRow | undefined {
  return g.db.get<ProspectRow>("prospects.byId", { id });
}

function requireLiveProspect(g: Galaxy, id: string): ProspectRow {
  const row = prospect(g, id);
  if (!row) throw new Refusal(`unknown prospect '${id}'`);
  if (row.status === "dropped") throw new Refusal(`prospect '${id}' has been dropped`);
  return row;
}

function validateBuildsOn(g: Galaxy, id: string, buildsOn: string[], amended: boolean): void {
  const seen = new Set<string>();
  for (const dependency of buildsOn) {
    validId(dependency);
    if (dependency === id) throw new Refusal(`prospect '${id}' cannot build on itself`);
    if (seen.has(dependency)) throw new Refusal(`prospect '${dependency}' is named more than once`);
    seen.add(dependency);
    const row = prospect(g, dependency);
    if (!row) throw new Refusal(`unknown prospect '${dependency}'`);
    if (row.status === "dropped") throw new Refusal(`prospect '${dependency}' has been dropped`);
  }
  if (!amended) return;
  const listFor = (prospectId: string): string[] => prospectId === id
    ? buildsOn
    : JSON.parse(prospect(g, prospectId)?.builds_on ?? "[]") as string[];
  const reaches = (start: string, target: string, visited: Set<string>): boolean => {
    if (start === target) return true;
    if (visited.has(start)) return false;
    visited.add(start);
    return listFor(start).some((next) => reaches(next, target, visited));
  };
  for (const dependency of buildsOn) {
    if (reaches(dependency, id, new Set())) throw new Refusal(`prospect '${dependency}' would create a cycle`);
  }
}

export function addSector(g: Galaxy, input: { id: string; title: string; goal: string }): { id: string } {
  const title = clean(input.title); const goal = clean(input.goal);
  append(g.db, { kind: "sector.added", payload: { id: input.id, title, goal } }, () => {
    validId(input.id);
    requireText(title, "title", input.id); requireText(goal, "goal", input.id);
    if (g.db.get("sectors.byId", { id: input.id })) throw new Refusal(`sector '${input.id}' already exists`);
  });
  return { id: input.id };
}

export function amendSector(g: Galaxy, input: { id: string; title?: string; goal?: string }): { id: string } {
  const title = given(input, "title") ? clean(input.title!) : undefined;
  const goal = given(input, "goal") ? clean(input.goal!) : undefined;
  const payload = { id: input.id, ...(title !== undefined ? { title } : {}), ...(goal !== undefined ? { goal } : {}) };
  append(g.db, { kind: "sector.amended", payload }, () => {
    validId(input.id);
    if (!g.db.get("sectors.byId", { id: input.id })) throw new Refusal(`unknown sector '${input.id}'`);
    if (!given(input, "title") && !given(input, "goal")) throw new Refusal(`sector '${input.id}' has nothing to change`);
    if (title !== undefined) requireText(title, "title", input.id);
    if (goal !== undefined) requireText(goal, "goal", input.id);
  });
  return { id: input.id };
}

export function closeSector(g: Galaxy, input: { id: string }): { id: string } {
  append(g.db, { kind: "sector.closed", payload: { id: input.id } }, () => {
    validId(input.id);
    const row = g.db.get<SectorRow>("sectors.byId", { id: input.id });
    if (!row) throw new Refusal(`unknown sector '${input.id}'`);
    if (row.status === "closed") throw new Refusal(`sector '${input.id}' is already closed`);
  });
  return { id: input.id };
}

export function sightProspect(g: Galaxy, input: { id: string; title: string; purpose: string; sectorId?: string; buildsOn?: string[] }): { id: string; position: number } {
  const title = clean(input.title); const purpose = clean(input.purpose);
  const buildsOn = input.buildsOn ?? [];
  const payload = { id: input.id, title, purpose, ...(given(input, "sectorId") ? { sector_id: input.sectorId } : {}), builds_on: buildsOn };
  append(g.db, { kind: "prospect.sighted", payload }, () => {
    validId(input.id);
    requireText(title, "title", input.id); requireText(purpose, "purpose", input.id);
    if (prospect(g, input.id)) throw new Refusal(`prospect '${input.id}' already exists`);
    if (input.sectorId !== undefined) {
      validId(input.sectorId);
      const sector = g.db.get<SectorRow>("sectors.byId", { id: input.sectorId });
      if (!sector) throw new Refusal(`unknown sector '${input.sectorId}'`);
      if (sector.status === "closed") throw new Refusal(`sector '${input.sectorId}' is closed`);
    }
    validateBuildsOn(g, input.id, buildsOn, false);
  });
  return { id: input.id, position: g.db.get<{ position: number }>("prospects.byId", { id: input.id })!.position };
}

export function amendProspect(g: Galaxy, input: { id: string; title?: string; purpose?: string; sectorId?: string | null; buildsOn?: string[] }): { id: string } {
  const title = given(input, "title") ? clean(input.title!) : undefined;
  const purpose = given(input, "purpose") ? clean(input.purpose!) : undefined;
  const payload: Record<string, unknown> = { id: input.id };
  if (title !== undefined) payload["title"] = title;
  if (purpose !== undefined) payload["purpose"] = purpose;
  if (given(input, "sectorId")) payload["sector_id"] = input.sectorId;
  if (given(input, "buildsOn")) payload["builds_on"] = input.buildsOn;
  append(g.db, { kind: "prospect.amended", payload }, () => {
    validId(input.id);
    requireLiveProspect(g, input.id);
    if (!["title", "purpose", "sectorId", "buildsOn"].some((key) => given(input, key))) throw new Refusal(`prospect '${input.id}' has nothing to change`);
    if (title !== undefined) requireText(title, "title", input.id);
    if (purpose !== undefined) requireText(purpose, "purpose", input.id);
    if (input.sectorId !== undefined && input.sectorId !== null) {
      validId(input.sectorId);
      if (!g.db.get("sectors.byId", { id: input.sectorId })) throw new Refusal(`unknown sector '${input.sectorId}'`);
    }
    const state = prospectState(g, input.id)!;
    if ((state === "opened" || state === "landed") && (given(input, "purpose") || given(input, "buildsOn"))) {
      throw new Refusal(`prospect '${input.id}' cannot change its purpose or dependencies; it is a system now: amend the system's planets instead`);
    }
    if (given(input, "buildsOn")) validateBuildsOn(g, input.id, input.buildsOn!, true);
    // The rule of setting out, kept afterwards: a member that builds on a prospect outside its expedition would never open.
    if (given(input, "buildsOn") && state === "in_expedition") {
      const own = prospect(g, input.id)!.expedition_id;
      for (const dependency of input.buildsOn!) {
        if (prospect(g, dependency)?.expedition_id !== own && prospectState(g, dependency) !== "landed") {
          throw new Refusal(`prospect '${input.id}' is in expedition ${own} and cannot build on '${dependency}', which is not landed and not in that expedition`);
        }
      }
    }
  });
  return { id: input.id };
}

function stateWords(state: ProspectState): string {
  if (state === "in_expedition") return "in an expedition";
  if (state === "opened") return "open";
  return state;
}

export function dropProspect(g: Galaxy, input: { id: string }): { id: string } {
  append(g.db, { kind: "prospect.dropped", payload: { id: input.id } }, () => {
    validId(input.id);
    requireLiveProspect(g, input.id);
    const state = prospectState(g, input.id)!;
    if (state !== "sighted") throw new Refusal(`prospect '${input.id}' is ${stateWords(state)}`);
    const dependents = g.db.all<ProspectRow>("prospects.all").filter((row) => row.status !== "dropped" && (JSON.parse(row.builds_on) as string[]).includes(input.id));
    if (dependents.length) throw new Refusal(`prospect '${input.id}' is still needed by ${dependents.map((row) => `'${row.id}'`).join(", ")}`);
  });
  return { id: input.id };
}

export function orderFrontier(g: Galaxy, input: { order: string[] }): { order: string[] } {
  let full: string[] = [];
  appendAll(g.db, () => {
    if (input.order.length === 0) throw new Refusal("the frontier order must not be empty");
    const seen = new Set<string>();
    for (const id of input.order) {
      validId(id);
      if (seen.has(id)) throw new Refusal(`prospect '${id}' is named more than once`);
      seen.add(id);
      if (!prospect(g, id)) throw new Refusal(`unknown prospect '${id}'`);
      if (prospectState(g, id) !== "sighted") throw new Refusal(`prospect '${id}' is no longer on the frontier`);
    }
    const current = frontierView(g).frontier.map((entry) => entry.id);
    full = [...input.order, ...current.filter((id) => !seen.has(id))];
    return [{ kind: "frontier.ordered", payload: { order: full } }];
  });
  return { order: full };
}

export function showFrontier(g: Galaxy): string {
  const view = frontierView(g);
  const lines = ["Sectors"];
  if (view.sectors.length === 0) lines.push("  (none)");
  for (const sector of view.sectors) {
    lines.push(`  ${sector.id}  ${sector.title} (${sector.prospects} prospect${sector.prospects === 1 ? "" : "s"}, ${sector.landed} landed)${sector.status === "closed" ? " — closed" : ""}`);
  }
  lines.push("The frontier");
  if (view.frontier.length === 0) lines.push("  (none)");
  view.frontier.forEach((entry, index) => lines.push(`  ${index + 1}. ${entry.id}  ${entry.title}${entry.sector_id ? ` [${entry.sector_id}]` : ""}${entry.waits_for.length ? `  waits for: ${entry.waits_for.join(", ")}` : ""}`));
  lines.push("Elsewhere");
  if (view.elsewhere.length === 0) lines.push("  (none)");
  for (const entry of view.elsewhere) lines.push(`  ${entry.id}  ${entry.title}: ${entry.state === "in_expedition" ? "in the expedition" : stateWords(entry.state)}`);
  return lines.join("\n");
}
