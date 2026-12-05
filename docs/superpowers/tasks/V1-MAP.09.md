# TASK: highways-rung-scheduler-draws-the-map

## Meta
- **Task ID**: V1-MAP.09
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: V1-MAP.07, V1-MAP.08
- **Estimated scope**: M
- **Model hint**: sol

## Objective
The trust rung `highways` can be selected and does everything `roundabout` does, and also: the scheduler sends for the map of a new system unasked, draws it again once after a first check rejection, and draws it again when a drawing ended at the fuel wall or was recalled. From `verdicts` up the scheduler also finishes a half-assigned approved map and ends a drawing whose process died.

## Context
Nexus has a scheduler that runs inside `nexus serve`: `src/server/scheduler/plan.ts` decides (a pure read of the database plus the limiter), `src/server/scheduler/loop.ts` acts. A system's **map** is the cut of its brief into streams; the orchestrator at Fleet HQ **draws** it (a voyage of role `map` for the system, with no ship), the owner **approves** it, and approval assigns one planet per stream. The commands exist (`src/server/commands/map.ts`, landed) and so does the read model (`src/server/commands/map-state.ts`, `mapActions` in `system.ts`, landed). Until now `highways` loaded as `roundabout` and could not be selected. The owner always approves the map: the scheduler never approves one, never redraws a waiting map and never discards. The model for everything here is how the scheduler already handles a planet's **survey** (`survey`, `park_stale_survey`, `recall_stale_survey` in both files): read that code first and follow it. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary (review enforces it; `tests/wording.test.mjs` enforces `freighter`/`carrier`): the orchestrator **draws** the map; a drawing **fails** (never "adrift" in any text a person reads, though the stored voyage status is `adrift`); never say survey, chart, planned or pause of a map. A drawing waiting for fuel is reported as `waiting on <provider> fuel`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-map.test.mjs` | create | criteria 1–10 |
| `src/server/scheduler/plan.ts` | modify | `Rung`, `effectiveRung`, `atLeast`, the four map actions, a system's hold |
| `src/server/scheduler/loop.ts` | modify | run the four actions; `limiter.held` for a system; one report per unchanged state |
| `src/server/commands/config.ts` | modify | `SelectableRung` and `setAutomationLevel` accept `highways` |
| `tests/server/scheduler-plan.test.mjs` | modify | repair only: the one assertion that `effectiveRung("highways")` and `("autopilot")` are `roundabout` now expects `highways` for both |
| `tests/server/config-automation.test.mjs` | modify | repair only: the test "future and unknown rungs refuse without changing the file" keeps `autopilot` as refused; `highways` moves to the levels that are accepted, and the pinned unknown-level message becomes `level must be manual, verdicts, roundabout or highways` |

### Do NOT touch
- `src/server/commands/map.ts`, `map-state.ts`, `system.ts`, `assign.ts`, `answer.ts`, `survey.ts`, `traffic.ts` — landed (tasks 07, 08); read only
- `src/server/dispatch.ts`, `src/server/limiter/**`, `src/providers/**`, `src/config/schema.ts`, `src/db/**`, `src/validate/**` — landed
- `src/server/http/**`, `src/cli/**`, `src/server/commands/query.ts`, `web/**` — tasks 10 and 11 (the HTTP command and the CLI already pass any level string to `setAutomationLevel`; do not edit them)
- `tests/fixtures/**` — read only
- Other existing tests. They must keep passing unchanged. If an existing test run by the acceptance command fails for a reason other than the two repairs named above, STOP and report BLOCKED naming the file and line.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Consumed (current code)

```ts
// src/server/commands/map-state.ts
export type MapView = {
  status: "none" | "drawing" | "ready" | "rejected" | "questions" | "failed" | "approved";
  voyage_id: string | null; provider: string | null;
  streams: (MapStream & { stage: number })[];   // ready and approved
  assigned: number;                             // approved: how many streams have their planet
  map_from: "orchestrator" | "hand";
  discarded: boolean;                           // the owner threw the last map away and nothing was drawn since
  ended: "out_of_fuel" | "recalled" | null;     // how the newest drawing ended, when no newer fact exists
  stale: boolean;                               // drawing only: its process is gone
  unrecorded: boolean;                          // a drawing came back and was never recorded
  rejectionsInARow: number;                     // check rejections at the end of the history
  /* …more fields the scheduler does not need */
};
export function mapView(g: Galaxy, systemId: string): MapView;

// src/server/commands/map.ts
export type MapResult = /* outcome "drawn" | "rejected" | "failed" | "recalled" | "out_of_fuel" | "tree_question" … */;
/** Sends for a drawing; with `unrecorded` it records the stored reply and nothing flies. Asks the limiter itself. Rejects with a Refusal when refused before launch. */
export function drawMap(g: Galaxy, input: { systemId: string; provider?: string; override?: boolean; note?: string;
  onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; onLaunched?: (voyageId: string) => void; timeoutMs?: number; recallPollMs?: number }): Promise<MapResult>;
