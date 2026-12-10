import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";

/**
 * A landed system is finished: its work is in the galaxy, and nothing more is sent, docked, carried, surveyed, drawn,
 * assigned or shaken down there. This file is the one refusal, and it imports no other command file, so every command
 * can ask it. Answers to decisions and lifting a ground stop do not ask.
 */

type SystemRow = { id: string; status: string };

/** Refuse when the system has landed. An unknown system is the caller's to refuse. */
export function refuseIfLanded(g: Galaxy, systemId: string | null | undefined): void {
  if (!systemId) return;
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId });
  if (system?.status === "landed") throw new Refusal(`system ${system.id} has landed`);
}

/** The same, asked for a planet. */
export function refuseIfPlanetLanded(g: Galaxy, planetId: string | null | undefined): void {
  if (!planetId) return;
  refuseIfLanded(g, g.db.get<{ system_id: string }>("planets.byId", { id: planetId })?.system_id);
}
