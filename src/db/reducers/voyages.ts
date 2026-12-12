import type { Reducer } from "../events.js";
import type { NexusDb } from "../open.js";
import { nextVoyageStatus, type VoyageStatus } from "../../core/transitions.js";
import { transitionMoon } from "./moons.js";

function transitionVoyage(db: NexusDb, id: string | null | undefined, key: string): VoyageStatus {
  const row = id ? db.get<{ status: VoyageStatus }>("voyages.byId", { id }) : undefined;
  if (!row) throw new Error(`voyage '${id}' does not exist`);
  return nextVoyageStatus(row.status, key, id!);
}
const set = (key: string): Reducer => (db, ev) => {
  db.run("voyages.setStatus", { id: ev.voyage_id!, status: transitionVoyage(db, ev.voyage_id, key), last_event_id: ev.id });
};
const json = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v));

export const voyageReducers: Record<string, Reducer> = {
  "voyage.launched": (db, ev) => {
    const p = ev.payload as { role: string; round: number; provider: string; model?: string; ship_id: string; session_id?: string; cargo?: { id: string; label: string }; to?: string };
    if (p.role === "course") {
      // The orchestrator plots a course for the galaxy: no system, no planet, no moon and no ship.
      if (ev.system_id || ev.planet_id || ev.moon_id) throw new Error(`voyage '${ev.voyage_id}' plots a course for the galaxy, not for a place in it`);
      if (p.ship_id ?? ev.ship_id) throw new Error(`voyage '${ev.voyage_id}' plots a course and takes no ship`);
      db.run("voyages.insert", { id: ev.voyage_id!, ship_id: null, moon_id: null, planet_id: null, task_id: null, assignment_id: null, role: p.role, round: p.round, provider: p.provider ?? ev.provider, model: p.model ?? null, session_id: null, launched_ts: ev.ts, last_event_id: ev.id, cargo: null, direction: null, system_id: null });
      return;
    }
    if (p.role === "map" || p.role === "shakedown") {
      // The orchestrator draws a system's map, or reads the whole system for its shakedown, at Fleet HQ: no ship is
      // taken, no planet and no moon moves.
      const map = p.role === "map";
      if (!ev.system_id) throw new Error(`voyage '${ev.voyage_id}' ${map ? "draws" : "runs a shakedown"} for no system`);
      if (p.ship_id ?? ev.ship_id) throw new Error(`voyage '${ev.voyage_id}' ${map ? "draws a map" : "runs a shakedown"} and takes no ship`);
      db.run("voyages.insert", { id: ev.voyage_id!, ship_id: null, moon_id: null, planet_id: null, task_id: null, assignment_id: null, role: p.role, round: p.round, provider: p.provider ?? ev.provider, model: p.model ?? null, session_id: null, launched_ts: ev.ts, last_event_id: ev.id, cargo: null, direction: null, system_id: ev.system_id });
      return;
    }
    if (p.role === "carry" || p.role === "plan") {
      // A transfer, a supply run or a survey serves a planet: no moon moves, and the voyage has no task or assignment.
      if (!ev.planet_id) throw new Error(`voyage '${ev.voyage_id}' ${p.role === "carry" ? "carries" : "surveys"} for no planet`);
      const taken = p.ship_id ?? ev.ship_id;
      const ship = db.get<{ status: string }>("ships.byId", { id: taken });
      if (ship?.status !== "idle") throw new Error(`ship '${taken}' is ${ship ? `'${ship.status}'` : "unknown"}, not idle`);
      db.run("ships.setStatus", { id: taken, status: "assigned", last_event_id: ev.id });
      db.run("voyages.insert", { id: ev.voyage_id!, ship_id: taken, moon_id: null, planet_id: ev.planet_id, task_id: null, assignment_id: null, role: p.role, round: p.round, provider: p.provider ?? ev.provider, model: p.role === "plan" ? p.model ?? null : null, session_id: null, launched_ts: ev.ts, last_event_id: ev.id, cargo: json(p.cargo), direction: p.role === "carry" ? p.to ?? null : null, system_id: null });
      return;
    }
    transitionMoon(db, ev.moon_id, `voyage.launched:${p.role}`, ev.id);
    // History is keyed by assignment, not by body or task id: a body is reused after a drop, and so is a task id.
    const cur = db.get<{ task_id: string | null; assignment_id: number | null }>("moons.byId", { id: ev.moon_id });
    if (!cur?.task_id || cur.assignment_id === null) throw new Error(`moon '${ev.moon_id}' has no task`);
    const taskId = cur.task_id;
    // Launch is one transaction: the ship is taken here, so a refused launch leaves it idle.
    const shipId = p.ship_id ?? ev.ship_id;
    const ship = db.get<{ status: string }>("ships.byId", { id: shipId });
    if (ship?.status !== "idle") throw new Error(`ship '${shipId}' is ${ship ? `'${ship.status}'` : "unknown"}, not idle`);
    db.run("ships.setStatus", { id: shipId, status: "assigned", last_event_id: ev.id });
    db.run("voyages.insert", { id: ev.voyage_id!, ship_id: shipId, moon_id: ev.moon_id ?? null, planet_id: ev.planet_id ?? null, task_id: taskId, assignment_id: cur.assignment_id, role: p.role, round: p.round, provider: p.provider ?? ev.provider, model: p.model ?? null, session_id: p.session_id ?? null, launched_ts: ev.ts, last_event_id: ev.id, cargo: json(p.cargo), direction: null, system_id: null });
  },
  "voyage.event": set("voyage.event"),
  "voyage.returned": (db, ev) => {
    const p = ev.payload as { role: string; report?: unknown; session_id?: string; cost?: unknown };
    const status = transitionVoyage(db, ev.voyage_id, `voyage.returned:${p.role}`);
    db.run("voyages.setReturned", { id: ev.voyage_id!, status, returned_ts: ev.ts, report: json(p.report), session_id: p.session_id ?? null, cost: json(p.cost), last_event_id: ev.id });
  },
  // the audit moves the moon; the voyage stays 'holding' until cleared
  "voyage.audited": (db, ev) => { transitionMoon(db, ev.moon_id, "voyage.audited", ev.id); },
  "voyage.cleared": set("voyage.cleared"),
  "voyage.departed": set("voyage.departed"),
  "voyage.docked": (db, ev) => {
    const role = db.get<{ role: string }>("voyages.byId", { id: ev.voyage_id! })?.role;
    const status = transitionVoyage(db, ev.voyage_id, role === "carry" ? "voyage.docked:carry" : "voyage.docked");
    db.run("voyages.setDocked", { id: ev.voyage_id!, status, docked_ts: ev.ts, last_event_id: ev.id });
  },
  "voyage.out_of_fuel": set("voyage.out_of_fuel"),
  "voyage.turned_back": set("voyage.turned_back"),
  "voyage.recalled": set("voyage.recalled"),
  "voyage.superseded": set("voyage.superseded"),
  "voyage.quarantined": set("voyage.quarantined"),
  "voyage.adrift": (db, ev) => {
    const status = transitionVoyage(db, ev.voyage_id, "voyage.adrift");
    const { reason, details } = ev.payload as { reason?: string; details?: unknown };
    db.run("voyages.setAdrift", { id: ev.voyage_id!, status, adrift: JSON.stringify({ reason: reason ?? null, details: details ?? null }), last_event_id: ev.id });
  },
};
