# Ground stop — Implementation Plan

> **For agentic workers:** this plan is lane-tagged for Lanes (`.lanes/config.json`). Run it with `/lanes-run`: DELEGATE tasks are emitted as specs and dispatched; KEEP tasks use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** space traffic control can issue a ground stop on a moon, a planet, a system or everything: ships in flight there are recalled within about a second, nothing new is sent there by anyone, and lifting the stop lets the work carry on with no question to answer.

**Architecture:** A ground stop is an event (`traffic.stopped` / `traffic.resumed`) projected into a `ground_stops` table. One module (`src/server/commands/traffic.ts`) answers "which stop covers this place" and refuses on it; every command that sends or moves work calls it, and `runVoyage` calls it inside the launch transaction. A flying voyage polls the same question once a second and aborts itself with the cause `recalled`; it then ends the way a ship that ran out of fuel ends, minus the limiter's bookkeeping. Because the poll reads the shared database, it reaches ships flown by any process.

**Tech Stack:** Node ≥ 22.13, TypeScript, `node:sqlite`; Preact + Vite for the page; tests with `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md` (read it first; section numbers below refer to it).

## Global Constraints

- **Vocabulary.** A **ground stop** is **issued** on a place and **lifted**. A ship is **recalled**. Never "hold" or "held" (that is a ship waiting on fuel), never "pause", "freeze" or "close" for the place, never `interrupted`, `out_of_fuel` or `adrift` for a recall. `tests/wording.test.mjs` must pass.
- **Names are fixed (spec §5):** commands `traffic.stop`, `traffic.resume`; functions `stopTraffic`, `resumeTraffic`; CLI `nexus traffic stop`, `nexus traffic resume`; events `traffic.stopped`, `traffic.resumed`, `voyage.recalled`; voyage status `recalled`; `ship.released` outcome `recalled`; actions `stop_traffic`, `resume_traffic`, carried in a list of their own named `traffic_actions`.
- A recall opens no decision, parks nothing, writes no `fuel.*` or `limiter.*` event and does not count as a wall hit.
- Only a person issues or lifts a stop. No code path appends `traffic.stopped` by itself. The one automatic `traffic.resumed` is the lift of a moon's own stop when its delivery is cancelled.
- An event that ends a voyage is written in one transaction with the release of its ship (`appendAll`).
- Every state change is an appended event with a reducer; after any test scenario `rebuild` must leave `dumpProjections` byte-equal. A reducer never reads the catalogue, the config, git or the clock (it uses `ev.ts`).
- SQL lives only in `src/db/statements.ts` (see `tests/db/registry.test.mjs`).
- No new dependencies. No test calls a real provider: `tests/guard.mjs` blocks it, and a config patch pins `c.roles` to fake providers.
- `src/server/commands/traffic.ts` must not import `src/server/dispatch.ts` (dispatch imports it).
- Security-routed files are edited only in the KEEP tasks that name them: `src/db/migrations/005.sql` (Task 1), `src/server/dispatch.ts` (Task 3). Those tasks stop for the owner's go before they start.
- Tests import from `dist/`; `npm test` builds first. One area: `npm test -- "tests/<dir>/*.test.mjs"`. Never two `npm test` at once in one tree.
- Each task lands as one commit on branch `feat/v1-ground-stop`. End commit messages with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

**Before the run:** set `pipeline.ledger` in `.lanes/config.json` to `.superpowers/sdd/2026-11-29-v1-ground-stop/progress.md`.

## Review Focus

Conditions the spec implies and its own test list (§7) does not exercise. Each has a test in the task named.

1. **The ship finishes in the same second the stop is issued.** Expected: a voyage whose adapter already reported `done` is treated as returned, not recalled; its work is audited as usual and nothing further is sent. Never both `voyage.returned` and `voyage.recalled` for one voyage. → Task 3.
2. **A stop is issued on a target that does not exist, on a barren planet, or on a moon with no task.** Expected: refused with a plain reason, nothing appended. → Task 2.
3. **A stop is issued twice at once from two processes** (Bridge and CLI). Expected: one standing stop; the second call is refused. → Task 2.
4. **A stop on a planet while a dock or a transfer that crashed halfway is waiting to be finished.** Expected: the finish is allowed (spec §4.3 "one that has begun finishes"); a fresh dock or transfer is refused. → Task 4.
5. **A stop with a very long note, a note with line breaks, or an empty note.** Expected: stored trimmed with line breaks folded to spaces and cut at 500 characters; an empty note reads as no note, and the refusal message and the banner have no dangling colon or dash. → Task 2 (store, message), Task 8 (banner).

## Task/Lane Map

| task | lane | tier | depends-on |
|---|---|---|---|
| 1 Migration 005, `recalled`, the `ground_stops` projection | KEEP | — | — |
| 2 `traffic.ts`: issue, lift, cover, refuse; a cancelled delivery lifts its moon's stop | DELEGATE | sol | 1 |
| 3 `runVoyage`: refuse at launch, recall in flight, end `recalled` | KEEP | — | 2 |
| 4 Deliveries, customs, docks, transfers and supply runs refuse a stopped place | DELEGATE | sol | 2 |
| 5 Reads: state line, actions, snapshot, system show, status | DELEGATE | sol | 2 |
| 6 Scheduler and cargo lore leave a stopped place alone | DELEGATE | terra | 5 |
| 7 HTTP commands and CLI | DELEGATE | terra | 3, 5 |
| 8 Page helpers: stops, banner and marker wording, commands | DELEGATE | terra | 7 |
| 9 Page components: banner, markers, `Ground stop` and `Lift` | KEEP | — | 8 |
| 10 End-to-end scenarios, wording, fork notes | KEEP | — | 4, 6, 9 |