/** On an approved map whose planets are not all assigned: assigns the rest (allowed under a ground stop). */
export function approveMap(g: Galaxy, input: { systemId: string; text?: string }): { systemId: string; streams: string[]; assigned: string[]; edited: boolean; finished: boolean };
/** For a drawing whose process is gone only (it refuses a live one). Ends it as failed and opens `map_failed` on the system. */
export function failStaleMap(g: Galaxy, input: { systemId: string }): { voyageId: string };
/** The same drawing under a ground stop: ended `recalled`, no decision. Refuses when no stop covers the system. */
export function recallStaleMap(g: Galaxy, input: { systemId: string }): { voyageId: string };

// src/server/commands/traffic.ts
export function stopCovering(g: Galaxy, place: { systemId?: string | null; planetId?: string | null; moonId?: string | null }): StopView | null;
// src/server/limiter/limiter.ts
export function chooseProvider(g: Galaxy, p: { role: Role | "plan" | "map"; tier: string | null; mayRefuel: boolean; requested?: string; override?: boolean; capacity?: Capacity }): Choice;
//   Choice: { kind: "fly"; provider; … } | { kind: "held"; provider; reason: "dry" | "low"; until?: string } | { kind: "none"; message }
// statements: "systems.all", "planets.bySystem" (body_status 'assigned' = a planet with a stream), "decisions.pendingByTarget" { target_id },
//   "voyages.mapBySystem" { system_id } (every drawing of a system, oldest first), "events.mapBySystem" { system_id }
// a systems row: id, title, brief, map_from, map_event_id, …
```

### Produced: `src/server/scheduler/plan.ts`

```ts
export type Rung = "manual" | "verdicts" | "roundabout" | "highways";
/** highways is itself; autopilot behaves as highways until its slice lands. Anything unrecognised is manual. */
export function effectiveRung(level: string): Rung;      // manual → manual, verdicts → verdicts, roundabout → roundabout, highways → highways, autopilot → highways, else manual
/** True when `rung` is `floor` or higher, in the order manual < verdicts < roundabout < highways. */
export function atLeast(rung: Rung, floor: Rung): boolean;

export type PlannedAction = {
  action: /* the existing ones */ | "draw_map" | "finish_map" | "fail_stale_map" | "recall_stale_map";
  taskId: string;            // "" for a map action, as for a planet action
  first: boolean;            // false for a map action
  provider?: string; model?: string; refuel?: true; planetId?: string;
  /** Present only for a map action: the system whose map it is. */
  systemId?: string;
};
export type Hold = { taskId: string; role: Role; provider: string; reason: "dry" | "low"; until?: string; planetId?: string;
  /** Present only for a drawing waiting on fuel (role "map", taskId ""). */
  systemId?: string };
