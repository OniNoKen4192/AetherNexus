import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { program } from "../core/programs.js";
import { Refusal } from "../server/errors.js";
import { literal } from "./background.js";

export type ScriptRan = { status: number | null; stdout: string; stderr: string };

/**
 * PowerShell that makes the icon. WScript.Shell turns letters outside the Windows code page into question marks without an
 * error, so the saved icon is read back, and it takes the place of an earlier one only when it is right.
 */
export function shortcutScript(i: { desktop: string | null; node: string; main: string }): string {
  const desktop = i.desktop === null ? "$desktop = [Environment]::GetFolderPath('Desktop'); " : `$desktop = ${literal(i.desktop)}; `;
  const arguments_ = `"${i.main}" home`;
  return "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); $OutputEncoding = [Console]::OutputEncoding; $temporary = $null; try { "
    + desktop
    + `$path = Join-Path -Path $desktop -ChildPath ${literal("Aether Nexus.lnk")}; $temporary = Join-Path -Path $desktop -ChildPath (${literal("Aether Nexus.")} + [Guid]::NewGuid().ToString() + ${literal(".lnk")}); `
    + `$shell = New-Object -ComObject WScript.Shell; $shortcut = $shell.CreateShortcut($temporary); $shortcut.TargetPath = ${literal(i.node)}; $shortcut.Arguments = ${literal(arguments_)}; $shortcut.WindowStyle = 7; $shortcut.Save(); `
    + `$saved = $shell.CreateShortcut($temporary); if (-not [IO.File]::Exists($saved.TargetPath) -or -not [string]::Equals($saved.Arguments, ${literal(arguments_)}, [System.StringComparison]::Ordinal)) { throw ${literal(`Windows cannot keep this path in an icon: ${i.main}`)} }; `
    + "Move-Item -LiteralPath $temporary -Destination $path -Force; $temporary = $null; [Console]::Out.WriteLine($path) } catch { if ($null -ne $temporary) { Remove-Item -LiteralPath $temporary -Force -ErrorAction SilentlyContinue }; $problem = $_.Exception; while ($null -ne $problem.InnerException) { $problem = $problem.InnerException }; [Console]::Error.WriteLine($problem.Message); exit 1 }";
}

const defaultRun = (script: string): ScriptRan => {
  const result = spawnSync(program("powershell"), ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
    { encoding: "utf8", windowsHide: true, timeout: 30_000 });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

export function createShortcut(deps: { platform?: string; run?: (script: string) => ScriptRan } = {}): { path: string } {
  if ((deps.platform ?? process.platform) !== "win32") throw new Refusal("the desktop icon is for Windows only so far: run nexus home");
  const main = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "cli", "main.js");
  const result = (deps.run ?? defaultRun)(shortcutScript({ desktop: null, node: process.execPath, main }));
  const made = result.stdout.trim();
  if (result.status !== 0 || made === "") throw new Refusal(`the icon could not be made: ${result.stderr.trim() || "PowerShell did not answer"}`);
  return { path: made };
}