## File Structure

- Create `src/db/migrations/005.sql` — `voyages.status` gains `recalled`; new table `ground_stops`.
- Create `src/db/reducers/traffic.ts` — reducers for `traffic.stopped`, `traffic.resumed`.
- Create `src/server/commands/traffic.ts` — the only place that knows what a stop covers.
- Modify `src/core/transitions.ts`, `src/db/reducers/{index,voyages}.ts`, `src/db/statements.ts`, `src/db/rebuild.ts` — storage.
- Modify `src/server/dispatch.ts` — launch refusal, the recall poll, the `recalled` ending.
- Modify `src/server/commands/{delivery,customs,dock,transfer,park,planets,query,system}.ts`, `src/server/scheduler/plan.ts`, `src/server/cargo-lore.ts`, `src/server/http/commands.ts`, `src/cli/run.ts`.
- Create `web/src/traffic.ts`, `web/src/components/GroundStop.tsx`; modify `web/src/{types,labels,planets}.ts`, `web/src/components/{Header,SystemView,MoonDetail}.tsx`, `web/src/style.css`.
- Tests: `tests/db/migration-005.test.mjs`, `tests/server/traffic.test.mjs`, `tests/server/recall.test.mjs`, `tests/server/traffic-refusals.test.mjs`, `tests/server/traffic-reads.test.mjs`, `tests/server/scheduler-traffic.test.mjs`, `tests/http/traffic-commands.test.mjs`, `tests/cli/traffic.test.mjs`, `tests/http/page-traffic.test.mjs`, `tests/e2e/ground-stop.test.mjs`.

---

### Task 1: Migration 005, `recalled`, the `ground_stops` projection (LANE: KEEP)

**Files:**
- Create: `src/db/migrations/005.sql`, `src/db/reducers/traffic.ts`, `tests/db/migration-005.test.mjs`
- Modify: `src/core/transitions.ts`, `src/db/reducers/index.ts`, `src/db/reducers/voyages.ts`, `src/db/statements.ts`, `src/db/rebuild.ts`

**Interfaces:**
- Produces, table (in `005.sql`):

```sql
CREATE TABLE ground_stops (id INTEGER PRIMARY KEY, target_kind TEXT NOT NULL CHECK (target_kind IN ('galaxy','system','planet','moon')),
                           target_id TEXT NOT NULL, task_id TEXT, note TEXT NOT NULL, since_ts TEXT NOT NULL,
                           stop_event_id INTEGER NOT NULL REFERENCES events(id), lifted_event_id INTEGER REFERENCES events(id));
CREATE UNIQUE INDEX ground_stops_standing ON ground_stops(target_kind, target_id) WHERE lifted_event_id IS NULL;
```

  `target_id` is the system id, the planet id, the moon id (never the task id), or `''` for the galaxy. `task_id` is set only for a moon.
- Produces, `voyages`: rebuilt by 004's set-aside-and-refill method with the status list of 004 plus `'recalled'`; every other column as in 004. Existing rows keep their order and values.
- Produces, statements: `"stops.insert"` (`@target_kind, @target_id, @task_id, @note, @since_ts, @stop_event_id`), `"stops.standing"` (all rows with `lifted_event_id IS NULL`, `ORDER BY id`), `"stops.lift"` (`UPDATE … SET lifted_event_id = @lifted_event_id WHERE target_kind = @target_kind AND target_id = @target_id AND lifted_event_id IS NULL`).
- Produces, transitions: `VoyageStatus` gains `"recalled"`; `"voyage.recalled": { launched: "recalled", working: "recalled" }`; `"voyage.superseded"` gains `recalled: "superseded"`.
- Produces, reducers: `voyage.recalled` (`set("voyage.recalled")` in `voyages.ts`); in `traffic.ts`, `traffic.stopped` (payload `{ target_kind, target_id, task_id?, note }` → `stops.insert` with `since_ts = ev.ts`) and `traffic.resumed` (payload `{ target_kind, target_id, because? }` → `stops.lift`; throws when no row changed). Registered in `REDUCERS`.
- Produces: `PROJECTION_TABLES` in `rebuild.ts` gains `"ground_stops"`, placed so the delete order still respects foreign keys.

