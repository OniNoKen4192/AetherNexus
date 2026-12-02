import type { Role } from "../../providers/adapter.js";
import { append, appendAll } from "../../db/events.js";
import { loadMoon, moonScope, parkVoyage, planetParkEvents } from "../dispatch.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { poolReadings } from "./pool.js";

/** The ship that hit the wall flew for a moon (`taskId`) or, a survey ship, for a planet (`planetId`): exactly one. */
type EndOutOfFuelParams = {
  taskId?: string;
  planetId?: string;
  voyageId: string;
  shipId: string;
  role: Role;
  provider: string;
  model?: string;
  resetsAt?: string;
  modelFamily?: string;
  details: string;
};

function parsedDate(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function endOutOfFuel(g: Galaxy, p: EndOutOfFuelParams): { parked: boolean; until: string } {
  if ((p.taskId === undefined) === (p.planetId === undefined)) throw new Error("a wall hit belongs to a moon or to a planet, one of the two");
  const now = g.now();
  const requestedReset = parsedDate(p.resetsAt);
  const readingResets = poolReadings(g, p.provider)
    .map((reading) => parsedDate(reading.resets_at))
    .filter((value): value is number => value !== undefined);
  const reset = requestedReset ?? (readingResets.length > 0 ? Math.min(...readingResets) : now + 30 * 60 * 1000);
  const until = new Date(Math.max(reset, now + 60 * 1000)).toISOString();
  const exhausted = { until, voyage_id: p.voyageId, ...(p.modelFamily ? { model_family: p.modelFamily } : {}) };

  if (p.planetId !== undefined) {
    // A survey ship: the planet stands where the moon stands, and no moon event is written.
    const planetId = p.planetId;
    const planet = g.db.get<{ id: string; system_id: string }>("planets.byId", { id: planetId });
    if (!planet) throw new Refusal(`planet '${planetId}' does not exist`);
    const scope = { system_id: planet.system_id, planet_id: planet.id };
    append(g.db, { kind: "fuel.exhausted", ...scope, voyage_id: p.voyageId, provider: p.provider, payload: exhausted });
    // The second hit in a row: the planet's survey before this one, on the same provider, also ended at the wall.
    const previous = g.db.all<{ id: string; status: string; provider: string }>("voyages.planByPlanet", { planet_id: planetId })
      .filter((voyage) => voyage.id !== p.voyageId && voyage.provider === p.provider)
      .at(-1);
    if (previous?.status === "out_of_fuel") {
      appendAll(g.db, () => planetParkEvents(g, { planetId, voyageId: p.voyageId, shipId: p.shipId, reason: "rate_limited", details: p.details, decisionKind: "rate_limited" }));
      return { parked: true, until };
    }
    // One transaction: the voyage ends and its ship is free. Nothing is recorded for the planet: it is surveyed after the reset.
    const vscope = { ...scope, voyage_id: p.voyageId, ship_id: p.shipId };
    appendAll(g.db, () => [
      { kind: "voyage.out_of_fuel", ...vscope, payload: { reason: "out_of_fuel", details: p.details } },
      { kind: "ship.released", ...vscope, payload: { voyage_id: p.voyageId, outcome: "out_of_fuel" } },
    ]);
    return { parked: false, until };
  }

  const taskId = p.taskId!;
  const moon = loadMoon(g, taskId);
  const scope = moonScope(g, moon);

  append(g.db, { kind: "fuel.exhausted", ...scope, voyage_id: p.voyageId, provider: p.provider, payload: exhausted });

  const previous = g.db.all<{ id: string; role: string; provider: string }>("voyages.byAssignment", { assignment_id: moon.assignment_id })
    .filter((voyage) => voyage.id !== p.voyageId && voyage.role === p.role && voyage.provider === p.provider)
    .at(-1);
  const secondHit = previous !== undefined && g.db.all<{ kind: string; voyage_id: string | null }>("events.byAssignment", { assignment_id: moon.assignment_id })
    .some((event) => event.kind === "voyage.out_of_fuel" && event.voyage_id === previous.id);
  if (secondHit) {
    parkVoyage(g, { taskId, voyageId: p.voyageId, shipId: p.shipId, reason: "rate_limited", details: p.details });
    return { parked: true, until };
  }

  // One transaction: the voyage ends, its ship is free and the moon knows what to wait for — or none of the three.
  appendAll(g.db, () => [
    { kind: "voyage.out_of_fuel", ...scope, voyage_id: p.voyageId, ship_id: p.shipId, payload: { reason: "out_of_fuel", details: p.details } },
    { kind: "ship.released", ...scope, voyage_id: p.voyageId, ship_id: p.shipId, payload: { voyage_id: p.voyageId, outcome: "out_of_fuel" } },
    { kind: p.role === "implement" ? "moon.awaiting_pickup" : "moon.review_abandoned", ...scope, payload: {} },
  ]);
  return { parked: false, until };
}
