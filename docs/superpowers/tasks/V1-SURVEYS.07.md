# TASK: survey-state-lines-and-action

## Meta
- **Task ID**: V1-SURVEYS.07
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: V1-SURVEYS.06
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Every read of an assigned planet says what its survey state is (`none`, `in_flight`, `charted`, `rejected`, `adrift`), the planet's one state line gains the survey lines, and the planet offers the action `survey` exactly when a survey can be sent to it.

## Context
Surveys are coming (design: `docs/superpowers/specs/2026-11-29-v1-planning-design.md` §4.1, §6, §7): a survey ship (a voyage of role `plan`, scoped to a planet, no moon) reads a planet's code and charts its tasks. Task 1 of the plan has landed: such voyages are stored (`voyages.planByPlanet`), the planet has `tasks_from` and `surveyed_event_id`, and the events `planet.surveyed` and `survey.rejected` exist. Nothing sends a survey yet (a later task does); this task is the read side, built from events appended by hand in its tests. `src/server/commands/planets.ts` is the one place that decides a planet's state line and its actions; the new read model is a separate small module so that later modules can use it without importing `planets.ts`. Decisions already made: a planet is surveyed once, whatever happens to its moons afterwards; a survey that ended out of fuel, recalled or superseded leaves the state as it was before; the id clash with existing task ids or spec files is NOT part of the action (it is a refusal at send time); `planetState` reads only the database, never the disk or git. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary: a survey ship **surveys** a planet and **charts** its moons; a planet is "not surveyed" or "surveyed", never "planned", and a planet is never "adrift" (the ship is). The words `freighter` and `carrier` must not appear in anything this task adds (`tests/wording.test.mjs`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/survey-state.test.mjs` | create | all behavioral criteria |
| `src/server/commands/survey-state.ts` | create | the read model |
| `src/server/commands/planets.ts` | modify | `PlanetAction`, `PlanetState`, the line, `planetActions` |
| `src/server/commands/system.ts` | modify | `PlanetView` gains `survey` with the overview text |
| `src/server/scheduler/plan.ts` | modify | one filter only, see Interfaces: the scheduler must not plan `survey` yet |
| `tests/fixtures/waterfall.mjs` | modify | default territory, see Interfaces |
| `tests/server/planet-state.test.mjs` | modify | repair only, see Constraints |
| `tests/server/transfer.test.mjs` | modify | repair only, if it fails |
| `tests/server/reconcile.test.mjs` | modify | repair only, if it fails |
| `tests/server/scheduler-transfers.test.mjs` | modify | repair only, if it fails |
| `tests/http/reads.test.mjs` | modify | repair only, if it fails |
| `tests/http/transfer-commands.test.mjs` | modify | repair only, if it fails |
| `tests/e2e/waterfall.test.mjs` | modify | repair only, if it fails |
| `tests/server/traffic-reads-cells.test.mjs` | modify | the pinned key list of `PlanetState`, see Constraints |
| `tests/server/traffic-reads.test.mjs` | modify | repair only, if it fails |
| `tests/server/traffic-refusals.test.mjs` | modify | repair only, if it fails |
| `tests/server/scheduler-traffic.test.mjs` | modify | repair only, if it fails |
| `tests/e2e/ground-stop.test.mjs` | modify | repair only, if it fails |
| `tests/http/cargo-lore.test.mjs` | modify | repair only, if it fails |
| `tests/cli/transfer.test.mjs` | modify | repair only, if it fails |

### Do NOT touch
- `src/db/**`, `src/core/transitions.ts` — task 1 (landed)
- `src/server/commands/assign.ts`, `src/server/commands/territory.ts` — task V1-SURVEYS.06 (landed)
- `src/server/commands/park.ts`, `src/server/commands/query.ts` — owned by task V1-SURVEYS.09 (query.ts again in task 11)
- `src/server/commands/decision.ts`, `src/server/commands/transfer.ts`, `src/server/commands/deps.ts`, `src/server/commands/traffic.ts` — read them, do not change them
- `src/server/dispatch.ts`, `src/server/lock.ts`, `src/server/limiter/**`, `src/providers/**`, `src/config/**` — tasks 2, 3, 5 / security-routed
- `src/server/scheduler/loop.ts`, `src/server/http/**`, `src/cli/**`, `web/**` — tasks 10 to 12 (in `plan.ts` only the one filter below)
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, consumed unchanged:

```ts
// src/db/statements.ts (landed with task 1)
"voyages.planByPlanet": "SELECT * FROM voyages WHERE planet_id = @planet_id AND role = 'plan' ORDER BY rowid"
"events.kindByPlanet":  "SELECT * FROM events WHERE kind = @kind AND planet_id = @planet_id ORDER BY id"
"events.byVoyage", "decisions.pendingByTarget" (@target_id), "ships.byId", "planets.byId", "moons.byPlanet"
// voyages columns used: id, ship_id, status, report (JSON; an adrift voyage has report.adrift = { reason, details })
// planets columns added: tasks_from ('survey' | 'hand' | NULL — NULL reads as "hand"), surveyed_event_id (INTEGER | NULL)
// planets.territory: JSON string list
// decisions columns: id, kind, target_kind, target_id, reasoning, status

// events
//   voyage.launched  (role "plan")  payload { role: "plan", round, provider, model?, ship_id, worktree, owner_pid }  scope: system_id + planet_id + voyage_id + ship_id
//   planet.surveyed  payload { voyage_id: string, tasks: string[], overview_path: string }   scope: system_id + planet_id
//   survey.rejected  payload { voyage_id: string, kind: "check" | "concerns", findings: string[] }   scope: system_id + planet_id

// src/db/events.ts
export function rowToEvent(r: Row): EventRow;      // parses payload
// src/server/lock.ts
export function pidAlive(pid: number): boolean;
// src/server/commands/traffic.ts
export function stopCovering(g: Galaxy, place: Place): StopView | null;
// src/server/commands/decision.ts
export function pendingTreeDecision(g: Galaxy, taskId: string): { id: number; reasoning: string } | undefined;
```

Existing, in `src/server/commands/planets.ts` (current code, abridged):

```ts
export type PlanetAction = "transfer" | "supply";
export type PlanetState = {
  planetId: string; streamId: string;
  moons: { assigned: number; settled: number };
  holdsCargo: boolean; cargoUnits: number; cargoReady: boolean; delivered: boolean;
  waitingOn: PlanetWait[]; supplyDue: boolean;
  reconciling: { taskId: string; files: number } | null;
  adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null;
  stopped: StopView | null;
  line: string;
};
export function planetState(g: Galaxy, planetId: string): PlanetState;
// line, first match wins: "ground stop" · "transfer adrift: <reason>" · "reconciling with Fleet HQ (…)" ·
//   "waiting on stream <id>…" · "waiting for supplies from Fleet HQ" · "cargo ready for transfer" ·
//   "<settled> of <assigned> moons settled" · "delivered to Fleet HQ" · "no moons assigned"
export function planetActions(g: Galaxy, planetId: string): PlanetAction[];
// today: [] under a stop; [] when a moon of the planet has a pending main-tree question; the adrift carry's
// action alone when a transfer ship is adrift; [] while reconciling; else transfer and/or supply
```

Existing, in `src/server/commands/system.ts`:

```ts
export type PlanetView = Row & { moons: MoonView[] } & (
  | { stage: number | null; blocked: string | null; state: PlanetState; actions: PlanetAction[]; traffic_actions: TrafficAction[] }
  | { stage?: undefined }
);
export function showSystem(g: Galaxy, systemId: string): { system: …; hq: HqView; planets: PlanetView[] };
```

Produced, in `src/server/commands/survey-state.ts` (new; reads the database only; may import `Galaxy`, `rowToEvent` and `pidAlive`; must NOT import `planets.ts`, `decision.ts` or `dispatch.ts`):

```ts
export type SurveyStatus = "none" | "in_flight" | "charted" | "rejected" | "adrift";
export type SurveyView = {
  status: SurveyStatus;
  voyage_id: string | null;        // the voyage the status is about; null for "none"
  tasks: string[];                 // charted only, else []
  overview_path: string | null;    // charted only
  findings: string[];              // rejected only, else []
  kind: "check" | "concerns" | null;   // rejected only
  reason: string | null;           // adrift only: the voyage's stored adrift reason ("unknown" when none is stored)
  ship: string | null;             // in_flight only: the ship's name
  stale: boolean;                  // in_flight only: the launch's owner_pid is not this process and is not alive
  unrecorded: boolean;             // a survey came back and neither a record nor a rejection was written for it
  rejectionsInARow: number;        // check rejections in a row, counted back from the planet's newest survey.rejected
};
export function surveyView(g: Galaxy, planetId: string): SurveyView;
/** A pending main_tree_changed decision whose target is the planet itself. */
export function pendingPlanetTree(g: Galaxy, planetId: string): { id: number; reasoning: string } | undefined;
```
`surveyView`, with `v` the planet's newest `plan` voyage and `d` its newest `plan` voyage whose status is `docked` — first match wins:
1. the planet's `surveyed_event_id` is set → `charted`; `voyage_id`, `tasks`, `overview_path` from that `planet.surveyed` event's payload;
2. `v` is `launched` or `working` → `in_flight`; `voyage_id` = `v.id`; `ship` = the ship's name; `stale` as described;
3. `v` is `adrift` → `adrift`; `voyage_id` = `v.id`; `reason` from `v.report`;
4. a `survey.rejected` event of the planet names `d.id` in `payload.voyage_id` → `rejected`; `voyage_id` = `d.id`; `kind`, `findings` from that event;
5. otherwise `none`.
`unrecorded` (in every status except `charted`, where it is false): `d` exists and no `survey.rejected` of the planet names `d.id`. A voyage that ended `out_of_fuel`, `recalled` or `superseded` decides nothing by itself: when `v` is one of those, rules 2 and 3 do not match and rules 4 and 5 decide from `d` and the rejections.
`rejectionsInARow`: walk the planet's `survey.rejected` events from the newest backwards and count those of kind `check` until the first of another kind; 0 when there are none.

Produced, in `src/server/commands/planets.ts`:

```ts
export type PlanetAction = "transfer" | "supply" | "survey";
export type PlanetState = { /* everything it has today, plus: */ survey: SurveyView; tasksFrom: "survey" | "hand"; territory: string[] };
```
- Key order of the object `planetState` returns: today's thirteen keys in today's order, then `survey`, `tasksFrom`, `territory` (so `line` is no longer last). A test pins the order.
- `tasksFrom`: the planet's `tasks_from`, NULL reading as `"hand"`. `territory`: the parsed list (`[]` when unparseable).
- `planetActions` adds `"survey"`, after any other action in the list, when ALL hold: no ground stop covers the planet; `territory` is non-empty; no moon of the planet is assigned; `survey.status` is `none`, `rejected` or `adrift`; `waitingOn` is empty and `supplyDue` is false; `pendingPlanetTree(g, planetId)` is undefined. A pending main-tree question on the planet itself also empties the planet's whole action list, exactly as a moon's question does today. The existing rules for `transfer` and `supply` are otherwise unchanged.
- The state line, first match wins (new lines marked NEW):
  1. `ground stop`
  2. `transfer adrift: <reason>`
  3. `reconciling with Fleet HQ (task <id>, <n> file(s))`
  4. `waiting on stream <id>` (+ ` (it has delivered nothing)`)
  5. `waiting for supplies from Fleet HQ`
  6. NEW `survey adrift: <reason>` — status `adrift`
  7. NEW `survey raised concerns: <first finding>` — status `rejected`, kind `concerns`
  8. NEW `survey rejected: <first finding>` — status `rejected`, kind `check` (`survey rejected` alone when there is no finding)
  9. NEW `survey in flight (<ship name>)` — status `in_flight`
  10. NEW `survey returned: answer the main-tree question first` — `unrecorded` and `pendingPlanetTree` is set
  11. NEW `ready for survey` — `tasksFrom === "survey"`, no moon assigned, status `none`, territory non-empty
  12. `cargo ready for transfer`
  13. `<settled> of <assigned> moons settled`
  14. `delivered to Fleet HQ`
  15. `no moons assigned`

Produced, in `src/server/scheduler/plan.ts`: where `planWithHolds` turns a planet's actions into planned actions (the loop `for (const action of actions) planetPlanned.push(...)`), only `transfer` and `supply` are taken; `survey` is skipped. `PlannedAction` is not changed. The scheduler learns to send surveys in task 10; until then it must plan none, because its loop would treat any other action as a moon's.

Produced, in `tests/fixtures/waterfall.mjs`: in `worldWithStreams` a stream's default territory becomes `[]` unless the stream says `survey: true` (then it stays `src/<id>/**`); an explicit `territory` is used as given. Existing worlds are hand-assigned and need no territory, and a moonless hand planet with a territory would now offer `survey`.

Produced, in `src/server/commands/system.ts`: the first arm of `PlanetView` gains `survey: SurveyView & { overview: string | null }`. In `showSystem`, `overview` is the UTF-8 text of `<repo root>/<overview_path>` when `overview_path` is set and the file exists, else `null` (the one disk read; it lives in `showSystem`, not in `planetState`).

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first. Patterns: `tests/server/planet-state.test.mjs`; worlds from `tests/fixtures/waterfall.mjs` (`worldWithStreams(streams)`, `landMoon`, `planetOf`). Its streams take a `territory` (default `src/<id>/**`); a stream entry `{ id: "a", survey: true, moons: [] }` makes a planet whose tasks come by survey (task 06 landed: `assignPlanet` takes `byHand`, the fixture passes `byHand: stream.survey !== true`); `amendPlanet` from `dist/server/commands/assign.js` changes mission, territory and `tasksFrom` afterwards.
- Build states by appending events by hand (`append` from `dist/db/events.js`): a survey ship from `idleShip(db, "fake", "survey", "standard")` (`tests/fixtures/world.mjs`); `voyage.launched` as under Interfaces with voyage id `<ship-id>/<stream>/plan/<n>`; end it with `voyage.returned` `{ role: "plan", report: { status: "CHARTED", raw: "…" } }` + `ship.released` `{ voyage_id, outcome: "docked" }`, or `voyage.adrift` `{ reason, details }` + `ship.adrift` `{ voyage_id, outcome: "adrift" }`, or `voyage.out_of_fuel` / `voyage.recalled` + `ship.released`. A dead owner pid for the stale case: a pid that `pidAlive` reports dead (the tests of `tests/server/transfer.test.mjs` show how a dead pid is obtained).
- Every new test ends by checking that `rebuild` leaves `dumpProjections` byte-equal.
- `planetState` and `surveyView` read the database only: no `fs`, no git.
- **Repairing existing tests** (only in the files listed under Touch, and only these two kinds of edit; list each in the report):
  1. an assertion that deep-equals a whole `PlanetState` or a planet row and now sees `survey`, `tasksFrom`, `territory`, or the planet view's `survey` key: add the new fields to the expectation;
  2. an assertion that a planet's action list is `[]` (or lacks `survey`) for a planet that has a territory and no assigned moon, which now offers `survey`: give that planet `territory: []` in the test's world when the territory is not what the test is about, otherwise add `"survey"` to the expected list.
  3. `tests/server/traffic-reads-cells.test.mjs`, test "planetState on a planet whose transfer is adrift still reads ground stop first; existing keys unchanged with no stop": the expected `Object.keys(before)` list gains `"survey", "tasksFrom", "territory"` at its end. Nothing else in that test changes.
  If an existing test fails for any other reason, STOP and report BLOCKED naming it.
- No new dependencies. No real provider is called by any test.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/survey-state.test.mjs" "tests/server/planet-state.test.mjs" "tests/server/transfer.test.mjs" "tests/http/reads*.test.mjs" "tests/http/transfer-commands.test.mjs" "tests/cli/transfer.test.mjs" "tests/server/reconcile.test.mjs" "tests/server/scheduler-*.test.mjs" "tests/e2e/waterfall.test.mjs" "tests/server/traffic-*.test.mjs" "tests/e2e/ground-stop.test.mjs" "tests/http/cargo-lore.test.mjs"
```
The first Touch entry creates the new test file.

**Behavioral criteria** (each covered by a named test in `tests/server/survey-state.test.mjs`):
1. A `survey` planet with a territory and no moons: line `ready for survey`, actions `["survey"]`, survey status `none`, `unrecorded` false.
2. A `hand` planet with a territory and no moons: line `no moons assigned`, actions `["survey"]`. A planet with an empty territory: no `survey` action. A planet with one assigned moon: no `survey` action, and the line is the moon count.
3. A planet that depends on stream `a`: while `a` has not delivered the line is `waiting on stream a` and `survey` is not offered; when supplies are due the line is `waiting for supplies from Fleet HQ` and it is not offered; after `planet.supplied` the line is `ready for survey` and it is offered.
4. In flight: status `in_flight`, line `survey in flight (<ship name>)`, no `survey` action, `stale` false for this process's pid and true for a dead pid.
5. Adrift: status `adrift`, `reason` as stored, line `survey adrift: <reason>`, `survey` offered.
6. Rejected for the check: status `rejected`, kind `check`, findings as stored, line `survey rejected: <first finding>`, `survey` offered, `rejectionsInARow` 1; after a second check rejection of a second voyage it is 2; a `concerns` rejection of a third voyage gives line `survey raised concerns: <first finding>` and `rejectionsInARow` 0.
7. A survey that ended `out_of_fuel`, and one that ended `recalled`, leave status `none`, line `ready for survey` and the action offered; after an earlier rejection they leave the status `rejected`.
8. Charted: status `charted` with `voyage_id`, `tasks` and `overview_path` from the event; no `survey` action, also after the planet's moons are gone; the line is the existing one for the planet's moons (`0 of 2 moons settled` with two assigned moons, `no moons assigned` with none).
9. `showSystem(...).planets[i].survey.overview` is the overview file's text when the file exists and `null` when it does not; every assigned planet of `showSystem` has a `survey` object; a barren planet has none.
10. A returned survey with nothing recorded: `unrecorded` true, status `none`, `survey` offered. With a pending `main_tree_changed` decision whose target is the planet (`decision.opened` `{ kind: "main_tree_changed", target_kind: "planet", target_id: <planet id>, reasoning: "{}" }`): `planetActions` is `[]`, the line is `survey returned: answer the main-tree question first`, and `pendingPlanetTree` returns its id.
11. Under a ground stop on the planet the line is `ground stop` and `planetActions` is `[]`, whatever the survey state.
12. `transfer` and `supply` behave as before on a planet with moons (one assertion each for a planet with ready cargo and one with supplies due).
13. At `roundabout`, `planWithHolds` for a galaxy with one planet that is ready for survey returns no action for that planet (import `planWithHolds` from `dist/server/scheduler/plan.js`; call it with `{ ownPid: process.pid, rung: "roundabout" }`).

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- Do not send, record or reject a survey; no command, no scheduler change.
- Do not check task-id or spec-file clashes in `planetActions`.
- Do not change the snapshot in `query.ts`, the CLI or the page (tasks 11 and 12).
- Do not update documentation (handled in task 13).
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

### A1 — 2026-12-02 — accepted deviation
- **Original sha256**: 2efabec3af13506d944c39b284a1f3e45c8b16a0c354e72c9de9fcb27b17e43d
- **Verdict ref**: FIX (first review), V1-SURVEYS.07, lanes-reviewer
- **Deviation**: criterion 8's "also after the planet's moons are gone" is tested with a charted planet that never had a moon, not one whose moons were cancelled.
- **Reason accepted**: a cancelled moon's row is cleared (`task_id` NULL) and `planetState` counts only rows with a task id, so the two read the same; the mutant "a charted planet offers survey" fails the test; the reviewer's probe with two really cancelled moons gave `[]` and `no moons assigned`.
- **Affected paths**: tests/server/survey-state.test.mjs
- **Acceptance criteria**: criterion 8 reads "no `survey` action, also on a charted planet with no assigned moon"; otherwise unchanged.

### A2 — 2026-12-02 — accepted deviation
- **Original sha256**: 2efabec3af13506d944c39b284a1f3e45c8b16a0c354e72c9de9fcb27b17e43d
- **Verdict ref**: FIX (first review), V1-SURVEYS.07, lanes-reviewer
- **Deviation**: the dead owner pid is the constant 2147483647; the dead-pid world asserts `stale` only.
- **Reason accepted**: criterion 4 asks only `stale` true for a dead pid; the suite's other tests hard-code a dead pid the same way (tests/server/transfer.test.mjs:372); the mutant "stale always false" fails the test.
- **Affected paths**: tests/server/survey-state.test.mjs
- **Acceptance criteria**: unchanged

### A3 — 2026-12-02 — accepted deviation
- **Original sha256**: 2efabec3af13506d944c39b284a1f3e45c8b16a0c354e72c9de9fcb27b17e43d
- **Verdict ref**: FIX (first review), V1-SURVEYS.07, lanes-reviewer
- **Deviation**: `survey-state.ts` also imports `type Row` from `../../db/open.js` and reads the statement `events.byId`.
- **Reason accepted**: the type import is erased (compiled imports are `../../db/events.js` and `../lock.js` only); rule 1 of `surveyView` needs the `planet.surveyed` event by `surveyed_event_id`, and no listed statement reads an event by id.
- **Affected paths**: src/server/commands/survey-state.ts
- **Acceptance criteria**: unchanged

### A4 — 2026-12-02 — accepted deviation
- **Original sha256**: 2efabec3af13506d944c39b284a1f3e45c8b16a0c354e72c9de9fcb27b17e43d
- **Verdict ref**: FIX (first review), V1-SURVEYS.07, lanes-reviewer
- **Deviation**: two edges the contract left open were decided by the code: a `concerns` rejection with no finding reads `survey raised concerns: ` (trailing space); an in-flight voyage whose ship row is missing reads `survey in flight (unknown)`.
- **Reason accepted**: neither is reachable as planned (task 8 records `["the survey raised concerns but named none"]` for an empty concerns section; a voyage always has its ship row); the trailing space goes to the final review as a Minor.
- **Affected paths**: src/server/commands/planets.ts
- **Acceptance criteria**: unchanged
