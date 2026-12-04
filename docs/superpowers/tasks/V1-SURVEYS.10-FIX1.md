# TASK: scheduler-sends-surveys-fix1

## Meta
- **Task ID**: V1-SURVEYS.10-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: sol

## Objective
`tests/server/scheduler-survey.test.mjs` passes on wrong code in two places, and leaves out assertions the parent spec's criteria name:
- A scheduler that plans a survey for a planet in `ctx.busy` passes every test.
- A scheduler that orders planet actions by planet instead of by kind passes every test.
- The planet hold's `system_id`, its payload and a `dry` pool are not asserted.
- The `survey_rejected` decision, "exactly one `planet.surveyed`", the adrift ship, `voyage.recalled` and `ship.released`, and the `scheduler.acted` payload are not asserted.

After this round each of these is asserted. The production code is already correct: every assertion below is true of the code as it stands.

## Context
This is fix round 1 of V1-SURVEYS.10 (tests only). Round 0 is committed in this worktree and was reviewed: `src/server/scheduler/plan.ts` and `src/server/scheduler/loop.ts` are correct and must not change. The reviewer confirmed, with throwaway tests outside the repo, that every assertion listed here passes against the current `plan.ts` and `loop.ts`. If one fails, the test is written wrong: do not change the source; STOP and report BLOCKED with the printed difference. Helpers already in the file (`ready`, `ctx`, `events`, `stable`, `until`, `strand`, `onePass`, `closePass`) are to be reused. Run only this file while iterating. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-survey.test.mjs` | modify | three new tests; added assertions in five existing ones |

### Do NOT touch
- `src/server/scheduler/plan.ts`, `src/server/scheduler/loop.ts`: reviewed and correct; no change of any kind.
- `tests/server/survey-state.test.mjs` and every other test file, including the parent spec's repair-only files.
- `tests/fixtures/**`, everything under `src/**`, `web/**`, `prompts/**`, `docs/**`.
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
No interface changes. New tests, with exact titles:

1. `"a planet in busy is not planned for a survey"`
   - World: `worldWithStreams([ready("a"), ready("b")])`.
   - `planWithHolds(w.g, ctx("roundabout")).actions.map((x) => x.planetId)` deep-equals `[planetOf("a"), planetOf("b")]`.
   - With `ctx("roundabout", { busy: new Set([planetOf("a")]) })` it deep-equals `[planetOf("b")]`.
   - Then make b's survey unrecorded with the same three hand-appended events the test "an unrecorded survey is finished…" uses (`voyage.launched` with `owner_pid: process.pid`, `voyage.returned` with `report: { status: "CHARTED", raw }`, `ship.released` with outcome `docked`).
   - With `busy: new Set([planetOf("b")])` the plan deep-equals `[planetOf("a")]`; with no busy it deep-equals `[planetOf("a"), planetOf("b")]`.

2. `"planet actions are grouped by kind whatever the planet order"`
   - World, in this order: `[ready("s1"), ready("dead1"), { id: "moon", moons: [{ id: "M1" }] }, { id: "cargo", moons: [{ id: "C1" }] }, ready("dead2"), ready("s2")]`.
   - `await landMoon(w, "C1")`; `strand(w, "dead1")`; `strand(w, "dead2")`.
   - `planWithHolds(w.g, ctx("roundabout")).actions.map((x) => [x.action, x.planetId ?? x.taskId])` deep-equals `[["transfer", cargo], ["park_stale_survey", dead1], ["park_stale_survey", dead2], ["survey", s1], ["survey", s2], ["send", "M1"]]`, where the names are planet ids.

3. `"a survey held on a dry pool is a hold and is written again only when the reset time changes"`
   - World: `worldWithStreams([ready("a")], (c) => { c.providers.fake.pool = { kind: "window", reserve_floor: 0.2 }; })`.
   - `until1 = new Date(w.g.now() + 600_000).toISOString()`; append `{ kind: "fuel.exhausted", provider: "fake", payload: { until: until1, voyage_id: "x" } }`.
   - `planWithHolds(w.g, ctx("roundabout"))` deep-equals `{ actions: [], holds: [{ taskId: "", role: "plan", planetId, provider: "fake", reason: "dry", until: until1 }] }`; at `verdicts` it deep-equals `{ actions: [], holds: [] }`.
   - Set the level to `roundabout`, run `onePass`, let further passes run (sleep, then `settled()`): exactly one `limiter.held`, whose `[system_id, planet_id, payload]` deep-equals `[w.systemId, planetId, { planet_id: planetId, role: "plan", provider: "fake", reason: "dry", until: until1 }]`.
   - Append a second `fuel.exhausted` with `until2 = new Date(w.g.now() + 1_200_000).toISOString()`; after the passes settle there are exactly two `limiter.held`, the second with `payload.until === until2`, and no `voyage.launched` at all.

Assertions added to existing tests (titles unchanged, nothing removed):

4. "a survey held for fuel is a hold, written once, and flies after the reset": the one `limiter.held` has `[system_id, planet_id, payload]` deep-equal to `[w.systemId, planetId, { planet_id: planetId, role: "plan", provider: "fake", reason: "low", until: reset }]`. Change `w.g.now` to return a number (`() => Date.parse(reset) + 1`); `Galaxy.now` is `() => number`.
5. "after one check rejection the scheduler sends a second survey; after two it sends none": `w.g.db.all("decisions.pendingByTarget", { target_id: planetId }).map((d) => d.kind)` deep-equals `[]` after the first rejection and `["survey_rejected"]` after the second.
6. "an unrecorded survey is finished at roundabout with every pool dry, on a hand planet too": after `planet.surveyed` appears, let the passes settle, then assert exactly one `planet.surveyed` event.
7. "a dead survey ship is set adrift at verdicts and roundabout, recalled under a stop, and left alone at manual":
   - Adrift case: `w.g.db.get("ships.byId", { id: dead.shipId }).status === "adrift"`.
   - Stop case: the plan at `roundabout` also deep-equals the single `recall_stale_survey` action.
   - Stop case, after the pass: exactly one `voyage.recalled` event and exactly one `ship.released` with `payload.outcome === "recalled"`.
8. "a pass at roundabout surveys the planet and then sends its first deliveries": `acted.payload` deep-equals `{ action: "survey", planet_id: w.planetOf("a"), rung: "roundabout" }`.

## Constraints
- Node ≥ 22.13; `node --test` `.mjs` files importing from `dist/`; `npm test` builds first. No new dependencies, no real provider.
- Every new test ends with `stable(w)` (the rebuild check) and cleans its world up in `finally`. A scheduler started by a test is closed with `closePass` in `finally`.
- No existing assertion is removed or weakened; the 14 existing titles stay as they are.
- The words `freighter` and `carrier` must not appear.
- If any assertion above fails against the current source, STOP and report BLOCKED with the printed difference. Do not edit `src/`.

## Acceptance

**Test commands (each must exit 0; run them one after the other):**
```bash
node -e "const s=require('node:fs').readFileSync('tests/server/scheduler-survey.test.mjs','utf8');for(const t of ['a planet in busy is not planned for a survey','a survey held on a dry pool is a hold and is written again only when the reset time changes','planet actions are grouped by kind whatever the planet order'])if(!s.includes(t)){console.error('missing test: '+t);process.exit(1)}"
```
```bash
npm test -- "tests/server/scheduler-survey.test.mjs" "tests/server/survey-state.test.mjs"
```
The first fails today (the reviewer ran it: `missing test: a planet in busy is not planned for a survey`, exit 1).

**Behavioral criteria:** items 1–8 under Interfaces, each in the named test.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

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
