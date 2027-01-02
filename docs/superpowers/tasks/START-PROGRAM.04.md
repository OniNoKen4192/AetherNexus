# TASK: machine-check

## Meta
- **Task ID**: START-PROGRAM.04
- **Parent plan**: docs/superpowers/plans/2026-12-16-start-program.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
One function answers, for git, Claude and Codex, whether each is on this machine and ready to use, without flying anything and without passing on any account detail.

## Context
Decisions the code cannot tell you:
- Tried on the owner's PC on 2026-12-16: the Agent SDK's platform package carries the Claude program. `claude --version` prints `2.1.299 (Claude Code)`. `claude auth status` prints JSON with `loggedIn` (boolean) and other fields, among them `email`, `orgId` and `orgName`. `codex --version` prints `codex-cli 0.153.4`. `codex login status` prints a sentence and exits 0 when signed in.
- The e-mail address and the organisation must not leave this module: not in a row, not in an error, not in a log.
- A galaxy whose config says `login` flies with `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` taken out of the environment, so the sign-in question is asked the same way; otherwise a key would hide that nobody is signed in.
- Affected workflow IDs is none: this project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/home/machine.test.mjs` | create | first |
| `src/home/machine.ts` | create | |

### Do NOT touch
- `src/core/programs.ts` (call it, never edit it), `src/providers/**`.
- `src/home/user-dir.ts`, `src/home/records.ts`, `src/home/background.ts` (task .02), `src/home/list.ts`, `src/home/folders.ts` (task .03), `src/home/galaxies.ts` (task .05), `src/home/server.ts` (task .06), `src/home/shortcut.ts` (task .08), `src/cli/run.ts` (tasks .02, .03, .06, .08), `src/server/http/**`, `web/**` (task .07).
- `tests/guard.mjs`, `tests/helpers.mjs`, every fixture and every existing test file.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane (they may be called): `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

```ts
// consumed: src/core/programs.ts
export function program(name: string, env?: NodeJS.ProcessEnv, platform?: string): string;
//   the full path of a fixed program on Windows (a path that does not exist when it is not installed), the bare name elsewhere

// produced: src/home/machine.ts
export type MachineRow = { id: "git" | "claude" | "codex"; name: string; state: "ready" | "attention" | "missing" | "not_checked"; detail: string };
export type Ran = { status: number | null; stdout: string; stderr: string };   // status null: it could not start, or ran out of time
export type Runner = (file: string, args: string[], opts: { shell?: boolean; env?: NodeJS.ProcessEnv }) => Promise<Ran>;
export function claudeProgram(): string | null;
export function checkMachine(deps?: { run?: Runner; env?: NodeJS.ProcessEnv; claude?: string | null }): Promise<MachineRow[]>;
```

Rules:
1. `checkMachine` answers exactly three rows, in the order git, claude, codex, with `name` `git`, `Claude`, `Codex`. It never rejects, also when `run` throws or rejects: that counts as status null.
2. The commands, all with the environment `deps.env` (default `process.env`), and the claude ones with `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` removed from it in any letter case:
   - git: `run(program("git"), args, …)` with `["--version"]`, `["config", "--global", "user.name"]`, `["config", "--global", "user.email"]`
   - claude: `run(claude, args, …)` with `["--version"]` and `["auth", "status"]`, where `claude` is `deps.claude` when the key is present in `deps` (null included), else `claudeProgram()`
   - codex: `run("codex", args, { shell: true, … })` on win32 and without `shell` elsewhere, with `["--version"]` and `["login", "status"]`
3. The version `<v>` is the first match of `/\d+(\.\d+)+/` in that program's `--version` stdout, or `version unknown` when there is none.
4. A program "does not start" when its `--version` status is not 0. Then the other commands for it need not run.
5. `state` and `detail`, texts exactly as given:

| Case | state | detail |
|---|---|---|
| git answers; `user.name` and `user.email` both print something | ready | `<v>` |
| git answers; either prints nothing or exits non-zero | attention | `<v>; no name or e-mail set, so nothing can be committed` |
| git does not start | missing | `not found: a galaxy cannot run without it` |
| `claude auth status` stdout is a JSON object with `loggedIn: true` | ready | `<v>, signed in` |
| `loggedIn: false`, and the environment has a non-empty `ANTHROPIC_API_KEY` | attention | `<v>, not signed in; an API key is set` |
| `loggedIn: false`, and no such key | attention | `<v>, not signed in: sign in with Claude Code first` |
| no Claude program (null), or it does not start | missing | `not found: run npm install in the Aether Nexus folder` |
| `claude auth status` gives anything else (not JSON, no boolean `loggedIn`, status null) | not_checked | `<v>, sign-in not checked` |
| codex answers; `login status` exits 0 | ready | `<v>, signed in` |
| codex answers; `login status` exits with another number | attention | `<v>, not signed in: run codex login` |
| codex answers; `login status` has status null | not_checked | `<v>, sign-in not checked` |
| codex does not start | missing | `not found: deliveries need another provider` |

   `claude auth status` may exit non-zero when nobody is signed in: its stdout decides, not its status, unless the status is null.
6. The three programs are checked at the same time.
7. The default `run` uses `node:child_process` without throwing, with `windowsHide: true`, no stdin, and a limit of 10 seconds after which the process is ended and the status is null. It prints nothing.
8. `claudeProgram()` resolves `@anthropic-ai/claude-agent-sdk-<process.platform>-<process.arch>/claude` (`claude.exe` on win32) from this module with `createRequire(import.meta.url)`, on linux also `@anthropic-ai/claude-agent-sdk-linux-<arch>-musl/claude`, and answers the first path that resolves and exists, else null. It never throws. The package is a dependency of the Agent SDK and not of this project, so when it does not resolve from this module it is also tried from the Agent SDK's own location (`require.resolve("@anthropic-ai/claude-agent-sdk")`).

## Constraints
- Node ≥ 22.13, TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ES modules with `.js` import suffixes. No new dependency.
- No test runs the real `claude` or `codex`, and no test uses the default `run`: every test passes a fake `run` and `claude`.
- **RED first:** write the tests before touching `src/`, run the acceptance command, and say in the report what they failed on.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command (must exit 0)
```
npm test -- "tests/home/machine.test.mjs"
```

### Behavioral criteria
Tests in `tests/home/machine.test.mjs`, all **[RED today]**:
1. Each of the twelve cases of the table gives exactly that `state` and `detail`, with versions taken from the real outputs quoted in Context.
2. The order and names of the rows, as in rule 1.
3. An answer holding `"email": "someone@example.com"` and `"orgName": "Example Org"` gives rows whose `JSON.stringify` contains neither value, both when `loggedIn` is true and when the JSON is cut off in the middle.
4. The environment given to `run` for both claude commands has no `ANTHROPIC_API_KEY` and no `ANTHROPIC_AUTH_TOKEN`, also when the caller's environment spells one `Anthropic_Api_Key`; the caller's object is not changed.
5. A `run` that rejects for every call gives the rows missing, missing, missing, and `checkMachine` does not reject.
6. With a `run` that does not answer until all three programs' first commands have been asked for, `checkMachine` still answers (the programs are checked at the same time).
7. On win32 codex is asked with `shell: true`, elsewhere without it; git and claude are never asked with `shell: true`.
8. `claudeProgram()` answers null or the path of an existing file, and does not throw.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```
Do not run the project's full suite (seven minutes, the whole CPU): the controller runs it once at review. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the commands outside it.

## Out of Scope
- Do not add options, commands, events or settings not specified above.
- Do not update documentation, notes or rule files (a later task does).
- Do not fix unrelated failing tests or lint warnings; report them.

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

### A1 — 2026-12-16 — accepted deviation
- **Original sha256**: e75191caee0ba74bd20f444f91fdab77e446b62062a9448634a9c2d8e2e7e707
- **Verdict ref**: FIX, START-PROGRAM.04 round 1, lanes-reviewer
- **Deviation**: git is found with `program("git", env)`, where `env` is `deps.env` or `process.env`, instead of `program("git")`.
- **Reason accepted**: git is looked up in the same environment it is run with. The default call is unchanged, because `env` is then `process.env`.
- **Affected paths**: `src/home/machine.ts`
- **Acceptance criteria**: unchanged

### A2 — 2026-12-16 — accepted deviation
- **Original sha256**: e75191caee0ba74bd20f444f91fdab77e446b62062a9448634a9c2d8e2e7e707
- **Verdict ref**: FIX, START-PROGRAM.04 round 1, lanes-reviewer
- **Deviation**: the failing run before the implementation was seen only as a missing test file, not as failing tests.
- **Reason accepted**: the delegate's sandbox cannot build. The reviewer reran all tests outside it.
- **Affected paths**: `tests/home/machine.test.mjs`
- **Acceptance criteria**: unchanged

### A3 — 2026-12-16 — constraint loosened for the fix round
- **Original sha256**: e75191caee0ba74bd20f444f91fdab77e446b62062a9448634a9c2d8e2e7e707
- **Verdict ref**: FIX, START-PROGRAM.04 round 1, lanes-reviewer
- **Deviation**: one test may use the default `run`, with a fake program the test writes itself and an environment whose `PATH` holds only that program's folder. No test runs the real `claude` or `codex`.
- **Reason accepted**: rule 7 was broken and no test was allowed to show it.
- **Affected paths**: `tests/home/machine.test.mjs`
- **Acceptance criteria**: the original eight, plus the criteria of the round 1 delta

### A4 — 2026-12-16 — accepted deviation
- **Original sha256**: e75191caee0ba74bd20f444f91fdab77e446b62062a9448634a9c2d8e2e7e707
- **Verdict ref**: APPROVE, START-PROGRAM.04 after fix round 1, lanes-reviewer
- **Deviation**: at the time limit `taskkill` is started with `detached: true`, and the child is unreferenced after its pipes are destroyed. The round 1 delta asked for neither.
- **Reason accepted**: both serve the delta's objective. A detached `taskkill` can finish its work when the caller ends right after the answer, and an unreferenced child cannot hold the caller open if ending the tree fails.
- **Affected paths**: `src/home/machine.ts`
- **Acceptance criteria**: unchanged