```

`atLeast(rung, "roundabout")` replaces **every** `rung === "roundabout"` comparison in `plan.ts`, so `highways` does all that `roundabout` does. Behaviour at `manual`, `verdicts` and `roundabout` does not change.

For each system (`systems.all`), with `view = mapView(g, systemId)` and `stop = stopCovering(g, { systemId })`, at most one map action is planned, the first of these that applies:

| Action | From rung | When |
|---|---|---|
| `recall_stale_map` | `verdicts` | `view.status === "drawing" && view.stale`, and a stop covers the system |
| `fail_stale_map` | `verdicts` | `view.status === "drawing" && view.stale`, and no stop covers it |
| `finish_map` | `verdicts` | `view.status === "approved" && view.assigned < view.streams.length`; also under a stop; also with decisions pending |
| `draw_map` | `highways` | all of the conditions below |

`draw_map` conditions: the system id is not in `ctx.busy`; `view.map_from === "orchestrator"`; no planet of the system is assigned; the system's brief is not empty after trimming; **no** pending decision targets the system (`decisions.pendingByTarget` is empty for the system id); `!view.discarded`; no stop covers the system; and one of:
- `view.unrecorded` (and the status is not `drawing`): planned with no question to the limiter and no capacity spent (nothing flies; `drawMap` records the stored reply);
- `view.status === "none"` (a first drawing, or the last one ended at the wall or was recalled): needs a flight;
- `view.status === "rejected" && view.rejectionsInARow === 1` (one more drawing after a first check rejection): needs a flight.

A `draw_map` that needs a flight asks `chooseProvider(g, { role: "map", tier: null, mayRefuel: false, capacity })` with the **same** `capacity` object the surveys and the moon actions use (so a drawing takes a flight slot): `held` → a `Hold` `{ taskId: "", role: "map", systemId, provider, reason, until? }` and no action; `fly` → the action; `none` → nothing.

Order of the returned `actions`: the existing planet actions (`transfer`, `supply`) first, as today; then the map actions in the order `recall_stale_map` / `fail_stale_map`, `finish_map`, `draw_map` (systems in `systems.all` order within each); then the stale survey actions, the surveys and the moon actions, as today. `draw_map` asks the limiter **before** any survey does.

Nothing else is ever planned for a map: no approval of a waiting map, no redraw, no discard, no drawing while the status is `ready`, `questions`, `failed` or `rejected` with two rejections in a row.

### Produced: `src/server/scheduler/loop.ts`

- `execute`: `fail_stale_map` → `failStaleMap(g, { systemId })`; `recall_stale_map` → `recallStaleMap(g, { systemId })`; `finish_map` → `approveMap(g, { systemId })`; `draw_map` → `drawMap(g, { systemId, signal, onLaunched })` through `runner.start(systemId, …)` exactly as `survey` goes through it with the planet id (the system id is added to `busy` before and removed in the `finally`, with a `wake()`; removed again when `start` rejects).
- After a map action ran without throwing: `append` of `{ kind: "scheduler.acted", system_id: systemId, payload: { action, system_id: systemId, rung: effectiveRung(g.config.automation.level) } }` (no planet, no moon).
- A map action that throws is handled as a planet action is: it is reported once per unchanged state through `runner.report({ taskId: systemId, message })`, never parks anything, and opens no decision. The state of a system for this purpose changes when any of these change: the newest map voyage's id and status, the number of the system's map events (`events.mapBySystem`), the number of pending decisions on the system, the number of assigned planets, whether a stop covers it. Messages: `the scheduler could not draw the map of <systemId>: <error>`, `the scheduler could not finish assigning the map of <systemId>: <error>`, `the scheduler could not end the drawing of the map of <systemId>: <error>` (both stale actions).
- `recordHold` for a hold with `systemId`: `append` of `{ kind: "limiter.held", system_id: systemId, payload: { system_id: systemId, role: "map", provider, reason, until? } }`, written again only when the provider, the reason or `until` changed or a `voyage.launched` with `payload.role === "map"` for that system came after the last one (the rule the planet branch follows; scan the system's events whose `planet_id` is null).
- The notice text when a hold cannot be recorded uses `hold.systemId ?? hold.planetId ?? hold.taskId`.

### Produced: `src/server/commands/config.ts`

```ts
export type SelectableRung = "manual" | "verdicts" | "roundabout" | "highways";
```
`setAutomationLevel` accepts `highways` (written to the file like the other three). `autopilot` is still refused with today's message (`'autopilot' is not available yet — it arrives in a later release`). The message for an unknown level becomes `level must be manual, verdicts, roundabout or highways`.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first.
- Test worlds: `worldWithStreams([], { map: true })` from `tests/fixtures/waterfall.mjs` gives one system (`w.systemId`, title `Waterfall`, brief `fixture`) with `map_from` `orchestrator`, no planet, roles pinned to the `fake` provider; `worldWithStreams([])` gives one created by hand. A map reply for the fake provider: `scriptMap(w, w.systemId, mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] }))` from `tests/fixtures/map.mjs` (it writes `map-<system-id>.json` into `w.scriptsDir`; overwrite it for a different reply; two streams with the same territory `["src/x/**"]` fail the map check). A wall hit: write that script as `{ name: "wall", role: "map", steps: [{ error: { classification: "rate_limited", message: "usage limit reached", resets_in_ms: 200 } }] }`. `tests/server/map.test.mjs` and `tests/server/map-recovery.test.mjs` show every one of these, a drawing left open by a dead process (`stranded`), a reply that came back unrecorded, and a half-assigned approved map built by hand.
- Planning is tested through `planWithHolds(w.g, { ownPid: process.pid, rung })`; acting through one scheduler pass, as `tests/server/scheduler-survey.test.mjs` does it (`createVoyageRunner`, `createScheduler`, `scheduler.wake()`, `await scheduler.settled()`, then `scheduler.stop()` and `runner.abortAll()`), waiting for the drawing with a polling helper like its `until`.
- The limiter's clock is `w.g.now`; a wall hit holds a pool for at least 60 s. Move `w.g.now` instead of sleeping.
- Every test ends by checking that a rebuild leaves the projections byte-equal (`dumpProjections` / `rebuild` from `dist/db/rebuild.js`), then `w.cleanup()`.
- SQL lives only in `src/db/statements.ts`; the statements listed above are enough, add none.
- No new dependencies. No real provider is called by any test.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/scheduler-*.test.mjs" "tests/server/config-automation.test.mjs"
```
The first Touch entry creates the new test file; the command also runs every existing scheduler test.

