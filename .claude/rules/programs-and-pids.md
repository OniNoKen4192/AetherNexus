---
paths:
  - "src/core/programs.ts"
  - "src/core/git.ts"
  - "src/server/hosting.ts"
  - "src/server/lock.ts"
  - "src/server/suite.ts"
  - "src/server/dispatch.ts"
  - "src/server/scheduler/**"
  - "src/providers/codex-exec/**"
  - "tests/core/programs.test.mjs"
  - "tests/http/pid-reuse.test.mjs"
---

# Gotchas: starting programs, stored pids

- Programs are started by full path (2026-12-10): on Windows a bare name is looked for in the child's working folder before PATH, and that folder is the repository, where landed work arrives. `program(name)` in `src/core/programs.ts` resolves `git`, `gh`, `taskkill` and `powershell` from PATH's absolute folders (`.exe` / `.com` only); a new fixed program must go through it. Not covered: `codex`, which is npm's `codex.cmd` and goes through a shell from the ship's worktree.
- A stored pid is not an identity (seen 2026-12-09: after a reboot the old server's pid belonged to the virus scanner, so `nexus serve` refused to start and a dead ship read as flying). `pidAlive(pid, since)` in `src/server/lock.ts` takes when the pid was recorded (the lock's `started`, the `voyage.launched` event's `ts`) and answers no when the machine booted after that or when the process holding the pid started after that (`processStartedAt`: `Get-Process` on Windows, `ps -o lstart=` elsewhere; an answer is kept while the pid lives; no answer falls back to "the pid exists", is kept for 60 s and then asked again, since 2026-12-11, when a first PowerShell start on a loaded CI runner outlasted the 10 s limit). Every caller that reads `owner_pid` must pass the launch event's `ts`. Tests: `tests/http/pid-reuse.test.mjs` uses a live child process as the stranger, and takes a new child when the system gives no answer for one.
