# TASK: cancel-unvisited-stale-stop-assertions

## Meta
- **Task ID**: V1-SURVEYS.09-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
`tests/server/traffic-reads.test.mjs`, test "a stopped moon keeps reply, cancel_delivery, answer, park_stale and record_verdict but not send, inspect or dock", fails: two of its assertions pin the action list an unvisited `emitted` moon had under a ground stop before V1-SURVEYS.09. After this task both expect the new lists and the file passes.

## Context
Round 0 of V1-SURVEYS.09 is committed in this worktree; keep all of it and change no source. It made `cancel_delivery` an action of a moon no delivery has visited, and a ground stop filters only `send`, `inspect` and `dock`. So a freshly assigned moon under a stop now offers `["cancel_delivery"]` instead of `[]`, and with a pending main-tree question `["answer", "cancel_delivery"]` instead of `["answer"]`. That is the specified behaviour (V1-SURVEYS.09 criterion 8 and its Interfaces section); the source is right and the test is stale. The original spec's Touch list did not name this file: the emitter's error. A full-suite run on round 0 shows this test as the only failure. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/traffic-reads.test.mjs` | modify | exactly two expected values, see Constraints |

### Do NOT touch
- `src/**` — the behaviour is correct as it stands
- `tests/server/cancel-unvisited.test.mjs`, `tests/http/reads.test.mjs`, `tests/server/park.test.mjs`, `tests/server/park-fuel.test.mjs`, `tests/server/tree.test.mjs` — round 0's work, already reviewed
- Any other assertion, test title or helper in `tests/server/traffic-reads.test.mjs`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
No signature changes. For reference, as round 0 left `src/server/commands/query.ts`:

```ts
export function availableActions(g: Galaxy, taskId: string, ctx: OwnerCtx): Action[];
// emitted moon, moon stop standing                        -> ["cancel_delivery"]
// emitted moon, pending main_tree_changed, moon stop      -> ["answer", "cancel_delivery"]
// audited moon (delivery returned), moon stop             -> []   (unchanged)
// reviewing moon with an APPROVE verdict, moon stop       -> []   (unchanged)
```

## Constraints
- Change exactly two expected values, both inside the test titled "a stopped moon keeps reply, cancel_delivery, answer, park_stale and record_verdict but not send, inspect or dock":
  - The first assertion of the `movement` world (right after the first `stopTraffic`, before any delivery is sent): `assert.deepEqual(availableActions(movement.g, "T1", ctx), [])` becomes `assert.deepEqual(availableActions(movement.g, "T1", ctx), ["cancel_delivery"])`. The two later assertions in that world (after `sendDelivery`, and after `sendCustoms`) stay `[]`.
  - The `decision` world: `["answer"]` becomes `["answer", "cancel_delivery"]`.
- Nothing else changes: no new tests, no retitling, no reformatting of the one-line statements.
- Tests import from `dist/`; `npm test` builds first. No new dependencies. No real provider is called.
- List both edited lines in the report.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/traffic-reads.test.mjs" "tests/server/cancel-unvisited.test.mjs"
```
It is red now: one failure, in `tests/server/traffic-reads.test.mjs` (actual `['cancel_delivery']`, expected `[]`).

**Behavioral criteria** (each covered by the edited test):
1. Under a moon stop, a freshly assigned (`emitted`) moon's `availableActions` is `["cancel_delivery"]`; in the same world, after a delivery (moon `audited`) and after an approving customs, it is `[]` as before.
2. Under a moon stop, an `emitted` moon with a pending `main_tree_changed` decision has `["answer", "cancel_delivery"]`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- Do not change `src/` to make the old expectations pass.
- Do not strengthen or rewrite other tests, including `tests/server/cancel-unvisited.test.mjs`.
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
