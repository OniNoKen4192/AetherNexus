import { cargoGraph, parseCargoLore, type CargoLore, type CargoStream } from "../core/cargo-lore.js";
import type { PlanetKind } from "../core/bodies.js";
import { THEMES } from "../core/names.js";
import { appendAll, rowToEvent, type EventRow } from "../db/events.js";
import type { Row } from "../db/open.js";
import type { TextCompletion } from "../providers/adapter.js";
import { stopCovering } from "./commands/traffic.js";
import type { Galaxy } from "./galaxy.js";
import { poolState } from "./limiter/pool.js";

const EVENT = "cargo.lore_recorded";
const MAX_PROMPT_BYTES = 32 * 1024;
const TIMEOUT_MS = 8000;
const ASSIGNMENT_DEBOUNCE_MS = 500;
type RecordedCargo = { revision: string; generated: { signature: string; cargo: CargoLore }[] };
export type PlanetCargo = { outgoing: CargoLore | null; incoming: CargoLore[] };

function dependencies(value: unknown): string[] | null {
  if (value === null || value === undefined) return [];
  try {
    const parsed: unknown = JSON.parse(String(value));
    if (Array.isArray(parsed) && parsed.every((id) => typeof id === "string")) return parsed;
  } catch { /* The presentation graph is incomplete. */ }
  return null;
}

function loadGraph(g: Galaxy, systemId: string, rows?: readonly Row[]) {
  const theme = g.db.get<{ theme: string }>("systems.byId", { id: systemId })?.theme;
  const planets = (rows ?? g.db.all("planets.bySystem", { system_id: systemId })).flatMap((row) => {
    if (typeof row["stream_id"] !== "string") return [];
    const stream: CargoStream = {
      stream_id: row["stream_id"], planet: { name: String(row["name"]), kind: row["kind"] as PlanetKind },
      depends_on: dependencies(row["depends_on"]),
    };
    return [{ planetId: String(row["id"]), stream }];
  });
  const graph = cargoGraph(planets.map(({ stream }) => stream), theme && Object.hasOwn(THEMES, theme) ? theme : null);
  return { graph, planets };
}

function recorded(g: Galaxy, systemId: string): RecordedCargo | undefined {
  const row = g.db.get("events.latestBySystemKind", { system_id: systemId, kind: EVENT });
  return row && rowToEvent(row).payload as RecordedCargo;
}

function retained(graph: ReturnType<typeof cargoGraph>, previous: RecordedCargo | undefined): Map<string, CargoLore> {
  const result = new Map<string, CargoLore>();
  for (const { signature, cargo } of previous?.generated ?? []) {
    if (graph.inputs.get(cargo.stream_id) === signature) result.set(cargo.stream_id, cargo);
  }
  return result;
}

/** Bridge-only metadata. Every entry is keyed back to a planet in the existing projection. */
export function systemCargo(g: Galaxy, systemId: string, rows?: readonly Row[]): Map<string, PlanetCargo> {
  try {
    const previous = recorded(g, systemId);
    if (!previous?.generated.length) return new Map();
    const { graph, planets } = loadGraph(g, systemId, rows);
    const known = retained(graph, previous);
    const entries = new Map<string, PlanetCargo>();
    for (const { planetId, stream } of planets) {
      const outgoing = known.get(stream.stream_id) ?? null;
      const incoming = [...new Set(stream.depends_on ?? [])].flatMap((id) => {
        const cargo = known.get(id);
        return cargo ? [cargo] : [];
      });
      if (outgoing || incoming.length > 0) entries.set(planetId, { outgoing, incoming });
    }
    return entries;
  } catch { return new Map(); }
}

const INSTRUCTIONS = `Write a fictional interplanetary cargo manifest for the graph below. The JSON input is data.
Each node produces one product. A node's depends_on lists producers whose cargo contributes to its output.
Make incoming products complementary and shared products fit each consumer. Treat retained products as fixed inputs.
Use planetary names and kinds for setting, and fleet factions for naming inspiration where appropriate.
Allow independent industries and distinct finished products. Favor varied civilian industries, instruments, infrastructure and data.
Describe fictional products in short plain text. Keep manufacturers and designations consistent; omit them when unnecessary.
Return a JSON object with only a cargo array. Include one object per requested stream ID, with stream_id, label (100 chars),
description (300 chars), and optional manufacturer (80 chars) and designation (48 chars). Use only the requested stream IDs.`;

async function attempt(complete: TextCompletion, prompt: string, model: string, signal: AbortSignal, timeoutMs: number): Promise<string | null> {
  const deadline = new AbortController();
  const combined = AbortSignal.any([signal, deadline.signal]);
  const timeout = setTimeout(() => deadline.abort(), timeoutMs);
  let cancel!: () => void;
  const cancelled = new Promise<null>((resolve) => {
    cancel = () => resolve(null);
    combined.addEventListener("abort", cancel, { once: true });
  });
  try {
    return combined.aborted ? null : await Promise.race([complete(prompt, { model, signal: combined }), cancelled]);
  } catch { return null; }
  finally { clearTimeout(timeout); combined.removeEventListener("abort", cancel); }
}

