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
import { readJsonBody, sendJson, serveStatic } from "./kit.js";
import { errorResponse, runCommand } from "./commands.js";
import { createVoyageRunner, type VoyageRunner } from "./runner.js";
import { createScheduler } from "../scheduler/loop.js";
import { recoverStrandedShips } from "../commands/park.js";
import { plan } from "../scheduler/plan.js";
import { startCargoLore } from "../cargo-lore.js";

export { checkRequest } from "./auth.js";
export { sendJson } from "./kit.js";

export type NexusServer = { port: number; token: string; url: string; close(): Promise<void> };
export type ApiContext = { g: Galaxy; req: http.IncomingMessage; res: http.ServerResponse; query: URLSearchParams; feed: Feed; runner: VoyageRunner };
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
};
type PrefixApiHandler = (ctx: ApiContext, remainder: string) => void | Promise<void>;
const API_PREFIX_ROUTES: Record<string, PrefixApiHandler> = {
  "GET /api/moons/": ({ g, res, runner }, taskId) => {
    try { sendJson(res, 200, moonDetail(g, taskId, { ownPid: process.pid, tracks: (id) => runner.tracks(id) })); }
    catch (e) { if (e instanceof Refusal) return sendJson(res, 404, { error: e.message }); throw e; }
  },
  "POST /api/commands/": async ({ g, req, res, runner }, name) => {
    const contentType = req.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
    if (contentType !== "application/json") return sendJson(res, 415, { error: "content-type must be application/json" });
    try {
      const read = await readJsonBody(req);
      if (read.tooLarge) return sendJson(res, 413, { error: "request body is too large" });
      const outcome = await runCommand(g, runner, name, read.body);
      sendJson(res, outcome.status, outcome.body);
    } catch (e) {
      const response = errorResponse(e);
      sendJson(res, response.status, response.body);
    }
  },
};

export async function startServer(g: Galaxy, opts: { port?: number; token?: string; webRoot?: string; pollMs?: number; schedulerTickMs?: number } = {}): Promise<NexusServer> {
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
      if (handler) return await handler({ g, req, res, query, feed, runner });
      for (const prefixKey of Object.keys(API_PREFIX_ROUTES)) {
        if (!key.startsWith(prefixKey) || !Object.hasOwn(API_PREFIX_ROUTES, prefixKey)) continue;
        const raw = key.slice(prefixKey.length);
        let remainder: string;
        try { remainder = decodeURIComponent(raw); } catch { return sendJson(res, 404, { error: "not found" }); }
        if (!remainder || remainder.includes("/")) return sendJson(res, 404, { error: "not found" });
        return await API_PREFIX_ROUTES[prefixKey]!({ g, req, res, query, feed, runner }, remainder);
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

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen({ port: wantPort, host: "127.0.0.1", exclusive: true }, () => { server.off("error", reject); resolve(); });
    });
  } catch (e) {
    feed.close();
    lock.release();
    if ((e as NodeJS.ErrnoException).code === "EADDRINUSE") throw new Refusal(`port ${wantPort} is in use — pass --port or set server.port in .nexus/config.json`);
    throw e;
  }
  const port = (server.address() as { port: number }).port;
  state.port = port;
  if (port !== wantPort) lock.setPort(port);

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
        server.close(() => { lock.release(); resolve(); });
        server.closeAllConnections();
      });
    })(),
  };
}
