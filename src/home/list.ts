import fs from "node:fs";
import path from "node:path";
import { Refusal } from "../server/errors.js";
import { galaxyKey, userDir, writePrivate } from "./user-dir.js";

export type ListedGalaxy = { key: string; path: string; name: string; added: string };
type GalaxyList = { version: 1; galaxies: ListedGalaxy[] };

const nameOrder = (a: ListedGalaxy, b: ListedGalaxy): number => {
  const aName = a.name.toLowerCase();
  const bName = b.name.toLowerCase();
  if (aName < bName) return -1;
  if (aName > bName) return 1;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
};

function readList(): GalaxyList {
  const file = path.join(userDir(), "galaxies.json");
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (typeof value !== "object" || value === null || !("version" in value) || value.version !== 1 || !("galaxies" in value) || !Array.isArray(value.galaxies)) throw new Error();
    const valid = value.galaxies.every((entry: unknown) => typeof entry === "object" && entry !== null
      && "key" in entry && typeof entry.key === "string"
      && "path" in entry && typeof entry.path === "string"
      && "name" in entry && typeof entry.name === "string"
      && "added" in entry && typeof entry.added === "string");
    if (!valid) throw new Error();
    return value as GalaxyList;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return { version: 1, galaxies: [] };
    throw new Refusal(`the list of galaxies cannot be read: ${file}`);
  }
}

export function listGalaxies(): ListedGalaxy[] {
  return [...readList().galaxies].sort(nameOrder);
}

export function addGalaxy(folder: string): ListedGalaxy {
  if (!path.isAbsolute(folder)) throw new Refusal(`give the full path of the galaxy's folder, not '${folder}'`);
  let stat: fs.Stats;
  try { stat = fs.statSync(folder); }
  catch { throw new Refusal(`there is no folder ${folder}`); }
  if (!stat.isDirectory()) throw new Refusal(`there is no folder ${folder}`);
  try {
    if (!fs.statSync(path.join(folder, ".nexus", "config.json")).isFile()) throw new Error();
  } catch { throw new Refusal(`${folder} is not a galaxy: it has no .nexus/config.json`); }

  const galaxyPath = fs.realpathSync.native(folder);
  const key = galaxyKey(galaxyPath);
  const list = readList();
  const existing = list.galaxies.find((galaxy) => galaxy.key === key);
  if (existing) return existing;
  const galaxy = { key, path: galaxyPath, name: path.basename(galaxyPath), added: new Date().toISOString() };
  writePrivate("galaxies.json", { version: 1, galaxies: [...list.galaxies, galaxy] });
  return galaxy;
}

export function removeGalaxy(key: string): void {
  const list = readList();
  const index = list.galaxies.findIndex((galaxy) => galaxy.key === key);
  if (index < 0) throw new Refusal("that galaxy is not on the list");
  writePrivate("galaxies.json", { version: 1, galaxies: list.galaxies.filter((_, at) => at !== index) });
}
