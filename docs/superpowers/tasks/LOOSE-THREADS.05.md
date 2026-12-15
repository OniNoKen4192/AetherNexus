# TASK: init-roles-ignores-branch-warning

## Meta
- **Task ID**: LOOSE-THREADS.05
- **Parent plan**: docs/superpowers/plans/2026-12-14-loose-threads.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: terra

## Objective
A galaxy made by `nexus init` has no `fake` provider in its roles (unless `--with-fake` is given), git ignores a stack's build leftovers in that repository, and `init` says at once when the branch systems land on does not exist.

## Context
Three faults the second real project showed (`docs/notes/founding.md`). Decisions the code cannot tell you:
- `DEFAULT_CONFIG` is NOT changed: every test fixture calls `initGalaxy` without the new option and must get today's config. Only the `nexus init` command passes the option.
- The ignore rules go into `.git/info/exclude` (not a `.gitignore`), where `init` already writes `.nexus/worktrees/`: the scope audit follows git's ignore rules, so this is what stops `__pycache__` being counted as out-of-scope writes. `dist/`, `build/` and `target/` are deliberately not in the list: a project may track them.
- `init` only warns about the branch; refusing is another task's (`.06`), in `createSystem`.
- `src/core/git.ts` is security-routed: call `new Git(repoRoot)` and its methods, never edit the file.
- Affected workflow IDs is none: this project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/init.test.mjs` | modify | first; new tests |
| `tests/cli/cli.test.mjs` | modify | new test(s) only |
| `src/server/commands/init.ts` | modify | `initGalaxy` |
| `src/cli/run.ts` | modify | the `init` branch only (and the usage text line for `init`, if that text lives in this file) |

### Do NOT touch
- `src/config/schema.ts` (`DEFAULT_CONFIG` stays), `src/core/git.ts`, `tests/helpers.mjs`, every fixture.
- `src/server/commands/query.ts`, `course.ts` (task .02), `system.ts`, `map-state.ts` (tasks .03, .06), `survey.ts`, `prompts/**` (task .04), `park.ts` (task .01).
- Every other test file; no existing test is edited, retitled or removed.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane (they may be called): `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- `web/**` (the Bridge page is temporary), every migration, every event kind

## Interfaces

```ts
// src/server/commands/init.ts — today
export function initGalaxy(repoRoot: string, opts: { force?: boolean; patchConfig?: (config: any) => void } = {}): { configPath: string; dbFile: string; ships: number }
//   const initial = structuredClone(DEFAULT_CONFIG); opts.patchConfig?.(initial); … writes the config …
//   when <repo>/.git exists: appends ".nexus/worktrees/" to <repo>/.git/info/exclude when that exact line is not there

// — after this task
export function initGalaxy(repoRoot: string, opts: { force?: boolean; realRoles?: boolean; patchConfig?: (config: any) => void } = {}): { configPath: string; dbFile: string; ships: number; warnings: string[] }

// src/cli/run.ts — today
if (c0 === "init") {
  const r = initGalaxy(process.cwd(), { force: o.force === true });
  out(r, () => `initialized ${r.configPath} (${r.ships} ships); commit .nexus/config.json and .nexus/.gitignore`);
  return;
}

// read-only helpers
// src/config/schema.ts: DEFAULT_CONFIG.roles = { implement: ["codex","fake"], review: ["claude","fake"], plan, map, shakedown, course } (each list ends in "fake")
// src/config/schema.ts: export function landingSettings(config: NexusConfig): { via: "merge" | "pull_request"; branch: string; remote: string; pollMs: number }
// src/core/git.ts:      new Git(repoRoot).currentBranch(): string | null     (the branch HEAD names, also in a repository with no commit; null when detached)
//                       new Git(repoRoot).branchExists(name: string): boolean (false for every name in a repository with no commit)
```

Rules after this task:
1. `realRoles: true` removes every `"fake"` entry from every list under `roles` before the config is written; `providers.fake` stays. `patchConfig` runs after the removal. Without the option the written config is byte-for-byte today's.
2. `nexus init` passes `realRoles: true` unless the new flag `--with-fake` is given.
3. When `<repo>/.git` exists, after the existing `.nexus/worktrees/` line `initGalaxy` adds each of these nine lines to `.git/info/exclude`, in this order, each only if that exact line is not already in the file, using the file's own line ending (`\r\n` when the existing file uses it, else `\n`) and changing nothing that is already there:

```
__pycache__/
*.py[cod]
.pytest_cache/
.mypy_cache/
.ruff_cache/
*.egg-info/
node_modules/
.DS_Store
Thumbs.db
```

4. `warnings` holds at most one string. It is present when `<repo>/.git` exists, `landingSettings(config).via` is `"merge"`, and the landing branch does not exist. "Does not exist" means: `branchExists(branch)` is false AND `currentBranch()` is not that branch (a repository with no commit has its branch in name only: no warning when that name is the landing branch). The warning is exactly

   `systems land on '<branch>', and this repository has no such branch (it is on '<current>'): rename the branch (git branch -m <branch>) or set landing.branch in .nexus/config.json before the first system`

   with ` (it is on '<current>')` left out when `currentBranch()` is null.
5. `initGalaxy` never throws because of git: no `.git` folder means no exclude file, no warning and no `.git` created; any failed git reading means `warnings` is `[]`.
6. `nexus init` prints the `initialized …` line as today, then each warning on a line of its own; with `--json` the printed object carries `warnings`.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- Words a person reads: places persist, ships move; a stop is issued and lifted; never "hold", "pause" or "freeze". `tests/wording.test.mjs` enforces the stored-word rules.
- Tests use the fake provider only: a config patch pins `c.roles` to fake providers; never reach a real adapter. Time moves by assigning `w.g.now`, never by sleeping. Each test cleans up its world.
- **RED first:** write the tests before touching `src/` or `prompts/`, run the acceptance command, and say in the report what each new test failed on.
- Leave the work uncommitted in the worktree; the controller commits.
- Test repositories come from `makeRepo()` in `tests/helpers.mjs` (branch `main`, one commit); a repository on another branch or with no commit is built in the test with `git init -q -b <name>` in a fresh temporary folder that the test removes.
- CLI tests spawn `dist/cli/main.js` the way `tests/cli/cli.test.mjs` already does (its `nexus` helper).

## Acceptance

### Test commands (each must exit 0)
```
npm test -- "tests/server/init.test.mjs"
```
```
npm test -- "tests/cli/cli.test.mjs"
```

### Behavioral criteria
`tests/server/init.test.mjs`:
1. `initGalaxy(dir, { realRoles: true })` writes a config in which no list under `roles` contains `"fake"`, every such list is otherwise today's, and `providers.fake` exists; without the option `roles.implement` deep-equals `["codex", "fake"]`. **[RED today]**
2. With `realRoles: true` and a `patchConfig` that sets `c.roles.implement = ["fake"]`, the written `roles.implement` is `["fake"]` (the patch runs last).
3. After init, `.git/info/exclude` contains each of the nine lines exactly once and `.nexus/worktrees/` exactly once; a second `initGalaxy(dir, { force: true })` leaves the file byte-identical. **[RED today]**
4. With `.git/info/exclude` prepared as `"__pycache__/\r\nmine\r\n"`, after init the file still starts with those bytes, holds `__pycache__/` once, and every line init added ends in `\r\n`. **[RED today]**
5. In a `makeRepo()` repository `warnings` deep-equals `[]`. After `git branch -m master` there, `initGalaxy(dir, { force: true }).warnings` deep-equals `["systems land on 'main', and this repository has no such branch (it is on 'master'): rename the branch (git branch -m main) or set landing.branch in .nexus/config.json before the first system"]`. **[RED today]**
6. On that `master` repository with `patchConfig: (c) => { c.landing = { via: "pull_request" }; }`, and with `patchConfig: (c) => { c.landing = { branch: "master" }; }`, `warnings` is `[]`.
7. In a fresh `git init -q -b trunk` folder with no commit, `warnings` holds one warning containing `it is on 'trunk'`; in a fresh `git init -q -b main` folder with no commit, `warnings` is `[]`; in a folder with no `.git`, init succeeds, `warnings` is `[]` and no `.git` exists afterwards.

`tests/cli/cli.test.mjs`:
8. `nexus init` in a `makeRepo()` repository writes a config whose role lists hold no `"fake"`; `nexus init --with-fake` in another writes `roles.implement` as `["codex", "fake"]`. **[RED today]**
9. On a repository renamed to `master`, `nexus init` exits 0, its first output line starts `initialized `, its second starts `systems land on 'main'`; `nexus init --force --json` prints an object whose `warnings` has length 1. **[RED today]**
10. Every existing test of both files passes unedited.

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

### A1 — 2026-12-14 — accepted deviation
- **Original sha256**: 03d29287f795ba7807ba9b0fbb11eb3bbb2e3f5da958644af4b327d6ff421bd7
- **Verdict ref**: APPROVE, LOOSE-THREADS.05, lanes-reviewer
- **Deviation**: Criterion 7's `trunk` case is tested as "`warnings[0]` contains `it is on 'trunk'`"; the test does not assert that `warnings` has length 1.
- **Reason accepted**: `initGalaxy` assigns `warnings` either `[]` or a one-element array, and the count is asserted exactly in criterion 5's and criterion 9's tests.
- **Affected paths**: `tests/server/init.test.mjs`
- **Acceptance criteria**: criterion 7, trunk case, reads "`warnings[0]` contains `it is on 'trunk'`"; the rest unchanged.

### A2 — 2026-12-14 — accepted deviation
- **Original sha256**: 03d29287f795ba7807ba9b0fbb11eb3bbb2e3f5da958644af4b327d6ff421bd7
- **Verdict ref**: APPROVE, LOOSE-THREADS.05, lanes-reviewer
- **Deviation**: The RED run was reported as an aggregate, not per test.
- **Reason accepted**: Process only. The reviewer confirmed against base behaviour that the tests marked [RED today] cannot pass at base.
- **Affected paths**: none
- **Acceptance criteria**: unchanged
