---
paths:
  - "src/server/commands/shakedown*.ts"
  - "src/server/commands/landing.ts"
  - "src/server/commands/landed.ts"
  - "src/server/suite.ts"
  - "src/server/hosting.ts"
  - "src/core/git.ts"
  - "src/validate/shakedown-check.ts"
  - "prompts/shakedown.md"
  - "web/src/shakedown.ts"
  - "web/src/components/Shakedown.tsx"
  - "tests/**/*shakedown*"
  - "tests/**/*landing*"
  - "tests/**/*land-request*"
  - "tests/server/suite.test.mjs"
---

# Gotchas: shakedown and landing

- Shakedown: the default `roles.shakedown` is the review order (`["claude", "fake"]`), so a shakedown waiting for fuel on a config that keeps `fake` in that list (the built-in default, `nexus init --with-fake`, a galaxy made before 2026-12-14) is rerouted to the `fake` provider and "passes" on the fake script's reply: set `roles.shakedown` before running unattended. The suite runs in `.nexus/worktrees/<system-id>/shakedown` (reset to the commit before each run and before the reading), under the galaxy's own lock `.nexus/state/suite.json` (one suite at a time per galaxy; two galaxies on one machine can overlap) (`suiteBusy`; a dead holder is ignored by pid and start time); `NEXUS_NO_REAL_ADAPTERS` is removed from the suite's environment so a project's own suite runs as it would by hand. `src/core/git.ts` has two commands it otherwise never runs, each allowed for one exact shape: the fast-forward of a landing in the main tree and the push of one branch. `shakedown-state.ts` (the read model) imports none of `shakedown.ts`, `landing.ts`, `system.ts` or `dispatch.ts`; `landed.ts` imports no command file. A round belongs to the process in `shakedown.started.owner_pid`: pass the event's `ts` to `pidAlive`. Landing by pull request needs `gh` logged in and a remote; under the tests' guard `g.hosting` refuses, so a test sets its own stand-in. The live shakedown check (`tests/live/shakedown.live.test.mjs`) was run once on 2026-12-10 on the Claude SDK provider: one reading of a delivered two-stream system, the whole test 30 s (one sample; Codex has not read a system).
