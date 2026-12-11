# TASK: suite-runner-fix1

## Meta
- **Task ID**: V1-LANDING.07-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.07 (its two files are in the worktree, committed as a wip commit; change them in place)
- **Estimated scope**: S
- **Model hint**: sol

## Objective
`runSuite` must always come back and free the galaxy's lock within a known time, even when something it cannot end still holds the command's output open; today it stays pending and every later suite is refused. A command that has exited is reported with its own exit code a few seconds later, whatever it left behind. The tests must prove criteria 6, 12 and 13 of the original spec, which they do not yet, and must end every process they start.

## Context
`src/server/suite.ts` runs a project's test suite as a child of a long-lived server. Observed by the reviewer: a suite command that exits but leaves a detached process holding its stdout/stderr keeps `runSuite` waiting for `close`; at the deadline the tree-ending finds no tree (the shell is gone), and the promise stays pending with the lock held for as long as that process lives. Everything else in the module passed review and must not change: the lock protocol, the worktree steps, the environment, the tail rules, the exported names and types. The rest of this task is small hardening in the same function and repairs to tests.

Decided by the planner: a command that exits by itself has given its result. The runner does not wait the whole timeout for a leftover process, and does not call that a timeout.

Words for anything a person reads: the server runs the suite; a suite passes, fails or times out; never review, inspect, audit, customs or clear.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/suite.test.mjs` | modify | add F1 and F2; repair the tests named under T1–T4; change no other test |
| `src/server/suite.ts` | modify | C1–C5 only |

### Do NOT touch
- Every other file. In particular `src/core/git.ts`, `src/server/lock.ts`, `src/server/dispatch.ts`, `src/validate/**`, `src/providers/**`, `src/db/migrations/**`, `src/server/http/auth.ts` (security-routed), `src/config/schema.ts`, `tests/helpers.mjs`, `tests/fixtures/**`, `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`, `package.json`, `package-lock.json`.
- In `src/server/suite.ts`: the exported signatures, `SuiteResult`, the Refusal messages, the lock file's content and path, the order of steps. If a fix seems to need any of these changed, STOP and report BLOCKED.

## Interfaces
Exports unchanged: `SuiteResult`, `suiteWorktree`, `suiteBusy`, `runSuite(g, { systemId, sha, signal?, timeoutMs? })`. No new export, no new input field, no new config key.

Behaviour to add in `src/server/suite.ts`:

- **C1, a command that exited has given its result.** A module constant `DRAIN_GRACE_MS = 3_000` (not exported). When the child emits `exit` by itself (not ended by the deadline or an abort) and `close` has not followed within `DRAIN_GRACE_MS`, `runSuite` stops waiting for the output: it destroys `child.stdout` and `child.stderr`, clears its timers and its abort listener, and resolves with the exit code the child gave (`passed` true only for 0, as always), `timedOut: false`, `aborted: false`, and the tail of what was read up to then (same tail rules). When `close` comes within the grace, nothing changes from today. This holds for the setup command too: a setup that exited 0 and left something behind is followed by the suite command.
- **C2, a bounded stop.** A module constant `STOP_GRACE_MS = 10_000` (not exported). Once the tree has been told to end (the deadline or an abort), the command has `STOP_GRACE_MS` to emit `close`. If it has not, `runSuite` stops waiting in the same way and resolves with `exitCode: null`, `passed: false`, `timedOut` / `aborted` as the reason that stopped it says, and the tail read up to then. A `close` or `exit` that arrives after the promise resolved changes nothing and must not throw.
- The lock is released on every one of these returns, as on every other.
- **C3.** `child.stdout` and `child.stderr` each get an `error` listener, so a read error on a pipe can never become an uncaught exception in the server.
- **C4, a bounded number of pieces.** The output buffer holds at most about 256 KB in at most a few hundred `Buffer` objects, however small the pieces arrive (for example: join the held pieces into one when their count passes a fixed bound). Adding a piece must not cost time that grows with the number of pieces held. The resulting tail is byte-for-byte what it is today.
- **C5.** Releasing the lock never throws: the removal is retried (`fs.rmSync`'s `maxRetries` / `retryDelay`) and a failure after that is swallowed, so a busy file cannot replace the suite's result with a file-system error.

## Constraints
- Node ≥ 22.13, TypeScript strict with `noUncheckedIndexedAccess`, ES modules with `.js` import suffixes. Tests are `node --test` `.mjs` files importing from `dist/`; `npm test` builds first.
- No new dependencies. No `spawnSync` / `execSync`. Git only through `g.git.worktreeAddDetached` and `g.git.resetWorktreeTo`.
- Test galaxies come from `makeGalaxy(patch)` in `tests/helpers.mjs`; keep `c.roles = { implement: ["fake"], review: ["fake"] }`. Suite commands are committed script files run as `node suite.mjs`.
- Every test ends what it starts in a `finally` block of the test body (not only in `t.after`, which runs after the galaxy's own cleanup), on a failing path too.
- Never run two `npm test` commands at the same time. Do not run the full suite.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/suite.test.mjs"
```
The first Touch entry adds F1 and F2, which fail against the code as it is (the reviewer's probe: `runSuite was still pending 20548 ms after the start`).

**Behavioral criteria** (each covered by a named test in `tests/server/suite.test.mjs`):
- **F1 (new test), a suite that exits and leaves a process holding its output.** The script is `import{spawn}from'node:child_process';import fs from'node:fs';const c=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'inherit',detached:true,windowsHide:true});fs.writeFileSync('child.pid',String(c.pid));c.unref();console.log('suite done');process.exit(0)`. With `timeoutMs: 60000`, `runSuite` resolves less than 20 seconds after it was called (race it against a 20 s timer and fail on the timer), with `exitCode: 0`, `passed: true`, `timedOut: false`, `aborted: false` and a tail that holds `suite done`; afterwards `suiteBusy(g)` is `null` and the lock file is gone. In `finally` the test ends the process whose pid is in `child.pid` and then waits for the `runSuite` promise to settle.
- **F2 (new test), the same with a failing exit.** The same script ending `process.exit(4)`: `exitCode: 4`, `passed: false`, `timedOut: false`, within the same 20 seconds; the same `finally`.
- **T1 (criterion 6).** The suite script of "a failing setup is returned and the suite does not start" writes its marker with `import fs from 'node:fs'` (today it calls `require` in an `.mjs` file, throws, and could never write it). The same suite script is used by "a passing setup is followed by the suite and its output is excluded", which also asserts that the marker file exists in the suite worktree after the run.
- **T2 (end what you start).** "a timed out suite ends its process tree and releases the lock": in `finally`, the process named in `child.pid` is ended if it still exists. "the galaxy lock reports the holder, refuses another suite, and is always released": in `finally`, the first run's signal is aborted and its promise awaited. "abort ends a running suite and a pre-aborted signal starts nothing": the run on the sleeping script also carries `timeoutMs: 15000`, so a broken abort fails in seconds and leaves nothing.
- **T3 (criterion 13).** In the lock test: a second `runSuite` for the same system rejects as well as one for another system; both rejections are `instanceof Refusal` (import `Refusal` from `dist/server/errors.js`) with the exact message; after the failing command `suiteBusy(g)` is `null` as well as the file being gone. In the timeout test: right after the timed-out result, `suiteBusy(g)` is `null` and the lock file is gone.
- **T4 (criterion 12).** The pre-aborted result also has `timedOut: false`, `passed: false`, `exitCode: null`; and a pre-aborted `runSuite` for a system that has never run leaves no directory at `suiteWorktree(g, <that system>)`.
- C2, C3, C4 and C5 have no test of their own (they cannot be forced from outside the module); the reviewer checks them by reading. All 14 existing tests keep passing.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Do not add a job object, a process scan or any other way of finding leftover processes.
- Do not make either grace configurable, and do not add an input field for it.
- Do not change the lock take-over, the Refusal messages or `suiteBusy`.
- Do not append events, call `runSuite` from anywhere, or update documentation.
- Do not fix unrelated failing tests or lint warnings — report them instead.

## Report Format
Return exactly this structure:

```
STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
```