- [ ] **Step 1: Stop for the owner's go** (this task edits `src/db/migrations/**`).
- [ ] **Step 2: Write the failing tests** in `tests/db/migration-005.test.mjs`, following `tests/db/migration-004.test.mjs` and `tests/fixtures/old-schema.mjs`:
  - `"005 keeps every voyages row and its order"`: a schema-4 database with three voyages (one `out_of_fuel`, one `turned_back`, one `docked`) reads back identical rows after opening.
  - `"a voyage can be recalled from launched and from working, and nowhere else"`: `nextVoyageStatus("launched", "voyage.recalled", id) === "recalled"`; from `"holding"` it throws `TransitionRefused`.
  - `"a recalled voyage can be superseded"`: `nextVoyageStatus("recalled", "voyage.superseded", id) === "superseded"`.
  - `"traffic.stopped then traffic.resumed leaves one lifted row"`: append both for `{ target_kind: "system", target_id: "S-x" }`; `stops.standing` is `[]`; the row's `lifted_event_id` is the second event's id and `since_ts` is the first event's `ts`.
  - `"two standing stops on one target cannot exist"`: a second `traffic.stopped` for the same target throws and appends nothing.
  - `"traffic.resumed with nothing standing throws"`.
  - `"rebuild leaves the projections byte-equal with a stop standing and one lifted"`.
- [ ] **Step 3: Run** `npm test -- "tests/db/migration-005.test.mjs"` — expected: FAIL (no migration 005).
- [ ] **Step 4: Implement** the migration, statements, transitions and reducers above.
- [ ] **Step 5: Run** `npm test -- "tests/db/*.test.mjs"` — expected: PASS, including `registry.test.mjs`.
- [ ] **Step 6: Commit** — `feat(db): migration 005, the ground-stop projection and the recalled voyage status`

### Task 2: `traffic.ts`: issue, lift, cover, refuse; a cancelled delivery lifts its moon's stop (LANE: DELEGATE, tier sol)

**Files:**
- Create: `src/server/commands/traffic.ts`, `tests/server/traffic.test.mjs`
- Modify: `src/server/commands/park.ts`

**Interfaces:**
- Consumes: Task 1's statements and events; `append`, `appendAll` from `src/db/events.ts`; `Refusal` from `src/server/errors.ts`; `Galaxy` from `src/server/galaxy.ts`. Ids: a planet id is `<system-id>/<planet-name>`, a moon id is `<system-id>/<planet-name>/<moon-name>`; `moons.byTask` resolves a task id.
- Produces, in `src/server/commands/traffic.ts`:

```ts
export type StopKind = "galaxy" | "system" | "planet" | "moon";
export type StopView = { target_kind: StopKind; target_id: string; task_id: string | null; note: string; since: string };
export type Place = { systemId?: string | null; planetId?: string | null; moonId?: string | null };
export type TrafficAction = "stop_traffic" | "resume_traffic";

export function standingStops(g: Galaxy): StopView[];
/** The nearest standing stop that covers the place: its moon's, else its planet's, else its system's, else the galaxy's. */
export function stopCovering(g: Galaxy, place: Place): StopView | null;
/** "ground stop on system 'S-x' since <ISO time>: <note>" — no colon and no note when the note is empty. */
export function stopMessage(g: Galaxy, stop: StopView): string;
/** Throws Refusal(stopMessage, { stop }) when a stop covers the place. */
export function refuseIfStopped(g: Galaxy, place: Place): void;
/** For a place's own card: ["stop_traffic"] when nothing covers it, ["resume_traffic"] when it carries a stop itself, [] when only a stop above covers it. */
export function trafficActions(g: Galaxy, kind: StopKind, id: string): TrafficAction[];   // id: system id, planet id or moon id; "" for the galaxy
export function stopTraffic(g: Galaxy, input: { target: StopKind; id?: string; note?: string }): { stop: StopView; inFlight: number };
export function resumeTraffic(g: Galaxy, input: { target: StopKind; id?: string }): { lifted: StopView };
/** Events that lift the moon's own stop, or [] when it carries none. For a caller's own transaction. */
export function liftMoonStop(g: Galaxy, moonId: string, because: string): NexusEvent[];
```

