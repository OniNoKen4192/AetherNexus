// Each listed galaxy as the start page shows it, and what its two buttons do. A galaxy's server is a process of its own:
// the start program finds it by its record and talks to it over HTTP, so either can end without the other.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { cookieName } from "../server/http/auth.js";
import { pidAlive } from "../server/lock.js";
import { Refusal } from "../server/errors.js";
import { startHidden } from "./background.js";
import { listGalaxies, removeGalaxy, type ListedGalaxy } from "./list.js";
import { liveRecord, type ServerRecord } from "./records.js";
import { galaxyKey, userDir } from "./user-dir.js";

export type GalaxyState = "running" | "stopped" | "missing" | "unreachable";
export type GalaxyRow = ListedGalaxy & { state: GalaxyState; inFlight: number; note: string | null };

const ANSWER_MS = 2_000;
const START_MS = 30_000;
const STOP_MS = 60_000;
/** A server holds its lock a moment before it leaves its record: this young, it is starting, not out of reach. */
const STARTING_MS = 30_000;
const LOG_LINES = 10;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const isFile = (file: string): boolean => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const urlOf = (r: ServerRecord): string => `http://127.0.0.1:${r.port}/?token=${r.token}`;

type Answer = { status: number; body: Record<string, unknown> };
/** One request to a local server, signed in with its record. Null when it does not answer in time. */
export function ask(r: Pick<ServerRecord, "port" | "token">, method: "GET" | "POST", target: string, body?: unknown): Promise<Answer | null> {
  return new Promise((resolve) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({
      host: "127.0.0.1", port: r.port, method, path: target, agent: false, signal: AbortSignal.timeout(ANSWER_MS),
      headers: { cookie: `${cookieName(r.port)}=${r.token}`, origin: `http://127.0.0.1:${r.port}`, ...(text === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(text) }) },
    }, (res) => {
      let read = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { read += chunk; });
      res.once("error", () => resolve(null));
      res.once("end", () => {
        try { resolve({ status: res.statusCode ?? 0, body: JSON.parse(read) as Record<string, unknown> }); } catch { resolve(null); }
      });
    });
    req.once("error", () => resolve(null));
    req.end(text);
  });
}

/** The live server of this galaxy: "silent" when its process lives and does not answer as this galaxy. */
async function serverOf(galaxy: ListedGalaxy): Promise<{ record: ServerRecord; inFlight: number } | "silent" | null> {
  const record = liveRecord(galaxy.path);
  if (record === null) return null;
  const answer = await ask(record, "GET", "/api/server");
  if (answer?.status !== 200 || typeof answer.body["repoRoot"] !== "string" || galaxyKey(answer.body["repoRoot"]) !== galaxy.key) return "silent";
  return { record, inFlight: typeof answer.body["inFlight"] === "number" ? answer.body["inFlight"] : 0 };
}

/** A live server that left no record: an older build's, or one whose record could not be written. */
function runsWithoutRecord(galaxy: ListedGalaxy): boolean {
  let lock: { pid?: unknown; started?: unknown };
  try { lock = JSON.parse(fs.readFileSync(path.join(galaxy.path, ".nexus", "server.json"), "utf8")) as typeof lock; } catch { return false; }
  if (lock === null || typeof lock !== "object" || typeof lock.pid !== "number") return false;
  const started = typeof lock.started === "string" ? lock.started : null;
  if (started !== null && Date.now() - Date.parse(started) < STARTING_MS) return false;
  return pidAlive(lock.pid, started);
}

async function rowOf(galaxy: ListedGalaxy): Promise<GalaxyRow> {
  const row = (state: GalaxyState, note: string | null = null, inFlight = 0): GalaxyRow => ({ ...galaxy, state, inFlight, note });
  // The server is asked first: one that runs on after its folder lost its config (a cleanup, a bad checkout) must stay stoppable.
  const server = await serverOf(galaxy);
  if (server === "silent") return row("unreachable", "running, but not answering");
  if (server !== null) return row("running", null, server.inFlight);
  if (runsWithoutRecord(galaxy)) return row("unreachable", "running, but not reachable from here: stop it where it was started");
  if (!isFile(path.join(galaxy.path, ".nexus", "config.json"))) return row("missing", `folder not found: ${galaxy.path}`);
  return row("stopped");
}

