import type { Reducer } from "../events.js";
import type { GeneratedPlanet } from "../../core/bodies.js";
export const planetReducers: Record<string, Reducer> = {
  "planet.discovered": (db, ev) => {
    const { planet } = ev.payload as { planet: GeneratedPlanet };
    db.run("planets.insertBarren", { id: `${ev.system_id}/${planet.name}`, system_id: ev.system_id!, name: planet.name, orbit_index: planet.orbit_index, kind: planet.kind, last_event_id: ev.id });
  },
  "planet.assigned": (db, ev) => {
    const p = ev.payload as { stream_id: string; mission: string; territory: string[]; depends_on: string[]; branch: string; worktree: string; tasks_from?: string; provides?: string };
    // tasks_from is absent on a planet assigned before surveys existed: stored as NULL, read as "hand".
    // provides is absent when nothing was said about what the stream hands on: stored as NULL.
    db.run("planets.assign", { id: ev.planet_id!, stream_id: p.stream_id, mission: p.mission, territory: JSON.stringify(p.territory), depends_on: JSON.stringify(p.depends_on), branch: p.branch, worktree: p.worktree, tasks_from: p.tasks_from ?? null, provides: p.provides ?? null, last_event_id: ev.id });
  },
  // The owner changed what the planet is for or where it may work. The event carries the whole resulting values.
  "planet.amended": (db, ev) => {
    const p = ev.payload as { mission: string; territory: string[]; tasks_from: string; depends_on?: string[]; provides?: string | null };
    db.run("planets.amend", { id: ev.planet_id!, mission: p.mission, territory: JSON.stringify(p.territory), tasks_from: p.tasks_from, last_event_id: ev.id });
    // Present only when the owner changed them: an amend from before 2026-12-09 says nothing about either.
    if (p.depends_on !== undefined) db.run("planets.amendDependsOn", { id: ev.planet_id!, depends_on: JSON.stringify(p.depends_on) });
    if (p.provides !== undefined) db.run("planets.amendProvides", { id: ev.planet_id!, provides: p.provides });
  },
  // A survey charted the planet's moons. A planet is surveyed once.
  "planet.surveyed": (db, ev) => {
    db.run("planets.setSurveyed", { id: ev.planet_id!, event_id: ev.id });
  },
  // A transfer docked at Fleet HQ: this commit of the planet's branch is on the integration branch.
  "planet.delivered": (db, ev) => {
    db.run("planets.setDelivered", { id: ev.planet_id!, event_id: ev.id, sha: (ev.payload as { planet_sha: string }).planet_sha });
  },
  // Supplies from Fleet HQ reached the planet: its branch holds everything this commit of the integration branch has.
  "planet.supplied": (db, ev) => {
    db.run("planets.setSupplied", { id: ev.planet_id!, event_id: ev.id, sha: (ev.payload as { hq_sha: string }).hq_sha });
  },
};
