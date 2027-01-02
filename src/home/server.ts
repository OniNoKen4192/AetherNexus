// The start program: the page that lists the galaxies, opens and stops them. It flies nothing itself, so it can end at any time.
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkRequest, isApiPath, rawPath } from "../server/http/auth.js";
import { errorResponse } from "../server/http/commands.js";
import { BadRequest, postedJson, sendJson, serveStatic, signIn, stopRefusal } from "../server/http/kit.js";
import { drives, listFolders } from "./folders.js";
import { galaxyRows, openGalaxyServer, stopGalaxyServer, unlistGalaxy } from "./galaxies.js";
import { addGalaxy } from "./list.js";
import { checkMachine, type MachineRow } from "./machine.js";

export const HOME_PORT = 7340;

export type HomeOptions = { port?: number; webRoot?: string; onClose?: () => void; /** for tests: the check runs real programs */ machine?: () => Promise<MachineRow[]> };
export type HomeServer = { port: number; token: string; url: string; close(): Promise<void> };

type Get = (query: URLSearchParams) => unknown;
type Posted = { status: number; body: unknown; after?: (() => void) | undefined };
type Post = (body: Record<string, unknown>) => Posted | Promise<Posted>;

function text(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== "string") throw new BadRequest(`'${name}' must be a string`);
  return value;
}
const ok = (body: unknown): Posted => ({ status: 200, body });

export async function startHome(opts: HomeOptions = {}): Promise<HomeServer> {
  const wantPort = opts.port ?? HOME_PORT;
  const token = crypto.randomBytes(32).toString("hex");
  const webRoot = opts.webRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
  const state = { port: wantPort, token };

  const GETS: Record<string, Get> = {
    "/api/home": () => ({ pid: process.pid }),
    "/api/galaxies": async () => ({ galaxies: await galaxyRows() }),
    "/api/machine": async () => ({ machine: await (opts.machine ?? checkMachine)() }),
    "/api/folders": (query) => ({ ...listFolders(query.get("path") || undefined), drives: drives() }),
  };
  const POSTS: Record<string, Post> = {
    "/api/galaxies/add": (body) => ok({ galaxy: addGalaxy(text(body, "path")) }),
    "/api/galaxies/remove": async (body) => { await unlistGalaxy(text(body, "key")); return ok({ removed: true }); },
    "/api/galaxies/open": async (body) => ok(await openGalaxyServer(text(body, "key"))),
    "/api/galaxies/stop": async (body) => {
      const key = text(body, "key");
      const abortFlights = body["abortFlights"];
      if (abortFlights !== undefined && typeof abortFlights !== "boolean") throw new BadRequest("'abortFlights' must be a boolean");
      const result = await stopGalaxyServer(key, { abortFlights: abortFlights === true });
      return result.stopped ? ok(result) : { status: 409, body: stopRefusal(result.inFlight) };
    },
    "/api/home/close": () => ({ status: 202, body: { closing: true }, after: opts.onClose }),
  };

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const gate = checkRequest(req, state);
    if (!gate.ok) return sendJson(res, gate.status, { error: gate.message });
    const pathname = rawPath(req.url);
    const query = new URLSearchParams(req.url?.includes("?") ? req.url.slice(req.url.indexOf("?") + 1) : "");
    if (!isApiPath(pathname)) {
      if (signIn(req, res, pathname, query, state)) return;
      return serveStatic(req, res, webRoot, pathname, "home.html");
    }
    try {
      if (req.method === "GET" && Object.hasOwn(GETS, pathname)) return sendJson(res, 200, await GETS[pathname]!(query));
      if (req.method === "POST" && Object.hasOwn(POSTS, pathname)) {
        const posted = await postedJson(req, res);
        if (!posted) return;
        const { body } = posted;
        if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest("body must be a JSON object");
        const answer = await POSTS[pathname]!(body as Record<string, unknown>);
        if (answer.after) res.once("finish", answer.after);   // answered first: closing ends every connection
        return sendJson(res, answer.status, answer.body);
      }
    } catch (e) {
      const response = errorResponse(e);
      return sendJson(res, response.status, response.body);
    }
    sendJson(res, 404, { error: "not found" });
  }

  const server = http.createServer((req, res) => {
    res.setHeader("x-content-type-options", "nosniff");
    handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) sendJson(res, 500, { error: "internal error" }); else res.destroy(); });
  });
  const listen = (port: number) => new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => { server.off("error", reject); resolve(); });
  });
  try { await listen(wantPort); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
    await listen(0);
  }
  state.port = (server.address() as { port: number }).port;

  let closing: Promise<void> | undefined;
  return {
    port: state.port, token, url: `http://127.0.0.1:${state.port}/?token=${token}`,
    close: () => closing ??= new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