export function galaxyRows(): Promise<GalaxyRow[]> { return Promise.all(listGalaxies().map(rowOf)); }

function listed(key: string): ListedGalaxy {
  const galaxy = listGalaxies().find((g) => g.key === key);
  if (!galaxy) throw new Refusal("that galaxy is not on the list");
  return galaxy;
}

/** Take a galaxy off the list; its files stay. Not while it runs: nobody would find it again to stop it. */
export async function unlistGalaxy(key: string): Promise<void> {
  const galaxy = listed(key);
  const { state } = await rowOf(galaxy);
  if (state === "running" || state === "unreachable") throw new Refusal(`${galaxy.name} is running: stop it first`);
  removeGalaxy(key);
}

const logOf = (galaxy: ListedGalaxy): string => path.join(userDir(), "logs", `${galaxy.key}.log`);
function readLog(galaxy: ListedGalaxy): string[] {
  try { return fs.readFileSync(logOf(galaxy), "utf8").split(/\r?\n/).filter((line) => line !== ""); } catch { return []; }
}

async function start(galaxy: ListedGalaxy): Promise<{ url: string }> {
  const row = await rowOf(galaxy);
  if (row.state === "missing" || row.state === "unreachable") throw new Refusal(`${galaxy.name}: ${row.note}`);
  if (row.state === "stopped") {
    try { fs.rmSync(logOf(galaxy), { force: true }); } catch { /* the new server starts it afresh */ }
    try { await startHidden(["serve", "--background"], galaxy.path); }
    catch (e) { throw new Refusal(`${galaxy.name} did not start: ${e instanceof Error ? e.message : String(e)}`); }
  }
  for (const end = Date.now() + START_MS; Date.now() < end; await pause(100)) {
    const server = await serverOf(galaxy);
    if (server !== null && server !== "silent") return { url: urlOf(server.record) };
    // The first line of its log is its pid: a process that is gone will not come up any more.
    const pid = Number(/^pid (\d+)$/.exec(readLog(galaxy)[0] ?? "")?.[1]);
    if (pid > 0 && !pidAlive(pid) && liveRecord(galaxy.path) === null) break;
  }
  const said = readLog(galaxy).slice(1).slice(-LOG_LINES).join("\n");
  throw new Refusal(`${galaxy.name} did not start: ${said || "it did not answer in time"}`);
}

const starting = new Map<string, Promise<{ url: string }>>();
/** The URL that signs a browser in to this galaxy, its server started first when it is not running. */
export async function openGalaxyServer(key: string): Promise<{ url: string }> {
  const galaxy = listed(key);
  let opening = starting.get(key);
  if (!opening) {
    opening = start(galaxy).finally(() => starting.delete(key));
    starting.set(key, opening);
  }
  return opening;
}

/** Ships in flight stop a stop, unless their flights may end. */
export async function stopGalaxyServer(key: string, opts: { abortFlights: boolean }): Promise<{ stopped: true } | { stopped: false; inFlight: number }> {
  const galaxy = listed(key);
  const server = await serverOf(galaxy);
  if (server === null) throw new Refusal(`${galaxy.name} is not running`);
  if (server === "silent") throw new Refusal(`${galaxy.name} is running, but not answering`);
  const answer = await ask(server.record, "POST", "/api/server/stop", opts.abortFlights ? { abortFlights: true } : {});
  if (answer?.status === 409 && typeof answer.body["inFlight"] === "number") return { stopped: false, inFlight: answer.body["inFlight"] };
  if (answer?.status !== 202) throw new Refusal(`${galaxy.name} did not accept the stop`);
  // Flights that end are recorded first, so this can take a while.
  for (const end = Date.now() + STOP_MS; Date.now() < end; await pause(100)) {
    const now = liveRecord(galaxy.path);
    if (now === null || now.pid !== server.record.pid) return { stopped: true };
  }
  throw new Refusal(`${galaxy.name} is still stopping`);
}
