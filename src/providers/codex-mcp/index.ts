import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ProviderConfig } from "../../config/schema.js";
import { parseImplementReport, parseMapReport, parseReviewReport, parseSurveyReport } from "../adapter.js";
import type { AgentEvent, ErrorClass, Job, DispatchCtx, ProviderAdapter } from "../adapter.js";
import { codexSessionsRoot, readCodexFuel } from "./fuel.js";

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean; structuredContent?: unknown };
export type McpClientLike = {
  connect(t: unknown): Promise<void>;
  listTools(): Promise<{ tools: { name: string; inputSchema: unknown }[] }>;
  callTool(a: { name: string; arguments: Record<string, unknown> }, resultSchema?: undefined, options?: { timeout?: number }): Promise<ToolResult>;
  close(): Promise<void>;
};
type Deps = { makeClient?: (cwd: string, onStderr: (line: string) => void) => Promise<McpClientLike>; sessionsRoot?: string };

const ts = (): string => new Date().toISOString();
const text = (t: string): AgentEvent => ({ kind: "text", ts: ts(), data: { text: t } });
const errEvent = (classification: ErrorClass, message: string, resets_at?: string): AgentEvent => ({ kind: "error", ts: ts(), data: { classification, message, ...(resets_at ? { resets_at } : {}) } });

const DEFAULT_RATELIMIT = ["usage limit", "rate limit", "429"];
const MODELS_CACHE_NOISE = /failed to load models cache/i;
const CALL_TIMEOUT_MARGIN_MS = 60_000;
const SESSION_NOT_FOUND = /session not found/i;

export function textOf(result: { content: { type: string; text?: string }[]; structuredContent?: unknown }): string {
  const joined = (result.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  if (joined) return joined;
  const sc = result.structuredContent as { content?: unknown } | undefined;
  return typeof sc?.content === "string" ? sc.content : "";
}

function makeClassify(cfg: ProviderConfig): (err: unknown) => ErrorClass {
  const signals = (cfg.ratelimit_signal ?? DEFAULT_RATELIMIT).map((s) => s.toLowerCase());
  return (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    const low = msg.toLowerCase();
    if (signals.some((s) => low.includes(s))) return "rate_limited";
    if (/overloaded|capacity|insufficient_quota/i.test(msg)) return "capacity";
    if (/ECONN|EPIPE|spawn|exited|closed|not found/i.test(msg)) return "backend_failure";
    return "unknown";
  };
}

const modelHintOf = (specText: string): string | undefined => specText.match(/^\s*-\s+\*\*Model hint\*\*:\s*(\S+)/m)?.[1];

function dropUnknown(args: Record<string, unknown>, schema: unknown): { kept: Record<string, unknown>; dropped: string[] } {
  const props = (schema as { properties?: Record<string, unknown> } | undefined)?.properties;
  if (!props) return { kept: args, dropped: [] };
  const kept: Record<string, unknown> = {}; const dropped: string[] = [];
  for (const [k, v] of Object.entries(args)) { if (k in props) kept[k] = v; else dropped.push(k); }
  return { kept, dropped };
}

/** Customs never writes: a review runs in Codex's read-only sandbox. */
const sandboxFor = (job: Job): string => (job.role === "implement" ? "workspace-write" : "read-only");

/** Builds the tool arguments (first call -> `codex`, round > 1 -> `codex-reply`) and drops keys the server's schema does not advertise. */
export function buildCodexArgs(job: Job, ctx: DispatchCtx, schema: unknown, cfg?: ProviderConfig): Record<string, unknown> {
  return buildWithDropped(job, ctx, schema, cfg).kept;
}

function buildWithDropped(job: Job, ctx: DispatchCtx, schema: unknown, cfg?: ProviderConfig): { kept: Record<string, unknown>; dropped: string[] } {
  if (job.role !== "plan" && job.role !== "map" && job.previousSessionId) return dropUnknown({ prompt: job.prompt, threadId: job.previousSessionId }, schema);
  if (job.role === "plan" || job.role === "map") return dropUnknown({ prompt: job.prompt, cwd: ctx.cwd, sandbox: sandboxFor(job), "approval-policy": "never", ...(job.model !== undefined ? { model: job.model } : {}) }, schema);
  const hint = modelHintOf(job.specText);
  const model = (hint ? cfg?.models?.[hint] : undefined) ?? cfg?.models?.["default"];
  return dropUnknown({ prompt: job.prompt, cwd: ctx.cwd, sandbox: sandboxFor(job), "approval-policy": "never", ...(model ? { model } : {}) }, schema);
}

/** Parse `git status --porcelain -z`: "XY path\0"; renames/copies are followed by an extra "origpath\0". */
function parsePorcelainZ(out: string): string[] {
  const parts = out.split("\0"); const paths: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i]!; if (rec.length < 4) continue;
    paths.push(rec.slice(3));
    if (/[RC]/.test(rec.slice(0, 2))) { const orig = parts[++i]; if (orig) paths.push(orig); }
  }
  return paths;
}

function changedPaths(cwd: string): string[] {
  // The ONE direct git call outside src/core/git.ts: it is read-only (status), and Codex runs out-of-process so its writes cannot be observed any other way.
  return parsePorcelainZ(execFileSync("git", ["-C", cwd, "status", "--porcelain", "-z", "--untracked-files=all"], { encoding: "utf8" }));
}

