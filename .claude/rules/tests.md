---
paths:
  - "tests/**"
---

# Gotchas: tests, every area

- Tests: `tests/guard.mjs` sets `NEXUS_NO_REAL_ADAPTERS` (preloaded by `npm test`, imported by `tests/helpers.mjs`), and `buildAdapters` then makes every non-fake adapter throw, so a test cannot spend a real pool: this covers every galaxy handle and every child process that inherits the environment. A config patch must still pin `c.roles` to fake providers, or its voyages park `backend_failure` with that guard's message. Not covered: a child started with an environment that drops the variable, and a bare `node --test <file>` on a test that does not import the helpers. `NEXUS_LIVE` turns the guard off.
- Tests: for more than one planet use `worldWithStreams` / `startStreams` / `landMoon` / `addMoon` from `tests/fixtures/waterfall.mjs`: every moon gets its own fake script writing its own file (the shared scripts all write `src/lib/thing.js`, so two planets using them collide at Fleet HQ). `addMoon` commits a spec to the fixture's main tree: do not call it while a delivery is in flight (commit first, `assignMoon` later). Only `adapters.fake` reads that scripts directory; a child `nexus` process needs `NEXUS_FAKE_SCRIPTS`.
- Tests: a new galaxy has no ships. To get an idle ship without a launch use `idleShip(db, fleet, job, weight)` from `tests/fixtures/world.mjs`; `seedFleet` registers ships the old way (legacy rows).
