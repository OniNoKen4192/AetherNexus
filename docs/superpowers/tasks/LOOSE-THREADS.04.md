# TASK: survey-prompt-test-commands

## Meta
- **Task ID**: LOOSE-THREADS.04
- **Parent plan**: docs/superpowers/plans/2026-12-14-loose-threads.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The prompt a survey ship is given states the galaxy's acceptance runner and test command, and the spec template inside it names `.nexus/config.json` instead of `.lanes/config.json`.

## Context
On the second real project one surveyor wrote `npm test` into eight specs of a Python project: nothing in the prompt states the galaxy's test command, and the surveyor read an out-of-date `.nexus/config.json` in its worktree (a worktree holds only committed files). Decisions the code cannot tell you:
- `g.config` on the galaxy handle is loaded from the main tree, so it is the right source; the surveyor must be told to use it over anything it reads in its folder.
- `templates/TEMPLATE.md` is shared with the Lanes skills of this repository and is not edited; the replacement happens in what `specTemplate()` returns.
- The exact prompt wording below is the owner's; do not rephrase it.
- Affected workflow IDs is none: this project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/survey.test.mjs` | modify | first; new tests beside "the prompt carries the mission, territory, …" |
| `src/server/commands/survey.ts` | modify | `surveyPrompt` and `specTemplate` only |
| `prompts/plan.md` | modify | one bullet reworded, one bullet added |

### Do NOT touch
- `templates/TEMPLATE.md`, every other prompt, every other line of `survey.ts` and `plan.md`.
- `src/server/commands/query.ts`, `course.ts` (task .02), `system.ts`, `map-state.ts` (tasks .03, .06), `init.ts`, `src/cli/**` (task .05), `park.ts` (task .01).
- Every other test file and every fixture.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane (they may be called): `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- `web/**` (the Bridge page is temporary), every migration, every event kind

## Interfaces
As the code stands; no signature changes.

```ts
// src/server/commands/survey.ts
function specTemplate(): string      // the ````markdown block cut out of templates/TEMPLATE.md
function surveyPrompt(g: Galaxy, planet: PlanetRow & { stream_id: string }, previous: string[]): string
//   return renderPrompt(promptPath("plan.md"), { stream_id, mission, territory, depends_on, provides, max_tasks, tiers, exclusions, spec_template, previous_findings });
// g.config.commands: { test: string; lint: string; typecheck: string; acceptance_runner: string }
// g.config.project:  { app_subdir: string; command_prefix: string }
```

Rules after this task:
1. `surveyPrompt` passes two more values to `renderPrompt`: `test_command` = `g.config.commands.test` and `acceptance_runner` = `g.config.commands.acceptance_runner`, each with `g.config.project.command_prefix` and one space in front when the prefix is not empty.
2. `prompts/plan.md`: in the bullet beginning `**The acceptance command must be runnable.**`, the words `the project's test script, the test file the task creates` become `the galaxy's commands below, the test file the task creates`. Directly after that bullet comes one new bullet, exactly:

```
- **Use the galaxy's commands.** A task's acceptance command is `{{acceptance_runner}}` followed by that task's test file. The regression guard is `{{test_command}}`. These are the galaxy's settings as they stand now: use them as written, also where a file you read (a `package.json`, a `.nexus/config.json` in this folder) names another command.
```

3. `specTemplate()` returns today's text with every `.lanes/config.json` replaced by `.nexus/config.json`.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- Words a person reads: places persist, ships move; a stop is issued and lifted; never "hold", "pause" or "freeze". `tests/wording.test.mjs` enforces the stored-word rules.
- Tests use the fake provider only: a config patch pins `c.roles` to fake providers; never reach a real adapter. Time moves by assigning `w.g.now`, never by sleeping. Each test cleans up its world.
- **RED first:** write the tests before touching `src/` or `prompts/`, run the acceptance command, and say in the report what each new test failed on.
- Leave the work uncommitted in the worktree; the controller commits.
- No other change to the prompt's text; the first line stays `SURVEY OF STREAM: <id>`; no `{{…}}` placeholder is left in the rendered prompt.
- Read the prompt in tests the way the neighbouring tests do (the job the fake adapter is handed).

## Acceptance

### Test command (must exit 0)
```
npm test -- "tests/server/survey.test.mjs"
```

### Behavioral criteria
1. With the world's config carrying `commands.test = "python -m pytest"` and `commands.acceptance_runner = "python -m pytest"`, the prompt includes ``A task's acceptance command is `python -m pytest` followed by that task's test file.`` and ``The regression guard is `python -m pytest`.`` **[RED today]**
2. With `project.command_prefix = "cd app &&"` as well, the prompt includes `` `cd app && python -m pytest` `` in both places. **[RED today]**
3. The prompt does not include `.lanes/config.json` and does include `.nexus/config.json`. **[RED today]**
4. The settings are the handle's, not a file's in the worktree: with the committed `.nexus/config.json` of the fixture left as it is and `w.g.config.commands.test` assigned `"make check"` on the handle before the survey is sent, the prompt includes ``The regression guard is `make check`.`` **[RED today]**
5. No `{{word}}` placeholder is left in any of those prompts, and the existing test "the prompt carries the mission, territory, …" passes unedited.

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
