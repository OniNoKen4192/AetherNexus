import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import { cookieName, tokenMatches } from "./auth.js";

// What every local server here needs to answer a browser: a galaxy's server and the start program.

/** A request the caller got wrong: answered with 400 and its message. */
export class BadRequest extends Error {}

export function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "content-length": Buffer.byteLength(text) });
  res.end(text);
}
export function sendText(res: http.ServerResponse, status: number, text: string, extra: http.OutgoingHttpHeaders = {}): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "content-length": Buffer.byteLength(text), ...extra });
  res.end(text);
}

const MAX_COMMAND_BODY = 1024 * 1024;
/** How much of an oversized body is read and thrown away so the client can finish sending before the 413. */
const MAX_DISCARDED_BODY = 16 * MAX_COMMAND_BODY;
export async function readJsonBody(req: http.IncomingMessage): Promise<{ tooLarge: true } | { tooLarge: false; body: unknown }> {
  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_COMMAND_BODY) { chunks.push(chunk); return; }
      // Too large: stop buffering but keep reading to the end before answering. Answering while the client is
      // still sending closes the connection under its writes, and it sees a reset instead of the 413.
      chunks.length = 0;
      if (size > MAX_DISCARDED_BODY) {
        // Not worth reading further: answer now and discard whatever else arrives.
        req.off("data", onData);
        req.on("data", () => { /* discard the remainder without buffering it */ });
        req.resume();
        resolve({ tooLarge: true });
      }
    };
    req.on("data", onData);
    req.once("end", () => {
      if (size > MAX_COMMAND_BODY) return resolve({ tooLarge: true });
      try { resolve({ tooLarge: false, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }); }
      catch { reject(new BadRequest("body is not valid JSON")); }
    });
    req.once("error", reject);
  });
}

/** The JSON body of a POST; null when the request was already answered (wrong type, too large, not JSON). */
export async function postedJson(req: http.IncomingMessage, res: http.ServerResponse): Promise<{ body: unknown } | null> {
  const contentType = req.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") { sendJson(res, 415, { error: "content-type must be application/json" }); return null; }
  try {
    const read = await readJsonBody(req);
    if (read.tooLarge) { sendJson(res, 413, { error: "request body is too large" }); return null; }
    return { body: read.body };
  } catch (e) {
    if (!(e instanceof BadRequest)) throw e;
    sendJson(res, 400, { error: e.message });
    return null;
  }
}

/**
 * The URL with the token signs a browser in: the token moves from the URL into this server's cookie. False when the request
 * is not that URL; true when it was answered, with the cookie or with a refusal.
 */
export function signIn(req: http.IncomingMessage, res: http.ServerResponse, pathname: string, query: URLSearchParams, s: { port: number; token: string }): boolean {
  if (pathname !== "/" || req.method !== "GET" || !query.has("token")) return false;
  if (!tokenMatches(query.get("token") ?? "", s.token)) { sendJson(res, 403, { error: "invalid token" }); return true; }
  res.writeHead(302, { location: "/", "set-cookie": `${cookieName(s.port)}=${s.token}; HttpOnly; SameSite=Strict; Path=/`, "cache-control": "no-store" });
  res.end();
  return true;
}

/** The answer to a stop that would end flights nobody agreed to end. */
export const stopRefusal = (inFlight: number): { error: string; inFlight: number } =>
  ({ error: inFlight === 1 ? "1 ship is in flight: stopping ends its flight" : `${inFlight} ships are in flight: stopping ends their flights`, inFlight });

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".map": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8",
};

function inside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** `index` is the page served at "/". */
export function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, webRoot: string, pathname: string, index = "index.html"): void {
  if (req.method !== "GET" && req.method !== "HEAD") return sendText(res, 405, "method not allowed", { allow: "GET, HEAD" });
  let rel: string;
  try { rel = decodeURIComponent(pathname); } catch { return sendText(res, 400, "bad request"); }
  if (rel.includes("\0") || rel.includes("\\")) return sendText(res, 403, "forbidden");
  const isRoot = rel === "/";
  const root = path.resolve(webRoot);
  const target = path.resolve(root, "." + (isRoot ? `/${index}` : rel));
  if (!inside(root, target)) return sendText(res, 403, "forbidden");
  let real: string;
  try {
    real = fs.realpathSync(target);
    if (!inside(fs.realpathSync(root), real)) return sendText(res, 403, "forbidden"); // symlink out of webRoot
    if (!fs.statSync(real).isFile()) throw new Error("not a file");
  } catch {
    if (isRoot) return sendText(res, 503, "the page is not built — run npm run build");
    return sendText(res, 404, "not found");
  }
  const body = fs.readFileSync(real);
  res.writeHead(200, { "content-type": MIME[path.extname(real).toLowerCase()] ?? "application/octet-stream", "content-length": body.length });
  res.end(req.method === "HEAD" ? undefined : body);
}