async function realClient(cwd: string, onStderr: (line: string) => void): Promise<McpClientLike> {
  const transport = new StdioClientTransport({ command: "codex", args: ["mcp-server"], cwd, stderr: "pipe" });
  let buf = "";
  transport.stderr?.on("data", (d: Buffer) => { buf += d.toString(); const lines = buf.split(/\r?\n/); buf = lines.pop() ?? ""; for (const l of lines) if (l.trim()) onStderr(l); });
  const client = new Client({ name: "nexus", version: "0.1.0" });
  await client.connect(transport);
  return client as unknown as McpClientLike;
}

export function createCodexAdapter(id: string, cfg: ProviderConfig, deps: Deps = {}): ProviderAdapter {
  const classify = makeClassify(cfg);
  const make = deps.makeClient ?? realClient;
  const sessionsRoot = deps.sessionsRoot ?? codexSessionsRoot(process.env);
  return {
    id, roles: ["implement", "review", "plan", "map"],
    classify,
    async *dispatch(job: Job, ctx: DispatchCtx): AsyncIterable<AgentEvent> {
      const pending: string[] = [];
      const onStderr = (line: string): void => { if (!MODELS_CACHE_NOISE.test(line)) pending.push(line); };
      const flush = function* (): Generator<AgentEvent> { while (pending.length) yield text(`codex: ${pending.shift()}`); };
      let client: McpClientLike | undefined;
      try {
        let tool = job.role !== "plan" && job.role !== "map" && job.previousSessionId ? "codex-reply" : "codex";
        yield text(`dispatching to codex mcp-server (tool ${tool}, sandbox ${sandboxFor(job)})`);
        client = await make(ctx.cwd, onStderr);
        const listed = await client.listTools();
        const aborted = new Promise<"abort">((res) => { if (ctx.signal.aborted) res("abort"); else ctx.signal.addEventListener("abort", () => res("abort"), { once: true }); });
        const c = client;
        const fly = (name: string, args: Record<string, unknown>): Promise<ToolResult | "abort"> => {
          // The MCP client gives a request 60 s by default; a flight takes minutes. The voyage's own deadline (ctx.timeoutMs, enforced by the abort signal) is the one that counts, so the call is given longer than that.
          const call = c.callTool({ name, arguments: args }, undefined, { timeout: ctx.timeoutMs + CALL_TIMEOUT_MARGIN_MS }); call.catch(() => {}); // a late rejection after abort/close must not go unhandled
          return Promise.race([call, aborted]);
        };
        const first = buildWithDropped(job, ctx, listed.tools.find((t) => t.name === tool)?.inputSchema, cfg);
        if (first.dropped.length) yield text(`codex tool '${tool}' does not advertise: ${first.dropped.join(", ")} (dropped)`);
        let result = await fly(tool, first.kept);
        yield* flush();
        if (result === "abort") return;
        let resumed = tool === "codex-reply";
        if (resumed && result.isError && SESSION_NOT_FOUND.test(textOf(result))) {
          // Every flight starts its own codex mcp-server, and that process may not know an earlier flight's session. The prompt carries the whole spec and the delta, so the round flies in a fresh session instead of failing.
          const { previousSessionId: lost, ...fresh } = job;
          tool = "codex"; resumed = false;
          yield text(`codex no longer knows session ${lost}: starting a fresh session (tool codex, sandbox ${sandboxFor(job)})`);
          const again = buildWithDropped(fresh, ctx, listed.tools.find((t) => t.name === tool)?.inputSchema, cfg);
          if (again.dropped.length) yield text(`codex tool '${tool}' does not advertise: ${again.dropped.join(", ")} (dropped)`);
          result = await fly(tool, again.kept);
          yield* flush();
          if (result === "abort") return;
        }
        const body = textOf(result);
        const sc = result.structuredContent as { threadId?: unknown } | undefined;
        const reported = typeof sc?.threadId === "string" ? sc.threadId : body.match(/threadId["':\s=]+([\w-]+)/)?.[1];
        const threadId = reported ?? (resumed ? job.previousSessionId : undefined);
        let readings: AgentEvent[] = [];
        if (threadId) { try { readings = readCodexFuel(sessionsRoot, threadId); } catch { /* best effort */ } }
        if (result.isError) {
          yield* readings;
          const classification = classify(body);
          const fullest = classification === "rate_limited"
            ? readings.reduce<Extract<AgentEvent, { kind: "fuel" }> | undefined>((best, event) => event.kind === "fuel" && (!best || event.data.used > best.data.used) ? event : best, undefined)
            : undefined;
          yield errEvent(classification, body, fullest?.data.resets_at);
          return;
        }
        if (job.role !== "plan" && job.role !== "map") {
          try { for (const p of changedPaths(ctx.cwd)) yield { kind: "file_changed", ts: ts(), data: { path: p } }; }
          catch (e) { yield text(`git status failed: ${e instanceof Error ? e.message : String(e)}`); }
        }
        yield* readings;
        const report = job.role === "review" ? parseReviewReport(body) : job.role === "plan" ? parseSurveyReport(body) : job.role === "map" ? parseMapReport(body) : parseImplementReport(body);
        yield { kind: "done", ts: ts(), data: { report, ...(reported ? { session_id: reported } : {}) } };
      } catch (e) {
        yield* flush();
        const message = e instanceof Error ? e.message : String(e);
        yield text(message); yield errEvent(classify(e), message);
      } finally {
        if (client) { try { await client.close(); } catch { /* best effort */ } }
      }
    },
  };
}
