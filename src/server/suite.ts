import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { shakedownSettings } from "../config/schema.js";
import { program } from "../core/programs.js";
import { Refusal } from "./errors.js";
import type { Galaxy } from "./galaxy.js";
import { pidAlive } from "./lock.js";

export type SuiteResult = {
  command: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  passed: boolean;
  tail: string;
  aborted: boolean;
};

type LockRecord = { pid: number; system_id: string; started: string };
type StopReason = "timeout" | "abort";
type CommandResult = { exitCode: number | null; timedOut: boolean; aborted: boolean; tail: string };

const MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_OUTPUT_CHUNKS = 256;
const MAX_TAIL_CHARS = 60_000;
const DRAIN_GRACE_MS = 3_000;
const STOP_GRACE_MS = 10_000;

export function suiteWorktree(g: Galaxy, systemId: string): string {
  return path.join(g.paths.worktrees, systemId, "shakedown");
}

function lockFile(g: Galaxy): string {
  return path.join(g.paths.stateDir, "suite.json");
}

function readLock(file: string): Partial<LockRecord> | null {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof value === "object" && value !== null ? value as Partial<LockRecord> : null;
  } catch {
    return null;
  }
}

export function suiteBusy(g: Galaxy): { systemId: string } | null {
  const held = readLock(lockFile(g));
  return typeof held?.pid === "number" && typeof held.started === "string" &&
    typeof held.system_id === "string" && pidAlive(held.pid, held.started)
    ? { systemId: held.system_id }
    : null;
}

function acquireSuiteLock(g: Galaxy, systemId: string): { started: string; release(): void } {
  const file = lockFile(g);
  fs.mkdirSync(g.paths.stateDir, { recursive: true });
  const started = new Date().toISOString();
  const record: LockRecord = { pid: process.pid, system_id: systemId, started };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.writeFileSync(file, JSON.stringify(record) + "\n", { flag: "wx" });
      return {
        started,
        release: () => {
          const held = readLock(file);
          if (held?.pid === process.pid && held.started === started) {
            try {
              fs.rmSync(file, { force: true, maxRetries: 3, retryDelay: 100 });
            } catch {
              // A lock cleanup failure must not replace the suite result.
            }
          }
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const held = readLock(file);
    if (typeof held?.pid === "number" && typeof held.started === "string" && pidAlive(held.pid, held.started)) {
      const holder = typeof held.system_id === "string" ? held.system_id : "unknown";
      throw new Refusal(`the suite of system ${holder} is running; one suite runs at a time`);
    }
    fs.rmSync(file, { force: true });
  }
  throw new Refusal("could not acquire the suite lock (another suite is starting)");
}

function commandEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.NEXUS_NO_REAL_ADAPTERS;
  return env;
}

function finishTail(chunks: Buffer[], tailLines: number): string {
  let text = Buffer.concat(chunks).toString("utf8");
  const lines = text.split("\n").map((line) => line.endsWith("\r") ? line.slice(0, -1) : line);
  if (lines.at(-1) === "") lines.pop();
  text = lines.slice(-tailLines).join("\n");
  return text.length > MAX_TAIL_CHARS ? text.slice(-MAX_TAIL_CHARS) : text;
}

function endProcessTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    if (process.platform === "win32") {
      const killer = spawn(program("taskkill"), ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore", windowsHide: true,
      });
      killer.on("error", () => undefined);
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    // The command may have closed between choosing to stop it and sending the signal.
  }
}

