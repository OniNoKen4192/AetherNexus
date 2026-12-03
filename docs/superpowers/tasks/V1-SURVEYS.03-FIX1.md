# TASK: roles-plan-config-limiter-survey-formations-fix1

## Meta
- **Task ID**: V1-SURVEYS.03-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
One existing test assertion contradicts V1-SURVEYS.03 and is brought in line with it: `tests/core/catalogue.test.mjs` expects a built-in `survey` pick at weight `light` to fall back to the plain formation, which is no longer true now that the built-in catalogue has survey formations. After this round the acceptance command of V1-SURVEYS.03 exits 0.

## Context
Round 0 of V1-SURVEYS.03 is committed in this worktree (config `roles.plan` and `planning`, the limiter's `plan` role, four survey formations, three new test files); keep all of it and change no source. The spec's rule for existing tests did not cover this assertion: that was the emitter's error, not the implementation's. The test's intent is "a lookup the built-in catalogue has no formation for falls back to plain"; that still holds for a weight the catalogue does not list. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/core/catalogue.test.mjs` | modify | one assertion in the test "empty and unmatched catalogues use null and plain fallbacks" |

### Do NOT touch
- `src/**` — all of it
- Every other test file, including the three created in round 0
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
Consumed unchanged:

```ts
// src/core/catalogue/pick.ts
export function pickFormation(c: Catalogue, q: { job: ShipJob; weight: string; faction: string }, rng: Rng): ShipFormation;
// a formation applies when its job matches and its `weights` list is absent, empty, or includes q.weight
```

The assertion to change, in the test "empty and unmatched catalogues use null and plain fallbacks":

```js
assert.deepEqual(pickFormation(BUILTIN, { job: "survey", weight: "light", faction: "none" }, mulberry32(1)), PLAIN_FORMATION);
```
becomes the same call with `weight: "unknown"` (a weight no built-in survey formation lists), still expecting `PLAIN_FORMATION`. The other three assertions of that test stay exactly as they are.

## Constraints
- Change exactly that one argument on that one line. No other line of the file changes.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/config/*.test.mjs" "tests/server/limiter-*.test.mjs" "tests/core/catalogue*.test.mjs" "tests/wording.test.mjs"
```
It is red now (one failure, in `tests/core/catalogue.test.mjs`).

**Behavioral criteria**:
1. The test "empty and unmatched catalogues use null and plain fallbacks" passes, asserting the plain fallback for a `survey` pick at weight `unknown` against the built-in catalogue.
2. Every test of the three files created in round 0 still passes.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No source change, no new test, no other edit to existing tests.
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
