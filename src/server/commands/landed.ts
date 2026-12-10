import { rowToEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";

/**
 * A landed system is finished: its work is in the galaxy, and nothing more is sent, docked, carried, surveyed, drawn,
 * assigned or shaken down there. This file is the one refusal, and it imports no other command file, so every command
 * can ask it. Answers to decisions and lifting a ground stop do not ask.
 */

type SystemRow = { id: string; status: string; landing_event_id: number | null };

/** Refuse when the system has landed. An unknown system is the caller's to refuse. */
export function refuseIfLanded(g: Galaxy, systemId: string | null | undefined): void {
  if (!systemId) return;
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId });
  if (system?.status === "landed") throw new Refusal(`system ${system.id} has landed`);
}

/**
 * Refuse when the system's pull request is open: what would land is fixed until it is merged or closed, so no
 * shakedown, no transfer into Fleet HQ, no survey and no delivery starts there.
 */
export function refuseIfAwaitingMerge(g: Galaxy, systemId: string | null | undefined): void {
  if (!systemId) return;
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId });
  if (!system || system.status === "landed" || system.landing_event_id === null) return;
  const row = g.db.get<Row>("events.byId", { id: system.landing_event_id });
  const url = row ? rowToEvent(row).payload["url"] : null;
  throw new Refusal(`system ${system.id} is awaiting a merge: ${typeof url === "string" ? url : ""}`);
}
export function refuseIfPlanetAwaitingMerge(g: Galaxy, planetId: string | null | undefined): void {
  if (!planetId) return;
  refuseIfAwaitingMerge(g, g.db.get<{ system_id: string }>("planets.byId", { id: planetId })?.system_id);
}

/** The same, asked for a planet. */
export function refuseIfPlanetLanded(g: Galaxy, planetId: string | null | undefined): void {
  if (!planetId) return;
  refuseIfLanded(g, g.db.get<{ system_id: string }>("planets.byId", { id: planetId })?.system_id);
}
