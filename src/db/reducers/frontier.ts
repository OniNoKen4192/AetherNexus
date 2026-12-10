import type { EventRow, Reducer } from "../events.js";
import type { NexusDb } from "../open.js";
import type { StatementName } from "../statements.js";

/** Run a statement that changes one row, refusing an event that names a row which does not exist. */
function one(db: NexusDb, statement: StatementName, params: Record<string, unknown>, what: string): void {
  if (db.run(statement, params).changes !== 1) throw new Error(`${what}, which does not exist`);
}
const idOf = (ev: EventRow, what: string): string => {
  const id = (ev.payload as { id?: unknown }).id;
  if (typeof id !== "string" || id === "") throw new Error(`${ev.kind} names no ${what}`);
  return id;
};
const has = (p: object, key: string): boolean => Object.hasOwn(p, key);

export const frontierReducers: Record<string, Reducer> = {
  "sector.added": (db, ev) => {
    const p = ev.payload as { title: string; goal: string };
    db.run("sectors.insert", { id: idOf(ev, "sector"), title: p.title, goal: p.goal, added_ts: ev.ts, last_event_id: ev.id });
  },
  // Only the keys the event carries are changed.
  "sector.amended": (db, ev) => {
    const p = ev.payload as { title?: string; goal?: string }; const id = idOf(ev, "sector");
    one(db, "sectors.amend", { id, title: p.title ?? null, goal: p.goal ?? null, last_event_id: ev.id }, `sector '${id}' is amended`);
  },
  "sector.closed": (db, ev) => {
    const id = idOf(ev, "sector");
    one(db, "sectors.close", { id, last_event_id: ev.id }, `sector '${id}' is closed`);
  },
  // A new prospect goes to the end of the frontier.
  "prospect.sighted": (db, ev) => {
    const p = ev.payload as { title: string; purpose: string; sector_id?: string | null; builds_on?: string[] };
    db.run("prospects.insert", { id: idOf(ev, "prospect"), title: p.title, purpose: p.purpose, sector_id: p.sector_id ?? null,
      builds_on: JSON.stringify(p.builds_on ?? []), sighted_ts: ev.ts, last_event_id: ev.id });
  },
  // Only the keys the event carries are changed; a sector_id of null takes the prospect out of its sector.
  "prospect.amended": (db, ev) => {
    const p = ev.payload as { title?: string; purpose?: string; sector_id?: string | null; builds_on?: string[] }; const id = idOf(ev, "prospect");
    one(db, "prospects.amend", { id, title: p.title ?? null, purpose: p.purpose ?? null, builds_on: p.builds_on ? JSON.stringify(p.builds_on) : null,
      set_sector: has(p, "sector_id") ? 1 : 0, sector_id: p.sector_id ?? null, last_event_id: ev.id }, `prospect '${id}' is amended`);
  },
  "prospect.dropped": (db, ev) => {
    const id = idOf(ev, "prospect");
    one(db, "prospects.drop", { id, last_event_id: ev.id }, `prospect '${id}' is dropped`);
  },
  // The event lists every prospect then on the frontier, first to last. A prospect it does not name keeps its position.
  "frontier.ordered": (db, ev) => {
    const order = (ev.payload as { order: string[] }).order;
    order.forEach((id, i) => one(db, "prospects.setPosition", { id, position: i + 1 }, `the frontier is ordered with prospect '${id}'`));
  },
  // One expedition is out at a time.
  "expedition.set_out": (db, ev) => {
    const p = ev.payload as { prospects: string[]; via?: string }; const id = idOf(ev, "expedition");
    const out = db.get<{ id: string }>("expeditions.out");
    if (out) throw new Error(`expedition '${id}' sets out while expedition '${out.id}' is out`);
    db.run("expeditions.insert", { id, set_out_ts: ev.ts, via: p.via ?? null, last_event_id: ev.id });
    p.prospects.forEach((prospectId, i) => {
      one(db, "prospects.setExpedition", { id: prospectId, expedition_id: id, last_event_id: ev.id }, `expedition '${id}' names prospect '${prospectId}'`);
      db.run("expeditionProspects.insert", { expedition_id: id, prospect_id: prospectId, position: i + 1 });
    });
  },
  // The prospect is now a system: the event carries which.
  "prospect.opened": (db, ev) => {
    const id = idOf(ev, "prospect");
    if (!ev.system_id) throw new Error(`prospect '${id}' is opened as no system`);
    one(db, "prospects.setSystem", { id, system_id: ev.system_id, last_event_id: ev.id }, `prospect '${id}' is opened`);
  },
  // The prospect leaves its expedition and is on the frontier again; the expedition keeps the note.
  "prospect.put_back": (db, ev) => {
    const p = ev.payload as { expedition_id: string; note?: string }; const id = idOf(ev, "prospect");
    const row = db.get<{ expedition_id: string | null }>("prospects.byId", { id });
    if (row && row.expedition_id !== p.expedition_id) throw new Error(`prospect '${id}' is put back from expedition '${p.expedition_id}', which it is not in`);
    one(db, "expeditionProspects.putBack", { expedition_id: p.expedition_id, prospect_id: id, event_id: ev.id, note: p.note ?? "" }, `prospect '${id}' is put back from expedition '${p.expedition_id}'`);
    one(db, "prospects.setExpedition", { id, expedition_id: null, last_event_id: ev.id }, `prospect '${id}' is put back`);
  },
  "expedition.returned": (db, ev) => {
    const id = idOf(ev, "expedition");
    const row = db.get<{ status: string }>("expeditions.byId", { id });
    if (!row) throw new Error(`expedition '${id}' returns, which does not exist`);
    if (row.status !== "out") throw new Error(`expedition '${id}' is '${row.status}'; only an expedition that is out can return`);
    db.run("expeditions.return", { id, returned_ts: ev.ts, last_event_id: ev.id });
  },
};
