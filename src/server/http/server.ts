import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { acquireServerLock } from "../lock.js";
import { moonDetail, snapshot } from "../commands/query.js";
import { checkRequest, cookieName, isApiPath, rawPath, tokenMatches } from "./auth.js";
import { createFeed, type Feed } from "./feed.js";
import { postedJson, sendJson, serveStatic } from "./kit.js";
import { errorResponse, runCommand } from "./commands.js";
import { createVoyageRunner, type VoyageRunner } from "./runner.js";
import { createScheduler } from "../scheduler/loop.js";
import { recoverStrandedShips } from "../commands/park.js";
import { plan } from "../scheduler/plan.js";
import { startCargoLore } from "../cargo-lore.js";
import { removeRecord, writeRecord } from "../../home/records.js";

export { checkRequest } from "./auth.js";
export { sendJson } from "./kit.js";

export type NexusServer = { port: number; token: string; url: string; close(): Promise<void> };
export type ApiContext = { g: Galaxy; req: http.IncomingMessage; res: http.ServerResponse; query: URLSearchParams; feed: Feed; runner: VoyageRunner; onStop?: (() => void) | undefined };
export type ApiHandler = (ctx: ApiContext) => void | Promise<void>;

/**
 * The one place API routes are registered, keyed "METHOD /api/path". Requests reach this table only
 * through the dispatcher below, after checkRequest, so a route here cannot skip the access checks.
 */
const API_ROUTES: Record<string, ApiHandler> = {
  "GET /api/ping": ({ res }) => sendJson(res, 200, { ok: true }),
  "GET /api/snapshot": ({ g, res, runner }) => {
    const owner = { ownPid: process.pid, tracks: (id: string) => runner.tracks(id) };
    // What raising the rung to roundabout would start right now, whatever the rung is.
    // If planning fails the scheduler's own pass shows the notice; the page must still load.
    let readyToSend = 0;
    try { readyToSend = plan(g, { ...owner, rung: "roundabout" }).filter((a) => a.action === "send" && a.first).length; } catch { /* reported by the scheduler */ }
    sendJson(res, 200, snapshot(g, { ...owner, failures: runner.failures(), readyToSend }));
  },
  "GET /api/events": ({ req, res, query, feed }) => feed.handle(req, res, query),
  // For the start program: is the server on this port the galaxy it looks for, and would a stop end a flight?
  "GET /api/server": ({ g, res, runner }) => sendJson(res, 200, { repoRoot: g.repoRoot, pid: process.pid, inFlight: runner.inFlight() }),
  // Windows has no gentle signal for another process, so a stop is a request, behind the same checks as every other.
  "POST /api/server/stop": async ({ req, res, runner, onStop }) => {
    if (!onStop) return sendJson(res, 404, { error: "not found" });
    const posted = await postedJson(req, res);
    if (!posted) return;
    const { body } = posted;
    if (typeof body !== "object" || body === null || Array.isArray(body)) return sendJson(res, 400, { error: "body must be a JSON object" });
    const abortFlights = (body as Record<string, unknown>)["abortFlights"];
    if (abortFlights !== undefined && typeof abortFlights !== "boolean") return sendJson(res, 400, { error: "'abortFlights' must be a boolean" });
    const inFlight = runner.inFlight();
    if (inFlight > 0 && abortFlights !== true) {
      return sendJson(res, 409, { error: inFlight === 1 ? "1 ship is in flight: stopping ends its flight" : `${inFlight} ships are in flight: stopping ends their flights`, inFlight });
    }
    res.once("finish", onStop);   // answered first: the stop closes every connection
    sendJson(res, 202, { stopping: true });
  },
};
type PrefixApiHandler = (ctx: ApiContext, remainder: string) => void | Promise<void>;
const API_PREFIX_ROUTES: Record<string, PrefixApiHandler> = {
  "GET /api/moons/": ({ g, res, runner }, taskId) => {
    try { sendJson(res, 200, moonDetail(g, taskId, { ownPid: process.pid, tracks: (id) => runner.tracks(id) })); }
    catch (e) { if (e instanceof Refusal) return sendJson(res, 404, { error: e.message }); throw e; }
  },
  "POST /api/commands/": async ({ g, req, res, runner }, name) => {
    const posted = await postedJson(req, res);
    if (!posted) return;
    try {
      const outcome = await runCommand(g, runner, name, posted.body);
      sendJson(res, outcome.status, outcome.body);
    } catch (e) {
      const response = errorResponse(e);
      sendJson(res, response.status, response.body);
    }
  },
};

/**
 * publish: leave a record with the token in the user's folder, so the start program can open and stop this server.
 * anyPort: take a free port when the wanted one is in use, instead of refusing.
 * onStop: called when a stop was asked for and accepted; without it nobody can stop this server from outside.
 */
