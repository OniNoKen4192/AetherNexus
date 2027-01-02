// The folder where Aether Nexus keeps what belongs to this user and to no galaxy: the list of galaxies, and the access
// record of each running server. It lies outside every repository, because a token in a repository is one commit from leaking.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function userDir(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
  if (env["NEXUS_USER_DIR"]) return env["NEXUS_USER_DIR"];
  if (platform === "win32") return path.win32.join(env["LOCALAPPDATA"] || path.win32.join(os.homedir(), "AppData", "Local"), "AetherNexus");
  const home = env["HOME"] || os.homedir();
  if (platform === "darwin") return path.posix.join(home, "Library", "Application Support", "AetherNexus");
  return path.posix.join(env["XDG_DATA_HOME"] || path.posix.join(home, ".local", "share"), "aether-nexus");
}

/** A file in the user's folder, its folder made if needed. Only this user may read either (on Windows the profile folder sees to that). */
export function privatePath(name: string): string {
  const file = path.join(userDir(), name);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  return file;
}

/** Null when the file is missing or is not JSON. */
export function readPrivate<T>(name: string): T | null {
  try { return JSON.parse(fs.readFileSync(path.join(userDir(), name), "utf8")) as T; } catch { return null; }
}

/** On Windows a file cannot be replaced while another process reads it (seen 2026-12-16, EPERM): the reader is done within moments, so try again. */
function replaceFile(from: string, to: string): void {
  for (let attempt = 1; ; attempt++) {
    try { return fs.renameSync(from, to); }
    catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (attempt === 40 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(attempt * 5, 50));
    }
  }
}

export function writePrivate(name: string, value: unknown): void {
  const file = privatePath(name);
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    replaceFile(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}

export function removePrivate(name: string): void {
  fs.rmSync(path.join(userDir(), name), { force: true });
}

/** One short name per galaxy folder, however its path is spelled. */
export function galaxyKey(repoRoot: string): string {
  let real = path.resolve(repoRoot);
  try { real = fs.realpathSync.native(real); } catch { /* the folder is gone: the spelling is all there is */ }
  return crypto.createHash("sha256").update(process.platform === "win32" ? real.toLowerCase() : real).digest("hex").slice(0, 16);
}
