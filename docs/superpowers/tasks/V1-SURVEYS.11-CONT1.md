# TASK: survey-http-cli-snapshot-continued

## Meta
- **Task ID**: V1-SURVEYS.11-CONT1
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
One test of `tests/cli/survey.test.mjs` depends on timing and fails on a loaded machine: "decision answer --mine on a planet's question prints resolved and the charted line" (`0 !== 2` at the exit-code assertion: the survey exited 0 because no main-tree question arose). After this task that test is deterministic and the acceptance command below exits 0.

## Context
This continues V1-SURVEYS.11, whose first dispatch was cut off by a client timeout just as its last test was being written; that work is committed in this worktree (`wip(V1-SURVEYS.11): round 0`). The controller ran the parent task's acceptance command on it: 125 tests, 124 pass, this one fails. Everything else stays as it is: change no source and no other test.

Why it fails: the test starts `nexus survey send` as a child process, sleeps one second, then writes `stray.txt` into the main tree, counting on the write to land while the survey ship is in flight (the fake survey script waits 2000 ms). The server compares the main tree before launch and after the flight. When the machine is busy the child takes longer than a second to reach its launch, so the stray file is already there in the "before" picture, nothing has changed by the end, no question is asked and the command exits 0.

The fix is to wait for the launch instead of for a second: after starting the child, poll until the galaxy's log holds a `voyage.launched` event whose `payload.role` is `"plan"` (the test file already reads the log with `nexus events --json` in another test; poll that with a deadline of 60 s and a short pause between tries), only then write `stray.txt`; and make the scripted flight long enough that the write still lands inside it on a slow machine (the script's `delay_ms` becomes 10000). "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/cli/survey.test.mjs` | modify | the one test named above (and a small helper for the poll, if wanted); nothing else |

### Do NOT touch
- Everything under `src/` — round 0's implementation is not to be changed in this round
- `tests/http/survey-commands.test.mjs`, `tests/http/reads.test.mjs` and every other test file
- The seven other tests of `tests/cli/survey.test.mjs`: do not edit, rename, weaken or remove them
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
No interface changes. Existing in the test file, to be reused: `nexus(w, ...args)` (runs the CLI synchronously, returns `{ code, out, err }`), `writeSurvey(w, reply, { steps })`, `setup()`, `charted`, `CLI`.

The test keeps its title and every assertion it has today (exit code 2 from `survey send`; a decision id read from its output; `decision answer <id> --mine` exits 0 and prints a line matching `/^resolved; charted 2 tasks for .+: a\.01, a\.02 — overview /`).

## Constraints
- No fixed sleep decides the outcome: the stray file is written only after the launch is seen in the log.
- The poll has a deadline (60 s) and fails the test with a clear message if the launch never appears; the child process is not left running when the test fails (kill it in a `finally`).
- Node `node --test`, `.mjs`; no new dependencies; no real provider is called.
- If the test still fails after this change for a reason other than timing (for example the command prints something else), STOP and report BLOCKED with what it printed; do not change `src/`.

## Acceptance

**Test commands (run both, in this order; both must exit 0):**
```bash
npm test -- "tests/cli/survey.test.mjs"
```
```bash
npm test -- "tests/http/survey-commands.test.mjs" "tests/cli/survey.test.mjs" "tests/http/reads*.test.mjs" "tests/http/commands*.test.mjs" "tests/http/transfer-commands.test.mjs" "tests/http/traffic-commands.test.mjs" "tests/cli/*.test.mjs" "tests/server/query-fuel.test.mjs" "tests/server/config-*.test.mjs"
```
The second is the parent task's acceptance command; it is red now (1 failure, the test named above).

**Behavioral criteria**:
1. "decision answer --mine on a planet's question prints resolved and the charted line" passes in both commands, and writes `stray.txt` only after a `voyage.launched` of role `plan` is in the log.
2. The other seven tests of the file are unchanged and pass; the file has 8 tests.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- Any change to `src/`, or to a test file other than the one under Touch.
- Refactoring or reformatting the other tests.
- Documentation.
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
