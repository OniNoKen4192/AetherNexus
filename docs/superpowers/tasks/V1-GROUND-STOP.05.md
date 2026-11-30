# TASK: traffic-reads

## Meta
- **Task ID**: V1-GROUND-STOP.05
- **Parent plan**: docs/superpowers/plans/2026-11-29-v1-ground-stop.md
- **Depends on**: V1-GROUND-STOP.02
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Every read says what is under a ground stop: a stopped planet's state line reads `ground stop` and it offers no transfer or supply run, a stopped moon no longer offers send, inspect or dock, and the snapshot, a moon's detail, `showSystem` and `status` carry the standing stops and, for each place, whether a person can issue or lift one there.

## Context
The owner must see at a glance what a ground stop covers, and the scheduler and the Bridge both act only on what these reads offer (design `docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md` §4.2, §6). Task .02 built the module that knows what a stop covers; this task only asks it. Decision made, do not relitigate: the stop and lift actions travel in a list of their own named `traffic_actions`; the existing `Action` and `PlanetAction` unions and the existing `actions` lists gain nothing, because they are typed and asserted in many tests. Actions that talk, record or remove stay on offer under a stop (`reply`, `cancel_delivery`, `answer`, `park_stale`, `record_verdict`, `cancel`). After a stop is lifted every read must be exactly what it was before it. Affected workflow IDs is "none": the project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/traffic-reads.test.mjs` | create | see Acceptance |
| `src/server/commands/planets.ts` | modify | `PlanetState.stopped`, the `ground stop` line, `planetActions` |
| `src/server/commands/query.ts` | modify | `availableActions`, snapshot, `moonDetail`, `status`, fuel fields |
| `src/server/commands/system.ts` | modify | `showSystem` additions |

### Do NOT touch
- `src/server/commands/traffic.ts` — task .02, finished; import from it. If it lacks something, STOP and report BLOCKED
- `src/server/commands/delivery.ts`, `customs.ts`, `dock.ts`, `transfer.ts` — task .04
- `src/server/commands/park.ts` — tasks .02 and .03
- `src/server/scheduler/**`, `src/server/cargo-lore.ts` — task .06
- `src/server/http/**`, `src/cli/**` — task .07
- `web/**` — tasks .08 and .09 (the page's own copy of these types is theirs)
- `tests/fixtures/**`, `tests/helpers.mjs`, every existing test file — they must keep passing unchanged; if one fails, report the test and the assertion instead of editing it
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Consumed, from `src/server/commands/traffic.ts` (task .02):

```ts
export type StopKind = "galaxy" | "system" | "planet" | "moon";
export type StopView = { target_kind: StopKind; target_id: string; task_id: string | null; note: string; since: string };
export type Place = { systemId?: string | null; planetId?: string | null; moonId?: string | null };
export type TrafficAction = "stop_traffic" | "resume_traffic";
export function standingStops(g: Galaxy): StopView[];
export function stopCovering(g: Galaxy, place: Place): StopView | null;   // nearest standing stop covering the place
export function trafficActions(g: Galaxy, kind: StopKind, id: string): TrafficAction[];   // id: system id, planet id or moon id; "" for the galaxy
```

Today's shapes that change (current code):

```ts
// src/server/commands/planets.ts
export type PlanetAction = "transfer" | "supply";                       // unchanged
export type PlanetState = {
  planetId: string; streamId: string;
  moons: { assigned: number; settled: number };
  holdsCargo: boolean; cargoUnits: number; cargoReady: boolean; delivered: boolean;
  waitingOn: PlanetWait[]; supplyDue: boolean;
  reconciling: { taskId: string; files: number } | null;
  adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null;
  line: string;
};
export function planetState(g: Galaxy, planetId: string): PlanetState;
export function planetActions(g: Galaxy, planetId: string): PlanetAction[];

// src/server/commands/query.ts
export type Action = "send" | "inspect" | "record_verdict" | "dock" | "reply" | "cancel_delivery" | "park_stale" | "cancel" | "answer";   // unchanged
export type Snapshot = { cursor: number; repo: string; rung: string; ready_to_send: number; limits: …; roles: …;
  systems: (Row & { hq: HqView; planets: (PlanetView & { cargo_lore?: PlanetCargo })[] })[];
  pools: PoolView[]; weights: string[]; voyages: VoyageView[]; fleet: ShipView[]; decisions: Row[]; specs: SpecEntry[]; failures: Failure[] };
export type MoonDetail = { moon: Row & FuelFields; spec: string | null; voyages: VoyageView[]; verdicts: Row[]; events: EventRow[]; decisions: Row[]; actions: Action[] };
export function snapshot(g: Galaxy, ctx: OwnerCtx & { failures: Failure[]; readyToSend?: number }): Snapshot;
export function availableActions(g: Galaxy, taskId: string, ctx: OwnerCtx): Action[];
export function moonDetail(g: Galaxy, taskId: string, ctx: OwnerCtx): MoonDetail;
export function status(g: Galaxy, systemId?: string): { systems: Row[]; moons: Row[]; voyages: Row[]; decisions: Row[] };

// src/server/commands/system.ts
export type PlanetView = Row & { moons: Row[] } & (
  | { stage: number | null; blocked: string | null; state: PlanetState; actions: PlanetAction[] }
  | { stage?: undefined }
);
export function showSystem(g: Galaxy, systemId: string): { system: Row; hq: HqView; planets: PlanetView[] };
```

Produced:
- `PlanetState` gains `stopped: StopView | null` (the nearest stop covering the planet). When set, `line` is exactly `"ground stop"`, ahead of every other line.
- `planetActions(g, planetId)` returns `[]` for a stopped planet.
- `availableActions(g, taskId, ctx)` for a stopped moon returns its usual list, in its usual order, without `"send"`, `"inspect"` and `"dock"`.
- `Snapshot` gains top-level `stops: StopView[]` (`standingStops`) and top-level `traffic_actions: TrafficAction[]` for the galaxy (`trafficActions(g, "galaxy", "")`). Each system row gains `stopped: StopView | null` and `traffic_actions`. Each assigned planet view gains `traffic_actions` (its `stopped` is inside `state`). Each assigned moon row gains `stopped: StopView | null` and `traffic_actions`. A barren planet gains nothing.
- `MoonDetail` gains `stopped: StopView | null` and `traffic_actions: TrafficAction[]`.
- `showSystem` returns the same additions on its `system` and on each assigned planet and its moon rows.
- `status()` returns `stops: StopView[]` beside `decisions` (all standing stops; with a `systemId`, the stops that cover or sit inside that system: the galaxy's, the system's own, its planets' and its moons').
- The fuel fields of a stopped moon report no fuel wait and no refuel offer (it has no `send` or `inspect` action to wait for).

## Constraints
- TypeScript, ES modules with `.js` import suffixes. No new dependencies. No SQL outside `src/db/statements.ts`; this task should need none (the `traffic.ts` readers suffice); if a query seems missing, report BLOCKED.
- Reads only: this task appends no event and writes nothing.
- `src/server/commands/planets.ts` stays the one place that decides a planet's state line and actions; `query.ts` and `system.ts` do not re-derive them.
- Existing fields keep their names, types and order of values; nothing is removed or renamed. With no stop standing, every existing field of every read is unchanged (new fields read `null` / `[]` / `["stop_traffic"]`).
- Vocabulary: the line is `ground stop`; never "paused", "frozen", "closed", "held" or "adrift" for a stopped place. `tests/wording.test.mjs` must pass.
- Tests are `node --test` `.mjs` files importing from `dist/`; `npm test` builds first; never run two `npm test` at once in one tree. For more than one planet use the helpers of `tests/fixtures/waterfall.mjs`; fuel states via the `fuelPatch` pattern of `tests/server/query-fuel.test.mjs`; a config patch must pin `c.roles` to fake providers.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/traffic-reads.test.mjs" "tests/server/planet-state.test.mjs" "tests/server/query-fuel.test.mjs" "tests/http/reads*.test.mjs"
```
The first Touch entry creates the first file; the others exist and are green now.

**Behavioral criteria** (each a named test in `tests/server/traffic-reads.test.mjs`):
1. `"a stopped planet's line is 'ground stop' and it offers no transfer or supply"`: a planet with cargo ready; under a system stop `state.stopped.target_kind === "system"`, under its own stop `"planet"`; `planetActions` is `[]`.
2. `"a stopped moon keeps reply, cancel_delivery, answer, park_stale and record_verdict but not send, inspect or dock"`: one case per moon status that offers each.
3. `"snapshot lists standing stops and marks each system, planet and moon with the nearest one"`.
4. `"traffic_actions: stop on a free place, resume on the carrier, nothing below a stop from above"`, for the galaxy, a system, a planet and a moon in the snapshot.
5. `"moonDetail carries stopped and traffic_actions"`.
6. `"showSystem and status carry the stops"`, including `status(systemId)` leaving out another system's stop.
7. `"a stopped moon shows no fuel wait"` (pool `low`).
8. `"after the lift every read is as before the stop"`: the snapshot before the stop and after the lift are deep-equal apart from `cursor`.
9. `"with no stop standing the new fields are empty"`: `stops` is `[]`, every `stopped` is `null`, every `traffic_actions` is `["stop_traffic"]`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not add `stop_traffic` / `resume_traffic` to `Action`, `PlanetAction` or any `actions` list.
- Do not make any command refuse (task .04) and do not touch the scheduler (task .06), HTTP or CLI (task .07) or the page's types (task .08).
- Do not add a stops history (lifted stops) to any read.
- Do not update documentation (task .10).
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

### A1 — 2026-11-30 — accepted deviation
- **Original sha256**: 6464a578dc71abab3b8c7dae43dbaaf529dc581678faa5d123c0396057c4a86c
- **Verdict ref**: APPROVE, V1-GROUND-STOP.05, lanes-reviewer, first pass
- **Deviation**: criterion 4's test asserts `stop_traffic` on all four kinds when free, `resume_traffic` on the system and the galaxy as carriers, and `[]` on the planet and the moon under a system stop. Not asserted in the snapshot: a planet and a moon carrying their own stop, and a system under the galaxy stop.
- **Reason accepted**: the omitted cells go through the same `trafficActions` call with ids the test already proves correct; a reviewer probe confirmed all three on 2026-11-30. Carried as a Minor for final review.
- **Affected paths**: tests/server/traffic-reads.test.mjs
- **Acceptance criteria**: criterion 4 as tested: stop on a free galaxy, system, planet and moon; resume on a system and on the galaxy carrying a stop; nothing on a planet and a moon below a system stop.

### A2 — 2026-11-30 — accepted deviation
- **Original sha256**: 6464a578dc71abab3b8c7dae43dbaaf529dc581678faa5d123c0396057c4a86c
- **Verdict ref**: APPROVE, V1-GROUND-STOP.05, lanes-reviewer, first pass
- **Deviation**: `status(systemId)` is tested keeping the system's own stop and leaving out another system's planet stop. The galaxy, own-planet and own-moon branches of the filter are not tested.
- **Reason accepted**: criterion 6 is met as worded; a reviewer probe confirmed the other branches on 2026-11-30. Carried as a Minor for final review.
- **Affected paths**: tests/server/traffic-reads.test.mjs, src/server/commands/query.ts
- **Acceptance criteria**: unchanged

### A3 — 2026-11-30 — accepted deviation
- **Original sha256**: 6464a578dc71abab3b8c7dae43dbaaf529dc581678faa5d123c0396057c4a86c
- **Verdict ref**: APPROVE, V1-GROUND-STOP.05, lanes-reviewer, first pass
- **Deviation**: criterion 2 has one case per action, not one per moon status that offers it. `cancel_delivery` is asserted only beside `reply`; `awaiting_pickup` (usual list `send`, `cancel_delivery`) and `cancel` have no case.
- **Reason accepted**: a reviewer probe on 2026-11-30 confirmed `awaiting_pickup` under a stop gives `["cancel_delivery"]` and that `cancel` stays on offer. Carried as a Minor for final review; the `awaiting_pickup` case is the one most worth adding.
- **Affected paths**: tests/server/traffic-reads.test.mjs
- **Acceptance criteria**: criterion 2 as tested: one case each for send (emitted), inspect, dock, reply with cancel_delivery, answer, park_stale and record_verdict.

### A4 — 2026-11-30 — accepted deviation
- **Original sha256**: 6464a578dc71abab3b8c7dae43dbaaf529dc581678faa5d123c0396057c4a86c
- **Verdict ref**: APPROVE, V1-GROUND-STOP.05, lanes-reviewer, first pass
- **Deviation**: `PlanetView.moons` is typed `MoonView[]` (a non-exported `Row & { stopped?: StopView | null; traffic_actions?: TrafficAction[] }`) instead of `Row[]`.
- **Reason accepted**: unassigned moon rows gain nothing, so the fields are optional; the typecheck is clean and no consumer needs the name.
- **Affected paths**: src/server/commands/system.ts
- **Acceptance criteria**: unchanged

### A5 — 2026-11-30 — accepted deviation
- **Original sha256**: 6464a578dc71abab3b8c7dae43dbaaf529dc581678faa5d123c0396057c4a86c
- **Verdict ref**: APPROVE, V1-GROUND-STOP.05, lanes-reviewer, first pass
- **Deviation**: the fuel test sets `providers.fake.pool` inline and appends its own `fuel.reading` instead of using the `fuelPatch` pattern.
- **Reason accepted**: roles are pinned to fake, and the test asserts `waiting_on_fuel.reason === "low"` before the stop, so it proves its premise.
- **Affected paths**: tests/server/traffic-reads.test.mjs
- **Acceptance criteria**: unchanged

### A6 — 2026-11-30 — accepted deviation
- **Original sha256**: 6464a578dc71abab3b8c7dae43dbaaf529dc581678faa5d123c0396057c4a86c
- **Verdict ref**: APPROVE, V1-GROUND-STOP.05, lanes-reviewer, first pass
- **Deviation**: the implementer agent added a developer note beside the verbatim spec saying `vite build` cannot run in the delegate's sandbox; the delegate's own acceptance run timed out there.
- **Reason accepted**: process only, no effect on the diff; the reviewer reran acceptance, the typecheck and the full suite outside the sandbox.
- **Affected paths**: none
- **Acceptance criteria**: unchanged

### A7 — 2026-11-30 — accepted deviation
- **Original sha256**: 6464a578dc71abab3b8c7dae43dbaaf529dc581678faa5d123c0396057c4a86c
- **Verdict ref**: APPROVE, V1-GROUND-STOP.05, lanes-reviewer, first pass
- **Deviation**: before dispatch the acceptance command exited 0 with `tests/server/traffic-reads.test.mjs` missing, because `node --test` ignores a path that matches nothing.
- **Reason accepted**: an emission property, not a defect of this diff; the reviewer confirmed the nine tests by name. Tasks .06, .07 and .08 have the same shape.
- **Affected paths**: none
- **Acceptance criteria**: unchanged; the nine named tests must appear by name in the acceptance output.