export async function startServer(g: Galaxy, opts: { port?: number; token?: string; webRoot?: string; pollMs?: number; schedulerTickMs?: number; publish?: boolean; anyPort?: boolean; onStop?: () => void } = {}): Promise<NexusServer> {
  const wantPort = opts.port ?? g.config.server.port;
  const token = opts.token ?? crypto.randomBytes(32).toString("hex");
  const webRoot = opts.webRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "web");
  const lock = acquireServerLock(g, { port: wantPort });
  // A ship left assigned by a crash would never be noticed (the next launch commissions another): free it now, in the log.
  try {
    const { released } = recoverStrandedShips(g);
    if (released.length) process.stderr.write(`released ${released.length} stranded ${released.length === 1 ? "ship" : "ships"}: ${released.map((r) => r.name).join(", ")}\n`);
  } catch (err) { process.stderr.write(`could not check for stranded ships: ${err instanceof Error ? err.message : String(err)}\n`); }
  const state = { port: wantPort, token };
  let lore: ReturnType<typeof startCargoLore>;
  const feed = createFeed(g, { pollMs: opts.pollMs ?? 250, onEvents: (rows) => lore?.onEvents(rows) });
  const runner = createVoyageRunner({ onFailure: () => feed.notify() });

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const gate = checkRequest(req, state);
    if (!gate.ok) return sendJson(res, gate.status, { error: gate.message });
    const pathname = rawPath(req.url);
    const query = new URLSearchParams(req.url?.includes("?") ? req.url.slice(req.url.indexOf("?") + 1) : "");
    if (isApiPath(pathname)) {
      const key = `${req.method} ${pathname}`;
      const handler = Object.hasOwn(API_ROUTES, key) ? API_ROUTES[key] : undefined;
      if (handler) return await handler({ g, req, res, query, feed, runner, onStop: opts.onStop });
      for (const prefixKey of Object.keys(API_PREFIX_ROUTES)) {
        if (!key.startsWith(prefixKey) || !Object.hasOwn(API_PREFIX_ROUTES, prefixKey)) continue;
        const raw = key.slice(prefixKey.length);
        let remainder: string;
        try { remainder = decodeURIComponent(raw); } catch { return sendJson(res, 404, { error: "not found" }); }
        if (!remainder || remainder.includes("/")) return sendJson(res, 404, { error: "not found" });
        return await API_PREFIX_ROUTES[prefixKey]!({ g, req, res, query, feed, runner, onStop: opts.onStop }, remainder);
      }
      return sendJson(res, 404, { error: "not found" });
    }
    if (pathname === "/" && req.method === "GET" && query.has("token")) {
      if (!tokenMatches(query.get("token") ?? "", token)) return sendJson(res, 403, { error: "invalid token" });
      res.writeHead(302, { location: "/", "set-cookie": `${cookieName(state.port)}=${token}; HttpOnly; SameSite=Strict; Path=/`, "cache-control": "no-store" });
      return void res.end();
    }
    serveStatic(req, res, webRoot, pathname);
  }

  const server = http.createServer((req, res) => {
    res.setHeader("x-content-type-options", "nosniff");
    handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) sendJson(res, 500, { error: "internal error" }); else res.destroy(); });
  });

  const listen = (port: number) => new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => { server.off("error", reject); resolve(); });
  });
  try {
    try { await listen(wantPort); }
    catch (e) {
      if (!opts.anyPort || (e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
      await listen(0);
    }
  } catch (e) {
    feed.close();
    lock.release();
    if ((e as NodeJS.ErrnoException).code === "EADDRINUSE") throw new Refusal(`port ${wantPort} is in use — pass --port or set server.port in .nexus/config.json`);
    throw e;
  }
  const port = (server.address() as { port: number }).port;
  state.port = port;
  if (port !== wantPort) lock.setPort(port);
  if (opts.publish) {
    // Without its record the server still flies; only the start program cannot reach it.
    try { writeRecord({ repoRoot: g.repoRoot, pid: process.pid, port, started: new Date().toISOString(), token }); }
    catch (e) { process.stderr.write(`could not leave a record for the start program: ${e instanceof Error ? e.message : String(e)}\n`); }
  }

  const scheduler = createScheduler(g, { runner, pollMs: opts.pollMs ?? 250, tickMs: opts.schedulerTickMs ?? 5000 });
  scheduler.wake();
  lore = startCargoLore(g);

  let closing: Promise<void> | undefined;
  return {
    port, token, url: `http://127.0.0.1:${port}/?token=${token}`,
    close: () => closing ??= (async () => {
      lore?.stop();
      // The scheduler first, so nothing new is started while the voyages in flight are being interrupted.
      await scheduler.stop();
      await runner.abortAll();
      feed.close();
      await new Promise<void>((resolve) => {
        server.close(() => { if (opts.publish) removeRecord(g.repoRoot, process.pid); lock.release(); resolve(); });
        server.closeAllConnections();
      });
    })(),
  };
}
