# TASK: suite-runner

## Meta
- **Task ID**: V1-LANDING.07
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.03, V1-LANDING.05
- **Estimated scope**: M
- **Model hint**: sol

## Objective
One module, `src/server/suite.ts`, that runs a project's full test suite once for a system: in a worktree of its own at an exact commit, as a child process through the shell, one at a time per galaxy, with a timeout that ends the whole process tree, and a small result (exit code, duration, the last lines of the output). It writes no event and launches no voyage.

## Context
Nexus is gaining the shakedown (design: `docs/superpowers/specs/2026-12-10-v1-landing-design.md` §5.2): once every stream of a system has delivered, the server itself runs the project's suite on Fleet HQ's head, so the result is the server's own measurement and not a model's claim. A later task (09) calls `runSuite` and records the result; this task only builds the runner.

Decisions already made, which the code cannot tell you:
- The suite runs in `.nexus/worktrees/<system-id>/shakedown`, never in Fleet HQ's own worktree (`…/<system-id>/hq`), so a test run can never dirty it.
- The worktree is brought back to exactly the commit before every run: tracked files as the commit has them, untracked files removed, ignored files (an installed `node_modules`) kept. `Git.resetWorktreeTo` does all of that; do not reimplement any of it and do not call git any other way.
- One suite at a time per galaxy, whichever process asks: the lock is a file, so a CLI process and the server see each other.
- The lock file lives in `g.paths.stateDir` (`.nexus/state/`, which `.nexus/.gitignore` already ignores), named `suite.json`. Nothing may be written anywhere else in the main tree.
- A stored pid is not an identity: ask `pidAlive(pid, started)` with the time the lock was written (see the doc comment in `src/server/lock.ts`).

Vocabulary for anything a person reads (messages, test names, comments): the server **runs** the suite; a suite **passes**, **fails** or **times out**. Never say review, inspect, audit, customs or clear here. The words `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs` enforces it for `src/`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/suite.test.mjs` | create | criteria 1–14 |
| `src/server/suite.ts` | create | the runner |

### Do NOT touch
- `src/core/git.ts`, `src/server/lock.ts`, `src/server/dispatch.ts` — security-routed; consume them as they are
- `src/config/schema.ts` — landed with V1-LANDING.03
- `src/providers/**` — V1-LANDING.02 (in review); the process-tree ending in `src/providers/codex-exec/index.ts:121` is a model to read, not a file to change or import from
- `src/server/commands/**`, `src/server/scheduler/**`, `src/server/http/**`, `src/cli/**`, `web/**`, `prompts/**` — owned by later tasks
- Existing tests and fixtures. They must keep passing unchanged.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing (current code), consumed as it is:

```ts
// src/server/galaxy.ts
export type Galaxy = {
  repoRoot: string; config: NexusConfig; db: NexusDb; git: Git; adapters: Record<string, ProviderAdapter>;
  catalogue: Catalogue; now: () => number;
  paths: { nexusDir: string; dbFile: string; stateDir: string; worktrees: string; specs: string; plans: string };
  close(): void;
};
// g.paths.worktrees is <repo>/.nexus/worktrees; g.paths.stateDir is <repo>/.nexus/state (may not exist yet)

// src/config/schema.ts
export function shakedownSettings(config: NexusConfig): { suiteCommand: string; setupCommand: string | null; timeoutMs: number; tailLines: number };
//   suiteCommand: shakedown.suite_command, else commands.test; timeoutMs: suite_timeout_minutes (default 30) * 60_000; tailLines default 200
//   The config stores whole minutes. Tests that need a short timeout pass `timeoutMs` to runSuite (below).

// src/core/git.ts (class Git, reached as g.git)
/** A worktree at `sha` with no branch, under .nexus/worktrees. Already there: left as it is. */
worktreeAddDetached(dir: string, sha: string): void;
/** Bring a nexus worktree to exactly `sha`, on no branch: tracked files as the commit has them, everything untracked
 *  removed, what the commit ignores kept. Only inside a registered worktree under .nexus/worktrees. */
resetWorktreeTo(cwd: string, sha: string): void;

