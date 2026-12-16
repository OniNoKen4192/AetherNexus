import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import { program } from "../core/programs.js";

export type MachineRow = { id: "git" | "claude" | "codex"; name: string; state: "ready" | "attention" | "missing" | "not_checked"; detail: string };
export type Ran = { status: number | null; stdout: string; stderr: string };
export type Runner = (file: string, args: string[], opts: { shell?: boolean; env?: NodeJS.ProcessEnv }) => Promise<Ran>;

const requireHere = createRequire(import.meta.url);
const none = (): Ran => ({ status: null, stdout: "", stderr: "" });

function endProcessTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    if (process.platform === "win32") {
      const killer = spawn(program("taskkill"), ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, detached: true });
      killer.on("error", () => undefined);
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch { /* the process may already be gone */ }
}

function defaultRun(file: string, args: string[], opts: { shell?: boolean; env?: NodeJS.ProcessEnv }): Promise<Ran> {
  return new Promise((resolve) => {
    let done = false;
    let stdout = "";
    let stderr = "";
    let timeout: NodeJS.Timeout | undefined;
    const finish = (result: Ran): void => { if (!done) { done = true; if (timeout !== undefined) clearTimeout(timeout); resolve(result); } };
    let child: ChildProcess;
    try {
      const options = { ...(opts.env === undefined ? {} : { env: opts.env }), windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"], ...(process.platform === "win32" ? {} : { detached: true }) };
      child = opts.shell
        ? spawn([file, ...args].join(" "), { ...options, shell: true })
        : spawn(file, args, options);
    } catch { finish(none()); return; }
    child.stdout?.on("data", (data: Buffer) => { stdout += data.toString(); });
    child.stderr?.on("data", (data: Buffer) => { stderr += data.toString(); });
    child.stdout?.on("error", () => undefined);
    child.stderr?.on("error", () => undefined);
    child.on("error", () => finish(none()));
    child.on("close", (status) => finish({ status, stdout, stderr }));
    timeout = setTimeout(() => {
      endProcessTree(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      finish(none());
    }, 10_000);
  });
}

function exists(file: string): boolean { try { return fs.statSync(file).isFile(); } catch { return false; } }

export function claudeProgram(): string | null {
  const bin = process.platform === "win32" ? "claude.exe" : "claude";
  const packages = [`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`];
  if (process.platform === "linux") packages.push(`@anthropic-ai/claude-agent-sdk-linux-${process.arch}-musl`);
  const resolvers = [requireHere];
  try { resolvers.push(createRequire(requireHere.resolve("@anthropic-ai/claude-agent-sdk"))); } catch { /* absent SDK */ }
  for (const resolveFrom of resolvers) for (const pkg of packages) {
    try {
      const file = resolveFrom.resolve(`${pkg}/${bin}`);
      if (exists(file)) return file;
    } catch { /* try the next package */ }
  }
  return null;
}

function version(stdout: string): string { return stdout.match(/\d+(\.\d+)+/)?.[0] ?? "version unknown"; }
function key(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return Object.keys(env).find((entry) => entry.toUpperCase() === name);
}
function claudeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy: NodeJS.ProcessEnv = { ...env };
  for (const name of Object.keys(copy)) if (name.toUpperCase() === "ANTHROPIC_API_KEY" || name.toUpperCase() === "ANTHROPIC_AUTH_TOKEN") delete copy[name];
  return copy;
}

export async function checkMachine(deps: { run?: Runner; env?: NodeJS.ProcessEnv; claude?: string | null } = {}): Promise<MachineRow[]> {
  const env = deps.env ?? process.env;
  const run = deps.run ?? defaultRun;
  const safeRun = async (file: string, args: string[], opts: { shell?: boolean; env?: NodeJS.ProcessEnv }): Promise<Ran> => {
    try { return await run(file, args, opts); } catch { return none(); }
  };
  const git = async (): Promise<MachineRow> => {
    const started = await safeRun(program("git", env), ["--version"], { env });
    if (started.status !== 0) return { id: "git", name: "git", state: "missing", detail: "not found: a galaxy cannot run without it" };
    const [name, email] = await Promise.all([
      safeRun(program("git", env), ["config", "--global", "user.name"], { env }),
      safeRun(program("git", env), ["config", "--global", "user.email"], { env }),
    ]);
    const detail = version(started.stdout);
    return name.status === 0 && email.status === 0 && name.stdout.trim() && email.stdout.trim()
      ? { id: "git", name: "git", state: "ready", detail }
      : { id: "git", name: "git", state: "attention", detail: `${detail}; no name or e-mail set, so nothing can be committed` };
  };
  const claude = async (): Promise<MachineRow> => {
    const file = Object.hasOwn(deps, "claude") ? deps.claude! : claudeProgram();
    if (file === null) return { id: "claude", name: "Claude", state: "missing", detail: "not found: run npm install in the Aether Nexus folder" };
    const cleaned = claudeEnv(env);
    const started = await safeRun(file, ["--version"], { env: cleaned });
    if (started.status !== 0) return { id: "claude", name: "Claude", state: "missing", detail: "not found: run npm install in the Aether Nexus folder" };
    const auth = await safeRun(file, ["auth", "status"], { env: cleaned });
    const detail = version(started.stdout);
    if (auth.status === null) return { id: "claude", name: "Claude", state: "not_checked", detail: `${detail}, sign-in not checked` };
    try {
      const parsed: unknown = JSON.parse(auth.stdout);
      if (typeof parsed !== "object" || parsed === null || typeof (parsed as { loggedIn?: unknown }).loggedIn !== "boolean") throw new Error();
      if ((parsed as { loggedIn: boolean }).loggedIn) return { id: "claude", name: "Claude", state: "ready", detail: `${detail}, signed in` };
      const apiKey = key(env, "ANTHROPIC_API_KEY");
      return apiKey !== undefined && Boolean(env[apiKey])
        ? { id: "claude", name: "Claude", state: "attention", detail: `${detail}, not signed in; an API key is set` }
        : { id: "claude", name: "Claude", state: "attention", detail: `${detail}, not signed in: sign in with Claude Code first` };
    } catch { return { id: "claude", name: "Claude", state: "not_checked", detail: `${detail}, sign-in not checked` }; }
  };
  const codex = async (): Promise<MachineRow> => {
    const options = process.platform === "win32" ? { env, shell: true } : { env };
    const started = await safeRun("codex", ["--version"], options);
    if (started.status !== 0) return { id: "codex", name: "Codex", state: "missing", detail: "not found: deliveries need another provider" };
    const login = await safeRun("codex", ["login", "status"], options);
    const detail = version(started.stdout);
    if (login.status === 0) return { id: "codex", name: "Codex", state: "ready", detail: `${detail}, signed in` };
    if (login.status === null) return { id: "codex", name: "Codex", state: "not_checked", detail: `${detail}, sign-in not checked` };
    return { id: "codex", name: "Codex", state: "attention", detail: `${detail}, not signed in: run codex login` };
  };
  return Promise.all([git(), claude(), codex()]);
}
