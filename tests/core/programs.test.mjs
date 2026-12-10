// A fixed program is started by its full path: on Windows a bare name is looked for in the working folder first.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { execFileSync } from "node:child_process";
import { program } from "../../dist/core/programs.js";

test("elsewhere than Windows the name is left to PATH", () => {
  assert.equal(program("git", { PATH: "/usr/bin" }, "linux"), "git");
});

test("on Windows: PATH's absolute folders only, .exe or .com, and a missing program gets a path that does not exist", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-programs-"));
  try {
    const bin = path.join(dir, "bin"); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "tool.exe"), ""); fs.writeFileSync(path.join(bin, "script.cmd"), ""); fs.mkdirSync(path.join(bin, "folder.exe"));
    const env = { PATH: ["", ".", "relative\\bin", bin].join(";") };
    if (process.platform === "win32") assert.equal(program("tool", env, "win32"), path.win32.join(bin, "tool.exe"));
    for (const name of ["script", "folder", "absent"]) {
      const got = program(name, env, "win32");
      assert.ok(path.win32.isAbsolute(got), got); assert.equal(fs.existsSync(got), false, `${name}: ${got}`);
    }
    assert.ok(path.win32.isAbsolute(program("tool", { PATH: ".;relative" }, "win32")), "never a bare name");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("git is found and runs, whatever the working folder holds", { skip: process.platform !== "win32" }, () => {
  const git = program("git");
  assert.ok(path.isAbsolute(git) && fs.existsSync(git), git);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-programs-"));
  try {
    fs.writeFileSync(path.join(dir, "git.exe"), "not a program");   // a planted file: a bare name would start this and fail
    assert.match(execFileSync(git, ["--version"], { cwd: dir, encoding: "utf8" }), /^git version /);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
