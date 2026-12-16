import fs from "node:fs";
import { privatePath } from "./user-dir.js";

/** From now on what this process prints goes to logs/<name>.log in the user's folder, started afresh: nobody sees the output of a process without a window. */
export function logToFile(name: string): void {
  const fd = fs.openSync(privatePath(`logs/${name}.log`), "w", 0o600);
  const write = (chunk: string | Uint8Array, encoding?: unknown, done?: unknown): boolean => {
    try { fs.writeSync(fd, typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")); } catch { /* a full disk must not end a flight */ }
    const callback = typeof encoding === "function" ? encoding : done;
    if (typeof callback === "function") callback();
    return true;
  };
  process.stdout.write = write as typeof process.stdout.write;
  process.stderr.write = write as typeof process.stderr.write;
  // What Node itself prints about a crash does not go through the two above.
  process.on("uncaughtExceptionMonitor", (error) => { write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`); });
}
