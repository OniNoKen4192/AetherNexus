import type { ExpeditionSnapshot, FrontierSnapshot } from "./types";
import { prospectStateText } from "./labels";

export function checkedIn(listed: string[], checked: string[]): string[] {
  return listed.filter((id) => checked.includes(id));
}

export function frontierRows(f: FrontierSnapshot): {
  id: string; title: string; sector: string | null; waitsFor: string; actions: string[];
}[] {
  const sectors = new Map(f.sectors.map((sector) => [sector.id, sector.title]));
  return f.frontier.map((prospect) => ({
    id: prospect.id,
    title: prospect.title,
    sector: prospect.sector_id === null ? null : sectors.get(prospect.sector_id) ?? prospect.sector_id,
    waitsFor: prospect.waits_for.join(", "),
    actions: prospect.actions,
  }));
}

export function expeditionSummary(e: ExpeditionSnapshot | null): {
  heading: string;
  waiting: string[];
  rows: { id: string; title: string; state: string; system: string | null; actions: string[] }[];
} | null {
  if (e === null) return null;
  return {
    heading: e.line,
    waiting: e.waiting_on_owner,
    rows: e.prospects.map((prospect) => ({
      id: prospect.id,
      title: prospect.title,
      state: prospect.put_back === null ? prospectStateText(prospect.state) : `put back — ${prospect.put_back}`,
      system: prospect.system_id,
      actions: prospect.actions,
    })),
  };
}

export function moved(order: string[], id: string, by: -1 | 1): string[] {
  const result = [...order];
  const index = result.indexOf(id);
  const next = index + by;
  if (index < 0 || next < 0 || next >= result.length) return result;
  [result[index], result[next]] = [result[next]!, result[index]!];
  return result;
}

export function isFrontierEvent(kind: string): boolean {
  return ["sector.", "prospect.", "frontier.", "expedition."].some((prefix) => kind.startsWith(prefix));
}
