# TASK: scheduler-sends-surveys

## Meta
- **Task ID**: V1-SURVEYS.10
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: V1-SURVEYS.08
- **Estimated scope**: M
- **Model hint**: sol

## Objective
At the `roundabout` rung the scheduler sends a survey to every planet that is ready for one, finishes a survey that came back and was never recorded, reports a survey the limiter holds for fuel as a hold, and deals with a survey ship whose process died (set adrift, or recalled under a ground stop). At `verdicts` it only deals with dead survey ships. At `manual` nothing changes.

## Context
Surveys exist as a command (design: `docs/superpowers/specs/2026-11-29-v1-planning-design.md` §6): `sendSurvey` flies a survey ship (a voyage of role `plan`, scoped to a planet) and records what it charted; `planetActions` offers `"survey"`; `planetState(...).survey` says where a planet's survey stands. Today `planWithHolds` deliberately skips the `survey` action (a filter put in by task 7 with the comment that this task lifts it). `src/server/scheduler/plan.ts` decides and `loop.ts` acts; planet actions (`transfer`, `supply`) already have their own branch in the loop with their own failure rule (reported once per unchanged planet state, never a park), and surveys join that branch. Decisions already made: a planet whose tasks come by hand (`tasksFrom === "hand"`) is never surveyed by the scheduler, except to finish an unrecorded survey; a planet with any pending decision is left for the owner; a survey never refuels (`mayRefuel: false`). "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary: a survey ship **surveys** a planet and **charts** its moons; a ground stop is issued and lifted, a ship is **recalled**. The words `freighter` and `carrier` must not appear in anything this task adds (`tests/wording.test.mjs`).

Work in short steps. While iterating run only `tests/server/scheduler-survey.test.mjs`; run the full acceptance command once at the end.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-survey.test.mjs` | create | all behavioral criteria |
| `src/server/scheduler/plan.ts` | modify | planned survey actions and holds |
| `src/server/scheduler/loop.ts` | modify | executing them, the planet state key, a planet hold |
| `tests/server/survey-state.test.mjs` | modify | one test only, see Constraints |
| `tests/server/scheduler-plan.test.mjs` | modify | repair only, if it fails |
| `tests/server/scheduler-loop.test.mjs` | modify | repair only, if it fails |
| `tests/server/scheduler-foundations.test.mjs` | modify | repair only, if it fails |
| `tests/server/scheduler-traffic.test.mjs` | modify | repair only, if it fails |
| `tests/server/scheduler-transfers.test.mjs` | modify | repair only, if it fails |
| `tests/server/reconcile.test.mjs` | modify | repair only, if it fails |
| `tests/server/tree.test.mjs` | modify | repair only, if it fails |
| `tests/e2e/scheduler.test.mjs` | modify | repair only, if it fails |
| `tests/e2e/waterfall.test.mjs` | modify | repair only, if it fails |
| `tests/e2e/ground-stop.test.mjs` | modify | repair only, if it fails |
| `tests/e2e/ships.test.mjs` | modify | repair only, if it fails |
| `tests/e2e/fuel.test.mjs` | modify | repair only, if it fails |

### Do NOT touch
- `src/server/commands/survey.ts`, `src/server/commands/answer.ts`, `prompts/plan.md` — task 8 (landed); read them, do not change them
- `src/server/commands/survey-state.ts`, `src/server/commands/planets.ts`, `src/server/commands/system.ts` — task 7 (landed)
- `src/server/limiter/**`, `src/providers/**`, `src/config/**`, `src/db/**`, `src/core/**` — landed tasks / security-routed
- `src/server/http/**`, `src/server/commands/query.ts`, `src/cli/**`, `web/**` — tasks 11 and 12
- `tests/fixtures/**` — shared; import from them, do not edit them
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces

Existing, consumed unchanged:

```ts
// src/server/commands/survey.ts
export async function sendSurvey(g: Galaxy, input: {
  planetId: string; provider?: string; override?: boolean; surveyScript?: string;
  onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; onLaunched?: (voyageId: string) => void;
  timeoutMs?: number; recallPollMs?: number;
}): Promise<SurveyResult>;
// An unrecorded survey: sendSurvey records it with no flight (no ship, no provider, no limiter) and returns.
// It rejects with a Refusal before any launch when a survey cannot be sent.
export function parkStaleSurvey(g: Galaxy, input: { planetId: string }): { voyageId: string };   // voyage + ship adrift, a decision on the planet
export function recallStaleSurvey(g: Galaxy, input: { planetId: string }): { voyageId: string }; // under a stop: voyage recalled, ship released

// src/server/commands/planets.ts
export type PlanetAction = "transfer" | "supply" | "survey";
export function planetState(g: Galaxy, planetId: string): PlanetState;   // .survey: SurveyView, .tasksFrom: "survey" | "hand"
export function planetActions(g: Galaxy, planetId: string): PlanetAction[];   // [] under a ground stop

// src/server/commands/survey-state.ts
export type SurveyView = { status: "none" | "in_flight" | "charted" | "rejected" | "adrift"; voyage_id: string | null; /* … */ stale: boolean; unrecorded: boolean; rejectionsInARow: number };

