import { execFile, execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { ProviderConfig } from "../../config/schema.js";
import { program } from "../../core/programs.js";
import { parseCourseReport, parseImplementReport, parseMapReport, parseReviewReport, parseShakedownReport, parseSurveyReport } from "../adapter.js";
import type { AgentEvent, ErrorClass, Job, DispatchCtx, ProviderAdapter } from "../adapter.js";
import { codexSessionsRoot, readCodexFuel } from "./fuel.js";

/**
 * Codex, flown as `codex exec --json`: one process per flight, the prompt on stdin, one JSON event per line on stdout.
 * A later round of the same voyage is `codex exec resume <session-id>`. This replaces the `codex mcp-server` entry
 * point, which Codex CLI 0.154.0 removed.
 *
 * The events read (Codex's `exec_events`): `thread.started { thread_id }`, `turn.started`, `turn.completed { usage }`,
 * `turn.failed { error: { message } }`, `error { message }`, and `item.started` / `item.completed { item }` with item
 * types `agent_message { text }`, `command_execution { command, aggregated_output, exit_code, status }`,
 * `file_change { changes: [{ path, kind }] }`, `mcp_tool_call { server, tool }` and `error { message }`. A line that
 * is not JSON, an event or an item this file does not know is passed over: a newer Codex may say more.
 */

/** One running `codex` process, as the adapter needs it. Tests give their own. */
export type CodexRun = {
  /** stdout, line by line; ends when the process closes its stdout (also after `kill`). */
  lines: AsyncIterable<string>;
  /** The exit code (null when a signal ended it); rejects when the process could not be started. */
  exited: Promise<number | null>;
  kill(): void;
};
export type RunCodex = (args: string[], opts: { cwd: string; prompt: string; onStderr: (line: string) => void }) => CodexRun;
type Deps = { run?: RunCodex; sessionsRoot?: string };

const ts = (): string => new Date().toISOString();
const text = (t: string): AgentEvent => ({ kind: "text", ts: ts(), data: { text: t } });
const errEvent = (classification: ErrorClass, message: string, resets_at?: string): AgentEvent => ({ kind: "error", ts: ts(), data: { classification, message, ...(resets_at ? { resets_at } : {}) } });

const DEFAULT_RATELIMIT = ["usage limit", "rate limit", "429"];
const MODELS_CACHE_NOISE = /failed to load models cache/i;
/** A model id or a session id on the command line: on Windows the command goes through a shell, so nothing else may. */
const SAFE_TOKEN = /^[\w.:-]+$/;
const OUTPUT_SHOWN = 2000;
const STDERR_KEPT = 20;

function makeClassify(cfg: ProviderConfig): (err: unknown) => ErrorClass {
  const signals = (cfg.ratelimit_signal ?? DEFAULT_RATELIMIT).map((s) => s.toLowerCase());
  return (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    const low = msg.toLowerCase();
    if (signals.some((s) => low.includes(s))) return "rate_limited";
    if (/overloaded|capacity|insufficient_quota/i.test(msg)) return "capacity";
    if (/ECONN|EPIPE|ENOENT|spawn|exited|closed|not found|not recognized/i.test(msg)) return "backend_failure";
    return "unknown";
  };
}

const modelHintOf = (specText: string): string | undefined => specText.match(/^\s*-\s+\*\*Model hint\*\*:\s*(\S+)/m)?.[1];

/** Only a delivery writes: customs, a survey and a map run in Codex's read-only sandbox. */
const sandboxFor = (job: Job): string => (job.role === "implement" ? "workspace-write" : "read-only");
/** A survey and a map always start fresh; a delivery or customs round after the first resumes its session. */
/** The roles that only read and always start a fresh session: a survey, a map, a shakedown's reading, a course. */
const readsOnly = (job: Job): boolean => job.role === "plan" || job.role === "map" || job.role === "shakedown" || job.role === "course";
const resumes = (job: Job): boolean => !readsOnly(job) && Boolean(job.previousSessionId);

function modelFor(job: Job, cfg?: ProviderConfig): string | undefined {
  if (readsOnly(job)) return job.model;
  const hint = modelHintOf(job.specText);
  return (hint ? cfg?.models?.[hint] : undefined) ?? cfg?.models?.["default"];
}

/**
 * The `codex` command line for a flight. The prompt is never on it: it goes in on stdin (the final `-`).
 * The working directory is the process's own, so a path with spaces needs no quoting. `-c key=value` is used for the
 * sandbox and the approval policy because `exec resume` has no `--sandbox`; a bare word is read as a string.
 */
export function buildCodexArgs(job: Job, cfg?: ProviderConfig): string[] {
  const settings = ["-c", `sandbox_mode=${sandboxFor(job)}`, "-c", "approval_policy=never"];
  if (resumes(job)) {
    const session = job.previousSessionId!;
    if (!SAFE_TOKEN.test(session)) throw new Error(`codex: '${session}' is not a session id`);
    return ["exec", "resume", "--json", ...settings, session, "-"];
  }
  const model = modelFor(job, cfg);
  if (model !== undefined && !SAFE_TOKEN.test(model)) throw new Error(`codex: '${model}' is not a model id`);
  return ["exec", "--json", ...settings, ...(model ? ["-m", model] : []), "-"];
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
  return parsePorcelainZ(execFileSync(program("git"), ["-C", cwd, "status", "--porcelain", "-z", "--untracked-files=all"], { encoding: "utf8" }));
}

const realRun: RunCodex = (args, { cwd, prompt, onStderr }) => {
  // On Windows `codex` is npm's `codex.cmd`, which only a shell can start. Every argument is a fixed word or has
  // passed SAFE_TOKEN, so the joined line needs no quoting; the prompt never touches the shell.
  const win = process.platform === "win32";
  // The ship's commands inherit this environment. NODE_TEST_CONTEXT marks a process as the child of a `node --test`
  // run: with it a ship's own `node --test` prints nothing it can read (seen live 2026-12-09, when the flight was
  // started from the test suite and Codex spent half of it finding out why).
  const { NODE_TEST_CONTEXT: _testRun, ...env } = process.env;
  const child = win
    ? spawn(`codex ${args.join(" ")}`, { cwd, env, shell: true, windowsHide: true, stdio: "pipe" })
    : spawn("codex", args, { cwd, env, stdio: "pipe" });
  const exited = new Promise<number | null>((resolve, reject) => { child.once("error", reject); child.once("close", (code) => resolve(code)); });
  exited.catch(() => {}); // read by the flight; a start failure must not go unhandled before it gets there
  child.stdin.on("error", () => {}); // the process may be gone before it has read the prompt
  child.stdin.end(prompt);
  createInterface({ input: child.stderr }).on("line", (line) => { if (line.trim()) onStderr(line); });
  return {
    lines: createInterface({ input: child.stdout }), exited,
    kill(): void {
      if (child.exitCode !== null || child.pid === undefined) return;
      // The shell is the child on Windows and Codex is its grandchild: end the whole tree.
      if (win) execFile(program("taskkill"), ["/pid", String(child.pid), "/T", "/F"], () => {});
      else child.kill("SIGTERM");
    },
  };
};

type Item = { id?: unknown; type?: unknown; text?: unknown; command?: unknown; aggregated_output?: unknown; exit_code?: unknown; status?: unknown; changes?: unknown; server?: unknown; tool?: unknown; message?: unknown };
type Line = { type?: unknown; thread_id?: unknown; usage?: { input_tokens?: unknown; output_tokens?: unknown }; error?: { message?: unknown }; message?: unknown; item?: Item };
type Flight = { threadId?: string; body: string; failure?: string; turnStarted: boolean; aborted: boolean };

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

/** What one line of `codex exec --json` means for the feed; nothing for a line that tells the owner nothing. */
function* eventsOf(line: Line, flight: Flight): Generator<AgentEvent> {
  const item = line.item; const id = str(item?.id);
  switch (line.type) {
    case "thread.started": { const thread = str(line.thread_id); if (thread) flight.threadId = thread; return; }
    case "turn.started": flight.turnStarted = true; return;
    case "turn.completed": {
      const input_tokens = num(line.usage?.input_tokens), output_tokens = num(line.usage?.output_tokens);
      if (input_tokens !== undefined || output_tokens !== undefined) yield { kind: "usage", ts: ts(), data: { ...(input_tokens !== undefined ? { input_tokens } : {}), ...(output_tokens !== undefined ? { output_tokens } : {}) } };
      return;
    }
    case "turn.failed": flight.failure = str(line.error?.message) ?? "the turn failed"; return;
    case "error": flight.failure ??= str(line.message) ?? "codex reported an error"; return;
    case "item.started":
      if (item?.type === "command_execution") yield { kind: "tool_use", ts: ts(), data: { name: "shell", input: { command: str(item.command) ?? "" }, ...(id ? { id } : {}) } };
      else if (item?.type === "mcp_tool_call") yield { kind: "tool_use", ts: ts(), data: { name: `${str(item.server) ?? "mcp"}.${str(item.tool) ?? "tool"}`, input: {}, ...(id ? { id } : {}) } };
      return;
    case "item.completed":
      if (item?.type === "agent_message") {
        // The last message of the flight is the report; every message is shown as it arrives.
        const said = str(item.text) ?? ""; flight.body = said;
        if (said) yield text(said);
      } else if (item?.type === "command_execution") {
        const output = str(item.aggregated_output) ?? "";
        yield { kind: "tool_result", ts: ts(), data: { ...(id ? { id } : {}), ok: item.exit_code === 0, output: output.length > OUTPUT_SHOWN ? `${output.slice(0, OUTPUT_SHOWN)}…` : output } };
      } else if (item?.type === "file_change") {
        const changes = Array.isArray(item.changes) ? item.changes as { path?: unknown; kind?: unknown }[] : [];
        yield { kind: "tool_use", ts: ts(), data: { name: "file_change", input: { changes: changes.map((c) => ({ path: str(c.path) ?? "", kind: str(c.kind) ?? "" })) }, ...(id ? { id } : {}) } };
        yield { kind: "tool_result", ts: ts(), data: { ...(id ? { id } : {}), ok: item.status !== "failed" } };
      } else if (item?.type === "mcp_tool_call") {
        yield { kind: "tool_result", ts: ts(), data: { ...(id ? { id } : {}), ok: item.status !== "failed" } };
      } else if (item?.type === "error") {
        const said = str(item.message); if (said) yield text(`codex: ${said}`);
      }
      return;
    default: return;
  }
}

export function createCodexAdapter(id: string, cfg: ProviderConfig, deps: Deps = {}): ProviderAdapter {
  const classify = makeClassify(cfg);
  const run = deps.run ?? realRun;
  const sessionsRoot = deps.sessionsRoot ?? codexSessionsRoot(process.env);
  return {
    id, roles: ["implement", "review", "plan", "map", "shakedown", "course"],
    classify,
    async *dispatch(job: Job, ctx: DispatchCtx): AsyncIterable<AgentEvent> {
      /** One `codex` process from start to exit. */
      async function* fly(flown: Job): AsyncGenerator<AgentEvent, Flight> {
        const flight: Flight = { body: "", turnStarted: false, aborted: false };
        const pending: string[] = []; const tail: string[] = [];
        const onStderr = (line: string): void => {
          if (MODELS_CACHE_NOISE.test(line)) return;
          pending.push(line); tail.push(line); if (tail.length > STDERR_KEPT) tail.shift();
        };
        const flush = function* (): Generator<AgentEvent> { while (pending.length) yield text(`codex: ${pending.shift()}`); };
        const proc = run(buildCodexArgs(flown, cfg), { cwd: ctx.cwd, prompt: flown.prompt, onStderr });
        const stop = (): void => { flight.aborted = true; proc.kill(); };
        if (ctx.signal.aborted) stop(); else ctx.signal.addEventListener("abort", stop, { once: true });
        try {
          for await (const raw of proc.lines) {
            if (flight.aborted) break;
            yield* flush();
            let line: Line;
            try { line = JSON.parse(raw) as Line; } catch { continue; }
            if (line === null || typeof line !== "object") continue;
            yield* eventsOf(line, flight);
          }
          // A killed process is not waited for: the voyage has ended, and the owner of `kill` sees to the rest.
          const code = flight.aborted ? null : await proc.exited;
          yield* flush();
          if (!flight.aborted && code !== 0) flight.failure ??= `codex exec exited with code ${code}${tail.length ? `: ${tail.join(" | ")}` : ""}`;
        } finally {
          ctx.signal.removeEventListener("abort", stop);
          if (!flight.aborted) proc.kill(); // no effect on a process that has exited; ends one that was left by a throw
        }
        return flight;
      }

      try {
        let resumed = resumes(job);
        yield text(`dispatching to codex exec (${resumed ? `resuming session ${job.previousSessionId}` : "new session"}, sandbox ${sandboxFor(job)})`);
        let flight = yield* fly(job);
        if (flight.aborted) return;
        if (resumed && flight.failure !== undefined && !flight.turnStarted && classify(flight.failure) !== "rate_limited" && classify(flight.failure) !== "capacity") {
          // Codex could not take the session up again (its log is gone, or it belongs to another machine). The prompt
          // carries the whole spec and the delta, so the round flies in a fresh session instead of failing.
          const { previousSessionId: lost, ...fresh } = job;
          resumed = false;
          yield text(`codex could not resume session ${lost} (${flight.failure}): starting a fresh session (sandbox ${sandboxFor(job)})`);
          flight = yield* fly(fresh);
          if (flight.aborted) return;
        }
        const reported = flight.threadId;
        const threadId = reported ?? (resumed ? job.previousSessionId : undefined);
        let readings: AgentEvent[] = [];
        if (threadId) { try { readings = readCodexFuel(sessionsRoot, threadId); } catch { /* best effort */ } }
        if (flight.failure !== undefined) {
          yield* readings;
          const classification = classify(flight.failure);
          const fullest = classification === "rate_limited"
            ? readings.reduce<Extract<AgentEvent, { kind: "fuel" }> | undefined>((best, event) => event.kind === "fuel" && (!best || event.data.used > best.data.used) ? event : best, undefined)
            : undefined;
          yield errEvent(classification, flight.failure, fullest?.data.resets_at);
          return;
        }
        if (!readsOnly(job)) {
          try { for (const p of changedPaths(ctx.cwd)) yield { kind: "file_changed", ts: ts(), data: { path: p } }; }
          catch (e) { yield text(`git status failed: ${e instanceof Error ? e.message : String(e)}`); }
        }
        yield* readings;
        const body = flight.body;
        const report = job.role === "review" ? parseReviewReport(body) : job.role === "plan" ? parseSurveyReport(body) : job.role === "map" ? parseMapReport(body) : job.role === "shakedown" ? parseShakedownReport(body) : job.role === "course" ? parseCourseReport(body) : parseImplementReport(body);
        yield { kind: "done", ts: ts(), data: { report, ...(reported ? { session_id: reported } : {}) } };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        yield text(message); yield errEvent(classify(e), message);
      }
    },
  };
}
