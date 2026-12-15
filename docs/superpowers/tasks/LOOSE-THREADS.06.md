# TASK: system-create-refuses-missing-branch

## Meta
- **Task ID**: LOOSE-THREADS.06
- **Parent plan**: docs/superpowers/plans/2026-12-14-loose-threads.md
- **Depends on**: LOOSE-THREADS.03 (same file, another function: dispatch after it has merged)
- **Estimated scope**: S
- **Model hint**: luna

## Objective
Creating a system by hand is refused, before anything is recorded, when the galaxy lands by merge and the branch systems land on does not exist.

## Context
On the second real project the repository was on `master` and systems land on `main` (`landing.branch`, default `main`): twenty tasks were built before anything said the branch did not exist. Decisions the code cannot tell you:
- Opening a prospect (`expedition.ts`) already refuses for this and then calls `createSystem` with `baseSha` given: that path must not be checked twice or changed.
- A galaxy that lands by pull request (`landing.via: "pull_request"`) need not have the branch locally: nothing is refused there.
- Affected workflow IDs is none: this project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/dispatch-system.test.mjs` | modify | first; new tests at the end |
| `src/server/commands/system.ts` | modify | `createSystem` only (and one import) |

### Do NOT touch
- `showSystem` and every other line of `system.ts` (task .03 owns `hq_line`); `expedition.ts`; `src/config/schema.ts` and `src/core/git.ts` (read only).
- `src/server/commands/query.ts`, `course.ts` (task .02), `map-state.ts` (task .03), `survey.ts`, `prompts/**` (task .04), `init.ts`, `src/cli/**` (task .05), `park.ts` (task .01).
- Every other test file and every fixture; no existing test is edited.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane (they may be called): `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- `web/**` (the Bridge page is temporary), every migration, every event kind

## Interfaces
As the code stands; no signature changes.

```ts
// src/server/commands/system.ts
export function createSystem(g: Galaxy, input: { slug: string; kind?: "feature" | "bug"; title: string; brief: string; seed?: number; byHand?: boolean;
  prospectId?: string; baseSha?: string; alsoAppend?: (systemId: string) => NexusEvent[] }): { systemId: string; baseSha: string; planets: number; moons: number }
//   first line today: if (!SAFE_ID.test(input.slug)) throw new Refusal(idError(input.slug));

// read-only helpers
// src/config/schema.ts: export function landingSettings(config: NexusConfig): { via: "merge" | "pull_request"; branch: string; remote: string; pollMs: number }
// g.git.branchExists(name: string): boolean
// src/server/errors.ts: export class Refusal extends Error { constructor(message: string, details?: Record<string, unknown>) }
```

Rule after this task: after the slug check and before anything else, when `input.baseSha === undefined`, `landingSettings(g.config).via === "merge"` and `g.git.branchExists(landingSettings(g.config).branch)` is false, `createSystem` throws

`new Refusal("the galaxy's branch '<branch>' does not exist, so no system is created: rename your branch (git branch -m <branch>) or set landing.branch to the branch systems land on")`

with `<branch>` replaced both times. Otherwise it behaves exactly as today.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- Words a person reads: places persist, ships move; a stop is issued and lifted; never "hold", "pause" or "freeze". `tests/wording.test.mjs` enforces the stored-word rules.
- Tests use the fake provider only: a config patch pins `c.roles` to fake providers; never reach a real adapter. Time moves by assigning `w.g.now`, never by sleeping. Each test cleans up its world.
- **RED first:** write the tests before touching `src/` or `prompts/`, run the acceptance command, and say in the report what each new test failed on.
- Leave the work uncommitted in the worktree; the controller commits.
- Worlds as the file's neighbours build them; a config change goes through the fixture's config patch (which also pins `c.roles` to fake), never by editing a helper.

## Acceptance

### Test command (must exit 0)
```
npm test -- "tests/server/dispatch-system.test.mjs"
```

### Behavioral criteria
1. In the fixture repository (branch `main`) `createSystem(w.g, { slug: "first", title: "T", brief: "b" })` returns a `systemId` as today.
2. After `git branch -m master` in the fixture, the same call throws a `Refusal` whose message is exactly `the galaxy's branch 'main' does not exist, so no system is created: rename your branch (git branch -m main) or set landing.branch to the branch systems land on`, and the event log holds no `system.created` event written by that call. **[RED today]**
3. On the renamed repository with `c.landing = { via: "pull_request" }` in the config, `createSystem` succeeds.
4. On the renamed repository with `c.landing = { branch: "master" }`, `createSystem` succeeds.
5. On the renamed repository with default landing settings, `createSystem` with `baseSha: <the head's sha>` given succeeds (the prospect path is not checked here).
6. Every existing test of the file passes unedited.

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

### A1 — 2026-12-14 — the owner's ruling after a REJECT
- **Original sha256**: 21832c3c5c1c485c4bdc76fac4b8fb1f9d4154d8401fd1991e869bfad8c7437f
- **Verdict ref**: REJECT, LOOSE-THREADS.06, lanes-reviewer; the owner ruled on 2026-12-14 to keep the diff and fix the two tests
- **Deviation**: the rule broke two existing tests in files this spec forbade touching (`tests/server/prospect-base.test.mjs`, `tests/server/course.test.mjs`): each gave a missing landing branch through a fixture that creates a system. The controller changed one line in each so the setting is assigned on the open galaxy after the world is built. Also: the test for criterion 4 builds its world with `makeGalaxy` and pins the roles itself, for the same reason.
- **Reason accepted**: the spec's fault, not the delegate's. Both tests still assert their original refusals.
- **Affected paths**: tests/server/prospect-base.test.mjs, tests/server/course.test.mjs, tests/server/dispatch-system.test.mjs
- **Acceptance criteria**: unchanged