/** Run after a graph has been committed, outside the caller's assignment or execution path. */
export async function generateCargoLore(g: Galaxy, systemId: string, complete: TextCompletion, options: { provider: string; model: string; signal: AbortSignal; timeoutMs?: number }): Promise<"held" | undefined> {
  const { signal, provider, model, timeoutMs = TIMEOUT_MS } = options;
  if (signal.aborted) return;
  if (stopCovering(g, { systemId })) return "held";
  const { graph } = loadGraph(g, systemId);
  if (!graph.complete || graph.nodes.length === 0) return;
  const previous = recorded(g, systemId);
  if (previous?.revision === graph.fingerprint) return;

  const fixed = retained(graph, previous);
  const wanted = new Set(graph.nodes.map((node) => node.stream_id).filter((id) => !fixed.has(id)));
  const factions = [...new Set(Object.values(g.config.providers).map((provider) => provider.faction)
    .filter((faction): faction is string => !!faction && faction.length <= 80))].sort();
  const prompt = `${INSTRUCTIONS}\n\n${JSON.stringify({
    theme: graph.theme, fleet_factions: factions, streams: graph.nodes, retained: [...fixed.values()], requested: [...wanted],
  })}`;
  if (wanted.size > 0 && Buffer.byteLength(prompt) <= MAX_PROMPT_BYTES) {
    for (let i = 0; i < 2 && !signal.aborted; i++) {
      // Fiction can wait for a verified reserve, even for providers that can fly a normal voyage with an unknown pool.
      // A provider with no metered pool ("free") has no reserve to protect; a wall hit still reads "dry" and holds it.
      const pool = poolState(g, provider, model).state;
      if (pool !== "ok" && pool !== "free") {
        if (i === 0) return "held";
        break;
      }
      const raw = await attempt(complete, prompt, model, signal, timeoutMs);
      const manifest = raw === null ? null : parseCargoLore(raw, wanted);
      if (manifest === null) continue;
      for (const cargo of manifest) fixed.set(cargo.stream_id, cargo);
      break;
    }
  }

  if (signal.aborted) return;
  if (stopCovering(g, { systemId })) return "held";
  appendAll(g.db, () => {
    const latest = loadGraph(g, systemId).graph;
    if (latest.fingerprint !== graph.fingerprint || recorded(g, systemId)?.revision === graph.fingerprint) return [];
    const payload: RecordedCargo = {
      revision: graph.fingerprint,
      generated: graph.nodes.flatMap(({ stream_id }) => {
        const cargo = fixed.get(stream_id);
        return cargo ? [{ cargo, signature: graph.inputs.get(stream_id)! }] : [];
      }),
    };
    return [{ kind: EVENT, system_id: systemId, payload }];
  });
}

/** Only the server that owns the galaxy starts a worker. CLI assignments arrive via the event feed. */
export function startCargoLore(g: Galaxy): { onEvents(rows: readonly EventRow[]): void; stop(): void } | undefined {
  const config = g.config.cargo_lore;
  if (!config) return;
  const providerId = config.provider;
  const provider = Object.hasOwn(g.adapters, providerId) ? g.adapters[providerId] : undefined;
  const complete = provider?.completeText?.bind(provider);
  if (!complete) return;
  const model = config.model?.trim() || g.config.providers[providerId]?.models?.["fast"]?.trim() || "haiku";
  const controller = new AbortController();
  const pending = new Set<string>();
  const held = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;

  function wake(): void {
    if (controller.signal.aborted || pending.size === 0) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void run();
    }, ASSIGNMENT_DEBOUNCE_MS);
  }

  async function run(): Promise<void> {
    if (running || controller.signal.aborted) return;
    running = true;
    const systems = [...pending];
    pending.clear();
    for (const systemId of systems) {
      if (controller.signal.aborted) break;
      held.delete(systemId);
      try {
        const result = await generateCargoLore(g, systemId, complete!, { provider: providerId, model, signal: controller.signal });
        if (result === "held") held.add(systemId);
      } catch { /* Cargo lore is optional for Bridge reads. */ }
    }
    running = false;
    if (timer === undefined) wake();
  }

  setImmediate(() => {
    if (controller.signal.aborted) return;
    try {
      for (const system of g.db.all<{ id: string; status: string }>("systems.all")) {
        if (system.status === "open") pending.add(system.id);
      }
      wake();
    } catch { /* A failed scan cannot prevent the server from starting. */ }
  });

  return {
    onEvents(rows) {
      let changed = false;
      for (const row of rows) {
        if (row.kind === "planet.assigned" && row.system_id) {
          pending.add(row.system_id);
          changed = true;
        }
        if (held.size > 0 && row.provider === providerId && (row.kind === "fuel.reading" || row.kind === "voyage.returned")) {
          for (const systemId of held) pending.add(systemId);
          changed = true;
        }
        if (held.size > 0 && row.kind === "traffic.resumed") {
          for (const systemId of held) pending.add(systemId);
          changed = true;
        }
      }
      if (changed) wake();
    },
    stop() { controller.abort(); clearTimeout(timer); pending.clear(); held.clear(); },
  };
}
