# TASK: highways-rung-scheduler-draws-the-map-fix1

## Meta
- **Task ID**: V1-MAP.09-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
`tests/server/scheduler-map.test.mjs` asserts everything the parent spec's criteria 2, 3, 5, 6, 8 and 10 ask for. Round 0 left the gaps listed below; after this round each is an assertion.

## Context
This is fix round 1 of V1-MAP.09, tests only. Round 0 is committed in this worktree. The production code (`src/server/scheduler/plan.ts`, `loop.ts`, `src/server/commands/config.ts`) is believed correct. Every assertion below should be true of the code as it stands. If one fails, the test is probably written wrong; if you are sure the code is wrong, do not change it: STOP and report BLOCKED with the printed difference. Run only this file while iterating. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-map.test.mjs` | modify | added assertions and cases in tests 2, 3, 5, 6, 8 and 10; nothing removed |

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
No interface changes. The additions, by the parent spec's criterion (the 10 test titles stay; a criterion may be split over a second test whose title starts with the same number, for example `"5b. …"`):

1. **Criterion 2.** Two more systems that are never drawn at `highways`: one whose `map_from` is NULL (append `system.created` without the key, as `tests/db/migration-007.test.mjs` does) and one whose brief is empty or only spaces. For each: `planWithHolds` at `highways` returns no action and no hold naming that system.
2. **Criterion 3.** With a map waiting for approval: nothing is planned for the system at `verdicts`, `roundabout` and `highways` (three assertions), and one scheduler pass at `highways` writes no event (the highest event id is the same before and after).
3. **Criterion 5.** The hold comes from a real wall hit: the map script is `{ name: "wall", role: "map", steps: [{ error: { classification: "rate_limited", message: "usage limit reached", resets_in_ms: 200 } }] }`, `drawMap` (from `dist/server/commands/map.js`) is awaited and returns outcome `out_of_fuel`; then `planWithHolds` at `highways` gives no action for the system and one hold `{ taskId: "", role: "map", systemId, provider: "fake", reason: "dry" }` (compare those five keys). The existing assertions (one `limiter.held` over two passes, `draw_map` after `w.g.now` moves past the reset) follow from that state.
4. **Criterion 6.** One case each for a pending `map_questions` and a pending `map_failed` on the system (reach them the way `tests/server/map.test.mjs` and `tests/server/map-recovery.test.mjs` do, or append `decision.opened` with `target_kind: "system"`): no `draw_map` at `highways`. And on a half-assigned approved map with a pending decision on the system, `finish_map` is still planned.
5. **Criterion 8.** `fail_stale_map` is planned at `verdicts`, `roundabout` and `highways` (three assertions) and not at `manual`. A drawing left open by a live process other than this one (owner pid `process.ppid`) plans nothing at any rung and a pass writes no event.
6. **Criterion 10.** `atLeast` over all sixteen pairs of the four rungs: true exactly when the first is the second or higher. The comparison of `highways` with `roundabout` asserts first that the `roundabout` plan is not empty. In this file too: `setAutomationLevel(w.g, { level: "highways" })` leaves `"highways"` as `automation.level` in the config file on disk, and `setAutomationLevel(w.g, { level: "autopilot" })` throws.

## Constraints
- Node ≥ 22.13; `node --test` `.mjs` files importing from `dist/`; `npm test` builds first. No new dependencies, no real provider.
- Use the helpers the file already has; every test keeps ending with the rebuild byte-equality check and the world's cleanup.
- No existing assertion is removed or weakened; the 10 existing titles stay.
- One statement per line in what you add (the reviewer has to read it).
- The words `freighter` and `carrier` must not appear; in test titles never say survey, chart, adrift, planned, hold or pause of a map.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test commands (each must exit 0; run them one after the other):**
```bash
node -e "const s=require('node:fs').readFileSync('tests/server/scheduler-map.test.mjs','utf8');for(const t of ['resets_in_ms','map_questions','process.ppid','autopilot'])if(!s.includes(t)){console.error('missing: '+t);process.exit(1)}"
```
```bash
npm test -- "tests/server/scheduler-map.test.mjs"
```

**Behavioral criteria:** items 1–6 under Interfaces, each asserted in `tests/server/scheduler-map.test.mjs`; every test of the file passes.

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

## Amendments

### A1 — 2026-12-05 — accepted deviation
- **Original sha256**: a808b1b3bd8a4bd24849f9b30ded2fade1b5c1c77a42b6c91ada6e1738a4dfa5
- **Verdict ref**: APPROVE, V1-MAP.09-FIX1 (reviewed with V1-MAP.09), lanes-reviewer
- **Deviation**: test 3's body and test 8's first line were reformatted to one statement per line although the spec puts reformatting out of scope.
- **Reason accepted**: items 2 and 5 add assertions inside those lines; every earlier assertion is still there.
- **Affected paths**: `tests/server/scheduler-map.test.mjs`
- **Acceptance criteria**: unchanged

### A2 — 2026-12-05 — accepted deviation
- **Original sha256**: a808b1b3bd8a4bd24849f9b30ded2fade1b5c1c77a42b6c91ada6e1738a4dfa5
- **Verdict ref**: APPROVE, V1-MAP.09-FIX1 (reviewed with V1-MAP.09), lanes-reviewer
- **Deviation**: test 5's two hand-appended `fuel.exhausted` setup lines were removed ("nothing removed") and replaced by a real wall hit through `drawMap`.
- **Reason accepted**: item 3 requires the real wall hit; the removed lines were setup, and no assertion was removed or weakened.
- **Affected paths**: `tests/server/scheduler-map.test.mjs`
- **Acceptance criteria**: unchanged

### A3 — 2026-12-05 — accepted deviation
- **Original sha256**: a808b1b3bd8a4bd24849f9b30ded2fade1b5c1c77a42b6c91ada6e1738a4dfa5
- **Verdict ref**: APPROVE, V1-MAP.09-FIX1 (reviewed with V1-MAP.09), lanes-reviewer
- **Deviation**: item 4's "`finish_map` is still planned with a decision pending" is asserted in test 7, not test 6; item 6's "the roundabout plan is not empty" is `assert.notDeepEqual(plan, { actions: [], holds: [] })`.
- **Reason accepted**: both are asserted and meet the items as worded. The reviewer confirmed the `roundabout` plan there is two `survey` actions and no holds.
- **Affected paths**: `tests/server/scheduler-map.test.mjs`
- **Acceptance criteria**: unchanged
