# TASK: planet-state-actions-stages

## Meta
- **Task ID**: V1-TRANSFERS.04
- **Parent plan**: docs/superpowers/plans/2026-11-28-v1-transfers.md
- **Depends on**: V1-TRANSFERS.01
- **Estimated scope**: L
- **Model hint**: sol

## Objective
One module answers, from the database alone, what a planet holds, what it waits on, what it may do next and which stage of the waterfall it is in; a moon's dependency report uses it; and `planet assign` refuses a dependency on itself or one that closes a cycle.

## Context
Nexus is gaining transfers: a ship carries a planet's finished work ("cargo") to Fleet HQ (the system's integration branch), and a planet that depends on other streams is supplied from Fleet HQ before its own work starts (design: `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` §4, §7). Task .01 already stores the facts: each planet row records its newest cargo, its newest delivery to Fleet HQ and its newest supplies. This task turns those facts into decisions that later tasks read: the commands (.05, .06), the scheduler (.07), the snapshot (.08) and the page (.09) must all get the same answer from this one module, so nothing here may depend on git, the clock or the config. Nothing sends a transfer yet; tests create the `planet.delivered` / `planet.supplied` events by appending them directly.

A planet is a place: it is never "finished" or "closed". Work arrives there and is carried away, any number of times.

Until now `dependencyState(...).waitingOnPlanets` returned every stream id in the planet's `depends_on`, always. From this task on it returns only the streams that have not arrived. No transfer exists yet, so in practice nothing arrives and existing behaviour is unchanged.

"Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/planet-state.test.mjs` | create | all behavioral criteria |
| `tests/fixtures/waterfall.mjs` | create | the fixture below; later tasks reuse it |
| `src/server/commands/planets.ts` | create | the module below |
| `src/server/commands/deps.ts` | modify | `waitingOnPlanets` from the new module; add `suppliesDue` |
| `src/server/commands/assign.ts` | modify | `assignPlanet` only: the two refusals |
| `src/db/statements.ts` | modify | add the one statement below; change nothing that exists |

### Do NOT touch
- `src/db/migrations/**`, `src/db/reducers/**`, `src/core/transitions.ts` — owned by task V1-TRANSFERS.01 (already merged); read them
- `src/core/catalogue/**`, `src/core/weight.ts` — owned by task V1-TRANSFERS.02
- `src/core/git.ts`, `src/validate/**` — owned by task V1-TRANSFERS.03
- `src/server/commands/delivery.ts`, `dock.ts`, `query.ts`, `system.ts`, `park.ts`, `customs.ts`, `decision.ts` — owned by tasks V1-TRANSFERS.05, .06, .08; read them
- `src/server/scheduler/**` — owned by task V1-TRANSFERS.07
- `src/server/http/**`, `src/cli/**`, `web/**` — owned by tasks V1-TRANSFERS.08, .09
- `tests/fixtures/world.mjs`, `tests/helpers.mjs`, `tests/fixtures/scripts/**` — existing fixtures; import them, do not change them
- `assignMoon` in `src/server/commands/assign.ts` — owned by task V1-TRANSFERS.06
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, consumed unchanged:

```ts
// planets row (src/db/migrations/001.sql + 004.sql), read with g.db.get("planets.byId", { id }) / g.db.all("planets.bySystem", { system_id })
// id, system_id, name, orbit_index, kind, body_status ('barren'|'assigned'|'settled'), stream_id, mission,
// territory (JSON), depends_on (JSON array of stream ids), branch, worktree, status,
// cargo_event_id INTEGER    -- id of the newest moon.merged event at this planet, NULL when none
// cargo_sha TEXT
// delivered_event_id INTEGER -- id of the newest planet.delivered event, NULL when never delivered
// delivered_sha TEXT
// supplied_event_id INTEGER  -- id of the newest planet.supplied event, NULL when never supplied
// supplied_hq_sha TEXT

// moons row: read with g.db.all("moons.byPlanet", { planet_id }). A moon with a task has task_id !== null.
// status: 'emitted'|'gated'|'implementing'|'audited'|'reviewing'|'merged'|'adrift'|'quarantined'|'dropped'|'awaiting_pickup'
// reconciles TEXT -- JSON { voyage_id, hq_sha, files: { path, kind }[] }, NULL for an ordinary task

// voyages of a planet: g.db.all("voyages.carryByPlanet", { planet_id })   (oldest first)
// status: 'launched'|'working'|'docked'|'turned_back'|'adrift'|'superseded'|...; direction: 'hq' | 'planet'
// an adrift voyage keeps its reason in report: JSON.parse(report).adrift.reason

// src/db/statements.ts
"planets.byStream": "SELECT * FROM planets WHERE system_id = @system_id AND stream_id = @stream_id"

// src/server/commands/decision.ts
export function pendingTreeDecision(g: Galaxy, taskId: string): { id: number; reasoning: string } | undefined;

// src/server/commands/deps.ts (today)
export type DependencyState = { visited: boolean; waitingOn: string[]; waitingOnPlanets: string[] };
export function dependencyState(g: Galaxy, taskId: string): DependencyState;

// src/server/commands/assign.ts — assignPlanet appends `planet.assigned` with a precheck callback:
// append(g.db, { kind: "planet.assigned", ... }, () => { /* runs inside the transaction; throw Refusal to refuse */ });

// events appended by later tasks, which this task's tests append by hand:
// { kind: "planet.delivered", system_id, planet_id, payload: { planet_sha, hq_sha, voyage_id } }
// { kind: "planet.supplied",  system_id, planet_id, payload: { hq_sha, voyage_id } }
```

