# TASK: config-shakedown-landing-fix1

## Meta
- **Task ID**: V1-LANDING.03-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.03 (its round-1 changes are committed in this worktree as `wip(V1-LANDING.03): round 1, before FIX1`)
- **Estimated scope**: S
- **Model hint**: luna

## Objective
Four existing tests fail because they compare a whole normalised `roles` object with an expected object of four keys, and the normalised object now has a fifth, `shakedown`. After this task each of those expectations names the fifth key and the four tests pass.

## Context
Task V1-LANDING.03 made `roles.shakedown` always present after `normalizeConfig`: the file's own list, else a copy of the review order. That is correct and stays. Four expectations in three existing test files were written for four role orders and were not in that task's Touch list. The same one-key edit was already made at `tests/http/commands.test.mjs:197`. This task changes test expectations only: no source file changes, and no assertion is weakened, removed or turned into a partial comparison. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/commission.test.mjs` | modify | line 188 only: the expected object gains `shakedown: ["fake"]` |
| `tests/server/config-roles.test.mjs` | modify | line 25 only: the expected `roles` gains `shakedown: ["fake"]`; and the expected object at lines 109–114 gains `shakedown: expected` after `map: expected` |
| `tests/http/survey-commands.test.mjs` | modify | line 130 only: the `roles` constant gains `shakedown: ["fake", "planner"]` (the copy of the review order). Line 133, which reads the file on disk, stays as it is |

### Do NOT touch
- Every file under `src/**`, `web/**`, `templates/**`, `prompts/**`, `docs/**`.
- The six files V1-LANDING.03 changed: `src/config/schema.ts`, `src/server/limiter/limiter.ts`, `src/server/commands/query.ts`, `tests/http/commands.test.mjs`, `tests/config/shakedown-landing.test.mjs`, `tests/server/limiter-shakedown.test.mjs`.
- Any other line of the three files above, and any other test file.
- Any file not listed under Touch. If another existing test fails for the same reason, STOP and report BLOCKED naming the file and line.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces
No interface changes. The contract the expectations must match (already implemented in `src/config/schema.ts`):

```ts
// NexusConfig["roles"] after normalizeConfig:
roles: { implement: string[]; review: string[]; plan: string[]; map: string[]; shakedown: string[] };
// shakedown: the file's own list, else a distinct copy of the review order (as plan and map).
```

Resulting expectations:

```js
// tests/server/commission.test.mjs:188
assert.deepEqual(other.config.roles, { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["fake"], shakedown: ["fake"] });
// tests/server/config-roles.test.mjs:25
roles: { implement: ["fake2", "fake"], review: ["fake"], plan: ["fake"], map: ["fake"], shakedown: ["fake"] },
// tests/server/config-roles.test.mjs:109-114 — the object gains one line after `map: expected,`
shakedown: expected,
// tests/http/survey-commands.test.mjs:130
const roles = { implement: ["fake"], review: ["fake", "planner"], plan: ["planner", "fake"], map: ["fake", "planner"], shakedown: ["fake", "planner"] };
```

## Constraints
- Tests are `node --test` files in `.mjs` that import from `dist/`; `npm test` builds first.
- Keep every `assert.deepEqual` a full comparison. Only add the key.
- No new dependencies. Never run two `npm test` commands at the same time.
- In the delegate's sandbox `npm test` may stop in the page build with `EPERM … node_modules\.vite-temp` (`node_modules` in this worktree is a link to a folder outside the sandbox). If it does, make the edits, say so in the report, and do not label the task a backend failure: the dispatching agent runs the commands outside the sandbox.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/commission.test.mjs" "tests/server/config-roles.test.mjs" "tests/http/survey-commands.test.mjs"
```
Verified failing now (2026-12-10, in this worktree): exit 1, `# tests 38 # pass 34 # fail 4`.

**Behavioral criteria:**
1. "two processes on one database commission ships with different names" passes (`tests/server/commission.test.mjs`).
2. "reorders providers on disk and the next launch uses the new first provider" and "an absent roles block is filled from normalized defaults" pass (`tests/server/config-roles.test.mjs`).
3. "config.roles writes a new plan order to a file whose roles block names no plan" passes (`tests/http/survey-commands.test.mjs`).
4. `git diff` for the three files shows only the four expectation edits named above.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/config/*.test.mjs" "tests/server/limiter*.test.mjs" "tests/http/commands.test.mjs" "tests/http/reads.test.mjs"
```
This is V1-LANDING.03's own acceptance command and must stay at 181 pass, 0 fail. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not change any source file, and do not "fix" the behaviour so that the old expectations pass.
- Do not add tests, and do not touch V1-LANDING.03's two new test files.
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
