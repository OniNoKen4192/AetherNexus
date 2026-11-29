import { createHash } from "node:crypto";
import type { PlanetKind } from "./bodies.js";

export type CargoStream = {
  stream_id: string;
  planet: { name: string; kind: PlanetKind };
  depends_on: readonly string[] | null;
};

export type CargoLore = {
  stream_id: string;
  label: string;
  description: string;
  manufacturer?: string;
  designation?: string;
};

const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

/** A canonical view of the graph, with signatures for products whose upstream graph is known. */
export function cargoGraph(streams: readonly CargoStream[], theme: string | null) {
  const nodes = streams.map(({ stream_id, planet, depends_on }) => ({
    stream_id, planet: { name: planet.name, kind: planet.kind },
    depends_on: depends_on === null ? null : [...new Set(depends_on)].sort(compare),
  })).sort((a, b) => compare(a.stream_id, b.stream_id));
  const byId = new Map<string, (typeof nodes)[number]>();
  const ambiguous = new Set<string>();
  for (const node of nodes) {
    if (byId.has(node.stream_id)) ambiguous.add(node.stream_id);
    byId.set(node.stream_id, node);
  }
  for (const id of ambiguous) byId.delete(id);

  const successors = new Map<string, string[]>();
  const remaining = new Map<string, number>();
  const ready: string[] = [];
  for (const { stream_id, depends_on } of byId.values()) {
    if (depends_on === null) continue;
    remaining.set(stream_id, depends_on.length);
    if (depends_on.length === 0) ready.push(stream_id);
    for (const upstream of depends_on) {
      const downstream = successors.get(upstream) ?? [];
      downstream.push(stream_id);
      successors.set(upstream, downstream);
    }
  }

  const inputs = new Map<string, string>();
  for (const id of ready) {
    const node = byId.get(id)!;
    inputs.set(id, digest([theme, node, node.depends_on!.map((upstream) => inputs.get(upstream))]));
    for (const successor of successors.get(id) ?? []) {
      const count = remaining.get(successor)! - 1;
      remaining.set(successor, count);
      if (count === 0) ready.push(successor);
    }
  }
  return { nodes, theme, inputs, complete: inputs.size === nodes.length, fingerprint: digest([theme, nodes]) };
}

export function fallbackCargo({ stream_id, planet }: CargoStream): CargoLore {
  return {
    stream_id,
    label: `${planet.name} cargo lot`,
    description: `Standard freight prepared at ${planet.name} for this work stream.`,
  };
}

const MAX_RESPONSE = 64 * 1024;
const fields = { label: 100, description: 300, manufacturer: 80, designation: 48 } as const;
const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function cargoEntry(value: unknown): CargoLore | null {
  if (!object(value) || typeof value.stream_id !== "string") return null;
  if (Object.keys(value).some((key) => key !== "stream_id" && !Object.hasOwn(fields, key))) return null;
  const entry: Partial<CargoLore> = { stream_id: value.stream_id };
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const field = value[key];
    if (field === undefined && (key === "manufacturer" || key === "designation")) continue;
    if (typeof field !== "string" || field.length > fields[key] || !field.trim() || /[\p{Cc}\p{Cf}<>]/u.test(field)) return null;
    entry[key] = field.trim();
  }
  return entry as CargoLore;
}

export function parseCargoLore(raw: string, expected: ReadonlySet<string>): CargoLore[] | null {
  if (raw.length > MAX_RESPONSE) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!object(value) || Object.keys(value).length !== 1 || !Array.isArray(value.cargo) || value.cargo.length !== expected.size) return null;

  const seen = new Set<string>();
  const manifest: CargoLore[] = [];
  for (const item of value.cargo) {
    const entry = cargoEntry(item);
    if (!entry || !expected.has(entry.stream_id) || seen.has(entry.stream_id)) return null;
    seen.add(entry.stream_id);
    manifest.push(entry);
  }
  return manifest;
}
