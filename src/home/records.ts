// What a running galaxy server leaves for the start program: where it listens and the token that signs a browser in.
import { pidAlive } from "../server/lock.js";
import { galaxyKey, readPrivate, removePrivate, writePrivate } from "./user-dir.js";

export type ServerRecord = { repoRoot: string; pid: number; port: number; started: string; token: string };

const nameOf = (repoRoot: string): string => `servers/${galaxyKey(repoRoot)}.json`;

export function writeRecord(record: ServerRecord): void { writePrivate(nameOf(record.repoRoot), record); }

/** The record of a server that is still running; null when there is none, or when its process is gone. */
export function liveRecord(repoRoot: string): ServerRecord | null {
  const r = readPrivate<Partial<ServerRecord>>(nameOf(repoRoot));
  if (r === null || typeof r !== "object") return null;
  if (typeof r.pid !== "number" || typeof r.port !== "number" || typeof r.token !== "string" || typeof r.started !== "string") return null;
  return pidAlive(r.pid, r.started) ? r as ServerRecord : null;
}

/** Only the server that wrote a record takes it away: a newer server may have replaced it. */
export function removeRecord(repoRoot: string, pid: number): void {
  if (readPrivate<Partial<ServerRecord>>(nameOf(repoRoot))?.pid === pid) removePrivate(nameOf(repoRoot));
}
