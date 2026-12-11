# DELTA SPEC — TASK: frontier-steps-FIX1

## Meta
- **Task ID**: FRONTIER-COURSE.02 (fix round 1)
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: round 0's uncommitted work in the worktree
- **Estimated scope**: S
- **Model hint**: sol

## Objective
Two new test files do not cover what the spec's Acceptance requires. `tests/server/course-apply.test.mjs` tests two of the eleven findings of criterion 9, half of criterion 8 and half of criterion 11. `tests/db/steps.test.mjs` has vacuous checks for criteria 4 and 5 and no rebuild check. Add the missing tests. The source code is correct and must not change.

## Context
The reviewer ran every case below against the current build and each passed with exactly the strings given, so every new assertion is expected to pass with no source change. If one fails, STOP and report BLOCKED with the failing assertion; do not edit source to make it pass.

## Files
### Touch
| Path | Action | Notes |
|---|---|---|
| `tests/server/course-apply.test.mjs` | modify | add tests; keep the three existing tests |
| `tests/db/steps.test.mjs` | modify | strengthen criteria 4 and 5; add the rebuild check |

### Do NOT touch
- Everything else. In particular: every file under `src/`, `tests/server/frontier.test.mjs` (already amended by the controller), every other test file, `tests/fixtures/**`, `tests/helpers.mjs`, the spec, `.lanes/**`, `package.json`, `package-lock.json`.
- Standing exclusions: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`, `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`.

## Interfaces
Unchanged. Helpers available to the tests:
- `sight(w, id, extra)` and `sentWorld(ids)` from `tests/fixtures/frontier.mjs`.
- An opened prospect is made the way `tests/server/frontier.test.mjs` does it (lines 34 and 168): `appendAll` of a `system.created` event carrying `prospect_id`, then `prospect.opened` with that system's id. Copy that small helper into the test file; do not import from another test file.

## Constraints
- Tests import from `dist/`. Every test ends with the rebuild check (`dumpProjections` byte-equal after `rebuild`) and `w.cleanup()`. `steps.test.mjs` currently does not; both of its tests must.
- "No trace" means `w.g.db.get("events.maxId").id` and `dumpProjections(w.g.db)` are both as before.
- Leave the work uncommitted.

## Acceptance
### Test commands (run in this order; both must exit 0)
```
node -e "const fs=require('node:fs');const s=fs.readFileSync('tests/server/course-apply.test.mjs','utf8');const t=fs.readFileSync('tests/db/steps.test.mjs','utf8');const need=[/prospect p9: sector .closed. is closed/,/prospect p9: unknown prospect .zz./,/has been dropped/,/would create a cycle/,/it is a system now/,/order: prospect .p1. is no longer on the frontier/,/expedition: unknown prospect .zz./,/expedition: prospect .p2. builds on .p1., which is not landed and not in this expedition/,/expedition: expedition .E-1. is out: one expedition at a time/];const miss=need.filter((r)=>r.test(s)===false).map(String);if(/rebuild\(/.test(t)===false)miss.push('tests/db/steps.test.mjs: no rebuild check');if(miss.length){console.error('missing:\n'+miss.join('\n'));process.exit(1)}"
```
```
npm test -- "tests/db/steps.test.mjs" "tests/server/course-apply.test.mjs"
```
The first command fails now (exit 1; confirmed by the reviewer).

### Behavioral criteria
`tests/server/course-apply.test.mjs`: each finding below is asserted as the whole result of `courseFindings` (`deepEqual` to a one-element array), followed by the no-trace check.
1. A new prospect `p9` in a closed sector `closed`: `prospect p9: sector 'closed' is closed`.
2. A new prospect `p9` with `buildsOn: ["zz"]`: `prospect p9: unknown prospect 'zz'`.
3. A new prospect `p9` building on a dropped prospect `gone`: `prospect p9: prospect 'gone' has been dropped`.
4. Two recorded prospects `a` and `b` amended in one course to build on each other: `prospect b: prospect 'a' would create a cycle`.
5. A purpose amendment of an open prospect `sys`: `prospect sys: prospect 'sys' cannot change its purpose or dependencies; it is a system now: amend the system's planets instead`.
6. In `sentWorld(["p1", "p2"])`, order `["p1"]`: `order: prospect 'p1' is no longer on the frontier`.
7. An expedition of `["zz"]`: `expedition: unknown prospect 'zz'`.
8. With `p2` building on `p1` and neither in an expedition, an expedition of `["p2"]`: `expedition: prospect 'p2' builds on 'p1', which is not landed and not in this expedition`.
9. In `sentWorld(["p1", "p2"])` with a further sighted `p3`, an expedition of `["p3"]`: `expedition: expedition 'E-1' is out: one expedition at a time`.
10. Spec criterion 8, completed. After applying a course that amends a recorded sector with `title: ""` and a new goal, the sector's title is unchanged and its goal is new. For a recorded prospect with a non-empty `builds_on`, amended with `purpose: ""`, `sector: null`, `buildsOn: undefined` and a new title: the title is new, the purpose is unchanged, `sector_id` is null and `builds_on` is unchanged.
11. Spec criterion 11, completed. After a `courseFindings` call that returns findings, `maxId` and `dumpProjections` are as before.

`tests/db/steps.test.mjs`:

12. Spec criterion 4: `trySteps` with no refusal, where at least one step returns a real event (for example `sector.added`), returns `[]` and leaves no trace.
13. Spec criterion 5: a step that returns a real event runs before the step whose throw `refusal` maps to `null`; the error is rethrown and there is no trace.
14. Both tests end with the rebuild check before `w.cleanup()`.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Any change under `src/`. Any change to an existing test other than the two files above.
- Rewriting or removing the three existing tests in `course-apply.test.mjs`.
- Do not fix unrelated failing tests; report them.

## Report Format
```
STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
```
