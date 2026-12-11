# TASK: scheduler-frontier-fix1

## Meta
- **Task ID**: FRONTIER-EXPEDITIONS.07-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-10-frontier-expeditions.md
- **Depends on**: FRONTIER-EXPEDITIONS.07 (round 0 is committed in the same worktree)
- **Estimated scope**: S
- **Model hint**: luna

## Objective
The test of a failed opening really proves that nothing is parked and that the scheduler reports nothing else. Today its "no moon parked" assertion filters on an event kind that does not exist, so it can never fail.

## Context
`tests/server/scheduler-frontier.test.mjs`, test "6 a failed opening is tried twice per unchanged expedition state", line 110, counts events of kind `moon.parked`. The server has no such event: parking a moon writes `moon.adrift` and opens a decision (`parkMoonOnly` in `src/server/commands/park.ts`). In this world there is no moon, so a frontier action that wrongly reached the loop's moon branch would write no `moon.adrift` either; it would leave a report whose message ends "…and could not park the moon: …", and a pass that threw would leave a report "a scheduler pass failed: …". The collected `reports` array is therefore where a wrong path shows. The implementation in `plan.ts` and `loop.ts` passed review: do not change it.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-frontier.test.mjs` | modify | only the assertions of test 6 |

### Do NOT touch
- `src/server/scheduler/plan.ts`, `src/server/scheduler/loop.ts` — reviewed and correct
- Tests 1 to 5 and 7 of the same file, and its helpers, except to add a helper test 6 needs
- Every other test, `tests/fixtures/**`, `tests/helpers.mjs`, `src/**`, `web/**`
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces
```js
// already in the test file
const events = (w) => w.g.db.all("events.since", { id: 0 }).map(rowToEvent);
// reports: the array startScheduler(w, reports) fills with { taskId, message }
// pending decisions: w.g.db.all("decisions.pending")   (as tests/server/scheduler-survey.test.mjs uses it)
// the event a parked moon writes: kind "moon.adrift"
```

## Constraints
- Tests import from `dist/` (`npm test` builds first). Do not import from another test.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
Both must exit 0; the first exits 1 today.
```
node -e "const s=require('node:fs').readFileSync('tests/server/scheduler-frontier.test.mjs','utf8');const bad=[];if(s.includes('moon.parked'))bad.push('still filters on moon.parked, an event kind that does not exist');if(!s.includes('moon.adrift'))bad.push('no moon.adrift assertion');if(!s.includes('decisions.pending'))bad.push('no pending-decision assertion');if(bad.length){console.error(bad.join('; '));process.exit(1)}"
```
```
npm test -- "tests/server/scheduler-frontier.test.mjs" "tests/server/scheduler-plan.test.mjs" "tests/server/scheduler-map.test.mjs"
```
If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns it outside.

### Behavioral criteria
Each is an assertion in test 6, made twice: after the first four passes, and again at the end of the test.
1. No event of kind `moon.adrift` exists.
2. No decision is pending (`w.g.db.all("decisions.pending").length === 0`).
3. Every collected report has `taskId: "frontier"` and a message starting `the scheduler could not open p1: `; that is, `reports.length` equals the number of such reports (2 at the first point, 4 at the end).
4. The text `moon.parked` no longer appears in the file.
5. The existing assertions of test 6 (two reports, no `system.created`, four in all after the stop is lifted) and every other test of the file are unchanged and pass.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- No change to `plan.ts` or `loop.ts`, and no new behaviour.
- Do not strengthen or rewrite the other tests.
- Do not update documentation.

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