Produced:

```ts
// src/db/statements.ts
"events.countKindByPlanetSince": "SELECT COUNT(*) AS n FROM events WHERE kind = @kind AND planet_id = @planet_id AND id > @id"

// src/server/commands/planets.ts
export type PlanetAction = "transfer" | "supply";
export type PlanetWait = { stream: string; reason: "unknown_stream" | "nothing_delivered" | "work_outstanding" | "cargo_waiting" };
export type PlanetState = {
  planetId: string; streamId: string;
  moons: { assigned: number; settled: number };   // assigned: moons with a task; settled: of those, status 'merged'
  holdsCargo: boolean;     // cargo_event_id !== null && (delivered_event_id === null || cargo_event_id > delivered_event_id)
  cargoUnits: number;      // moon.merged events at this planet with id > (delivered_event_id ?? 0)
  cargoReady: boolean;     // holdsCargo && every assigned moon is 'merged' && no carry voyage of the planet is 'launched' or 'working'
  delivered: boolean;      // delivered_event_id !== null
  waitingOn: PlanetWait[]; // one per unmet dependency, in depends_on order
  supplyDue: boolean;      // see rules
  reconciling: { taskId: string; files: number } | null;
  adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null;
  line: string;
};
/** Throws Refusal(`planet '<id>' does not exist`) for an unknown id and Refusal(`planet '<name>' has no stream assigned`) for a barren one. */
export function planetState(g: Galaxy, planetId: string): PlanetState;
export function planetActions(g: Galaxy, planetId: string): PlanetAction[];
/** Every assigned planet of the system, in orbit order. */
export function systemStages(g: Galaxy, systemId: string): { planetId: string; stage: number | null; blocked: string | null }[];
/** The cycle that assigning `streamId` with `dependsOn` would close, as stream ids from `streamId` back to itself, or null. */
export function dependencyCycle(g: Galaxy, systemId: string, streamId: string, dependsOn: string[]): string[] | null;

// src/server/commands/deps.ts
export type DependencyState = { visited: boolean; waitingOn: string[]; waitingOnPlanets: string[]; suppliesDue: boolean };
```

Rules (each is a behavioral criterion):