**Behavioral criteria** (each covered by a named test in `tests/server/scheduler-map.test.mjs`):
1. At `highways` a new system's map is planned (`draw_map` with its `systemId`) and one scheduler pass draws it: `map.drawn` is written, `approve_map` is pending, `scheduler.acted` carries `action: "draw_map"`, the system id and `rung: "highways"`, and no planet is assigned. At `manual`, `verdicts` and `roundabout` nothing is planned for it.
2. Never drawn, at `highways`: a system created by hand; a system whose `map_from` is NULL (append `system.created` without the key, as `tests/db/migration-007.test.mjs` does); a system with a planet assigned by hand; a system whose map was discarded; a system with an empty brief.
3. A waiting map plans nothing: the scheduler never approves, redraws or discards.
4. After a first check rejection the map is planned again; after the second (the decision `map_rejected` is pending) nothing is planned.
5. A drawing that ended at the wall is reported as a hold with `systemId`, role `map` and reason `dry`, and no action; a pass writes one `limiter.held` for the system and does not write it again on the next pass; after the reset (move `w.g.now`) `draw_map` is planned.
6. A pending decision on the system (`map_questions`, `map_failed`, or `main_tree_changed`) stops `draw_map`; `finish_map` is still planned with a decision pending.
7. A half-assigned approved map: `finish_map` is planned at `verdicts`, `roundabout` and `highways`, also under a ground stop, and not at `manual`; one pass assigns the rest and no stream twice.
8. A drawing whose process died: `fail_stale_map` at `verdicts` and above with no stop (a pass leaves `map_failed` pending and no drawing in flight), `recall_stale_map` under a stop (a pass ends it `recalled`, no decision); nothing at `manual`; a live drawing in another process is left alone.
9. An unrecorded reply is planned as `draw_map` with no limiter question (it is planned even when the pool is dry), and a pass records it with no second `voyage.launched`.
10. `highways` does everything `roundabout` does: in a hand-built world with two surveyed streams (`worldWithStreams([{ id: "a", survey: true, moons: [] }, { id: "b", survey: true, moons: [] }])`), `planWithHolds` at `highways` returns the same actions as at `roundabout`. And `setAutomationLevel(g, { level: "highways" })` is accepted and written to the config file, `effectiveRung("highways")` and `effectiveRung("autopilot")` are `"highways"`, `atLeast` orders the four rungs, and `autopilot` is still refused.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- HTTP commands, CLI, snapshot fields, the page (tasks 10, 11).
- Approving, redrawing or discarding a map from the scheduler, at any rung.
- Any change to what `manual`, `verdicts` or `roundabout` do today.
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

## Amendments

### A1 — 2026-12-05 — accepted deviation
- **Original sha256**: caf2d9b24dff9f924f21d7ddf6fb8e7525835d993c3066d66ccd10c6d01d3825
- **Verdict ref**: APPROVE, V1-MAP.09 (with FIX1), lanes-reviewer
- **Deviation**: `Hold.role` is declared `Role | "map"`; the spec says `Role`.
- **Reason accepted**: `Role` already includes `"map"`, so the two types are identical; redundant, not different.
- **Affected paths**: `src/server/scheduler/plan.ts`
- **Acceptance criteria**: unchanged

### A2 — 2026-12-05 — accepted deviation
- **Original sha256**: caf2d9b24dff9f924f21d7ddf6fb8e7525835d993c3066d66ccd10c6d01d3825
- **Verdict ref**: APPROVE, V1-MAP.09 (with FIX1), lanes-reviewer
- **Deviation**: the doc comments the Interfaces block shows on `atLeast`, `PlannedAction.systemId` and `Hold.systemId` were not written.
- **Reason accepted**: comments only; names, types and behaviour match. To be added at the final review.
- **Affected paths**: `src/server/scheduler/plan.ts`
- **Acceptance criteria**: unchanged

### A3 — 2026-12-05 — accepted deviation
- **Original sha256**: caf2d9b24dff9f924f21d7ddf6fb8e7525835d993c3066d66ccd10c6d01d3825
- **Verdict ref**: APPROVE, V1-MAP.09 (with FIX1), lanes-reviewer
- **Deviation**: the round-0 tests put several statements on one line; round 0 left assertion gaps in criteria 2, 3, 5, 6, 8 and 10.
- **Reason accepted**: the spec sets no line style, and the gaps were closed by V1-MAP.09-FIX1 (tests only). The `finish_map`-with-a-pending-decision half of criterion 6 is asserted in test 7.
- **Affected paths**: `tests/server/scheduler-map.test.mjs`
- **Acceptance criteria**: unchanged; criterion 6's second half is traced to test "7 a half-assigned approved map is finished from verdicts up, including under a stop"
