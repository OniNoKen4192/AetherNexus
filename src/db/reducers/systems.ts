import type { Reducer } from "../events.js";
import type { GeneratedPlanet } from "../../core/bodies.js";
import type { NexusDb } from "../open.js";

/** Run a statement that marks one system, refusing an event that names none or one that does not exist. */
function marked(db: NexusDb, statement: "systems.setShakedown" | "systems.setLanding" | "systems.setLanded", systemId: string | null | undefined, what: string, params: Record<string, unknown>): void {
  if (!systemId) throw new Error(`${what} for no system`);
  if (db.run(statement, { id: systemId, ...params }).changes !== 1) throw new Error(`${what} for system '${systemId}', which does not exist`);
}

export const systemReducers: Record<string, Reducer> = {
  // The orchestrator's note on a place: log-only, read back from the log (commands/notes.ts).
  "hq.noted": () => {},
  "system.created": (db, ev) => {
    const p = ev.payload as { kind: string; title: string; brief: string; base_sha: string; integration_branch: string; seed: number; theme: string; planets: GeneratedPlanet[]; map_from?: string; prospect_id?: string };
    db.run("systems.insert", { id: ev.system_id!, kind: p.kind, title: p.title, brief: p.brief, base_sha: p.base_sha, integration_branch: p.integration_branch, seed: p.seed, theme: p.theme, created_ts: ev.ts, last_event_id: ev.id, map_from: p.map_from ?? null, prospect_id: p.prospect_id ?? null });
    // map_from is absent on a system created before maps existed: stored as NULL, read as "hand".
    // prospect_id is absent on a system made by hand: stored as NULL.
    for (const planet of p.planets) {
      const planetId = `${ev.system_id}/${planet.name}`;
      db.run("planets.insertBarren", { id: planetId, system_id: ev.system_id!, name: planet.name, orbit_index: planet.orbit_index, kind: planet.kind, last_event_id: ev.id });
      for (const moon of planet.moons) db.run("moons.insertBarren", { id: `${planetId}/${moon.name}`, planet_id: planetId, name: moon.name, orbit_index: moon.orbit_index, last_event_id: ev.id });
    }
  },
  // The owner approved a map. The event carries the final streams; the planets are assigned from it.
  "map.approved": (db, ev) => {
    if (!ev.system_id) throw new Error("a map is approved for no system");
    db.run("systems.setMap", { id: ev.system_id, event_id: ev.id });
    const brief = ev.payload["brief"];
    if (typeof brief === "string" && brief.trim() !== "") db.run("systems.setBrief", { id: ev.system_id, brief });
  },
  // A shakedown was recorded: the suite's result and the orchestrator's findings, for the two heads it names.
  "system.reviewed": (db, ev) => {
    marked(db, "systems.setShakedown", ev.system_id, "a shakedown is recorded", { event_id: ev.id });
  },
  // A pull request was opened for the system: it awaits its merge.
  "landing.opened": (db, ev) => {
    marked(db, "systems.setLanding", ev.system_id, "a landing is opened", { event_id: ev.id, last_event_id: ev.id });
  },
  // The pull request was closed without merging: the system is open again, its shakedown as it was.
  "landing.closed": (db, ev) => {
    marked(db, "systems.setLanding", ev.system_id, "a landing is closed", { event_id: null, last_event_id: ev.id });
  },
  // The system's work is in the galaxy. The event is the owner's decision; moving the branch follows it.
  "system.landed": (db, ev) => {
    marked(db, "systems.setLanded", ev.system_id, "a landing is recorded", { event_id: ev.id, landed_ts: ev.ts });
  },
};
