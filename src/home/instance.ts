// One start program per user. home.json says where it is and holds the token that signs a browser in.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Refusal } from "../server/errors.js";
import { pidAlive } from "../server/lock.js";
import { logToFile, openBrowser, startHidden } from "./background.js";
import { ask } from "./galaxies.js";
import { startHome, type HomeServer } from "./server.js";
import { privatePath, readPrivate, removePrivate, userDir } from "./user-dir.js";

type HomeRecord = { pid: number; port: number; started: string; token: string };

const FILE = "home.json";
const START_MS = 30_000;
const LOG_LINES = 10;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function asRecord(value: unknown): HomeRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const r = value as Partial<HomeRecord>;
  return typeof r.pid === "number" && typeof r.port === "number" && typeof r.started === "string" && typeof r.token === "string" ? r as HomeRecord : null;
}
function liveHome(): HomeRecord | null {
  const r = asRecord(readPrivate(FILE));
  return r !== null && pidAlive(r.pid, r.started) ? r : null;
}

/** Give `from` the name `to` as well, unless that name is taken: whoever reads `to` finds it whole or not at all. */
function linkUnlessThere(from: string, to: string): boolean {
  try { fs.linkSync(from, to); return true; }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
}

/**
 * Write home.json, unless a running start program already has one. After a reboot a leftover record is the usual case, and
 * two double-clicks then find it at the same moment. So it is not deleted but moved aside and read there: if the other one
 * was quicker and this is its new record, it is put back.
 */
function claim(record: HomeRecord): boolean {
  const file = privatePath(FILE);
  const own = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(own, JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      if (linkUnlessThere(own, file)) return true;
      if (liveHome() !== null) return false;
      const aside = `${file}.${crypto.randomUUID()}.old`;
      try { fs.renameSync(file, aside); } catch { continue; }   // the other one moved it first, or is reading it
      try {
        const taken = asRecord(readPrivate(path.basename(aside)));
        if (taken !== null && pidAlive(taken.pid, taken.started)) { linkUnlessThere(aside, file); return false; }
      } finally { fs.rmSync(aside, { force: true }); }
    }
    throw new Refusal(`could not write ${file}`);
  } finally { fs.rmSync(own, { force: true }); }
}

/** `nexus home --background`: the start program itself, until it is closed. Returns at once when one is running already. */
export async function runHome(): Promise<void> {
  let asked!: () => void;
  const closed = new Promise<void>((resolve) => { asked = resolve; });
  let srv: HomeServer | undefined;
  try {
    srv = await startHome({ onClose: () => asked() });
    if (!claim({ pid: process.pid, port: srv.port, started: new Date().toISOString(), token: srv.token })) return await srv.close();
  } catch (e) {
    await srv?.close();
    logToFile("home");   // the caller prints the reason, and this is where someone can read it
    throw e;
  }
  try {
    logToFile("home");   // only now: the log belongs to the start program that runs
    console.log(`running on port ${srv.port}`);
    process.once("SIGINT", asked); process.once("SIGTERM", asked);
    await closed;
  } finally {
    await srv.close();
    if (asRecord(readPrivate(FILE))?.pid === process.pid) removePrivate(FILE);
  }
}

/** What the start program wrote to its log since `began`, without its first line; `pid` is in that line. */
function logSince(began: number): { pid: number; said: string } | null {
  const file = path.join(userDir(), "logs", "home.log");
  try {
    if (fs.statSync(file).mtimeMs < began) return null;
    const [first = "", ...rest] = fs.readFileSync(file, "utf8").split(/\r?\n/).filter((line) => line !== "");
    return { pid: Number(/^pid (\d+)$/.exec(first)?.[1]), said: rest.slice(-LOG_LINES).join("\n") };
  } catch { return null; }
}

/** `nexus home`: the URL of the start program, started first when none runs; the browser is opened on it. */
export async function openHome(): Promise<{ url: string }> {
  const began = Date.now();
  let started = false;
  let record: HomeRecord | null = null;
  for (const end = began + START_MS; Date.now() < end; await pause(100)) {
    record = liveHome();
    if (record !== null) {
      const answer = await ask(record, "GET", "/api/home");
      if (answer?.status === 200 && answer.body["pid"] === record.pid) {
        const url = `http://127.0.0.1:${record.port}/?token=${record.token}`;
        await openBrowser(url);
        return { url };
      }
    } else if (!started) {
      started = true;
      // Not from the folder this was typed in: a running program keeps its folder from being moved or deleted on Windows.
      try { await startHidden(["home", "--background"], os.homedir()); }
      catch (e) { throw new Refusal(`Aether Nexus did not start: ${e instanceof Error ? e.message : String(e)}`); }
    } else {
      const log = logSince(began);
      if (log !== null && log.pid > 0 && !pidAlive(log.pid) && liveHome() === null) break;   // it gave up: do not wait out the limit
    }
  }
  if (record !== null) throw new Refusal(`Aether Nexus is running (pid ${record.pid}), but not answering`);
  throw new Refusal(`Aether Nexus did not start: ${logSince(began)?.said || "it did not answer in time"}`);
}
