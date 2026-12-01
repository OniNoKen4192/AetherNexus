import type { Stop, TrafficAction } from "./types";

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;

export function asStop(value: unknown): Stop | null {
  const stop = record(value);
  if (stop === null) return null;
  const kind = stop["target_kind"];
  if (kind !== "galaxy" && kind !== "system" && kind !== "planet" && kind !== "moon") return null;
  if (typeof stop["target_id"] !== "string" || typeof stop["note"] !== "string" || typeof stop["since"] !== "string") return null;
  if (stop["task_id"] !== undefined && stop["task_id"] !== null && typeof stop["task_id"] !== "string") return null;
  return { target_kind: kind, target_id: stop["target_id"], task_id: typeof stop["task_id"] === "string" ? stop["task_id"] : null, note: stop["note"], since: stop["since"] };
}

export function trafficActionsOf(row: Record<string, unknown>): TrafficAction[] {
  const actions = row["traffic_actions"];
  return Array.isArray(actions) ? actions.filter((action): action is TrafficAction => action === "stop_traffic" || action === "resume_traffic") : [];
}

export function stopBanner(stop: Stop, formatTime: (iso: string) => string): string {
  const slash = stop.target_id.indexOf("/");
  const target = stop.target_kind === "galaxy" ? "all traffic"
    : stop.target_kind === "system" ? `system '${stop.target_id}'`
    : stop.target_kind === "planet" ? `planet '${slash < 0 ? stop.target_id : stop.target_id.slice(slash + 1)}'`
    : `moon ${stop.task_id ?? stop.target_id}`;
  return `Ground stop: ${target} (since ${formatTime(stop.since)})${stop.note === "" ? "" : ` — ${stop.note}`}`;
}

export function stopMarker(stop: Stop, ownKind: Stop["target_kind"], ownId: string): string {
  if (stop.target_kind === ownKind && stop.target_id === ownId) return "ground stop";
  if (stop.target_kind === "system") return "ground stop on the system";
  if (stop.target_kind === "planet") return "ground stop on the planet";
  if (stop.target_kind === "galaxy") return "ground stop on all traffic";
  return "ground stop on the moon";
}

export function trafficCommand(action: TrafficAction, target: Stop["target_kind"], id: string | null, note?: string):
  | { name: "traffic.stop"; body: { target: string; id?: string; note?: string }; label: "Ground stop" }
  | { name: "traffic.resume"; body: { target: string; id?: string }; label: "Lift" } {
  const body: { target: string; id?: string; note?: string } = { target };
  if (target !== "galaxy" && id !== null) body.id = id;
  if (action === "stop_traffic") {
    const trimmed = note?.trim();
    if (trimmed) body.note = trimmed;
    return { name: "traffic.stop", body, label: "Ground stop" };
  }
  return { name: "traffic.resume", body, label: "Lift" };
}

/** The feed events that issue or lift a ground stop. One of them can change any place the stop covers, whatever scope the event itself carries. */
export function isTrafficEvent(kind: string): boolean {
  return kind === "traffic.stopped" || kind === "traffic.resumed";
}