function runCommand(command: string, cwd: string, tailLines: number, remainingMs: number,
  signal: AbortSignal | undefined, initialReason: StopReason | null): Promise<CommandResult> {
  if (initialReason !== null || signal?.aborted) {
    const reason = initialReason ?? "abort";
    return Promise.resolve({ exitCode: null, timedOut: reason === "timeout", aborted: reason === "abort", tail: "" });
  }

  return new Promise((resolve) => {
    const chunks: Array<Buffer | undefined> = [];
    let chunkStart = 0;
    let bytes = 0;
    let reason: StopReason | null = null;
    let spawnError: Error | null = null;
    let settled = false;
    let drainTimer: NodeJS.Timeout | undefined;
    let stopTimer: NodeJS.Timeout | undefined;
    const child = spawn(command, {
      shell: true, cwd, env: commandEnvironment(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
      ...(process.platform === "win32" ? {} : { detached: true }),
    });

    const append = (data: Buffer | string): void => {
      let buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buffer.length >= MAX_OUTPUT_BYTES) {
        chunks.length = 0;
        chunkStart = 0;
        buffer = buffer.subarray(buffer.length - MAX_OUTPUT_BYTES);
        chunks.push(buffer);
        bytes = buffer.length;
        return;
      }
      chunks.push(buffer);
      bytes += buffer.length;
      while (bytes > MAX_OUTPUT_BYTES && chunkStart < chunks.length) {
        const first = chunks[chunkStart];
        if (first === undefined) break;
        const excess = bytes - MAX_OUTPUT_BYTES;
        if (first.length <= excess) {
          chunks[chunkStart] = undefined;
          chunkStart++;
          bytes -= first.length;
        } else {
          chunks[chunkStart] = first.subarray(excess);
          bytes -= excess;
        }
      }
      if (chunks.length - chunkStart > MAX_OUTPUT_CHUNKS || chunkStart >= MAX_OUTPUT_CHUNKS) {
        const held = chunks.slice(chunkStart).filter((chunk): chunk is Buffer => chunk !== undefined);
        const compacted = Buffer.concat(held, bytes);
        chunks.length = 0;
        chunkStart = 0;
        chunks.push(compacted);
      }
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.stdout?.on("error", () => undefined);
    child.stderr?.on("error", () => undefined);

    const cleanup = (destroyPipes: boolean): void => {
      clearTimeout(timer);
      if (drainTimer !== undefined) clearTimeout(drainTimer);
      if (stopTimer !== undefined) clearTimeout(stopTimer);
      signal?.removeEventListener("abort", onAbort);
      if (destroyPipes) {
        child.stdout?.destroy();
        child.stderr?.destroy();
      }
    };
    const finish = (code: number | null, destroyPipes: boolean): void => {
      if (settled) return;
      settled = true;
      cleanup(destroyPipes);
      const held = chunks.slice(chunkStart).filter((chunk): chunk is Buffer => chunk !== undefined);
      const tail = spawnError === null ? finishTail(held, tailLines) : spawnError.message;
      resolve({
        exitCode: reason === null && spawnError === null ? code : null,
        timedOut: reason === "timeout",
        aborted: reason === "abort",
        tail,
      });
    };

    const stop = (next: StopReason): void => {
      if (reason !== null || settled) return;
      reason = next;
      endProcessTree(child);
      stopTimer = setTimeout(() => finish(null, true), STOP_GRACE_MS);
    };
    const onAbort = (): void => stop("abort");
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => stop("timeout"), Math.max(0, remainingMs));

    child.on("error", (error) => { spawnError = error; });
    child.on("exit", (code) => {
      if (settled || reason !== null) return;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      drainTimer = setTimeout(() => finish(code, true), DRAIN_GRACE_MS);
    });
    child.on("close", (code) => finish(code, false));
  });
}

export async function runSuite(g: Galaxy, input: {
  systemId: string; sha: string; signal?: AbortSignal; timeoutMs?: number;
}): Promise<SuiteResult> {
  const began = Date.now();
  const settings = shakedownSettings(g.config);
  const deadline = began + (input.timeoutMs ?? settings.timeoutMs);
  const lock = acquireSuiteLock(g, input.systemId);
  try {
    let reason: StopReason | null = input.signal?.aborted ? "abort" : null;
    const worktree = suiteWorktree(g, input.systemId);
    if (reason === null) {
      g.git.worktreeAddDetached(worktree, input.sha);
      g.git.resetWorktreeTo(worktree, input.sha);
      if (Date.now() >= deadline) reason = "timeout";
      else if (input.signal?.aborted) reason = "abort";
    }

    const execute = async (command: string): Promise<SuiteResult> => {
      const result = await runCommand(command, worktree, settings.tailLines, deadline - Date.now(), input.signal, reason);
      return {
        command,
        ...result,
        durationMs: Date.now() - began,
        passed: result.exitCode === 0 && !result.timedOut && !result.aborted,
      };
    };

    if (settings.setupCommand !== null) {
      const setup = await execute(settings.setupCommand);
      if (!setup.passed) return setup;
      if (Date.now() >= deadline) reason = "timeout";
      else if (input.signal?.aborted) reason = "abort";
    }
    return await execute(settings.suiteCommand);
  } finally {
    lock.release();
  }
}
