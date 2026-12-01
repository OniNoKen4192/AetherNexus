# TASK: traffic-test-12-order

## Meta
- **Task ID**: V1-GROUND-STOP.02-FIX1
- **Parent plan**: docs/superpowers/plans/2026-11-29-v1-ground-stop.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: sol

## Objective
The test "cancelling a delivery lifts that moon's own stop and leaves a planet stop standing" no longer sends a delivery or a customs inspection to a moon that a ground stop already covers. It sends both first, then issues the stops, then cancels the delivery.

## Context
This is fix round 1 of task V1-GROUND-STOP.02, whose uncommitted work is already in this worktree. The test passes today only because no command refuses a stopped place yet. The next tasks make `sendDelivery` and `sendCustoms` refuse a stopped moon, and they are not allowed to edit this file, so the test as written would fail there. Nothing else in this task's work is wrong: the module and the `park.ts` change are approved as they stand. The reordered scenario was run by the reviewer against the current build and passes. Affected workflow IDs is "none": the project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/traffic.test.mjs` | modify | only the first world of the last test (the one titled "cancelling a delivery lifts that moon's own stop and leaves a planet stop standing") |

### Do NOT touch
- `src/server/commands/traffic.ts`, `src/server/commands/park.ts` — approved, unchanged
- The other eleven tests in `tests/server/traffic.test.mjs`, its imports and helpers, and the second world (`without`) of the last test
- `tests/fixtures/**`, `tests/helpers.mjs`, every other test file
- Any file not listed under Touch. If the fix seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces
The first world of the test must run in this order:

```text
await sendDelivery(w.g, { taskId: "T1" });
await sendCustoms(w.g, { taskId: "T1", reviewScript: "review-reject" });
stopTraffic(w.g, { target: "planet", id: w.planetId });
stopTraffic(w.g, { target: "moon", id: "T1" });
cancelDelivery(w.g, { taskId: "T1" });
// then the existing assertions, unchanged, and finish(w)
```

## Constraints
- Keep the test's title and every existing assertion (no moon stop standing, the planet stop standing, `traffic.resumed` id is `moon.cleared` id + 1, `because: "delivery_cancelled"`, the rebuild check through `finish`).
- Leave every change uncommitted. Never run two `npm test` at once in one tree.

## Acceptance

**Test command (must exit 0):**
```bash
node -e "const s=require('node:fs').readFileSync('tests/server/traffic.test.mjs','utf8');const a=s.indexOf('cancelling a delivery lifts');const b=s.slice(a,s.indexOf('cancelDelivery(',a));const stop=b.indexOf('stopTraffic(');const sent=Math.max(b.lastIndexOf('sendDelivery('),b.lastIndexOf('sendCustoms('));if(a<0||stop<0||sent<0||stop<sent){console.error('FAIL: the test issues its ground stops before it sends the delivery and customs');process.exit(1)}console.log('ok: stops are issued after the sends')" && npm test -- "tests/server/traffic.test.mjs" "tests/server/park*.test.mjs"
```
The first half exits 1 today and exits 0 once the order is fixed. The second half is green today and must stay green (33 tests).

**Behavioral criteria:**
1. In the first world of the test, no `stopTraffic` call comes before `sendDelivery` or `sendCustoms`; both stops are issued before `cancelDelivery`.
2. All of the test's existing assertions still hold, and the other eleven tests are unchanged.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not change `traffic.ts` or `park.ts`, and do not add, remove or rewrite any other test.
- Do not add assertions beyond the existing ones.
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
