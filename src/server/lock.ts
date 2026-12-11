import { spawnSync } from "node:child_process";
import { program } from "../core/programs.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Refusal } from "./errors.js";
import type { Galaxy } from "./galaxy.js";

/** A clock that is a little off, or a record written a moment before its process is counted as started. */
const START_MARGIN_MS = 5_000;
/** "No answer" is believed for this long, then the system is asked again: one slow answer (a first PowerShell start
 *  on a loaded machine outlasts the limit) must not make a reused pid read as its old owner until the server restarts. */
const NO_ANSWER_MS = 60_000;
const ASK_LIMIT_MS = 10_000;
const startTimes = new Map<number, { started: number | null; asked: number }>();

function askSystem(pid: number): number | null {
  try {
    const out = process.platform === "win32"
      ? spawnSync(program("powershell"), ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().ToString('o')`], { encoding: "utf8", timeout: ASK_LIMIT_MS, windowsHide: true })
      : spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: ASK_LIMIT_MS, env: { ...process.env, LC_ALL: "C" } });
    const parsed = Date.parse((out.stdout ?? "").trim());
    if (out.status === 0 && Number.isFinite(parsed)) return parsed;
  } catch { /* no answer: the caller falls back to "a process with this pid exists" */ }
  return null;
}

/**
 * When the process with this pid started (epoch ms), asked of the operating system; null when it cannot be told.
 * An answer is kept for as long as the pid is seen alive; no answer is kept for NO_ANSWER_MS and then asked again.
 * `ask` and `now` are for tests.
 */
export function processStartedAt(pid: number, ask: (pid: number) => number | null = askSystem, now: number = Date.now()): number | null {
  const known = startTimes.get(pid);
  if (known !== undefined && (known.started !== null || now - known.asked < NO_ANSWER_MS)) return known.started;
  const started = ask(pid);
  startTimes.set(pid, { started, asked: now });
  return started;
}

/**
 * True when the process that wrote down this pid is still running. A pid alone is not an identity: after a reboot
 * the system hands the same number to another program, and a dead server or a dead ship then reads as live. So with
 * `since` (when the pid was recorded) the answer is no if the machine booted after that, and no if the process that
 * holds the pid now started after that. Without `since`: a process with this pid exists (EPERM: it exists and
 * belongs to someone else).
 */
export function pidAlive(pid: number, since?: string | number | null): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "EPERM") { startTimes.delete(pid); return false; } }
  if (pid === process.pid) return true;
  const recorded = typeof since === "number" ? since : typeof since === "string" ? Date.parse(since) : NaN;
  if (!Number.isFinite(recorded)) return true;
  if (recorded + START_MARGIN_MS < Date.now() - os.uptime() * 1000) return false;
  const started = processStartedAt(pid);
  return started === null || started <= recorded + START_MARGIN_MS;
}

const LOCK_EXCLUDE = ".nexus/server.json";

/** Keep server.json out of `git status` before it is first written (mirrors the worktrees line in initGalaxy). */
function excludeLockFile(repoRoot: string): void {
  if (!fs.existsSync(path.join(repoRoot, ".git"))) return;
  const exclude = path.join(repoRoot, ".git", "info", "exclude");
  let text = ""; try { text = fs.readFileSync(exclude, "utf8"); } catch { /* none yet */ }
  if (text.split(/\r?\n/).includes(LOCK_EXCLUDE)) return;
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  fs.writeFileSync(exclude, text + (text === "" || text.endsWith("\n") ? "" : "\n") + LOCK_EXCLUDE + "\n");
}

export type ServerLock = { release(): void; setPort(port: number): void };

/** One server per galaxy. A live pid in .nexus/server.json refuses; a dead pid's file is replaced, and so is one whose pid now belongs to a process started after the file was written. */
export function acquireServerLock(g: Galaxy, info: { port: number }): ServerLock {
  const file = path.join(g.paths.nexusDir, "server.json");
  excludeLockFile(g.repoRoot);
  fs.mkdirSync(g.paths.nexusDir, { recursive: true });
  const record = (port: number) => JSON.stringify({ pid: process.pid, port, started: new Date().toISOString() }) + "\n";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.writeFileSync(file, record(info.port), { flag: "wx" }); // atomic create: two racing starters cannot both win
      return {
        setPort: (port) => fs.writeFileSync(file, record(port)),
        release: () => {
          try {
            const held = JSON.parse(fs.readFileSync(file, "utf8")) as { pid?: number };
            if (held.pid === process.pid) fs.rmSync(file, { force: true });
          } catch { /* already gone */ }
        },
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    let held: { pid?: unknown; port?: unknown; started?: unknown } = {};
    try { held = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* unreadable or half-written: treat as stale */ }
    if (typeof held.pid === "number" && pidAlive(held.pid, typeof held.started === "string" ? held.started : null)) {
      throw new Refusal(`a server for this galaxy is already running (pid ${held.pid}, port ${String(held.port)})`);
    }
    fs.rmSync(file, { force: true });
  }
  throw new Refusal("could not acquire .nexus/server.json (another server is starting)");
}
