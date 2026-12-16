import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Refusal } from "../server/errors.js";

export type FolderView = { path: string; parent: string | null; folders: { name: string; path: string; galaxy: boolean }[] };

export function listFolders(folder: string = os.homedir()): FolderView {
  if (!path.isAbsolute(folder)) throw new Refusal(`there is no folder ${folder}`);
  const resolved = path.resolve(folder);
  try {
    if (!fs.statSync(resolved).isDirectory()) throw new Refusal(`there is no folder ${folder}`);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`there is no folder ${folder}`);
  }

  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(resolved, { withFileTypes: true }); }
  catch { throw new Refusal(`the folder ${folder} cannot be read`); }

  const folders: FolderView["folders"] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const child = path.join(resolved, entry.name);
    try {
      if (!fs.statSync(child).isDirectory()) continue;
      let galaxy = false;
      try { galaxy = fs.statSync(path.join(child, ".nexus", "config.json")).isFile(); } catch { /* It is not a galaxy. */ }
      folders.push({ name: entry.name, path: child, galaxy });
    } catch { /* An entry that cannot be examined is not shown. */ }
  }
  folders.sort((a, b) => {
    const aName = a.name.toLowerCase(); const bName = b.name.toLowerCase();
    return aName < bName ? -1 : aName > bName ? 1 : 0;
  });
  const parent = path.dirname(resolved);
  return { path: resolved, parent: parent === resolved ? null : parent, folders };
}

export function drives(): string[] {
  if (process.platform !== "win32") return ["/"];
  const roots: string[] = [];
  for (let code = 65; code <= 90; code += 1) {
    const root = `${String.fromCharCode(code)}:\\`;
    if (fs.existsSync(root)) roots.push(root);
  }
  return roots;
}
