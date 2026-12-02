import { matchAny, normalizePath } from "../../validate/match.js";
import type { Galaxy } from "../galaxy.js";

type PlanetRow = { id: string; stream_id: string | null; body_status: string; territory: string | null };
type SystemRow = { integration_branch: string };

/** The territories of the system's other assigned planets (body_status 'assigned' with a stream). */
export function otherTerritories(g: Galaxy, systemId: string, exceptPlanetId: string | null): { planetId: string; streamId: string; territory: string[] }[] {
  return g.db.all<PlanetRow>("planets.bySystem", { system_id: systemId })
    .filter((planet) => planet.id !== exceptPlanetId && planet.body_status === "assigned" && planet.stream_id !== null)
    .map((planet) => ({ planetId: planet.id, streamId: planet.stream_id!, territory: JSON.parse(planet.territory ?? "[]") as string[] }));
}

/** Every file tracked at the tip of the system's integration branch, repo-relative with forward slashes. */
export function trackedAtHq(g: Galaxy, systemId: string): string[] {
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId })!;
  return g.git.run(["ls-tree", "-r", "--name-only", "-z", system.integration_branch])
    .split("\0").filter((file) => file.length > 0).map(normalizePath);
}

/** Why this territory cannot be given to a planet of the system, or null. */
export function territoryOverlap(g: Galaxy, systemId: string, exceptPlanetId: string | null, territory: string[], files: string[]): string | null {
  if (territory.length === 0) return null;
  for (const other of otherTerritories(g, systemId, exceptPlanetId)) {
    if (other.territory.length === 0) continue;
    const normalized = new Set(other.territory.map((pattern) => normalizePath(pattern).toLowerCase()));
    const duplicate = territory.find((pattern) => normalized.has(normalizePath(pattern).toLowerCase()));
    if (duplicate !== undefined) return `territory '${duplicate}' already belongs to stream '${other.streamId}'`;
    const overlaps = files.filter((file) => matchAny(territory, file) !== null && matchAny(other.territory, file) !== null);
    if (overlaps.length > 0) {
      const noun = overlaps.length === 1 ? "file" : "files";
      const paths = overlaps.slice(0, 5).join(", ") + (overlaps.length > 5 ? " …" : "");
      return `${overlaps.length} tracked ${noun} would belong to both this stream and stream '${other.streamId}': ${paths}`;
    }
  }
  return null;
}
