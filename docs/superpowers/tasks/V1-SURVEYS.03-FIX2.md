# TASK: roles-plan-config-limiter-survey-formations-fix2

## Meta
- **Task ID**: V1-SURVEYS.03-FIX2
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
Five existing test assertions deep-equal a `roles` object and now see the new `plan` role that V1-SURVEYS.03 added to the config; they are brought in line with it. After this round the acceptance command below exits 0.

## Context
Rounds 0 and 1 of V1-SURVEYS.03 are committed in this worktree (config `roles.plan` and `planning`, the limiter's `plan` role, four survey formations, three new test files, one catalogue assertion); keep all of it and change no source. A normalized config now always carries `roles.plan`, so `setRoleOrder`'s result and a galaxy's `config.roles` have three keys. The spec's rule for existing tests did not name these files: that was the emitter's error, not the implementation's. The snapshot (`/api/snapshot`) deliberately does not carry `roles.plan` yet: a later task (11) adds it together with the command and the page, which is why one of the five assertions is narrowed here instead of widened. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/commands.test.mjs` | modify | one expected object, see Interfaces |
| `tests/server/commission.test.mjs` | modify | one expected object |
| `tests/server/config-roles.test.mjs` | modify | two expected objects |
| `tests/http/reads.test.mjs` | modify | one assertion |

### Do NOT touch
- `src/**` — all of it
- Every other test file, including the three created in round 0 and `tests/core/catalogue.test.mjs`
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
Consumed unchanged:

```ts
// src/config/types.ts (after round 0): NexusConfig["roles"] is { implement: string[]; review: string[]; plan: string[] }
// src/server/commands/config.ts
export function setRoleOrder(g: Galaxy, input: { role: "implement" | "review"; order: string[] }): { roles: NexusConfig["roles"] };
// src/server/commands/query.ts — the snapshot, unchanged by this task:
//   roles: { implement: g.config.roles.implement, review: g.config.roles.review }
```

The five assertions, each identified by its test name and current text:

1. `tests/http/commands.test.mjs`, in the `config.roles` entry of the synchronous-commands table:
   ```js
   check(result) { assert.deepEqual(result, { roles: { implement: ["fake"], review: ["fake"] } }); },
   ```
   The expected object gains `plan: ["fake"]`.
2. `tests/server/commission.test.mjs`, test "two processes on one database commission ships with different names":
   ```js
   assert.deepEqual(other.config.roles, { implement: ["fake"], review: ["fake"] });
   ```
   The expected object gains `plan: ["fake"]`.
3. `tests/server/config-roles.test.mjs`, test "reorders providers on disk and the next launch uses the new first provider":
   ```js
   roles: { implement: ["fake2", "fake"], review: ["fake"] },
   ```
   The expected `roles` gains `plan: ["fake"]`.
4. `tests/server/config-roles.test.mjs`, test "an absent roles block is filled from normalized defaults":
   ```js
   assert.deepEqual(JSON.parse(configText(w)).roles, {
     implement: [...expected].reverse(),
     review: expected,
   });
   ```
   The expected object gains `plan: expected`.
5. `tests/http/reads.test.mjs`, test "snapshot contains the complete fresh galaxy and only unassigned valid and invalid specs":
   ```js
   assert.deepEqual(r.json.roles, x.w.g.config.roles);
   ```
   becomes a comparison against the two roles the snapshot carries:
   ```js
   assert.deepEqual(r.json.roles, { implement: x.w.g.config.roles.implement, review: x.w.g.config.roles.review });
   ```

## Constraints
- Change exactly these five expectations. No other line of any file changes, and no assertion is deleted or loosened beyond what is written above.
- If one of the five still fails after the change described, STOP and report BLOCKED with the assertion's actual and expected values; do not adjust the expectation to whatever the code returns.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/http/commands.test.mjs" "tests/server/commission.test.mjs" "tests/server/config-roles.test.mjs" "tests/http/reads.test.mjs" "tests/config/*.test.mjs" "tests/server/limiter-*.test.mjs" "tests/core/catalogue*.test.mjs"
```
It is red now (five failures, one per assertion above).

**Behavioral criteria**:
1. The four tests named above pass, with `plan` present in the expected `roles` of assertions 1 to 4 and the snapshot compared on `implement` and `review` in assertion 5.
2. Every test of the three files created in round 0 still passes.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- No source change, no new test, no other edit to existing tests.
- Do not add `plan` to the snapshot, to `setRoleOrder`'s accepted roles or to the HTTP command's fields (task 11).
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
