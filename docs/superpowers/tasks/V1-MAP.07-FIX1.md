# TASK: map-read-model-and-actions-fix1

## Meta
- **Task ID**: V1-MAP.07-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
`tests/server/map-state.test.mjs` asserts everything the parent spec's criteria 4, 6, 7, 9 and 11 ask for, and every state it reaches is checked with its `mapLine`. Round 0 left six gaps, which its own report lists; after this round each is an assertion.

## Context
This is fix round 1 of V1-MAP.07, tests only. Round 0 is committed in this worktree. The production code (`src/server/commands/map-state.ts`, `src/server/commands/system.ts`) is believed correct: the controller ran 36 tests of the commands built on top of it and all pass. Every assertion below should be true of the code as it stands. If one fails, the test is probably written wrong; if you are sure the code is wrong, do not change it: STOP and report BLOCKED with the printed difference. Run only this file while iterating. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/map-state.test.mjs` | modify | added assertions in tests 4, 5, 6, 7, 8, 9 and 11; nothing removed |

### Do NOT touch
- Everything under `src/**`: no change of any kind.
- Every other test file, `tests/fixtures/**`, `web/**`, `prompts/**`, `docs/**`.
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
No interface changes. The additions, by the parent spec's criterion (the 14 test titles stay as they are; a criterion may be split over a second test with a title that starts with the same number, for example `"6b. …"`, when that reads better than a longer test):

1. **Criterion 4.** After two check rejections in a row (`rejectionsInARow` 2), append `map.set_aside` with outcome `redrawn`: `rejectionsInARow` is 0, the status is `none` and the line is `no map yet`.
2. **Criterion 6.** On a system whose newest map fact is a check rejection with the finding `F1`: launch a drawing and end it with `voyage.out_of_fuel`. The view still reads status `rejected` with findings `["F1"]`, `ended` is `"out_of_fuel"`, and the line is `map rejected: F1`. The same with `voyage.recalled`: `ended` is `"recalled"`. A drawing launched after it reads `drawing` with `ended` null.
3. **Criterion 7.** For the approved view assert the streams in order with their stages by deep-equal (for example `[["a", 1], ["b", 2]]` from `view.streams.map((s) => [s.id, s.stage])`), each stream's `mission`, `territory`, `dependsOn` and `provides` as given in the `map.approved` event, the `overview`, and `voyage_id`.
4. **Criterion 9.** A docked drawing that a `map.drawn` event names in `payload.voyage_id` is not `unrecorded` (the status is `ready`).
5. **Criterion 11.** `clearMapTrouble(g, systemId, "redrawn")` on a system with two failed drawings (the older first) and two pending map decisions: assert the returned events by deep-equal on `{ kind, voyage_id, payload }`: first the two `voyage.superseded` events with the two voyage ids, oldest first, and payload `{}`; then the two `decision.resolved` events with payloads `{ decision_id: <id>, outcome: "redrawn" }` in id order. Every returned event carries `system_id`.
6. **Every state has its line.** In tests 4 to 9, wherever the test asserts a status after a new event, it also asserts `mapLine(view)` for that state. In particular: test 5 (`the drawing failed: <reason>` for the failed drawing, `map ready for approval` once a later `map.drawn` wins), test 6 (`no map yet` for a new system whose drawing ran out of fuel), test 8 (`no map yet` after a discard, and `drawing the map (fake)` once a drawing is launched after it), test 9 (`no map yet` while the reply is unrecorded).

## Constraints
- Node ≥ 22.13; `node --test` `.mjs` files importing from `dist/`; `npm test` builds first. No new dependencies, no real provider.
- Use the helpers the file already has; every test keeps ending with the rebuild byte-equality check and the world's cleanup.
- No existing assertion is removed or weakened; the 14 existing titles stay.
- One statement per line in what you add (the reviewer has to read it).
- The words `freighter` and `carrier` must not appear; in test titles never say survey, chart, adrift, planned, hold or pause of a map.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test commands (each must exit 0; run them one after the other):**
```bash
node -e "const s=require('node:fs').readFileSync('tests/server/map-state.test.mjs','utf8');for(const t of ['map rejected: F1','s.stage','outcome: \"redrawn\"'])if(!s.includes(t)){console.error('missing: '+t);process.exit(1)}"
```
```bash
npm test -- "tests/server/map-state.test.mjs"
```
The first fails today when the file lacks those assertions.

**Behavioral criteria:** items 1–6 under Interfaces, each asserted in `tests/server/map-state.test.mjs`; every test of the file passes.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree. Do not run a bare `npm test`: the controller runs the full suite once, at review.

## Out of Scope
- Any change to `src/`, or to a test file other than the one under Touch.
- Refactoring or reformatting the existing tests.
- Documentation.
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
