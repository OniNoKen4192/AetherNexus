import type { MapAction, MapProspectView, MapStreamView, MapView, SplitChoice } from "./types";

const statuses: MapView["status"][] = ["none", "drawing", "ready", "rejected", "questions", "failed", "approved"];
const actions: MapAction[] = ["draw_map", "redraw_map", "approve_map", "split_map", "discard_map"];
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
const strings = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((entry): entry is string => typeof entry === "string")
  : [];
const nullableString = (value: unknown): string | null => typeof value === "string" ? value : null;

function asStream(value: unknown): MapStreamView | null {
  const stream = record(value);
  if (stream === null || typeof stream["id"] !== "string" || typeof stream["mission"] !== "string" ||
      !Array.isArray(stream["territory"]) || !Array.isArray(stream["dependsOn"]) ||
      typeof stream["stage"] !== "number" || !Number.isFinite(stream["stage"])) return null;
  return {
    id: stream["id"], mission: stream["mission"], territory: strings(stream["territory"]),
    dependsOn: strings(stream["dependsOn"]), provides: nullableString(stream["provides"]), stage: stream["stage"],
  };
}

function asSplitChoice(value: unknown): SplitChoice | null {
  const choice = record(value);
  if (choice === null || !Array.isArray(choice["keep"]) ||
      !choice["keep"].every((id) => typeof id === "string") ||
      (choice["why"] !== "group" && choice["why"] !== "suggested") ||
      (choice["reason"] !== null && typeof choice["reason"] !== "string")) return null;
  return {
    keep: choice["keep"] as string[], why: choice["why"], reason: nullableString(choice["reason"]),
  };
}

function asProspect(value: unknown): MapProspectView | null {
  const prospect = record(value);
  if (prospect === null || typeof prospect["id"] !== "string" || typeof prospect["title"] !== "string" ||
      typeof prospect["purpose"] !== "string" || typeof prospect["buildsOnThis"] !== "boolean") return null;
  return {
    id: prospect["id"], title: prospect["title"], purpose: prospect["purpose"], buildsOnThis: prospect["buildsOnThis"],
  };
}

export function asMap(value: unknown): MapView | null {
  const map = record(value);
  if (map === null || !statuses.includes(map["status"] as MapView["status"]) || !Array.isArray(map["streams"])) return null;
  return {
    status: map["status"] as MapView["status"], voyage_id: nullableString(map["voyage_id"]),
    provider: nullableString(map["provider"]), streams: map["streams"].flatMap((stream) => {
      const read = asStream(stream);
      return read === null ? [] : [read];
    }),
    overview: nullableString(map["overview"]), findings: strings(map["findings"]), notes: strings(map["notes"]),
    note: nullableString(map["note"]), edited: map["edited"] === true,
    assigned: typeof map["assigned"] === "number" && Number.isFinite(map["assigned"]) ? map["assigned"] : 0,
    map_from: map["map_from"] === "hand" ? "hand" : "orchestrator",
    brief: nullableString(map["brief"]),
    split_choices: Array.isArray(map["split_choices"]) ? map["split_choices"].flatMap((choice) => {
      const read = asSplitChoice(choice);
      return read === null ? [] : [read];
    }) : [],
    split: (() => {
      const split = record(map["split"]);
      if (split === null || !Array.isArray(split["kept"]) || !split["kept"].every((id) => typeof id === "string")) return null;
      return {
        kept: split["kept"] as string[], note: nullableString(split["note"]), prospect: asProspect(split["prospect"]),
      };
    })(),
  };
}

export function mapActionsOf(system: Record<string, unknown>): MapAction[] {
  return Array.isArray(system["map_actions"])
    ? system["map_actions"].filter((action): action is MapAction => actions.includes(action as MapAction))
    : [];
}

export function mapHeading(hqLine: unknown): string | null {
  return typeof hqLine === "string" && hqLine.length > 0 ? `Fleet HQ — ${hqLine}` : null;
}

export function mapStages(map: MapView): { label: string; streams: MapStreamView[] }[] {
  const stages = new Map<number, MapStreamView[]>();
  for (const stream of map.streams) {
    const grouped = stages.get(stream.stage) ?? [];
    grouped.push(stream);
    stages.set(stream.stage, grouped);
  }
  return [...stages.entries()].sort(([left], [right]) => left - right)
    .map(([stage, streams]) => ({ label: `Stage ${stage}`, streams }));
}

export function mapButtons(offered: MapAction[], map: MapView): { action: MapAction; label: string; needsNote: boolean }[] {
  return offered.map((action) => {
    if (action === "draw_map") return { action, label: map.status === "none" ? "Draw map" : "Draw again", needsNote: false };
    if (action === "approve_map") return { action, label: map.status === "approved" ? "Finish assigning" : "Approve", needsNote: false };
    if (action === "redraw_map") return { action, label: "Redraw…", needsNote: true };
    if (action === "split_map") return { action, label: "Split…", needsNote: false };
    return { action, label: "Discard", needsNote: false };
  });
}

export function splitChoices(map: MapView): { label: string; keep: string[] }[] {
  return map.split_choices.map((choice) => {
    const ids = choice.keep.join(", ");
    if (choice.why === "group") return { label: `Keep ${ids} (a group of its own)`, keep: choice.keep };
    return { label: `Keep ${ids} (suggested${choice.reason === null || choice.reason === "" ? "" : `: ${choice.reason}`})`, keep: choice.keep };
  });
}

export function splitCommand(systemId: string, keep: string[], note?: string): { name: "map.split"; body: Record<string, unknown> } {
  const trimmed = note?.trim() ?? "";
  return { name: "map.split", body: trimmed === "" ? { systemId, keep } : { systemId, keep, note: trimmed } };
}

export function splitSummary(map: MapView): string | null {
  const split = map.split;
  if (split === null || split.prospect === null) return null;
  return `Split: keeps ${split.kept.join(", ")}. The rest becomes prospect ${split.prospect.id} (${split.prospect.title}).`;
}

export function mapCommand(action: MapAction, systemId: string, note?: string): { name: string; body: Record<string, unknown> } {
  if (action === "draw_map") return { name: "map.draw", body: { systemId } };
  if (action === "redraw_map") return { name: "map.redraw", body: { systemId, note: note?.trim() ?? "" } };
  if (action === "approve_map") return { name: "map.approve", body: { systemId } };
  if (action === "discard_map") return { name: "map.discard", body: { systemId } };
  // A split names the streams it keeps: it is built by splitCommand, never here.
  throw new Error(`mapCommand has no command for '${action}'`);
}

export function mapNeedsAttention(map: MapView): boolean {
  return map.status === "ready" || map.status === "rejected" || map.status === "questions" || map.status === "failed";
}

export function mapTrouble(map: MapView): { heading: string; items: string[] } | null {
  if (map.status === "rejected") return { heading: "The map was rejected:", items: map.findings };
  if (map.status === "questions") return { heading: "The orchestrator has questions:", items: map.findings };
  if (map.status === "failed") return { heading: "The drawing failed:", items: map.findings };
  return null;
}

export function mapTreeQuestion(decisions: Record<string, unknown>[], systemId: string): number | null {
  const decision = decisions.find((row) => row["kind"] === "main_tree_changed" && row["target_kind"] === "system" && row["target_id"] === systemId);
  return decision !== undefined && typeof decision["id"] === "number" && Number.isFinite(decision["id"]) ? decision["id"] : null;
}

export function refusalFindings(details: unknown): string[] {
  const value = record(details);
  return value === null ? [] : strings(value["findings"]);
}
