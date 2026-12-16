import { repoRoot } from "../helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { shortcutScript, createShortcut } from "../../dist/home/shortcut.js";
import { Refusal } from "../../dist/server/errors.js";
import { program } from "../../dist/core/programs.js";

const powershell = (script, options = {}) => spawnSync(program("powershell"), ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { encoding: "utf8", ...options });

test("shortcut script quotes its values and asks Windows for the desktop", () => {
  const script = shortcutScript({ desktop: null, node: "C:\\Program Files\\nodejs\\node.exe", main: "C:\\it's here\\dist\\cli\\main.js" });
  assert.match(script, /'C:\\Program Files\\nodejs\\node\.exe'/);
  assert.match(script, /'"C:\\it''s here\\dist\\cli\\main\.js" home'/);
  assert.match(script, /GetFolderPath\('Desktop'\)/);
  assert.doesNotMatch(shortcutScript({ desktop: "C:\\a desktop", node: "node", main: "main.js" }), /GetFolderPath\('Desktop'\)/);
});

test("a shortcut is Windows-only", () => {
  let ran = false;
  assert.throws(() => createShortcut({ platform: "linux", run: () => { ran = true; return { status: 0, stdout: "", stderr: "" }; } }),
    (error) => error instanceof Refusal && error.message === "the desktop icon is for Windows only so far: run nexus home");
  assert.equal(ran, false);
});

test("shortcut creation returns PowerShell output and reports failures", () => {
  let script = "";
  assert.deepEqual(createShortcut({ platform: "win32", run: (text) => { script = text; return { status: 0, stdout: "C:\\Users\\me\\Desktop\\Aether Nexus.lnk\r\n", stderr: "" }; } }),
    { path: "C:\\Users\\me\\Desktop\\Aether Nexus.lnk" });
  assert.match(script, new RegExp(process.execPath.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")));
  assert.match(script, /main\.js/);
  assert.ok(fs.existsSync(script.match(/\$shortcut\.Arguments = '"([^"]+)" home'/)?.[1] ?? ""));
  assert.throws(() => createShortcut({ platform: "win32", run: () => ({ status: 1, stdout: "", stderr: "no access" }) }), /the icon could not be made: no access/);
  assert.throws(() => createShortcut({ platform: "win32", run: () => ({ status: 0, stdout: "", stderr: "" }) }), /the icon could not be made: PowerShell did not answer/);
});

test("the real PowerShell creates and replaces a shortcut", { skip: process.platform !== "win32" }, () => {
  const desktop = fs.mkdtempSync(path.join(os.tmpdir(), "Aether Nexus it's [1] é "));
  try {
    const run = (script) => powershell(script);
    const first = shortcutScript({ desktop, node: process.execPath, main: "C:\\first main.js" });
    const made = run(first);
    assert.equal(made.status, 0, made.stderr);
    const shortcut = made.stdout.trim();
    assert.equal(shortcut, path.join(desktop, "Aether Nexus.lnk"));
    assert.ok(fs.existsSync(shortcut));
    const read = powershell("[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); $s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:NEXUS_SHORTCUT); [Console]::Out.WriteLine($s.TargetPath); [Console]::Out.WriteLine($s.Arguments); [Console]::Out.WriteLine($s.WindowStyle)", { env: { ...process.env, NEXUS_SHORTCUT: shortcut } });
    assert.equal(read.status, 0, read.stderr);
    assert.deepEqual(read.stdout.trim().split(/\r?\n/), [process.execPath, '"C:\\first main.js" home', "7"]);
    const second = run(shortcutScript({ desktop, node: process.execPath, main: "C:\\second main.js" }));
    assert.equal(second.status, 0, second.stderr);
    const replaced = powershell("$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:NEXUS_SHORTCUT); [Console]::Out.WriteLine($s.Arguments)", { env: { ...process.env, NEXUS_SHORTCUT: shortcut } });
    assert.equal(replaced.stdout.trim(), '"C:\\second main.js" home');
    assert.deepEqual(fs.readdirSync(desktop), ["Aether Nexus.lnk"]);
  } finally { fs.rmSync(desktop, { recursive: true, force: true }); }
});

test("the real PowerShell reports plain errors without making an icon", { skip: process.platform !== "win32" }, () => {
  const desktop = path.join(os.tmpdir(), `Aether Nexus missing ${process.pid}`);
  const made = powershell(shortcutScript({ desktop, node: process.execPath, main: "C:\\main.js" }));
  assert.equal(made.status, 1);
  assert.equal(made.stdout, "");
  assert.notEqual(made.stderr.trim(), "");
  assert.doesNotMatch(made.stderr, /CLIXML|<Objs/);
});

test("the real PowerShell preserves an earlier icon when Windows loses Unicode", { skip: process.platform !== "win32" }, () => {
  const desktop = fs.mkdtempSync(path.join(os.tmpdir(), "Aether Nexus unicode "));
  try {
    const first = powershell(shortcutScript({ desktop, node: process.execPath, main: "C:\\first main.js" }));
    assert.equal(first.status, 0, first.stderr);
    const shortcut = first.stdout.trim();
    const before = fs.readFileSync(shortcut);
    const main = "C:\\日本\\Жук\\main.js";
    const failed = powershell(shortcutScript({ desktop, node: process.execPath, main }));
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, "");
    assert.equal(failed.stderr.trim(), `Windows cannot keep this path in an icon: ${main}`);
    assert.deepEqual(fs.readFileSync(shortcut), before);
    assert.deepEqual(fs.readdirSync(desktop), ["Aether Nexus.lnk"]);
  } finally { fs.rmSync(desktop, { recursive: true, force: true }); }
});

test("help describes the desktop shortcut", () => {
  const help = spawnSync(process.execPath, [path.join(repoRoot, "dist", "cli", "main.js"), "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /^  home --shortcut                          put an icon for it on the desktop \(Windows\)$/m);
});
