import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// No test flies a real adapter: the default config names codex and claude ahead of fake, and a config patch that forgets
// to pin c.roles would otherwise spend the owner's pools. The switch is read where adapters are built
// (src/providers/index.ts), so it covers every galaxy handle in this process and every child process that inherits the
// environment. `npm test` preloads this file; tests/helpers.mjs imports it for a bare `node --test <file>`.
// NEXUS_LIVE is the owner's explicit go for real calls (tests/live).
if (!process.env.NEXUS_LIVE) process.env.NEXUS_NO_REAL_ADAPTERS = "1";

// No test reads or writes the owner's own folder (the list of galaxies, the running servers' tokens), and none opens a
// browser. The process that sets the folder removes it; the child processes inherit it.
process.env.NEXUS_NO_BROWSER = "1";
if (!process.env.NEXUS_USER_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-user-"));
  process.env.NEXUS_USER_DIR = dir;
  process.on("exit", () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a child still holds its log */ } });
}