// src/server/limiter/limiter.ts
export type Choice =
  | { kind: "fly"; provider: string; model?: string; reroutedFrom?: {…}; refuelFor?: {…} }
  | { kind: "held"; provider: string; reason: "dry" | "low"; until?: string; canRefuel?: {…} }
  | { kind: "none"; message: string };
export function chooseProvider(g: Galaxy, p: { role: Role | "plan"; tier: string | null; mayRefuel: boolean; requested?: string; override?: boolean; capacity?: Capacity }): Choice;
// with `capacity`, a "fly" has taken its slot from it

// src/server/http/runner.ts
export type VoyageRunner = {
  start(taskId: string, run: (o: { signal: AbortSignal; onLaunched: (voyageId: string) => void }) => Promise<unknown>):
    Promise<{ launched: true; voyageId: string } | { launched: false; result: unknown }>;
  report(f: { taskId: string; message: string }): void;
  tracks(voyageId: string): boolean;
  /* … */
};

// src/db/statements.ts
"voyages.planByPlanet":      "SELECT * FROM voyages WHERE planet_id = @planet_id AND role = 'plan' ORDER BY rowid"
"events.kindByPlanet":       "SELECT * FROM events WHERE kind = @kind AND planet_id = @planet_id ORDER BY id"
"decisions.pendingByTarget": "SELECT * FROM decisions WHERE status = 'pending' AND target_id = @target_id ORDER BY id"
// planets columns: mission, territory (JSON text), tasks_from, surveyed_event_id
```

Existing, in `src/server/scheduler/plan.ts` (current code, abridged):

```ts
export type PlannedAction = {
  action: "dock" | "park_stale" | "recall_stale" | "record_verdict" | "inspect" | "send" | "transfer" | "supply";
  taskId: string; first: boolean; provider?: string; model?: string; refuel?: true; planetId?: string;
};
export type Hold = { taskId: string; role: Role; provider: string; reason: "dry" | "low"; until?: string };
export type PlanCtx = { ownPid: number; tracks?: (voyageId: string) => boolean; busy?: ReadonlySet<string>; rung?: Rung };
export function planWithHolds(g: Galaxy, ctx: PlanCtx): { actions: PlannedAction[]; holds: Hold[] };
// per planet: nothing under a ground stop; with no stop, `transfer` / `supply` from planetActions (or from an open carry voyage);
// the line `for (const action of actions) if (action === "transfer" || action === "supply") planetPlanned.push(...)` is the filter this task replaces.
// `capacity` is built after the loops and handed to chooseProvider for every moon `send` / `inspect`.
```

Produced, in `src/server/scheduler/plan.ts`:

```ts
export type PlannedAction = {
  action: "dock" | "park_stale" | "recall_stale" | "record_verdict" | "inspect" | "send" | "transfer" | "supply"
        | "survey" | "park_stale_survey" | "recall_stale_survey";
  /* the other fields unchanged; the three new actions carry planetId, taskId "" and first false, and never provider/model/refuel */
};
export type Hold = { taskId: string; role: Role; provider: string; reason: "dry" | "low"; until?: string; planetId?: string };
// a survey hold: planetId set, taskId "", role "plan"
// PlanCtx.busy may also hold planet ids
```

`planWithHolds`, per planet that is not barren and has a stream (rung `manual` still returns nothing at all):
1. **Under a ground stop covering the planet**: only `recall_stale_survey`, when `planetState(...).survey.status === "in_flight"` and `survey.stale` (rungs `verdicts` and `roundabout`). Nothing else for the planet, as today.
2. **No stop, survey in flight and stale**: `park_stale_survey` (rungs `verdicts` and `roundabout`).
3. **`roundabout` only**, when the planet id is not in `ctx.busy`, `planetActions(g, planetId)` includes `"survey"`, and `decisions.pendingByTarget` for the planet id returns no row:
   - `survey.unrecorded` → planned at once as `survey`; no limiter is asked and no capacity is taken;
   - otherwise, `tasksFrom === "survey"` → the planet is a **survey candidate**; a `hand` planet is not.
4. `transfer` and `supply` are planned exactly as today (all rungs but `manual`).
5. Survey candidates, in planet order, go through `chooseProvider(g, { role: "plan", tier: null, mayRefuel: false, capacity })` **before any moon candidate** (so a survey takes its flight slot ahead of every delivery and customs run): `fly` → planned as `survey` (never with `provider`); `held` → a `Hold` `{ taskId: "", role: "plan", planetId, provider, reason, until? }`; `none` → nothing.
6. Order of the returned `actions`: every planet action ahead of every moon action, as today. Among planet actions: all transfers and supply runs (planet order), then all `park_stale_survey` / `recall_stale_survey` (planet order), then all `survey` actions (unrecorded ones and flying candidates together, planet order).

Produced, in `src/server/scheduler/loop.ts`:
- The loop's planet branch (today `transfer` / `supply`) also takes the three new actions. Each first appends `scheduler.acted` with the planet's scope (`system_id`, `planet_id`) and payload `{ action, planet_id, rung }`, as today.
- `survey` runs like a delivery: `busy.add(planetId)`, then `await runner.start(planetId, ({ signal, onLaunched }) => sendSurvey(g, { planetId, signal, onLaunched }).finally(() => { busy.delete(planetId); wake(); }))`; when `runner.start` rejects, `busy.delete(planetId)` and the error is rethrown to the planet branch.
- `park_stale_survey` → `parkStaleSurvey(g, { planetId })`; `recall_stale_survey` → `recallStaleSurvey(g, { planetId })`; both synchronous.
- A refusal or an error follows the existing planet rule unchanged (if the plan no longer asks for it: nothing; otherwise remembered under the planet's state key and reported once). Messages: `the scheduler could not send the survey for <planetId>: <message>`, `the scheduler could not set the survey ship of <planetId> adrift: <message>`, `the scheduler could not recall the survey ship of <planetId>: <message>`. No moon is parked and no decision is opened by the scheduler.
- `planetStateKey` gains, after what it has today: the planet's newest `plan` voyage id and status, the number of the planet's `survey.rejected` events, `surveyed_event_id`, the number of pending decisions whose target is the planet, and the planet's `mission`, `territory` and `tasks_from` (so an amendment makes a refused survey worth trying again).
- A planet hold is recorded by `recordHold` as `limiter.held` with the planet's scope and payload `{ planet_id, role: "plan", provider, reason, until? }`. It is written once: not again while the planet's newest `limiter.held` whose `payload.planet_id` is this planet has the same `provider`, `reason` and `until`, and no `voyage.launched` of role `plan` was appended for the planet after it. A moon hold is recorded exactly as today. The failure notice for a planet hold names the planet id where a moon's names the task id.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` importing from `dist/`. `npm test` builds first. No new dependencies. No real provider is called.
- Patterns to follow: `tests/server/scheduler-transfers.test.mjs` and `tests/server/scheduler-loop.test.mjs` (how `planWithHolds` is called with `{ ownPid: process.pid, rung }`, how `createScheduler` is given a real runner, how a test waits for an event); `tests/server/survey.test.mjs` (worlds `worldWithStreams([{ id: "a", survey: true, moons: [] }], patch)`; `chart(w, "a", tasks)` and `scriptSurvey` from `tests/fixtures/survey.mjs` script the fake provider's reply; `windowPools` / `reading` there show how a pool is made low or dry and how `w.g.now` is moved; a `plan` `voyage.launched` appended by hand with a dead `owner_pid` shows a dead survey ship).
- Every new test ends by checking that `rebuild` leaves `dumpProjections` byte-equal.
- Moon planning and the moon branch of the loop do not change in behaviour: no existing moon test may need an edit for that.
- **Editing existing tests** (only in the files listed under Touch, only these kinds; list each in the report):
  1. `tests/server/survey-state.test.mjs`, test "roundabout scheduler does not plan survey yet": it is retitled "roundabout scheduler plans the survey for a ready planet" and its assertion becomes that the actions for that planet deep-equal `[{ action: "survey", taskId: "", first: false, planetId: <the planet id> }]`. Nothing else in that file changes.
  2. A test in a repair-only file that fails because the scheduler at `roundabout` now surveys a moonless planet that has a territory: give that planet no territory (`territory: []`) or, where it is assigned through `assignPlanet`, `byHand: true`, whichever leaves what the test is about untouched. Do not change what the test asserts.
  If an existing test fails for any other reason, STOP and report BLOCKED naming it and the difference it prints.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/scheduler-*.test.mjs" "tests/server/survey-state.test.mjs" "tests/server/survey.test.mjs" "tests/server/reconcile.test.mjs" "tests/server/tree.test.mjs" "tests/e2e/scheduler.test.mjs" "tests/e2e/waterfall.test.mjs" "tests/e2e/ground-stop.test.mjs" "tests/e2e/ships.test.mjs"
```
The first Touch entry creates the new test file.

**Behavioral criteria** (each covered by a named test in `tests/server/scheduler-survey.test.mjs`):
1. "nothing is surveyed at manual or verdicts": a ready survey planet gives no `survey` action at either rung.
2. "at roundabout a ready survey planet is planned, a hand planet is not": the plan holds `{ action: "survey", taskId: "", first: false, planetId }` for the survey planet and nothing for a hand planet that has a territory and no moons.
3. "a dependent planet is planned only after its supply run": stream `b` depends on `a`; `b` is not planned for a survey while `a` has delivered nothing nor while its supplies are due; after the supply run it is.
4. "surveys take capacity ahead of first deliveries": with `scheduler.max_concurrent_ships: 1`, one ready survey planet and one moon awaiting its first delivery on another planet, the plan holds the `survey` and no `send`.
5. "a survey held for fuel is a hold, written once, and flies after the reset": with the plan provider's pool dry, `planWithHolds` returns a hold with `planetId`, `role: "plan"`, `taskId: ""` and no `survey` action; one scheduler pass writes one `limiter.held` with the planet's scope and `planet_id` in its payload; a second pass writes none; after `g.now` is moved past the reset the survey is planned.
6. "after one check rejection the scheduler sends a second survey; after two it sends none": after the second rejection a `survey_rejected` decision is pending and the plan holds no `survey` for the planet.
7. "concerns: none" and "a rate_limited decision: none": with a pending `territory_concern`, and with a pending `rate_limited` decision on the planet, no `survey` is planned.
8. "an unrecorded survey is finished at roundabout with every pool dry, on a hand planet too": the plan holds `survey` and no hold for a planet whose survey returned and was not recorded, for a `survey` planet and for a `hand` planet; a pass records it (one `planet.surveyed`), with no second `plan` voyage and no `limiter.*` event.
9. "a refused survey is reported once and tried again when the planet changes": a spec file `a.99.md` left in the tasks folder makes `sendSurvey` refuse; over two passes the runner gets exactly one report whose message starts `the scheduler could not send the survey for`; after the file is deleted and the planet amended (`amendPlanet`), the next pass sends the survey. No moon is parked and no decision opens.
10. "a dead survey ship is set adrift at verdicts and roundabout, recalled under a stop, and left alone at manual": plan `park_stale_survey` at both rungs with no stop; `recall_stale_survey` and nothing else for the planet under a stop; `[]` at manual. A pass executes each: adrift voyage, ship and a decision on the planet in the first case; `voyage.recalled` + `ship.released` and no decision in the second.
11. "a survey in flight in this process is neither planned again nor parked": while a survey started by the scheduler flies (a slow survey script), further passes plan no action for the planet.
12. "a pass at roundabout surveys the planet and then sends its first deliveries": through `createScheduler` with a real runner; `scheduler.acted` with `{ action: "survey", planet_id, rung: "roundabout" }` and the planet's scope precedes the survey's `voyage.launched`; the test waits for `moon.merged` on a charted task.
13. "planet actions are ordered: transfers and supply runs, then stale-survey actions, then surveys, all ahead of moon actions": one plan with a planet whose cargo is ready, a planet with a dead survey ship, a ready survey planet and a moon action.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- No HTTP command, CLI command, snapshot field or page change (tasks 11 and 12).
- Do not change `sendSurvey`, `planetActions`, `surveyView` or the limiter.
- Do not make the scheduler survey at `verdicts`, refuel a survey, or survey a `hand` planet that has no unrecorded survey.
- Do not update documentation (task 13).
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
