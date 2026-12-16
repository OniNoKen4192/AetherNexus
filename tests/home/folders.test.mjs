import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "../helpers.mjs";
import { drives, listFolders } from "../../dist/home/folders.js";

test("folder views contain visible folders in name order and identify galaxies", () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nexus-folders-")));
  try {
    for (const name of ["b", "A", ".hidden", "g"]) fs.mkdirSync(path.join(root, name));
    fs.mkdirSync(path.join(root, "g", ".nexus")); fs.writeFileSync(path.join(root, "g", ".nexus", "config.json"), "{}\n");
    fs.writeFileSync(path.join(root, "f.txt"), "x");
    const view = listFolders(root);
    assert.equal(view.path, root); assert.equal(view.parent, path.dirname(root));
    assert.deepEqual(view.folders.map((x) => x.name), ["A", "b", "g"]);
    assert.deepEqual(view.folders.map((x) => x.galaxy), [false, false, true]);
    assert.ok(view.folders.every((x) => path.isAbsolute(x.path)));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("roots have no parent and the default folder is home", () => {
  const root = path.parse(fs.realpathSync.native(os.tmpdir())).root;
  assert.equal(listFolders(root).parent, null);
  assert.equal(listFolders().path, path.resolve(os.homedir()));
});

test("relative, missing, and file paths are not folders", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-not-folders-"));
  try {
    const missing = path.join(root, "missing"); const file = path.join(root, "file"); fs.writeFileSync(file, "x");
    for (const value of ["relative", missing, file]) assert.throws(() => listFolders(value), { message: `there is no folder ${value}` });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("drives include the current root", () => {
  if (process.platform === "win32") assert.ok(drives().includes(path.parse(process.cwd()).root));
  else assert.deepEqual(drives(), ["/"]);
});
