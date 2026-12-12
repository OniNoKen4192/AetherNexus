import type { NexusDb, Row } from "./open.js";
import { REDUCERS } from "./reducers/index.js";
export type NexusEvent = { kind: string; ts?: string; system_id?: string | null; planet_id?: string | null; moon_id?: string | null;
  voyage_id?: string | null; ship_id?: string | null; task_id?: string | null;
  /** The moon.assigned event id of the assignment a work event belongs to (a task id can be re-assigned after a drop). */
  assignment_id?: number | null; provider?: string | null; payload: Record<string, unknown> };
export type EventRow = NexusEvent & { id: number; ts: string };
export type Reducer = (db: NexusDb, ev: EventRow) => void;
/** One part of a transaction: it reads the database as the steps before it left it and returns what to append; a throw refuses. */
export type Step = () => NexusEvent[];

export function rowToEvent(r: Row): EventRow {
  return { ...(r as unknown as EventRow), payload: JSON.parse(String(r["payload"])) as Record<string, unknown> };
}
export function applyEvent(db: NexusDb, ev: EventRow): void {
  const reducer = REDUCERS[ev.kind];
  if (!reducer) throw new Error(`no reducer for '${ev.kind}'`);
  reducer(db, ev);
}
/**
 * Several events in one transaction. `build` runs inside it, so it may read the database to decide what to append
 * (which ship is idle, which names are taken) and two processes sharing the file cannot both decide on the same answer.
 * Events are applied in order: a later one sees the rows an earlier one wrote. A throw anywhere appends nothing.
 */
export function appendAll(db: NexusDb, build: () => NexusEvent[]): EventRow[] {
  return db.transaction(() => build().map((ev) => insertAndApply(db, ev)));
}
function insertAndApply(db: NexusDb, ev: NexusEvent): EventRow {
  const ts = ev.ts ?? new Date().toISOString();
  const { lastInsertRowid } = db.run("events.insert", {
    ts, kind: ev.kind, system_id: ev.system_id ?? null, planet_id: ev.planet_id ?? null, moon_id: ev.moon_id ?? null,
    voyage_id: ev.voyage_id ?? null, ship_id: ev.ship_id ?? null, task_id: ev.task_id ?? null, assignment_id: ev.assignment_id ?? null, provider: ev.provider ?? null, payload: JSON.stringify(ev.payload),
  });
  const row = rowToEvent(db.get("events.byId", { id: lastInsertRowid })!);
  applyEvent(db, row);
  return row;
}
/** One transaction. Each step's events are inserted and applied before the next step runs. */
export function appendSteps(db: NexusDb, steps: Step[]): EventRow[] {
  return db.transaction(() => {
    const rows: EventRow[] = [];
    for (const step of steps) for (const ev of step()) rows.push(insertAndApply(db, ev));
    return rows;
  });
}

class DryRunRollback {
  constructor(readonly findings: string[]) {}
}

/** Runs steps exactly as appendSteps does, reports mapped refusals, and always rolls the transaction back. */
export function trySteps(
  db: NexusDb,
  steps: { label: string; step: Step }[],
  refusal: (error: unknown) => string | null,
): string[] {
  try {
    db.transaction(() => {
      const findings: string[] = [];
      for (const entry of steps) {
        try {
          for (const ev of entry.step()) insertAndApply(db, ev);
        } catch (error) {
          const message = refusal(error);
          if (message === null) throw error;
          findings.push(`${entry.label}: ${message}`);
        }
      }
      throw new DryRunRollback(findings);
    });
  } catch (error) {
    if (error instanceof DryRunRollback) return error.findings;
    throw error;
  }
  throw new Error("dry run transaction returned without rolling back");
}
export function append(db: NexusDb, ev: NexusEvent, precheck?: () => void): EventRow {
  return db.transaction(() => {
    precheck?.();
    return insertAndApply(db, ev);
  });
}
