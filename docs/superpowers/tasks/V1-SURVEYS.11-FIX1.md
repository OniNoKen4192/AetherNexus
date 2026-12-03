# TASK: survey-http-cli-snapshot-fix1

## Meta
- **Task ID**: V1-SURVEYS.11-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
`tests/http/survey-commands.test.mjs` passes on wrong code, or says less than the parent spec's criteria, in four places:
- A `setRoleOrder` that never writes the `plan` order passes every test: "config.roles reorders plan" posts the one-provider order the role already has.
- In "planet.amend changes the territory and where tasks come from" the planet is made a hand planet before `territory: []` is sent, so "the planet then reads hand" cannot fail.
- The moon half of the decision.answer test does not assert the whole response.
- `waitFor` gives up after 5 s; inside the parent acceptance run the wait already takes about half of that, so a loaded machine can fail it.

After this round each of these is asserted or fixed. The production code is already correct: every assertion below is true of the code as it stands.

## Context
This is fix round 1 of V1-SURVEYS.11 (tests only). Rounds 0 and CONT1 are in this worktree and were reviewed: everything under `src/` is correct and must not change. The reviewer confirmed, with throwaway tests outside the repo, that every assertion listed here passes against the current code, and that the first new test fails when the plan order is not written. If one fails, the test is written wrong: do not change the source; STOP and report BLOCKED with the printed difference. Run only this file while iterating. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/survey-commands.test.mjs` | modify | two new tests; one added assertion; the `waitFor` deadline |

### Do NOT touch
- Everything under `src/**`: reviewed and correct; no change of any kind.
- `tests/cli/survey.test.mjs`, `tests/http/reads.test.mjs` and every other test file, including the parent spec's repair-only files.
- `tests/fixtures/**`, `tests/http/helpers.mjs`, `web/**`, `prompts/**`, `docs/**`.
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
No interface changes. Two new tests, with exact titles:

1. `"config.roles writes a new plan order to a file whose roles block names no plan"`
   - World: `startStreams([], (config) => { config.providers.planner = structuredClone(config.providers.fake); config.roles = { implement: ["fake"], review: ["fake", "planner"] }; })`.
   - `file` is `path.join(x.w.dir, ".nexus", "config.json")`. Before the command: `JSON.parse(fs.readFileSync(file, "utf8")).roles.plan` is `undefined`, and the snapshot's `roles.plan` deep-equals `["fake", "planner"]`.
   - POST `config.roles` `{ role: "plan", order: ["planner", "fake"] }` answers 200, and `response.json.result.roles` deep-equals `{ implement: ["fake"], review: ["fake", "planner"], plan: ["planner", "fake"] }`.
   - Afterwards the snapshot's `roles` deep-equals that same object, and so does `JSON.parse(fs.readFileSync(file, "utf8")).roles`.
   - POST `config.roles` `{ role: "plan", order: ["planner"] }` answers 409 and its `error` matches `/order must contain exactly the providers listed for 'plan': planner, fake/`.

2. `"planet.amend with an empty territory turns a survey planet into a hand planet"`
   - World: `startStreams([{ id: "a", survey: true, moons: [] }])`.
   - Before: the snapshot's planet has `state.tasksFrom === "survey"` and `actions` deep-equal to `["survey"]`.
   - POST `planet.amend` `{ planetId, territory: [] }` (no `tasksFrom`) answers 200; `result.territory` deep-equals `[]` and `result.tasksFrom === "hand"`.
   - Afterwards the snapshot's planet has `state.territory` deep-equal to `[]`, `state.tasksFrom === "hand"` and `actions` deep-equal to `[]`.
   - POST `planet.amend` `{ planetId, tasksFrom: "survey" }` answers 409 and its `error` matches `/a planet with no territory gets its tasks by hand/`.

Changes to existing tests (titles unchanged, nothing removed):

3. "decision.answer with mine on a planet's tree question records the survey; decision.answer still answers a moon's question": after the moon's answer, add `assert.deepEqual(moon.json.result, { moonStatus: "audited", parked: false })`.
4. The `waitFor` helper's deadline becomes 60000 ms (it is 5000 today). Nothing else in the helper changes.

## Constraints
- Node ≥ 22.13; `node --test` `.mjs` files importing from `dist/`; `npm test` builds first. No new dependencies, no real provider.
- Each new test closes its world in `finally` (`await x.close()`), as the other tests of the file do.
- No existing assertion is removed or weakened; the 10 existing titles stay as they are; "config.roles reorders plan" and "planet.amend changes the territory and where tasks come from" stay as they are.
- The words `freighter` and `carrier` must not appear.
- If any assertion above fails against the current source, STOP and report BLOCKED with the printed difference. Do not edit `src/`.

## Acceptance

**Test commands (each must exit 0; run them one after the other):**
```bash
node -e "const s=require('node:fs').readFileSync('tests/http/survey-commands.test.mjs','utf8');for(const t of ['config.roles writes a new plan order to a file whose roles block names no plan','planet.amend with an empty territory turns a survey planet into a hand planet','moonStatus'])if(!s.includes(t)){console.error('missing: '+t);process.exit(1)}"
```
```bash
npm test -- "tests/http/survey-commands.test.mjs"
```
The first fails today (the reviewer ran it: `missing: config.roles writes a new plan order to a file whose roles block names no plan`, exit 1).

**Behavioral criteria:** items 1–4 under Interfaces, each in the named test; the file has 12 tests and all pass.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- Any change to `src/`, or to a test file other than the one under Touch.
- Refactoring, splitting or reformatting the existing tests.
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