- **A dependency (stream id `S` in the planet's `depends_on`) and its upstream planet `Q` = `planets.byStream`:**
  - no such planet → wait `unknown_stream`
  - `Q` has an assigned moon that is not `merged` → wait `work_outstanding`
  - else `Q` holds cargo → wait `cargo_waiting`
  - else `Q` was never delivered → wait `nothing_delivered`
  - else the dependency has arrived (no wait)
- **`supplyDue`**: `depends_on` is non-empty, `waitingOn` is empty, no carry voyage of the planet is `launched` or `working`, and `supplied_event_id` is null or lower than the highest `delivered_event_id` among the upstream planets.
- **`reconciling`**: the first assigned moon (orbit order) whose `reconciles` is not null and whose status is not `merged`; `files` is `reconciles.files.length`.
- **`adrift`**: set when the planet's newest carry voyage has status `adrift`; `to` is its `direction`, `reason` from its report (`"unknown"` when absent).
- **`planetActions`**, in this order:
  - a pending main-tree decision (`pendingTreeDecision`) on any assigned moon of the planet → `[]`
  - `adrift` set → `["transfer"]` when `adrift.to === "hq"`, `["supply"]` when `"planet"`
  - `reconciling` set → `[]`
  - otherwise `[...(cargoReady ? ["transfer"] : []), ...(supplyDue ? ["supply"] : [])]`
- **`line`**, first match wins:
  1. `adrift` → `transfer adrift: <reason>`
  2. `reconciling` → `reconciling with Fleet HQ (task <taskId>, <n> files)` (`1 file` when n is 1)
  3. `waitingOn` non-empty → `waiting on stream <first wait's stream>`, plus ` (it has delivered nothing)` when that wait's reason is `nothing_delivered`
  4. `supplyDue` → `waiting for supplies from Fleet HQ`
  5. `cargoReady` → `cargo ready for transfer`
  6. `moons.assigned > moons.settled` → `<settled> of <assigned> moons settled`
  7. `delivered` → `delivered to Fleet HQ`
  8. otherwise `no moons assigned`
- **`systemStages`**: a planet with no dependencies is stage 1; otherwise 1 + the highest stage among the planets carrying its dependencies. A planet depending (directly or through others) on a stream no planet carries: `stage: null`, `blocked: "unknown stream '<id>'"` (the first such id in `depends_on` order, found depth-first). A planet in or behind a cycle: `stage: null`, `blocked: "dependency cycle: a → b → a"`. Barren planets are not listed.
- **`assignPlanet`**, inside the `planet.assigned` precheck, before the existing barren check: `dependsOn` contains `streamId` → `Refusal("stream '<id>' cannot depend on itself")`; `dependencyCycle(...)` non-null → `Refusal("depends_on would close a cycle: <ids joined by ' → '>")`. A dependency on a stream no planet carries yet is accepted.
- **`dependencyState`**: `waitingOnPlanets` = the `stream` of each of the planet's waits; `suppliesDue` = the planet's `supplyDue`. `visited` and `waitingOn` are unchanged.

Fixture, `tests/fixtures/waterfall.mjs`:

```js
/**
 * A galaxy with one system and one planet per stream, each moon with its own spec and its own fake implement script.
 * streams: [{ id, dependsOn = [], territory = [`src/${id}/**`],
 *             moons: [{ id, deps = [], writes = [{ path: `src/${streamId}/${id}.js`, content: `export const v = "${id}";\n` }] }] }]
 * Roles are pinned to the fake provider before `patch(config)` runs.
 * Returns the makeGalaxy world plus { systemId, scriptsDir, planetOf(streamId) -> planetId }.
 */
export async function worldWithStreams(streams, patch);
/** Assign one more moon (same shape as above) to a stream's planet after the world exists. */
export function addMoon(w, streamId, moon);
/** Delivery, customs and dock for one task on the fake provider; returns dockCargo's result. */
export async function landMoon(w, taskId);
```
- Each moon's spec is `tests/fixtures/specs/good-basic.md` with its Task ID, its `Depends on` line, its Touch table rows replaced by one `modify`/`create` row per `writes` path, and a `<!-- FAKE-SCRIPT: w-<task id> -->` comment under the title (the pattern `writeSpecs` in `tests/fixtures/world.mjs` uses).
- Each moon's script `w-<task id>.json` is an implement script in the format of `tests/fixtures/scripts/happy.json` that performs the `writes` and ends `done: IMPLEMENTED`. Scripts go in a new temporary directory (`scriptsDir`) that also holds a copy of every file in `tests/fixtures/scripts/`; the world's fake adapter is replaced with one reading that directory: `w.g.adapters.fake = createFakeAdapter(scriptsDir, { id: "fake" })` (`dist/providers/fake/index.js`). The directory is removed by the world's `cleanup`.
- Specs are committed to the fixture repo before the moons are assigned, as `worldWithMoon` does.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` `.mjs` files importing from `dist/`. `npm test` builds first; never run two `npm test` at once in one tree.
- `planets.ts` reads only the database (`g.db`) and `pendingTreeDecision`. No git, no file system, no clock, no config, no catalogue.
- SQL lives only in `src/db/statements.ts` (`tests/db/registry.test.mjs` enforces it); add the one statement, reuse existing ones otherwise.
- JSON columns (`depends_on`, `reconciles`, `report`) may be null or malformed: treat as empty / absent, never throw (see `stringArray` in `deps.ts`).
- Vocabulary: a planet is never "finished", "closed" or "adrift"; the ship is adrift. Do not use the words `freighter` or `carrier` anywhere.
- No test may reach a real provider: the fixture pins `c.roles` to `fake` (`tests/guard.mjs` blocks real adapters as a backstop).
- Every test that appends events ends by checking `rebuild` leaves `dumpProjections` byte-equal (see `stable` in `tests/server/customs-unrecorded.test.mjs`).
- No new dependencies.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/planet-state.test.mjs"
```
The first Touch entry creates this test.

**Behavioral criteria** (each covered by a test in `tests/server/planet-state.test.mjs`):
1. A planet whose one moon has landed: `holdsCargo`, `cargoReady`, `cargoUnits === 1`, `delivered === false`, `planetActions` is `["transfer"]`, `line === "cargo ready for transfer"`.
2. Two moons, one landed: `cargoReady === false`, `moons` is `{ assigned: 2, settled: 1 }`, `line === "1 of 2 moons settled"`, `planetActions` is `[]`.
3. After a hand-appended `planet.delivered` for the cargo: `holdsCargo === false`, `cargoUnits === 0`, `delivered`, `line === "delivered to Fleet HQ"`; landing a second moon afterwards: `holdsCargo`, `cargoUnits === 1`, `cargoReady`.
4. A planet with no moons: `line === "no moons assigned"`, `planetActions` is `[]`.
5. A dependent planet reports each wait by reason: `unknown_stream`; `work_outstanding` (upstream has an unsettled moon); `cargo_waiting` (upstream landed, not delivered); and none once upstream is delivered with nothing outstanding. Waits come in `depends_on` order.
6. An upstream planet with no moon ever assigned, and one whose only delivery was cancelled (`cancelDelivery` after a park): reason `nothing_delivered`, the dependent's `line` is `waiting on stream <id> (it has delivered nothing)`, `supplyDue === false`, `planetActions` is `[]`.
7. `supplyDue` is true once every dependency has arrived and the planet was never supplied; false after a hand-appended `planet.supplied`; true again after an upstream planet lands and delivers more; `line === "waiting for supplies from Fleet HQ"` while due; `planetActions` is `["supply"]`.
8. An open carry voyage (hand-appended `ship.commissioned` + carry `voyage.launched`, as `tests/db/migration-004.test.mjs` does) makes `cargoReady` and `supplyDue` false; an adrift one gives `adrift` with its reason and direction, `line === "transfer adrift: <reason>"`, and `planetActions` `["transfer"]` or `["supply"]` by direction.
9. A moon with `reconciles` set and not merged: `reconciling` names it with its file count, `line` is the reconciling line (singular `1 file`), `planetActions` is `[]`.
10. A pending main-tree decision on a moon of the planet makes `planetActions` `[]` even with ready cargo.
11. `systemStages` for A, B, C(A,B), D(C) gives 1, 1, 2, 3 in orbit order; a planet naming an unknown stream gives `stage: null`, `blocked: "unknown stream 'billing'"`, and so does a planet that depends on it; barren planets are absent.
12. `assignPlanet` refuses a self-dependency and a dependency that closes a cycle (two- and three-stream cycles) with the messages above and appends nothing; a dependency on a not-yet-assigned stream is accepted.
13. `dependencyState` for a moon on a dependent planet: `waitingOnPlanets` lists the unmet streams and becomes `[]` when they have arrived; `suppliesDue` follows the planet.
14. `planetState` throws the two Refusals for an unknown and for a barren planet.
15. `worldWithStreams`: each moon's delivery writes exactly its `writes` paths (visible in the moon's worktree after `sendDelivery`), and two moons on different planets land without touching each other's files.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not send, launch or merge anything: no `sendTransfer`, no ship commissioning, no git.
- Do not change the scheduler, the snapshot, the CLI or the page; do not change `sendDelivery` (the first-delivery hold is task V1-TRANSFERS.06).
- Do not add columns, events or reducers.
- Do not update documentation (task V1-TRANSFERS.10).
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

### A1 — 2026-11-29 — accepted deviation
- **Original sha256**: f639d707eada063e5f4bf4b28905d8eb1471425ff9970b8ea21dc5db5d012792
- **Verdict ref**: FIX verdict, V1-TRANSFERS.04 (round 0 + FIX1), lanes-reviewer
- **Deviation**: `planetState(...).adrift` is set only when the newest carry voyage is `adrift` and its `direction` is `hq` or `planet`; a null direction gives `adrift: null`, and the planet is then described as if that voyage did not exist.
- **Reason accepted**: `adrift.to` is typed `"hq" | "planet"`; a null direction comes only from a carry voyage launched without `to`. Not throwing matches the spec's rule for absent data. Later tasks must always launch a transfer with `to`.
- **Affected paths**: `src/server/commands/planets.ts`
- **Acceptance criteria**: adds 16. An adrift carry voyage whose direction is null gives `adrift === null` (test added by V1-TRANSFERS.04-FIX2).

### A2 — 2026-11-29 — accepted deviation
- **Original sha256**: f639d707eada063e5f4bf4b28905d8eb1471425ff9970b8ea21dc5db5d012792
- **Verdict ref**: FIX verdict, V1-TRANSFERS.04 (round 0 + FIX1), lanes-reviewer
- **Deviation**: the first dispatch was cut by a network outage and continued on the same thread without re-running the gate. Round 0 then reported BLOCKED because `tests/server/deps.test.mjs` was missing from Touch; the planner's delta spec V1-TRANSFERS.04-FIX1 added `suppliesDue: false` to its two whole-object expectations.
- **Reason accepted**: the baseline stayed at `b2e32c7`; the audit shows the spec unmodified and every round-0 path in Touch. The Touch gap was a planning error, corrected by FIX1 with a clean audit.
- **Affected paths**: `tests/server/deps.test.mjs`
- **Acceptance criteria**: unchanged