- `stopTraffic` / `resumeTraffic` input: `id` is the system id, the planet id, or for `moon` the **task id**; absent for `galaxy`. The stored `target_id` for a moon is the moon id, with `task_id` beside it.
- `stopMessage` names the target as `all traffic`, `system '<id>'`, `planet '<name>'` or `moon <task-id>`.
- `stopTraffic` refuses: an unknown system, planet or task; a planet with no stream assigned; a target that already carries a standing stop (checked inside the append's transaction). `inFlight` is the number of `voyages.inFlight` rows the new stop covers. The note is trimmed, whitespace runs folded to one space, cut at 500 characters; absent → `""`.
- `resumeTraffic` refuses when the target carries no standing stop ("no ground stop on …").
- Events carry the target's scope columns (`system_id`, `planet_id`, `moon_id`, `task_id`) where they exist.
- `cancelDelivery` in `park.ts`: `moon.cleared` and `liftMoonStop(g, moon.id, "delivery_cancelled")` are appended in one `appendAll`.

- [ ] **Step 1: Write the failing tests** in `tests/server/traffic.test.mjs` (worlds from `tests/fixtures/world.mjs` and `tests/fixtures/waterfall.mjs`; end each with the rebuild byte-equality check used in `tests/server/dispatch-fuel.test.mjs`)
  - `"a stop on a system covers its planets and moons and nothing else"`: two systems; `stopCovering` for a moon of the stopped system returns the system stop; for the other system `null`.
  - `"the nearest stop wins"`: stops on a system and on one of its moons; `stopCovering({ moonId })` has `target_kind: "moon"`; after `resumeTraffic({ target: "moon", id: taskId })` it has `target_kind: "system"`.
  - `"a galaxy stop covers everything"`.
  - `"a second stop on the same target is refused, and two callers cannot both succeed"`: two galaxy handles on one repository; exactly one `stopTraffic` returns, the other throws `Refusal`; one standing row.
  - `"lifting a stop that is not there is refused"`.
  - `"an unknown id, a barren planet and an unknown task are refused and append nothing"`: `events.maxId` unchanged.
  - `"the note is folded, trimmed and cut at 500 characters"`: input `"  a\n\nb  "` stores `"a b"`; a 600-character note stores 500.
  - `"the message has no dangling colon without a note"`: `stopMessage` equals `ground stop on system '<id>' since <since>`; with note `"x"` it ends `: x`.
  - `"refuseIfStopped throws with the stop in its details"`.
  - `"trafficActions: stop when free, resume on the carrier, nothing under a stop from above"`.
  - `"inFlight counts only the ships the stop covers"`: a `slow` delivery in flight in each of two systems; stopping one system reports `1`. (Assert only the count; what becomes of the voyage is Task 3's.)
  - `"cancelling a delivery lifts that moon's own stop and leaves a planet stop standing"`: `traffic.resumed` with `because: "delivery_cancelled"` is in the same transaction as `moon.cleared` (adjacent event ids).
- [ ] **Step 2: Run** `npm test -- "tests/server/traffic.test.mjs"` — expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and `npm test -- "tests/server/park*.test.mjs"` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(traffic): issue and lift a ground stop; what a stop covers`

### Task 3: `runVoyage`: refuse at launch, recall in flight, end `recalled` (LANE: KEEP)

**Files:**
- Modify: `src/server/dispatch.ts`, `src/server/commands/park.ts`
- Create: `tests/server/recall.test.mjs`

**Interfaces:**
- Consumes: `stopCovering`, `refuseIfStopped`, `type StopView` from Task 2.
- Produces, in `dispatch.ts`:

```ts
export const RECALL_POLL_MS = 1000;
// VoyageInput gains:  recallPollMs?: number   (tests pass a small value)
// DispatchOutcome.parkReason may now be "recalled" (no park, no decision; the cargo awaits pickup or the moon is audited again)
```

- Behaviour:
  1. Inside the launch `appendAll`, before the scheduler limits: `refuseIfStopped(g, { systemId, planetId, moonId })` from the moon's scope. A refused launch appends nothing and commissions no ship.
  2. After the launch, an interval of `input.recallPollMs ?? RECALL_POLL_MS` asks `stopCovering` for the same place; on a hit it remembers the stop and calls `abortFor("recalled")`. The interval is cleared in the existing `finally`. A throw inside the check is swallowed (a failed check never breaks a voyage).
  3. `abortCause` gains `"recalled"`. After the "someone else already parked this voyage" check and after the main-tree check (unchanged, still runs), and only when `out.done` is not set: if `abortCause === "recalled"`, append in one `appendAll`:

```ts
{ kind: "voyage.recalled", ...scope, voyage_id, ship_id, payload: { stop: { target_kind, target_id } } },
{ kind: "ship.released",   ...scope, voyage_id, ship_id, payload: { voyage_id, outcome: "recalled" } },
{ kind: role === "implement" ? "moon.awaiting_pickup" : "moon.review_abandoned", ...scope, payload: {} },
```

     then `out.parkReason = "recalled"` and return. No `fuel.exhausted`, no `endOutOfFuel`, no `parkVoyage`.
  4. `out.done` set wins over a recall: the voyage returns as today.
- `park.ts`: `SUPERSEDABLE` gains `"recalled"`, and `releaseMoonVoyages` treats a `recalled` voyage like an `out_of_fuel` one (its ship was already released, so no second `ship.released`).

- [ ] **Step 1: Stop for the owner's go** (this task edits `src/server/dispatch.ts`).
- [ ] **Step 2: Write the failing tests** in `tests/server/recall.test.mjs`, using the `adapterOf` / `untilAborted` / `fly` helpers pattern of `tests/server/dispatch-fuel.test.mjs` and `recallPollMs: 20`:
  - `"a launch to a stopped moon is refused and commissions no ship"`: stop on the planet; `runVoyage` rejects with a `Refusal` whose message starts `ground stop on planet`; `ships.all` and `events.maxId` unchanged.
  - `"a flying delivery is recalled"`: an adapter that waits for the abort; `stopTraffic` on the system 50 ms after launch; within 2 s the outcome has `parkReason: "recalled"`; voyage status `recalled`; ship `idle` with `voyage_count` unchanged; moon `awaiting_pickup`; `decisions.pending` empty; no event of kind `voyage.adrift`, `moon.adrift`, `fuel.exhausted` or `limiter.held`; `voyage.recalled` and `ship.released` have adjacent ids and the release's outcome is `recalled`; `voyage.recalled`'s payload is `{ stop: { target_kind: "system", target_id } }`.
  - `"a flying customs voyage is recalled and the moon is audited again"`: through `sendCustoms` with a waiting review adapter; verdict `null`; moon `audited`; the delivery voyage still `holding`.
  - `"a stop issued from another handle on the same galaxy recalls the ship"`: `stopTraffic` through a second `openGalaxy` on the same repository.
  - `"a ship that reported done before the recall landed has returned, not been recalled"` (Review Focus 1): an adapter that yields `done` and then waits 100 ms before ending, with the stop issued in between; exactly one of `voyage.returned` / `voyage.recalled` exists and it is `voyage.returned`.
  - `"a recall with a changed main tree still opens main_tree_changed, and with an unchanged tree opens nothing"`: commit to the fixture's main tree during the flight.
  - `"a recall beats an error the adapter reported on the way down"`: the adapter yields a `rate_limited` error after the abort; the voyage is `recalled`, not `out_of_fuel`.
  - `"after the lift the pickup carries the work on: new round, no fix round used"`: `sendDelivery` on the `awaiting_pickup` moon succeeds; the new voyage's `round` is 2; the recalled voyage is `superseded` with no second `ship.released`; `moon.round` rules as in `tests/server/delivery-fuel.test.mjs`.
  - each test ends with the rebuild byte-equality check.
- [ ] **Step 3: Run** `npm test -- "tests/server/recall.test.mjs"` — expected: FAIL.
- [ ] **Step 4: Implement** the four behaviours and the `park.ts` change.
- [ ] **Step 5: Run** `npm test -- "tests/server/*.test.mjs"` — expected: PASS.
- [ ] **Step 6: Commit** — `feat(dispatch): a ground stop refuses a launch and recalls a ship in flight`

### Task 4: Deliveries, customs, docks, transfers and supply runs refuse a stopped place (LANE: DELEGATE, tier sol)

**Files:**
- Modify: `src/server/commands/delivery.ts`, `src/server/commands/customs.ts`, `src/server/commands/dock.ts`, `src/server/commands/transfer.ts`
- Create: `tests/server/traffic-refusals.test.mjs`

**Interfaces:**
- Consumes: `refuseIfStopped(g, place)` from Task 2; `moonScope(g, moon)` from `dispatch.ts` gives `{ system_id, planet_id, moon_id, … }`.
- Behaviour (spec §4.2, §4.3):
  - `sendDelivery`, `sendCustoms`: `refuseIfStopped` for the moon as the first precheck after `requireTreeAnswered`, before any worktree, gate, limiter or spec write.
  - `dockCargo`: refused for a stopped moon unless the dock is being finished (the existing `finishing` or `resuming` cases: the merge was already begun).
  - `carry` in `transfer.ts` (both directions): refused for a stopped planet unless an open voyage of this planet is being finished (the existing `open` case). The check also runs inside the launch transaction (`stillOffered`), so a stop and a launch cannot cross. The record-only path ("already there, no ship flies") is refused under a stop as well.
  - Not changed and not refused: `recordVerdict`, `replyMoon`, `parkStaleMoon`, `cancelDelivery`, `assignPlanet`, `assignMoon`, `answerDecision`.

- [ ] **Step 1: Write the failing tests** in `tests/server/traffic-refusals.test.mjs`; for each refusal assert the message starts `ground stop on`, `events.maxId` is unchanged and no worktree was created:
  - `"delivery.send is refused under a moon, planet, system and galaxy stop"` (four cases, one world each or lifted between).
  - `"customs.send is refused for a stopped moon"` (moon `audited`).
  - `"cargo.dock is refused for a stopped moon"` (moon `reviewing` with APPROVE).
  - `"transfer.send and supplies.send are refused for a stopped planet"` (`worldWithStreams`, `landMoon`).
  - `"a transfer left open by a dead process is finished under a stop; a fresh one is refused"` (Review Focus 4): set up the open voyage the way `tests/server/transfer.test.mjs` does for its crash case.
  - `"a dock that crashed after its merge is finished under a stop"` (follow the resume case in `tests/server/dock.test.mjs`).
  - `"the record-only transfer is refused under a stop"`.
  - `"verdict.record, a reply, a hand park, delivery.cancel, planet assign and moon assign still work under a stop"`.
  - `"the same commands work again after the lift"`.
- [ ] **Step 2: Run** `npm test -- "tests/server/traffic-refusals.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it with `tests/server/{delivery,customs,dock,transfer}*.test.mjs` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(traffic): nothing is sent or moved to a place under a ground stop`

### Task 5: Reads: state line, actions, snapshot, system show, status (LANE: DELEGATE, tier sol)

**Files:**
- Modify: `src/server/commands/planets.ts`, `src/server/commands/query.ts`, `src/server/commands/system.ts`
- Create: `tests/server/traffic-reads.test.mjs`

**Interfaces:**
- Consumes: `stopCovering`, `standingStops`, `trafficActions`, `type StopView`, `type TrafficAction` from Task 2.
- Produces:
  - `PlanetState` gains `stopped: StopView | null`; when set, `line` is `"ground stop"` (ahead of every other line).
  - `planetActions(g, planetId)` returns `[]` for a stopped planet, except that an action that would finish an open carry voyage is not its concern (it already returns nothing while one is open).
  - `availableActions(g, taskId, ctx)` for a stopped moon returns its usual list without `"send"`, `"inspect"` and `"dock"`.
  - Snapshot: top-level `stops: StopView[]`; top-level `traffic_actions: TrafficAction[]` for the galaxy; each system row gains `stopped: StopView | null` and `traffic_actions: TrafficAction[]`; each assigned planet view gains `traffic_actions` (its `stopped` is in `state`); each assigned moon row gains `stopped` and `traffic_actions`.
  - `MoonDetail` gains `stopped: StopView | null` and `traffic_actions: TrafficAction[]`.
  - `showSystem` returns the same additions on its `system` and `planets`; `status()` returns `stops: StopView[]` beside `decisions`.
  - `fuelFields` reports no fuel wait for a stopped moon (it has no `send` or `inspect` action).
- The `Action` and `PlanetAction` unions are unchanged: stop actions live only in `traffic_actions`.

- [ ] **Step 1: Write the failing tests** in `tests/server/traffic-reads.test.mjs`:
  - `"a stopped planet's line is 'ground stop' and it offers no transfer or supply"`: planet with cargo ready; `state.stopped.target_kind` is where the stop sits.
  - `"a stopped moon keeps reply, cancel_delivery, answer, park_stale and record_verdict but not send, inspect or dock"`: one case per moon status that offers each.
  - `"snapshot lists standing stops and marks each system, planet and moon with the nearest one"`.
  - `"traffic_actions: stop on a free place, resume on the carrier, nothing below a stop from above"` for system, planet and moon in the snapshot.
  - `"moonDetail carries stopped and traffic_actions"`.
  - `"showSystem and status carry the stops"`.
  - `"a stopped moon shows no fuel wait"` (pool `low` via `fuelPatch`).
  - `"after the lift every read is as before the stop"`: deep-equal snapshots (minus `cursor`).
- [ ] **Step 2: Run** `npm test -- "tests/server/traffic-reads.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it with `tests/server/planet-state.test.mjs`, `tests/server/query-fuel.test.mjs`, `tests/http/reads*.test.mjs` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(traffic): every read says what is under a ground stop`

### Task 6: Scheduler and cargo lore leave a stopped place alone (LANE: DELEGATE, tier terra)

**Files:**
- Modify: `src/server/scheduler/plan.ts`, `src/server/cargo-lore.ts`
- Create: `tests/server/scheduler-traffic.test.mjs`

**Interfaces:**
- Consumes: `stopCovering` from Task 2.
- Behaviour: in `planWithHolds`, a planet a stop covers contributes no planet action (including the finish of an open carry voyage: that is for a person under a stop), and a moon a stop covers contributes no candidate at all, so no action (not `park_stale`, not `record_verdict`) and no hold. In `cargo-lore.ts`, lore is not requested for a system whose own id or the galaxy carries a stop; it is requested as usual after the lift.

- [ ] **Step 1: Write the failing tests** in `tests/server/scheduler-traffic.test.mjs` (pattern of `tests/server/scheduler-plan.test.mjs` and `scheduler-transfers.test.mjs`):
  - `"plan offers nothing for a stopped system and still plans the other system"` at `roundabout`.
  - `"a stopped moon gives no hold when its pool is low"`: `holds` is empty for it.
  - `"a stale voyage and an unrecorded verdict under a stop are not planned, and are planned after the lift"`.
  - `"a stopped planet's ready transfer is not planned"`.
  - `"at roundabout the loop sends the pickup after the lift"`: with a running scheduler (`tests/server/scheduler-loop.test.mjs` pattern), a moon left `awaiting_pickup`, a stop standing: `settled()` leaves it untouched; after `resumeTraffic` and `settled()` the moon has moved on.
  - `"cargo lore is not requested for a stopped system"` (pattern of `tests/server/cargo-lore.test.mjs`).
- [ ] **Step 2: Run** `npm test -- "tests/server/scheduler-traffic.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -- "tests/server/scheduler*.test.mjs"` and `"tests/server/cargo-lore.test.mjs"` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(scheduler): nothing is planned under a ground stop`

### Task 7: HTTP commands and CLI (LANE: DELEGATE, tier terra)

**Files:**
- Modify: `src/server/http/commands.ts`, `src/cli/run.ts`
- Create: `tests/http/traffic-commands.test.mjs`, `tests/cli/traffic.test.mjs`

**Interfaces:**
- Consumes: `stopTraffic`, `resumeTraffic`, `standingStops`, `stopMessage` (Task 2); the reads of Task 5; `parkReason: "recalled"` (Task 3).
- Produces, HTTP (in `COMMANDS`): `"traffic.stop"` with fields `{ target: s(false, ["galaxy","system","planet","moon"]), id: s(true), note: s(true) }` → `stopTraffic`; `"traffic.resume"` with `{ target: …, id: s(true) }` → `resumeTraffic`. A missing `id` for a non-galaxy target is a `BadRequest`; a refusal is 409 as for every command.
- Produces, CLI:
  - `nexus traffic stop <id> [--note <text>]` and `nexus traffic stop --all [--note <text>]`; `nexus traffic resume <id>` and `nexus traffic resume --all`.
  - `<id>` is resolved in this order: a system id, a planet id, a task id; none → a refusal "nothing called '<id>' to stop".
  - Output of stop: `ground stop issued on <target> — <n> ships in flight are being recalled` (`1 ship … is being recalled`, `no ship in flight`). Output of resume: `ground stop on <target> lifted`.
  - `nexus status` and `nexus system show` print standing stops first, one line each (`stopMessage`), and nothing extra when there are none.
  - `nexus delivery send` / `nexus customs send` whose voyage was recalled print `recalled: <stopMessage> — cargo awaits pickup` (customs: `— the moon is audited again`) and exit 2.
  - Usage text gains the two lines under the existing command list; `traffic` is added to the accepted first words.

- [ ] **Step 1: Write the failing tests**
  - `tests/http/traffic-commands.test.mjs` (pattern of `tests/http/transfer-commands.test.mjs`): `"traffic.stop answers 200 with the stop and the ships in flight"`; `"a second traffic.stop on the same target is 409"`; `"traffic.stop without an id for a system is 400"`; `"an unknown target value is 400"`; `"traffic.resume answers 200, and 409 when nothing stands"`; `"delivery.send to a stopped moon is 409 with the stop in details"`; `"a slow delivery started through the server is recalled by traffic.stop and the moon is awaiting_pickup"` (wait on the feed as `tests/http/commands.test.mjs` does); `"the snapshot read carries stops"`.
  - `tests/cli/traffic.test.mjs` (pattern of `tests/cli/transfer.test.mjs`): `"traffic stop resolves a system id, a planet id and a task id"`; `"traffic stop --all then traffic resume --all"`; `"an unknown id is refused"`; `"status prints standing stops first"`; `"--note is stored and shown"`; `"--json prints the result object"`.
- [ ] **Step 2: Run** `npm test -- "tests/http/traffic-commands.test.mjs" "tests/cli/traffic.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them with `tests/http/commands*.test.mjs` and `tests/cli/*.test.mjs` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(traffic): traffic.stop and traffic.resume over HTTP and the CLI`

### Task 8: Page helpers: stops, banner and marker wording, commands (LANE: DELEGATE, tier terra)

**Files:**
- Create: `web/src/traffic.ts`, `tests/http/page-traffic.test.mjs`
- Modify: `web/src/types.ts`, `web/src/labels.ts`, `web/src/planets.ts`

**Interfaces:**
- Consumes: the snapshot and moon-detail fields of Task 5, re-declared in `web/src/types.ts` (the page never imports from `src/`): `Stop = { target_kind: "galaxy" | "system" | "planet" | "moon"; target_id: string; task_id: string | null; note: string; since: string }`, `TrafficAction = "stop_traffic" | "resume_traffic"`, `Snapshot.stops`, `Snapshot.traffic_actions`, `stopped`, `traffic_actions`; `PlanetState.stopped`.
- Produces, in `web/src/traffic.ts` (pure, tested without a browser):

```ts
export function asStop(value: unknown): Stop | null;
export function trafficActionsOf(row: Record<string, unknown>): TrafficAction[];
/** "Ground stop: system 'S-x' (since 14:02) — wrong auth model"; no dash without a note. */
export function stopBanner(stop: Stop, formatTime: (iso: string) => string): string;
/** "ground stop" on the place that carries it; otherwise "ground stop on the system" / "on the planet" / "on all traffic". */
export function stopMarker(stop: Stop, ownKind: Stop["target_kind"], ownId: string): string;
export function trafficCommand(action: TrafficAction, target: Stop["target_kind"], id: string | null, note?: string):
  | { name: "traffic.stop"; body: { target: string; id?: string; note?: string }; label: "Ground stop" }
  | { name: "traffic.resume"; body: { target: string; id?: string }; label: "Lift" };
```

  For a moon, `id` in the command body is the task id (`stop.task_id` when lifting from the banner).
- `asPlanetState` in `planets.ts` parses `stopped`; `statusText` in `labels.ts` maps `recalled` → `recalled` (listed explicitly, beside `out_of_fuel`).

- [ ] **Step 1: Write the failing tests** in `tests/http/page-traffic.test.mjs` (same compile-and-import harness as `tests/http/page-planets.test.mjs`, with `traffic.ts` and `types.ts`):
  - `"asStop accepts a stop and rejects anything else"`.
  - `"the banner names the target, the time and the note, and has no dash without a note"` (Review Focus 5): with `formatTime = () => "14:02"`, `Ground stop: system 'S-x' (since 14:02) — wrong auth model`; without a note it ends `(since 14:02)`; a moon stop reads `moon <task-id>`; a galaxy stop reads `all traffic`.
  - `"the marker says where the stop sits"`: own → `ground stop`; a system stop seen from a planet → `ground stop on the system`; galaxy → `ground stop on all traffic`.
  - `"the commands carry target, id and note"`: stop with note → `{ name: "traffic.stop", body: { target: "planet", id, note } }`; galaxy → no `id` key; resume → `traffic.resume`; a moon lifted from the banner uses the task id.
  - `"trafficActionsOf ignores anything that is not a traffic action"`.
  - `"asPlanetState keeps stopped"`; `"statusText words recalled"`.
- [ ] **Step 2: Run** `npm test -- "tests/http/page-traffic.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it, `npm test -- "tests/http/page-*.test.mjs"` and `npm run build:web` — expected: PASS and a clean build.
- [ ] **Step 5: Commit** — `feat(page): ground stop wording and commands`

### Task 9: Page components: banner, markers, `Ground stop` and `Lift` (LANE: KEEP)

Routed KEEP by ROUTING rule (b): five component and style files in one change, with no rendering test harness for the page.

**Files:**
- Create: `web/src/components/GroundStop.tsx`
- Modify: `web/src/components/Header.tsx`, `web/src/components/SystemView.tsx`, `web/src/components/MoonDetail.tsx`, `web/src/style.css`

**Interfaces:**
- Consumes: `asStop`, `trafficActionsOf`, `stopBanner`, `stopMarker`, `trafficCommand` from Task 8; `useCommand` from `ActionBar.tsx`; the pattern of `PlanetActions.tsx`.
- `GroundStop({ b, target, id, actions })`: renders nothing for `[]`; for `stop_traffic` a `Ground stop` button that reveals a one-line note field with `Issue` and `Never mind` (no browser dialog); for `resume_traffic` a `Lift` button. Uses `useCommand` from `ActionBar.tsx`, errors shown beneath as other actions do, clicks do not bubble to the row.
- Layout (spec §6): the header shows a `Ground stop` control for all traffic and, while any stop stands, one banner line per stop (`stopBanner`) with `Lift`. A system heading, each staged planet line and each assigned moon row show the marker when stopped and the `GroundStop` control from their `traffic_actions`. `MoonDetail` shows the marker above its action bar. A stopped planet's line is the server's `state.line`.

- [ ] **Step 1: Implement** the component and place it as the layout line above says. The feed and the fleet panel need no new component: a recalled voyage's status is worded by `statusText`, and the three new event kinds appear in the feed the way every other kind does.
- [ ] **Step 2: Run** `npm run build:web` and `npm test -- "tests/http/page-*.test.mjs" "tests/http/static.test.mjs"` — expected: a clean build and PASS.
- [ ] **Step 3: Walk it once** on a demo galaxy with `node dist/cli/main.js serve` and the fake provider: issue a stop on a system with a note, see the banner and the markers, see `Send` buttons gone, lift it from the banner; issue and lift one on a single moon. Record what was seen in the commit body.
- [ ] **Step 4: Commit** — `feat(page): the ground stop banner, markers and controls`

### Task 10: End-to-end scenarios, wording, fork notes (LANE: KEEP)

**Files:**
- Create: `tests/e2e/ground-stop.test.mjs`
- Modify: `tests/wording.test.mjs` (only if a rule must be added), `CLAUDE.md`, `docs/USER-GUIDE.md`

**Interfaces:**
- Consumes: everything above; `startStreams` / `worldWithStreams` / `landMoon` from `tests/fixtures/waterfall.mjs`; `tests/fixtures/hard-kill-child.mjs` and the child-process pattern of `tests/cli/transfer.test.mjs` (a child `nexus` needs `NEXUS_FAKE_SCRIPTS`).

- [ ] **Step 1: Write the tests** in `tests/e2e/ground-stop.test.mjs`:
  - `"done-when: a stop on one of two systems in flight"` (spec §7): at `roundabout`, two systems each with a slow stream; `traffic.stop` on the first; within 2 s every voyage of the first is `recalled` or was already returned, none is launched there afterwards, the second system runs to Fleet HQ; `traffic.resume`; the first runs to Fleet HQ with no further command; `decisions.pending` was empty throughout.
  - `"a ship flown by another process is recalled"`: a child `nexus delivery send` on a slow script; `stopTraffic` from the test's own handle; the child exits 2 and prints `recalled:`; the moon is `awaiting_pickup`.
  - `"a transfer in progress when the stop arrives finishes; the next is refused"`.
  - `"at manual nothing moves after the lift"`.
  - `"rebuild is byte-equal after the whole scenario"`.
- [ ] **Step 2: Run** `npm test -- "tests/e2e/ground-stop.test.mjs"` — fix whatever it finds in the owning file (a security-routed file means stopping for the owner's go).
- [ ] **Step 3: Run the full suite** `npm test` — expected: PASS, including `tests/wording.test.mjs`. Search `src/`, `web/src/` and `prompts/` for `paused`, `frozen`, `held` and `hold` introduced by this branch and replace any that describe a ground stop.
- [ ] **Step 4: Documentation.** `CLAUDE.md`: a fork note for this piece (what a ground stop is, the names, what is and is not refused, what a recall leaves behind, migration 005) and gotchas (the recall poll is `RECALL_POLL_MS`, tests pass `recallPollMs`; a moon's stop is lifted by `delivery cancel`; `traffic.ts` must not import `dispatch.ts`). `docs/USER-GUIDE.md`: a short "Stopping an effort" section with the two CLI commands and the Bridge control. Check `git diff package-lock.json` is empty.
- [ ] **Step 5: Commit** — `test(e2e): ground stop scenarios; docs: fork notes and user guide`
