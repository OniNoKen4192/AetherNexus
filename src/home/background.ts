import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { program } from "../core/programs.js";
import { privatePath } from "./user-dir.js";

/** From now on what this process prints goes to logs/<name>.log in the user's folder, started afresh: nobody sees the output of a process without a window. */
export function logToFile(name: string): void {
  const fd = fs.openSync(privatePath(`logs/${name}.log`), "w", 0o600);
  const write = (chunk: string | Uint8Array, encoding?: unknown, done?: unknown): boolean => {
    try { fs.writeSync(fd, typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")); } catch { /* a full disk must not end a flight */ }
    const callback = typeof encoding === "function" ? encoding : done;
    if (typeof callback === "function") callback();
    return true;
  };
  process.stdout.write = write as typeof process.stdout.write;
  process.stderr.write = write as typeof process.stderr.write;
  write(`pid ${process.pid}\n`);   // whoever started this process learns from it whether it is still there
  // What Node itself prints about a crash does not go through the two above.
  process.on("uncaughtExceptionMonitor", (error) => { write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`); });
}

const HAND_OVER_MS = 10_000;

/** A PowerShell string that is only its text. PowerShell also takes the typographic quotes for a quote. */
export const literal = (text: string): string => `'${text.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&")}'`;

/**
 * Start `nexus <args>` in `cwd` as a process of its own: no window, and it stays when this process ends.
 * On Windows this goes through PowerShell, which can start a program with a hidden window. Node's `detached` would leave the process without a console,
 * and then every program it starts that is not told to hide (git, an agent's own tools) opens a terminal window.
 */
export function startHidden(args: string[], cwd: string): Promise<void> {
  const main = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "cli", "main.js");
  const { NODE_TEST_CONTEXT: _testRun, ...env } = process.env;
  return new Promise((resolve, reject) => {
    if (process.platform !== "win32") {
      const child = spawn(process.execPath, [main, ...args], { cwd, env, detached: true, stdio: "ignore" });
      child.once("error", reject);
      child.once("spawn", () => { child.unref(); resolve(); });
      return;
    }
    // Not Start-Process itself: it reads brackets in the folder's name as a pattern and fails. This is the call underneath,
    // which takes the folder as it is. The folder comes in the environment, because a path may hold anything.
    const script = "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; $i = New-Object System.Diagnostics.ProcessStartInfo; "
      + `$i.FileName = ${literal(process.execPath)}; $i.Arguments = ${literal([main, ...args].map((arg) => `"${arg}"`).join(" "))}; `
      + "$i.WorkingDirectory = $env:NEXUS_START_IN; $env:NEXUS_START_IN = $null; $i.UseShellExecute = $true; $i.WindowStyle = 'Hidden'; [void][System.Diagnostics.Process]::Start($i)";
    const child = spawn(program("powershell"), ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
      { env: { ...env, NEXUS_START_IN: cwd }, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let problem = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (text: string) => { problem += text; });
    child.once("error", reject);
    child.once("exit", (code) => { if (code === 0) resolve(); else reject(new Error(`the process could not be started: ${problem.trim() || `exit ${code}`}`)); });
  });
}

/**
 * Start a program that passes something on and ends, as the ones that open a browser do. On Windows Node takes its children
 * along when it ends, so there the caller waits until it is done; `nexus home` ended first and no browser opened (seen 2026-12-16).
 */
export async function handOver(file: string, args: string[]): Promise<void> {
  const child = spawn(file, args, { stdio: "ignore", windowsHide: true });
  child.unref();
  await new Promise<void>((resolve) => {
    child.once("error", () => resolve());   // no browser to open: the URL is printed in the terminal
    if (process.platform !== "win32") { child.once("spawn", () => resolve()); return; }
    const limit = setTimeout(resolve, HAND_OVER_MS);
    child.once("exit", () => { clearTimeout(limit); resolve(); });
  });
}

/** Open the owner's browser. The URL signs it in, so it is never printed to a log. */
export async function openBrowser(url: string): Promise<void> {
  if (process.env["NEXUS_NO_BROWSER"]) return;
  const [file, args]: [string, string[]] = process.platform === "win32" ? [program("rundll32"), ["url.dll,FileProtocolHandler", url]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  await handOver(file, args);
}
