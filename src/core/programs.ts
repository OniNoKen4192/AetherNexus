// Where a program this server starts really is. On Windows a bare name ("git") is looked for in the child's working
// folder before PATH, and that folder is the repository, which holds files a fleet wrote: a `gh.exe` landed there
// would run with the owner's login. A full path is never looked up, so every fixed program is started by one.
import fs from "node:fs";
import path from "node:path";

const found = new Map<string, string>();
const isFile = (file: string): boolean => { try { return fs.statSync(file).isFile(); } catch { return false; } };

/** The full path of `name` (no extension) from PATH's absolute folders; elsewhere than Windows the name itself.
 *  A program that is not installed gets a path that does not exist, so starting it fails as "not found". */
export function program(name: string, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
  if (platform !== "win32") return name;
  const hit = found.get(name);
  if (hit !== undefined && env === process.env) return hit;
  for (const dir of (env["PATH"] ?? env["Path"] ?? "").split(";")) {
    if (!path.win32.isAbsolute(dir)) continue;   // "", "." and relative entries would be the working folder again
    for (const ext of [".exe", ".com"]) {
      const full = path.win32.join(dir, name + ext);
      if (isFile(full)) { if (env === process.env) found.set(name, full); return full; }
    }
  }
  return path.win32.join(path.win32.parse(process.execPath).root || "C:\\", "nexus-program-not-found", `${name}.exe`);
}
