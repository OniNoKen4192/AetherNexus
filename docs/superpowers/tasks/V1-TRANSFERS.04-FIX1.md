# TASK: planet-state-fix1-deps-test-expectations

## Meta
- **Task ID**: V1-TRANSFERS.04-FIX1
- **Parent plan**: docs/superpowers/plans/2026-11-28-v1-transfers.md
- **Depends on**: V1-TRANSFERS.04 (round 0, committed in this worktree)
- **Estimated scope**: S
- **Model hint**: luna

## Objective
The existing dependency tests accept the new `suppliesDue` field, so the full suite passes with the round-0 work of V1-TRANSFERS.04.

## Context
V1-TRANSFERS.04 added a field to the object `dependencyState` returns: `suppliesDue: boolean`. Two assertions in the existing `tests/server/deps.test.mjs` compare the whole object with `deepEqual` against the old three-field shape and now fail. That file was missing from V1-TRANSFERS.04's Touch list: a planning error, not an implementation error. This delta spec corrects it. Both moons in those two assertions sit on a planet with no dependencies, so the correct value is `suppliesDue: false`. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/deps.test.mjs` | modify | the two `deepEqual` expectations only |

### Do NOT touch
- Every file changed by V1-TRANSFERS.04 round 0: `src/db/statements.ts`, `src/server/commands/planets.ts`, `src/server/commands/deps.ts`, `src/server/commands/assign.ts`, `tests/fixtures/waterfall.mjs`, `tests/server/planet-state.test.mjs`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

```ts
// src/server/commands/deps.ts (as round 0 left it)
export type DependencyState = { visited: boolean; waitingOn: string[]; waitingOnPlanets: string[]; suppliesDue: boolean };
```

The two expectations, exactly:

```text
tests/server/deps.test.mjs, in "a moon with no dependencies is not waiting":
  { visited: false, waitingOn: [], waitingOnPlanets: [] }
  becomes
  { visited: false, waitingOn: [], waitingOnPlanets: [], suppliesDue: false }

tests/server/deps.test.mjs, in "a visited moon is not re-checked before its next delivery is sent":
  { visited: true, waitingOn: ["NOPE"], waitingOnPlanets: [] }
  becomes
  { visited: true, waitingOn: ["NOPE"], waitingOnPlanets: [], suppliesDue: false }
```

## Constraints
- Change those two object literals and nothing else in the file: no new tests, no renamed tests, no reformatting.
- Do not weaken any assertion (no switch from `deepEqual` to a partial comparison).

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/deps.test.mjs"
```
This command is runnable now and red (two failures).

**Behavioral criteria** (each covered by an existing test in `tests/server/deps.test.mjs`):
1. "a moon with no dependencies is not waiting" passes and still compares the whole object, including `suppliesDue: false`.
2. "a visited moon is not re-checked before its next delivery is sent" passes and still compares the whole object, including `suppliesDue: false`.
3. Every other test in the file passes unchanged.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```
`tests/e2e/ships.test.mjs` timed out once under full-suite load in round 0 and passed alone; if it fails again, re-run it alone and report both results.

## Out of Scope
- Do not change any source file or any other test.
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
