// No test flies a real adapter: the default config names codex and claude ahead of fake, and a config patch that forgets
// to pin c.roles would otherwise spend the owner's pools. The switch is read where adapters are built
// (src/providers/index.ts), so it covers every galaxy handle in this process and every child process that inherits the
// environment. `npm test` preloads this file; tests/helpers.mjs imports it for a bare `node --test <file>`.
// NEXUS_LIVE is the owner's explicit go for real calls (tests/live).
if (!process.env.NEXUS_LIVE) process.env.NEXUS_NO_REAL_ADAPTERS = "1";