// src/server/lock.ts
/** With `since` (when the pid was recorded): false if the machine booted after that, or the process holding the pid started after that. */
export function pidAlive(pid: number, since?: string | number | null): boolean;

// src/server/errors.ts
export class Refusal extends Error { constructor(message: string, details?: Record<string, unknown>); }
```

Produced, in `src/server/suite.ts`:

```ts
export type SuiteResult = {
  command: string;            // the command whose result this is: the suite's, or the setup's when the setup failed
  exitCode: number | null;    // null when the process was ended (timeout, abort) or could not be started
  durationMs: number;         // wall time of everything that ran (setup and suite together), by Date.now()
  timedOut: boolean;
  passed: boolean;            // exitCode === 0 of the suite command, and neither timedOut nor aborted
  tail: string;               // the last lines of stdout and stderr together
  aborted: boolean;
};
/** `<g.paths.worktrees>/<systemId>/shakedown`. Only the path: runSuite creates the worktree on first use. */
export function suiteWorktree(g: Galaxy, systemId: string): string;
/** The system whose suite holds this galaxy's lock, if the process that wrote it is alive; else null. Reads only. */
export function suiteBusy(g: Galaxy): { systemId: string } | null;
export function runSuite(g: Galaxy, input: { systemId: string; sha: string; signal?: AbortSignal; timeoutMs?: number }): Promise<SuiteResult>;
```

Behaviour of `runSuite`, in order:
1. **Lock.** The lock is `<g.paths.stateDir>/suite.json` holding `{ "pid": <process.pid>, "system_id": <systemId>, "started": <ISO time> }`, created atomically (`flag: "wx"`, as `acquireServerLock` in `src/server/lock.ts` does). If it exists and `pidAlive(pid, started)` is true, throw `new Refusal("the suite of system <id> is running; one suite runs at a time")`, where `<id>` is the holder's `system_id`; this is also the answer when the holder is this same process. If the holder is dead, or the file does not parse, replace it. Everything after this step happens inside `try … finally` that removes the lock if it is still this call's own.
2. **Worktree.** `g.git.worktreeAddDetached(suiteWorktree(g, systemId), sha)`, then `g.git.resetWorktreeTo(<that path>, sha)`. A failure here rejects the promise with git's error (the lock is released).
3. **Setup**, when `shakedownSettings(g.config).setupCommand` is not null: run it as in step 4. If it does not exit 0 (or times out, or is aborted, or cannot be started), that is the result: `command` is the setup command, `passed` false, and the suite command is never started.
4. **The suite command**: started through the shell (`spawn(command, { shell: true, cwd: <the suite worktree>, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })`, plus `detached: true` on platforms other than Windows so the child leads its own process group). `env` is `process.env` without `NODE_TEST_CONTEXT` and without `NEXUS_NO_REAL_ADAPTERS`. The call never blocks the event loop (no `spawnSync`, no `execSync`).
5. **Output.** stdout and stderr are read as they arrive into one bounded buffer: at no time is more than about 256 KB of output held in memory, whatever the command prints. The tail is decoded as UTF-8 leniently (invalid bytes become U+FFFD; never a throw), split into lines on `\n` (a trailing `\r` dropped), and is the last `tailLines` lines joined with `\n`; if that is longer than 60,000 characters only its last 60,000 characters are kept. When the setup ran and passed, its output is not in the tail: the tail is the suite command's alone.
6. **Timeout and abort.** One deadline covers setup and suite together: `input.timeoutMs` when given, else `shakedownSettings(g.config).timeoutMs`. At the deadline, or when `input.signal` aborts (also when it is already aborted on entry: then nothing is started), the whole process tree is ended: on Windows `taskkill /pid <pid> /T /F`; elsewhere `process.kill(-pid, "SIGKILL")`. The promise resolves only after the child has closed, with `exitCode: null`, `passed: false`, and `timedOut: true` or `aborted: true`. If both happen, the first one wins.
7. **A command that cannot be started** (spawn emits `error`) resolves with `exitCode: null`, `passed: false`, `timedOut: false`, `aborted: false`, and the error's message as the tail. (Through a shell an unknown program is usually an ordinary non-zero exit with the shell's message; both are fine.)
8. `runSuite` appends no event, writes nothing to the database and nothing outside the suite worktree and the lock file.

## Constraints
- Node ≥ 22.13, TypeScript (strict, `noUncheckedIndexedAccess`), ES modules with `.js` import suffixes; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first.
- No new dependencies. Git is reached only through `g.git`'s two methods named above: no `child_process` call to `git` in `src/server/suite.ts`.
- Test galaxies come from `makeGalaxy(patch)` in `tests/helpers.mjs` (returns `{ g, dir, git, write, cleanup }`; `patch` receives the config before it is written, so a test sets `c.shakedown = { suite_command: … }` there and must keep `c.roles = { implement: ["fake"], review: ["fake"] }`). The commit to run on is `g.git.headSha()`.
- Suite commands in tests are small `node` programs: commit a script file to the test repository before taking the sha (for example `suite.mjs`) and set the command to `node suite.mjs`; do not rely on quoting long `node -e` strings through two shells.
- Tests must end what they start: no test may leave a child process running, on a failure path either.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/suite.test.mjs"
```
The first Touch entry creates the test file.

