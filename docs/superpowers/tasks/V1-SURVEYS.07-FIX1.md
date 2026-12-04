# TASK: survey-state-fix1

## Meta
- **Task ID**: V1-SURVEYS.07-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
Three defects from the review of V1-SURVEYS.07. (1) `pendingPlanetTree` returns `reasoning: null` when the pending decision stores no reasoning, where its contract says `reasoning: string`. (2) No test checks that a survey that ended `out_of_fuel` after an earlier rejection leaves the survey `rejected`. (3) No test checks that a ground stop overrides a survey state other than `none`. After this task the function returns `""` in that case and three new tests cover the three points.

## Context
This is fix round 1 of V1-SURVEYS.07. Everything from the earlier rounds is already in this worktree and has passed review: do not redo, reformat or "improve" it. The read model, the state lines and `planetActions` are correct as they are; points 2 and 3 need tests only, and those tests pass against today's code. Point 1 is one expression in one function. `pendingTreeDecision` in `src/server/commands/decision.ts` (read it, do not change it) shows the wanted behaviour for a missing reasoning. The words `freighter` and `carrier` must not appear in anything added. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/survey-state.test.mjs` | modify | add the three tests below at the end of the file; change none of the 13 existing tests or helpers |
| `src/server/commands/survey-state.ts` | modify | `pendingPlanetTree` only: the returned `reasoning` |

### Do NOT touch
- `src/server/commands/planets.ts`, `src/server/commands/system.ts`, `src/server/scheduler/plan.ts`, `tests/fixtures/waterfall.mjs`, `tests/server/traffic-reads-cells.test.mjs`, `tests/server/transfer.test.mjs` — reviewed and accepted
- `surveyView` and the types in `src/server/commands/survey-state.ts` — reviewed and accepted
- `src/server/commands/decision.ts`, `src/server/commands/traffic.ts`, `src/db/**` — read only
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces

```ts
// src/server/commands/survey-state.ts — signature unchanged
/** A pending main_tree_changed decision whose target is the planet itself. */
export function pendingPlanetTree(g: Galaxy, planetId: string): { id: number; reasoning: string } | undefined;
// `reasoning` is ALWAYS a string: "" when the decision row's reasoning column is NULL
// (the column is nullable: a decision.opened payload may carry no reasoning).
```

Existing helpers in `tests/server/survey-state.test.mjs`, to be reused unchanged:

```js
stable(w)                           // rebuild leaves dumpProjections byte-equal
launch(w, stream, ownerPid?)        // appends voyage.launched (role "plan"); returns { planetId, shipId, shipName, voyageId }
returned(w, run)                    // voyage.returned + ship.released (outcome "docked")
reject(w, run, kind, findings)      // returned(w, run) + survey.rejected { voyage_id, kind, findings }
// already imported: append, planetState, planetActions, surveyView, pendingPlanetTree, stopTraffic, worldWithStreams
```

Events the new tests append by hand, each with scope `system_id: w.systemId, planet_id: run.planetId`, plus `voyage_id: run.voyageId, ship_id: run.shipId` on voyage and ship events:
- `voyage.out_of_fuel` payload `{ reason: "test", details: "test" }`, then `ship.released` payload `{ voyage_id, outcome: "out_of_fuel" }` (as the existing test "out of fuel and recalled surveys preserve prior state" does)
- `voyage.adrift` payload `{ reason: "lost_signal", details: "far away" }`, then `ship.adrift` payload `{ voyage_id, outcome: "adrift" }`
- `planet.surveyed` payload `{ voyage_id, tasks: [], overview_path: ".nexus/d.md" }` (no voyage or ship id in its scope)
- `decision.opened` payload `{ kind: "main_tree_changed", target_kind: "planet", target_id: <planet id> }` — no `reasoning` key
- a planet stop: `stopTraffic(w.g, { target: "planet", id: <planet id> })`

## Constraints
- The three test titles are exact (the acceptance command looks for them).
- Each new test builds its own world with `worldWithStreams`, cleans up in `finally`, and ends with `stable(w)`.
- No existing test, helper or import line is changed, except adding an import if one is needed.
- No new dependencies. No real provider is called.

## Acceptance

**Test command (must exit 0):**
```bash
node -e "const s=require('node:fs').readFileSync('tests/server/survey-state.test.mjs','utf8');for(const t of ['out of fuel after a rejection leaves the survey rejected','ground stop overrides an adrift, a rejected, an in-flight and a charted survey','pendingPlanetTree gives an empty reasoning when the decision stores none'])if(!s.includes(t)){console.error('missing test: '+t);process.exit(1)}" && npm test -- "tests/server/survey-state.test.mjs"
```
It fails today (the titles are missing, and the third test fails against today's code). When done: 16 tests, 16 pass.

**Behavioral criteria** (each covered by the named test in `tests/server/survey-state.test.mjs`):
1. Test `out of fuel after a rejection leaves the survey rejected`: one survey planet `a` with no moons. A first voyage is rejected with kind `check`, findings `["still bad"]`. A second voyage is launched and ends `voyage.out_of_fuel` + `ship.released`. Then `surveyView`: status `rejected`, `voyage_id` is the FIRST voyage's id, kind `check`, findings `["still bad"]`, `rejectionsInARow` 1; `planetState(...).line` is `survey rejected: still bad`; `planetActions` is `["survey"]`.
2. Test `ground stop overrides an adrift, a rejected, an in-flight and a charted survey`: four survey planets `a`, `b`, `c`, `d`, none with moons. `a`: a voyage launched, then adrift (`lost_signal`). `b`: a voyage rejected, kind `check`, findings `["bad"]`. `c`: a voyage launched and left flying. `d`: a voyage returned, then `planet.surveyed`. Before any stop, assert each planet's survey status, line and actions: `a` `adrift` / `survey adrift: lost_signal` / `["survey"]`; `b` `rejected` / `survey rejected: bad` / `["survey"]`; `c` `in_flight` / `survey in flight (<ship name>)` / `[]`; `d` `charted` / `no moons assigned` / `[]`. Issue a planet stop on each of the four. Then for each planet: the survey status is unchanged, the line is `ground stop`, `planetActions` is `[]`.
3. Test `pendingPlanetTree gives an empty reasoning when the decision stores none`: one survey planet; a `decision.opened` for the planet with no `reasoning` in its payload; `pendingPlanetTree(w.g, planetId)` deep-equals `{ id: <the id of the planet's pending decision, read with "decisions.pendingByTarget">, reasoning: "" }`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- Do not change `surveyView`, the state lines, `planetActions`, the scheduler filter or the fixture.
- Do not strengthen, rename or reorder the 13 existing tests.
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
