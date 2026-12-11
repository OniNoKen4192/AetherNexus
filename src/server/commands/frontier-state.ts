import type { Galaxy } from "../galaxy.js";

export type ProspectState = "sighted" | "in_expedition" | "opened" | "landed" | "dropped";
export type ProspectView = {
  id: string; title: string; purpose: string; sector_id: string | null; builds_on: string[];
  position: number; state: ProspectState; system_id: string | null; expedition_id: string | null;
  waits_for: string[];
};
export type SectorView = {
  id: string; title: string; goal: string; status: "open" | "closed"; prospects: number; landed: number;
};

type ProspectRow = {
  id: string; title: string; purpose: string; sector_id: string | null; builds_on: string; position: number;
  status: "sighted" | "dropped"; system_id: string | null; expedition_id: string | null;
};
type SectorRow = { id: string; title: string; goal: string; status: "open" | "closed" };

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