**Behavioral criteria** (each covered by a named test in `tests/server/suite.test.mjs`):
1. A command that exits 0 gives `passed: true`, `exitCode: 0`, `timedOut: false`, `aborted: false`, `command` equal to the configured suite command, and a `durationMs` that is a non-negative number.
2. A command that exits 3 gives `passed: false`, `exitCode: 3`.
3. The tail holds stdout and stderr together and is the last `suite_tail_lines` lines: with `suite_tail_lines: 5` and a command printing 20 numbered lines to stdout and then one line to stderr, the tail has exactly 5 lines and its last line is the stderr line.
4. A command that prints 5 MB gives a tail of at most `suite_tail_lines` lines and under 64 KB, and does not throw.
5. A command that writes bytes that are not valid UTF-8 (for example `0xff 0xfe 0xfd` and then a newline and `done`) does not throw and the tail ends with `done`.
6. With `setup_command` exiting 2: the result's `command` is the setup command, `exitCode` is 2, `passed` is false, and the suite command never ran (it would have written a marker file; the file does not exist).
7. With a `setup_command` that passes, the suite command runs after it, and the tail is the suite command's output without the setup's.
8. The command runs in the suite's worktree at exactly `sha`: a script printing `git rev-parse HEAD`'s result and the content of a committed file shows the sha and that content; `suiteWorktree(g, id)` is `<repo>/.nexus/worktrees/<id>/shakedown`; Fleet HQ's own worktree path is not created by `runSuite`.
9. Between two runs: a file the first run left untracked is gone when the second run starts; a file the first run changed is back as committed; an ignored file the first run wrote (the repository's `.gitignore` lists it) is still there.
10. The child's environment has neither `NODE_TEST_CONTEXT` nor `NEXUS_NO_REAL_ADAPTERS` (the test sets both in `process.env` before the run and restores them after), and it does have another variable the test set.
11. **A suite that starts children and hangs:** a command that starts a grandchild process (which writes its pid to a file and sleeps for a minute) and then sleeps itself is ended by `timeoutMs: 1000` with `timedOut: true`, `passed: false`, `exitCode: null`; within 5 seconds of the result the grandchild's pid no longer exists; and a second `runSuite` on the same system starts at once and passes.
12. An abort signal fired while the command sleeps ends it with `aborted: true`, `timedOut: false`, `passed: false`; a signal already aborted on entry starts nothing.
13. While one `runSuite` is running, `suiteBusy(g)` is `{ systemId: <that system> }` and a second `runSuite` (for the same or another system) rejects with a `Refusal` whose message is exactly `the suite of system <id> is running; one suite runs at a time`; after the first ends, `suiteBusy(g)` is `null` and the lock file is gone (also after a failing command, after a timeout and after an abort).
14. A lock file left by a dead process (a pid that does not exist, `started` an hour ago) and a lock file that is not JSON are both taken over: `suiteBusy(g)` is `null` and `runSuite` runs.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not append events, add reducers or statements, or write `suite.ran` (task 09 records the result).
- Do not call `runSuite` from any command, the scheduler, the HTTP server or the CLI.
- Do not ask a ground stop, the limiter or the database anything.
- Do not parse the suite's output.
- Do not update documentation.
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

## Amendments

### A1 — 2026-12-10 — accepted deviation
- **Original sha256**: 82df74b78c4d5ceeb1b1bedc0ff8f0f27c7527e09c53e29f3bffd14d98cd7acc
- **Verdict ref**: FIX (round 1), V1-LANDING.07, lanes-reviewer
- **Deviation**: Taking the lock is tried three times. If the file is still there and still not held by a live process after the third try, `runSuite` throws `Refusal("could not acquire the suite lock (another suite is starting)")`, a message behaviour 1 does not name. A lock held by a live process whose record has no string `system_id` is refused as `the suite of system unknown is running; one suite runs at a time`, while `suiteBusy` answers null for it.
- **Reason accepted**: the bounded loop is `acquireServerLock`'s, the model the spec names; both cases need two processes starting in the same instant or a hand-written lock file.
- **Affected paths**: `src/server/suite.ts`
- **Acceptance criteria**: unchanged

### A2 — 2026-12-10 — accepted deviation
- **Original sha256**: 82df74b78c4d5ceeb1b1bedc0ff8f0f27c7527e09c53e29f3bffd14d98cd7acc
- **Verdict ref**: FIX (round 1), V1-LANDING.07, lanes-reviewer
- **Deviation**: When the output ends in a newline, the empty last element of the split is dropped before the last `tailLines` lines are taken (one element only).
- **Reason accepted**: criterion 3 cannot hold otherwise (exactly 5 lines, the last one the stderr line, which ends in a newline).
- **Affected paths**: `src/server/suite.ts`
- **Acceptance criteria**: unchanged

### A3 — 2026-12-10 — accepted deviation
- **Original sha256**: 82df74b78c4d5ceeb1b1bedc0ff8f0f27c7527e09c53e29f3bffd14d98cd7acc
- **Verdict ref**: FIX (round 1), V1-LANDING.07, lanes-reviewer
- **Deviation**: With a signal already aborted on entry, `runSuite` still takes and releases the lock (so it throws the Refusal when another suite is running), neither creates nor resets the suite worktree, and returns `aborted: true`, `exitCode: null`, `passed: false`, `timedOut: false`, empty tail, with `command` the setup command when one is configured and the suite command otherwise.
- **Reason accepted**: it is the spec's own step order (lock first; an aborted setup is the result) and "nothing is started" read strictly.
- **Affected paths**: `src/server/suite.ts`, `tests/server/suite.test.mjs`
- **Acceptance criteria**: criterion 12 gains: the pre-aborted result has `timedOut: false`, `passed: false`, `exitCode: null`, and for a system that has never run no suite worktree exists afterwards (delta T4).

### A4 — 2026-12-10 — planner's change with FIX1
- **Change**: behaviour 6's "the promise resolves only after the child has closed" gains two bounds (V1-LANDING.07-FIX1, C1 and C2): a command that exited by itself is reported with its own exit code at most 3 s after its exit, and a command told to end is given up on after 10 s.
- **Reason**: a suite that leaves a process holding its output kept `runSuite` pending with the galaxy's lock held (reviewer's probe).

### A5 — 2026-12-10 — accepted deviation
- **Original sha256**: 82df74b78c4d5ceeb1b1bedc0ff8f0f27c7527e09c53e29f3bffd14d98cd7acc
- **Verdict ref**: APPROVE (after fix round 1), V1-LANDING.07 / V1-LANDING.07-FIX1, lanes-reviewer
- **Deviation**: In "abort ends a running suite and a pre-aborted signal starts nothing" the one pre-aborted `runSuite` now targets a system that has never run (`S12-never`) instead of `S12`. The assertion kept after it (the mtime of `S12`'s `started` file is unchanged) can no longer fail, so no test proves that a pre-aborted run on a system whose suite worktree exists leaves it as it is.
- **Reason accepted**: criterion 12 as amended by A3 is covered, and the reviewer's probe showed the existing-worktree case is right.
- **Affected paths**: `tests/server/suite.test.mjs`
- **Acceptance criteria**: unchanged. Minor for the final review: add a second pre-aborted run on `S12` with `assert.equal(result3.aborted, true)` and keep the `started` mtime assertion after it.
