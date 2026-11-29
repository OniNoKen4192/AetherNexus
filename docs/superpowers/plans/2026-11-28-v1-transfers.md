# Transfers to Fleet HQ and planet dependencies — Implementation Plan

> **For agentic workers:** this plan is lane-tagged for Lanes (`.lanes/config.json`). Run it with `/lanes-run`: DELEGATE tasks are emitted as specs and dispatched; KEEP tasks use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a planet's finished work is carried to Fleet HQ by a transfer ship, a planet that depends on other streams is supplied from Fleet HQ and then starts, and a merge conflict becomes a reconciliation task, all without the owner timing or merging anything.

**Architecture:** A transfer is a planet-scoped voyage (role `carry`, ship job `transfer`, fleet `hq`) flown synchronously by two new commands in `src/server/commands/transfer.ts`. What a planet holds, has delivered and has been supplied with is projected from events into new `planets` columns, and one query module (`src/server/commands/planets.ts`) turns that into a state, the available actions and the waterfall stages; the scheduler, the HTTP layer, the CLI and the page all read from it. A conflict ends the voyage `turned_back` and the server assigns a generated task to a moon on the planet, whose delivery starts from a commit that holds both sides.

**Tech Stack:** Node ≥ 22.13, TypeScript, `node:sqlite`; Preact + Vite for the page; tests with `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` (read it first; section numbers below refer to it).

## Global Constraints

- **Vocabulary.** Places don't move; ships do. A planet is never "finished", "closed" or "adrift": cargo waits there, ships carry it. The job is a *transfer*; the trip outward is a *supply run*. `freighter` and `carrier` are hull or formation names in catalogue data and nothing else (`tests/wording.test.mjs`).
- **Names are fixed (spec §5):** commands `transfer.send`, `supplies.send`; functions `sendTransfer`, `sendSupplies`; CLI `nexus transfer send <planet-id>`, `nexus supplies send <planet-id>`; action names `transfer`, `supply`; events `planet.delivered`, `planet.supplied`, `voyage.turned_back`; voyage status `turned_back`; fleet and faction `hq`.
- No new dependencies. No model call anywhere in this plan except through the existing delivery and customs path on the fake provider.
- Every state change is an appended event with a reducer; after any test scenario `rebuild` must leave `dumpProjections` byte-equal. A reducer never reads the catalogue, the config, git or the clock.
- An event that ends a voyage is written in one transaction with the release of its ship (`appendAll`).
- Check before act for every merge: a crash between a merge and its events must not merge twice.
- A transfer or supply run never asks the limiter, never counts against `scheduler.max_concurrent_ships` or `per_provider_max`, and never appears in a provider's fuel gauge.
- SQL lives only in `src/db/statements.ts` (see `tests/db/registry.test.mjs`).
- Picks are seeded (`mulberry32`) from `fleet.seed` and database state read inside the transaction; no `Math.random`, no clock.
- No test calls a real provider: `tests/guard.mjs` blocks it, and a config patch pins `c.roles` to fake providers.
- Security-routed files are edited only in the KEEP tasks that name them: `src/db/migrations/004.sql` (Task 1), `src/core/git.ts` and `src/validate/audit.ts` (Task 3). Those tasks stop for the owner's go before they start.
- Tests import from `dist/`; `npm test` builds first. One area: `npm test -- "tests/<dir>/*.test.mjs"`. Never two `npm test` at once in one tree.
- Each task lands as one commit on branch `design/v1-transfers`. End commit messages with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

**Before the run:** set `pipeline.ledger` in `.lanes/config.json` to `.superpowers/sdd/2026-11-28-v1-transfers/progress.md`.

## Review Focus

Conditions the spec implies and its own test list (§8) does not exercise. Each has a test in the task named.

1. **Two processes send the same transfer at once** (CLI and server). Expected: one ship docks; the other call refuses or finds it done; never two docked voyages for one cargo. → Task 5.
2. **The HQ worktree or the planet worktree was deleted by hand, or has stray uncommitted files.** Expected: a deleted worktree is recreated; a dirty one refuses with a plain reason and merges nothing. → Task 5.
3. **A stream others depend on has delivered nothing and has nothing left to deliver** (every delivery cancelled, or no moon ever assigned). Expected: dependents show "waiting on stream `<id>`" with the reason that it has delivered nothing; nothing loops. → Task 4.
4. **An upstream stream delivers again while a dependent planet has a delivery in flight.** Expected: the supply run merges into the planet's branch; the moon in flight is untouched and its later dock merges or parks by the normal rules. → Task 7.
5. **A conflict with no markers to resolve** (one side deleted the file, the other changed it) **or in a file with a space in its name.** Expected: the reconciliation task is still written, lists the file, and says which kind of conflict it is. → Task 6.

## Task/Lane Map

| task | lane | tier | depends-on |
|---|---|---|---|
| 1 Migration 004, planet cargo projection, planet-scoped voyages, `turned_back` | KEEP | — | — |
| 2 Catalogue: transfer formations, `hq` names, transfer weight | DELEGATE | terra | — |
| 3 Git: a merge that keeps its conflicts; audit: leftover markers | KEEP | — | 1 |
| 4 Planet state, actions, stages; cycle refusal at `planet assign` | DELEGATE | sol | 1 |
| 5 `sendTransfer` and `sendSupplies`: the clean paths, adrift, re-send | KEEP | — | 2, 3, 4 |
| 6 Conflict: turn back, reconciliation task, its delivery, the cap; the first-delivery hold | KEEP | — | 5 |
| 7 Scheduler: plan and run transfers and supply runs | DELEGATE | sol | 6 |
| 8 HTTP commands, CLI, snapshot and status reads | DELEGATE | terra | 7 |
| 9 Page: stages, planet state lines, buttons | DELEGATE | terra | 8 |
| 10 End-to-end scenarios, wording, fork notes | KEEP | — | 9 |

## File Structure

- Create `src/db/migrations/004.sql` — schema for everything below.
- Create `src/server/commands/planets.ts` — the only place that decides a planet's state, actions and stage.
- Create `src/server/commands/transfer.ts` — `sendTransfer`, `sendSupplies`, the adrift and re-send paths.
- Create `src/server/commands/reconcile.ts` — turning a turned-back voyage into a task: spec text, assignment, the cap.
- Modify `src/core/transitions.ts`, `src/db/reducers/{voyages,planets,moons}.ts`, `src/db/statements.ts` — storage.
- Modify `src/core/catalogue/builtin.ts`, `src/core/weight.ts`, `src/core/git.ts`, `src/validate/audit.ts`.
- Modify `src/server/commands/{assign,deps,delivery,dock,query,system}.ts`, `src/server/scheduler/{plan,loop}.ts`, `src/server/http/commands.ts`, `src/cli/run.ts`.
- Modify `web/src/types.ts`, `web/src/components/SystemView.tsx`; create `web/src/components/PlanetActions.tsx` and `web/src/planets.ts` (state line wording).
- Tests: `tests/db/migration-004.test.mjs`, `tests/core/catalogue-transfer.test.mjs`, `tests/core/git-merge-conflicts.test.mjs`, `tests/server/planet-state.test.mjs`, `tests/server/transfer.test.mjs`, `tests/server/reconcile.test.mjs`, `tests/scheduler/transfers.test.mjs`, `tests/http/transfer-commands.test.mjs`, `tests/cli/transfer.test.mjs`, `tests/http/page-planets.test.mjs`, `tests/e2e/waterfall.test.mjs`; fixture `tests/fixtures/waterfall.mjs`.

---

### Task 1: Migration 004, planet cargo projection, planet-scoped voyages, `turned_back`

**Files:**
- Create: `src/db/migrations/004.sql`, `tests/db/migration-004.test.mjs`
- Modify: `src/core/transitions.ts`, `src/db/reducers/voyages.ts`, `src/db/reducers/planets.ts`, `src/db/reducers/moons.ts`, `src/db/statements.ts`

**Interfaces:**
- Produces (columns): `planets.cargo_event_id INTEGER`, `planets.cargo_sha TEXT`, `planets.delivered_event_id INTEGER`, `planets.delivered_sha TEXT`, `planets.supplied_event_id INTEGER`, `planets.supplied_hq_sha TEXT`; `voyages.task_id` and `voyages.assignment_id` nullable; `voyages.direction TEXT CHECK (direction IS NULL OR direction IN ('hq','planet'))`; `voyages.status` list gains `'turned_back'`; `moons.reconciles TEXT` (JSON `{ voyage_id, hq_sha, files }`, null for an ordinary moon).
- Produces (events and their reducers):
  - `voyage.launched` with `payload.role === "carry"`: scope is `system_id` + `planet_id`, no moon. Payload `{ role: "carry", round, provider: "hq", ship_id, to: "hq" | "planet", planet_sha, hq_sha, cargo?, owner_pid }`. The reducer takes the ship (`idle` → `assigned`) and inserts the voyage with `moon_id`, `task_id`, `assignment_id` null and `direction = to`. No moon transition.
  - `voyage.docked` on a carry voyage: `launched | working → docked` (transition key `voyage.docked:carry`; the reducer chooses the key from the stored role).
  - `voyage.turned_back`: `launched | working → turned_back`. Payload `{ to, planet_sha, hq_sha, files: { path: string; kind: string }[] }`.
  - `voyage.superseded` also from `adrift` on a carry voyage (already allowed); `voyage.adrift` from `launched` (already allowed).
  - `moon.merged`: also sets the planet's `cargo_event_id = ev.id`, `cargo_sha = payload.merge_sha`.
  - `planet.delivered` `{ planet_sha, hq_sha, voyage_id }`: sets `delivered_event_id = ev.id`, `delivered_sha = planet_sha`.
  - `planet.supplied` `{ hq_sha, voyage_id: string | null }`: sets `supplied_event_id = ev.id`, `supplied_hq_sha = hq_sha`.
  - `moon.assigned` with optional `payload.reconciles`: stored in `moons.reconciles`; `moons.clear` nulls it.
- Produces (statements): `planets.setCargo`, `planets.setDelivered`, `planets.setSupplied`, `voyages.carryByPlanet` (`WHERE planet_id = @planet_id AND role = 'carry' ORDER BY rowid`), `planets.byStream` (`WHERE system_id = @system_id AND stream_id = @stream_id`).

- [ ] **Step 1: Write the failing tests** in `tests/db/migration-004.test.mjs`
  - `"004 keeps every existing row and its order"`: build a galaxy with one docked moon on schema 3 data (use `worldWithMoon` then dock), record `dumpProjections` minus the new columns, and assert `rebuild` is byte-stable and the voyage and moon rows are unchanged.
  - `"a carry voyage is stored without a moon"`: append `ship.commissioned` (fleet `hq`, job `transfer`) and a carry `voyage.launched`; assert the row has `moon_id === null`, `task_id === null`, `direction === "hq"`, `status === "launched"`, and the ship is `assigned`.
  - `"a carry voyage docks straight from launched"`, `"a carry voyage can turn back"`: assert statuses `docked` and `turned_back`; assert `voyage.turned_back` on a `holding` delivery voyage throws `TransitionRefused`.
  - `"moon.merged records the planet's cargo; planet.delivered and planet.supplied record theirs"`: assert the six columns after each event.
  - `"moon.assigned stores what it reconciles"`: assert `JSON.parse(moon.reconciles)` round-trips and is null after a cancel.
  - Every test ends with `rebuild` + byte-equal `dumpProjections`.
- [ ] **Step 2: Run** `npm test -- "tests/db/migration-004.test.mjs"` — expected: FAIL (`no such column` / `no reducer for 'planet.delivered'`).
- [ ] **Step 3: Write `004.sql`.** Rebuild `voyages` and `verdicts` with holding tables exactly as 002 does (children first, `ORDER BY rowid`); `ALTER TABLE ... ADD COLUMN` for the `planets` and `moons` columns. Add a header comment in 002's style saying what changes and that nothing else does.
- [ ] **Step 4: Transitions, reducers, statements** as listed under Interfaces. In `voyages.ts` branch on `p.role === "carry"` before anything that reads the moon.
- [ ] **Step 5: Run** the same command — expected: PASS. Then `npm test -- "tests/db/*.test.mjs"` — expected: PASS.
- [ ] **Step 6: Commit** — `feat(db): migration 004, planet cargo and planet-scoped voyages`

### Task 2: Catalogue: transfer formations, `hq` names, transfer weight

**Files:**
- Modify: `src/core/catalogue/builtin.ts`, `src/core/weight.ts`
- Test: `tests/core/catalogue-transfer.test.mjs`

**Interfaces:**
- Produces: `transferWeight(units: number, weights: readonly string[]): string` in `src/core/weight.ts` — `units <= 1` → `weights[0]`; `units <= 4` → `weights[Math.min(1, weights.length - 1)]`; otherwise the last weight.
- Produces (data): formations with `job: "transfer"` — `tender` "Tender" (`light`; hull `tender` ×1 lead), `transport` "Transport" (`standard`; hull `transport` ×1 lead), `transport-with-escort` "Transport with escort" (`standard`; `transport` ×1 lead, `corvette` ×1 escort), `fleet-carrier` "Fleet carrier" (`heavy`; `carrier` ×1 lead, `frigate` ×2 escort), `supply-convoy` "Supply convoy" (`heavy`; `transport` ×3 lead, `corvette` ×2 escort). Name rules for faction `hq`: pattern `"{adjective} {noun}"`, at least 16 adjectives and 16 nouns in a command-and-logistics register (for example Standing, Sovereign, Steadfast / Mandate, Charter, Relay), none shared with the `openai` or `anthropic` pools.

- [ ] **Step 1: Write the failing tests**
  - `"transferWeight maps how much is carried onto the weight list"`: `(1, ["light","standard","heavy"]) === "light"`, `(2 …) === "standard"`, `(4 …) === "standard"`, `(5 …) === "heavy"`, `(0 …) === "light"`, `(3, ["only"]) === "only"`, `(9, ["a","b"]) === "b"`.
  - `"every built-in weight has a transfer formation"`: for each of `light`, `standard`, `heavy`, `pickFormation(BUILTIN, { job: "transfer", weight, faction: "hq" }, rng).id !== "plain"`.
  - `"the hq faction names its own ships"`: 50 seeded `shipName` calls give 50 distinct names, none equal to a name the `openai` or `anthropic` rules can produce.
- [ ] **Step 2: Run** `npm test -- "tests/core/catalogue-transfer.test.mjs"` — expected: FAIL (`transferWeight is not a function`).
- [ ] **Step 3: Implement** the function and the data.
- [ ] **Step 4: Run** it and `npm test -- "tests/wording.test.mjs"` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(catalogue): transfer formations and Fleet HQ's own ships`

### Task 3: Git: a merge that keeps its conflicts; audit: leftover markers

**Files:**
- Modify: `src/core/git.ts`, `src/validate/audit.ts`
- Test: `tests/core/git-merge-conflicts.test.mjs`, `tests/validate/audit-markers.test.mjs`

**Interfaces:**
- Produces: `Git.mergeKeepingConflicts(cwd: string, branch: string, message: string, author: { name: string; email: string }): { sha: string; conflicted: { path: string; kind: "both_modified" | "deleted_by_us" | "deleted_by_them" | "both_added" | "other" }[] }` — merges `branch` into the checkout at `cwd`; a clean merge commits as `mergeNoFF` does; a conflicted one stages everything as it stands (markers included, a deleted side kept as the surviving file) and commits the merge with both parents under `author`. Never leaves a merge in progress. A failure that is not a conflict throws, as in `mergeNoFF`.
- Produces: `Git.conflictKinds(cwd: string): { path: string; kind: … }[]` used by both merge helpers; `mergeNoFF`'s failure result gains `kinds` with the same shape (its `files` stays).
- Produces: `AuditReport.conflict_markers: string[]` (always present; empty unless asked) and `AuditInput.noMarkersIn?: string[]`: when given, each listed path that exists in the worktree is scanned for a line starting `<<<<<<< `, a line that is exactly `=======`, or a line starting `>>>>>>> `; any hit lists the path and makes the verdict `violations`.

- [ ] **Step 1: Write the failing tests**
  - `"a clean merge commits with two parents"`; `"a conflicted merge is committed with its markers and both parents"`: assert `conflicted` is `[{ path: "src/lib/thing.js", kind: "both_modified" }]`, the file contains `<<<<<<< `, `git status --porcelain` is empty, `MERGE_HEAD` does not exist, and the commit's author name is the one passed.
  - `"a delete against a change is reported by kind and leaves no merge in progress"`; `"a path with a space is reported unquoted"` (`src/lib/two words.js`).
  - `"mergeNoFF still aborts and now reports kinds"`.
  - Audit: `"markers left in a listed file are a violation"`, `"a ======= underline in a markdown file that is not listed is ignored"`, `"without noMarkersIn the report has an empty conflict_markers"`.
- [ ] **Step 2: Run** `npm test -- "tests/core/git-merge-conflicts.test.mjs"` and `npm test -- "tests/validate/audit-markers.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement.** Conflict kinds come from `git status --porcelain=v1 -z` unmerged codes (`UU`, `DU`, `UD`, `AA`; anything else `other`); `-z` is what keeps odd names intact.
- [ ] **Step 4: Run** both, then `npm test -- "tests/validate/*.test.mjs"` and `node dist/cli/main.js validate --selftest` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(git): a merge that keeps its conflicts; the audit finds leftover markers`

### Task 4: Planet state, actions, stages; cycle refusal at `planet assign`

**Files:**
- Create: `src/server/commands/planets.ts`, `tests/server/planet-state.test.mjs`, `tests/fixtures/waterfall.mjs`
- Modify: `src/server/commands/deps.ts`, `src/server/commands/assign.ts`

**Interfaces:**
- Produces, in `planets.ts`:
  ```ts
  export type PlanetAction = "transfer" | "supply";
  export type PlanetWait = { stream: string; reason: "unknown_stream" | "nothing_delivered" | "work_outstanding" | "cargo_waiting" };
  export type PlanetState = {
    planetId: string; streamId: string;
    moons: { assigned: number; settled: number };
    holdsCargo: boolean;            // cargo_event_id is set and newer than delivered_event_id
    cargoUnits: number;             // moons merged since the last delivery
    cargoReady: boolean;            // holdsCargo, every assigned moon merged or dropped, no carry voyage open
    delivered: boolean;             // delivered at least once
    waitingOn: PlanetWait[];        // one per unmet dependency, in depends_on order
    supplyDue: boolean;             // no waits, and never supplied since the newest dependency delivery
    reconciling: { taskId: string; files: number } | null;   // an unsettled moon on this planet with `reconciles` set
    adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null;
    line: string;                   // the one state line, in words (spec §7)
  };
  export function planetState(g: Galaxy, planetId: string): PlanetState;
  export function planetActions(g: Galaxy, planetId: string): PlanetAction[];
  export function systemStages(g: Galaxy, systemId: string): { planetId: string; stage: number | null; blocked: string | null }[];
  export function dependencyCycle(g: Galaxy, systemId: string, streamId: string, dependsOn: string[]): string[] | null;
  ```
  - `planetActions`: `["transfer"]` when `cargoReady` or when `adrift?.to === "hq"`; `["supply"]` when `supplyDue` or `adrift?.to === "planet"`; a pending `main_tree_changed` decision on any moon of the planet gives `[]`.
  - `line`, first match wins: `transfer adrift: <reason>` · `reconciling with Fleet HQ (task <id>, <n> files)` · `waiting on stream <id>` (first wait; `nothing_delivered` appends ` (it has delivered nothing)`) · `waiting for supplies from Fleet HQ` · `cargo ready for transfer` · `<settled> of <assigned> moons settled` · `delivered to Fleet HQ` · `no moons assigned`.
  - `systemStages`: stage 1 for an assigned planet with no dependencies; otherwise 1 + the highest stage among its dependencies; `stage: null` with `blocked` = `unknown stream '<id>'` or `dependency cycle: a → b → a`. Barren planets are not listed.
- Changes: `dependencyState(...).waitingOnPlanets` becomes the stream ids of `planetState(...).waitingOn` (empty once they have arrived); `DependencyState` gains `suppliesDue: boolean`. `assignPlanet` refuses `depends_on` containing its own stream (`stream '<id>' cannot depend on itself`) or closing a cycle (`depends_on would close a cycle: <path>`), inside the `planet.assigned` precheck.
- Produces (fixture) `tests/fixtures/waterfall.mjs`: `worldWithStreams(streams, patch?)` where `streams` is `{ id, dependsOn?, territory?, moons: { id, script?, touch? }[] }[]`; returns the world plus `planetOf(streamId)`. `landMoon(w, taskId)` runs delivery, customs and dock on the fake provider.

- [ ] **Step 1: Write the failing tests** in `tests/server/planet-state.test.mjs`
  - `"a planet with one settled moon holds cargo that is ready"`: `holdsCargo`, `cargoReady`, `cargoUnits === 1`, `planetActions` = `["transfer"]`, `line === "cargo ready for transfer"`.
  - `"an unsettled moon keeps the cargo waiting"`: two moons, one landed: `cargoReady === false`, `line === "1 of 2 moons settled"`.
  - `"a dependent planet waits on each stream by reason"`: unknown id → `unknown_stream`; assigned but nothing delivered and work outstanding → `work_outstanding`; delivered but new cargo since → `cargo_waiting`.
  - Review Focus 3, `"a stream that delivered nothing and has nothing left is named as such"`: upstream planet with no moons, and one whose only delivery was cancelled: reason `nothing_delivered`, `line` ends `(it has delivered nothing)`, `supplyDue === false`.
  - `"stages follow the dependencies"`: A, B, C(A,B), D(C) → 1, 1, 2, 3; a planet naming an unknown stream → `stage: null`, `blocked: "unknown stream 'billing'"`.
  - `"planet assign refuses a self-dependency and a cycle; a not-yet-assigned stream is accepted"`.
  - `"a moon on a dependent planet reports waiting_on_planets until the dependencies have arrived"` (through `dependencyState`).
- [ ] **Step 2: Run** `npm test -- "tests/server/planet-state.test.mjs"` — expected: FAIL (module not found).
- [ ] **Step 3: Implement.** `supplyDue` compares `supplied_event_id` with the highest `delivered_event_id` among the dependencies. Read only the database; no git.
- [ ] **Step 4: Run** it and `npm test -- "tests/server/*.test.mjs"` — expected: PASS (the slice-1 test "a planet with a non-empty depends_on" still passes: nothing has been delivered there).
- [ ] **Step 5: Commit** — `feat(planets): what a planet holds, waits on and may do; waterfall stages`

### Task 5: `sendTransfer` and `sendSupplies`: the clean paths, adrift, re-send

**Files:**
- Create: `src/server/commands/transfer.ts`, `tests/server/transfer.test.mjs`
- Modify: `src/server/commands/park.ts` (stranded-ship recovery must treat an open carry voyage as open: no change expected, add the test)

**Interfaces:**
- Consumes: `planetState`, `planetActions` (Task 4); `transferWeight` (Task 2); `commissionShip`, `pickIdleShip`, `drawCargo`; `Git.mergeNoFF` with `kinds` (Task 3).
- Produces:
  ```ts
  export type TransferResult =
    | { outcome: "docked"; voyageId: string; mergeSha: string }
    | { outcome: "already"; voyageId: null }                       // check before act found nothing left to merge
    | { outcome: "turned_back"; voyageId: string; taskId: string } // Task 6
    | { outcome: "adrift"; voyageId: string; reason: string };
  export function sendTransfer(g: Galaxy, input: { planetId: string }): TransferResult;
  export function sendSupplies(g: Galaxy, input: { planetId: string }): TransferResult;
  export function hqWorktree(g: Galaxy, systemId: string): string;   // .nexus/worktrees/<system-id>/hq, created or recreated
  ```
- Behaviour both share, in this order:
  1. Refuse unless the action is in `planetActions` (messages: `planet <name> holds no cargo`, `a delivery to moon <task> is still out`, `the dependencies of planet <name> have not arrived: stream <id>`, `planet <name> needs no supplies`), and while a moon of the planet has an unanswered main-tree question.
  2. Refuse a dirty target worktree: `the worktree at <path> has uncommitted changes — nothing was merged`.
  3. **One transaction (`appendAll`)**: re-check the action is still available; if the planet's ship is adrift, append `voyage.superseded`, `ship.released` (outcome `superseded`) and `decision.resolved` (outcome `resent`) for it; pick an idle `hq` transfer ship of the weight or append `ship.commissioned` (fleet `hq`, faction `hq`, job `transfer`); append the carry `voyage.launched`. Voyage id `<ship-id>/<stream-id>/carry/<n>`, `n` = carry voyages of the planet so far + 1. Weight: `transferWeight(cargoUnits, g.catalogue.weights)` for a transfer, `transferWeight(<number of dependency streams>, …)` for a supply run. Cargo label drawn with `drawCargo` for that weight and stored on the voyage as a delivery's is.
  4. Merge with check before act — transfer: planet branch into the integration branch in `hqWorktree`; supply run: the integration branch into the planet branch in the planet's worktree. Message `transfer <stream-id> to Fleet HQ (<voyage-id>)` / `supplies for <stream-id> from Fleet HQ (<voyage-id>)`.
  5. Clean: **one transaction** — `voyage.docked` `{ merge_sha, to }`, `planet.delivered` or `planet.supplied`, `ship.released` (outcome `docked`).
  6. Conflict: hand to Task 6 (until then: adrift with reason `merge_conflict`, replaced in Task 6).
  7. Any other error after the launch: **one transaction** — `voyage.adrift` (reason `transfer_error`, details the message), `ship.adrift`, `decision.opened` `{ kind: "adrift", target_kind: "planet", target_id: <planetId>, reasoning }`; return `adrift`. The planet's row is not touched.
  - When check before act finds the merge already present and no open carry voyage, write only `planet.delivered` / `planet.supplied` (voyage id null) and return `already`.
- Git commands issued are logged as `voyage.event` tool uses on the carry voyage, as `dockCargo` does.

- [ ] **Step 1: Write the failing tests** in `tests/server/transfer.test.mjs` (worlds from `tests/fixtures/waterfall.mjs`)
  - `"a transfer carries a planet's cargo to Fleet HQ"`: after `landMoon`, `sendTransfer` → `docked`; the integration branch contains the planet branch tip; events in order `ship.commissioned`, `voyage.launched`, …, `voyage.docked`, `planet.delivered`, `ship.released` with the last three consecutive; ship fleet `hq`, job `transfer`, status `idle`; `planetState.line === "delivered to Fleet HQ"`; a second `sendTransfer` refuses `holds no cargo`.
  - `"a second moon after a transfer is new cargo"` (spec §8.4, first half): second transfer docks; the idle `hq` ship is reused when the weight matches.
  - `"a supply run brings the dependencies to a waiting planet"`: A and B delivered, C depends on both: `sendSupplies(C)` → `docked`; C's worktree has the files A and B wrote; `planetState(C).supplyDue === false`; a second call refuses `needs no supplies`.
  - `"a transfer weighs what it carries"`: one moon → ship weight `light`; five moons → `heavy`.
  - `"a transfer asks no limiter and takes no flight slot"`: with every pool dry and `max_concurrent_ships: 1` with a delivery in flight elsewhere, the transfer docks.
  - `"a crash between the merge and its events finishes without a second merge"`, both directions (kill at `events.insert` of `voyage.docked`, as `dieAt` does in `tests/server/customs-unrecorded.test.mjs`): the next call returns `docked` or `already`, the branch has one merge commit, `rebuild` is byte-stable.
  - `"an error that is not a conflict sets the ship adrift and asks the owner"`: make the HQ branch unresolvable; assert `voyage.adrift` reason `transfer_error`, ship `adrift`, a pending decision with `target_kind: "planet"`, the planet row unchanged, the planet's moons still actionable.
  - `"sending again is the reply"`: after repairing, `planetActions` still offers `transfer`; `sendTransfer` supersedes the parked voyage, resolves the decision (`resent`) and docks, all visible in the log.
  - Review Focus 1, `"two senders, one transfer"`: open a second `openGalaxy` handle on the same directory; call `sendTransfer` on both; exactly one `voyage.docked` for the cargo, the other result is a refusal or `already`.
  - Review Focus 2, `"a deleted HQ worktree is recreated; a dirty one refuses"`.
  - `"a stranded transfer ship is released by fleet recover"`.
- [ ] **Step 2: Run** `npm test -- "tests/server/transfer.test.mjs"` — expected: FAIL (module not found).
- [ ] **Step 3: Implement** `transfer.ts` as specified. One private function carries both directions; the two exports differ only in direction.
- [ ] **Step 4: Run** it and `npm test -- "tests/server/*.test.mjs"` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(transfer): carry a planet's cargo to Fleet HQ and supplies back out`

### Task 6: Conflict: turn back, reconciliation task, its delivery, the cap; the first-delivery hold

**Files:**
- Create: `src/server/commands/reconcile.ts`, `tests/server/reconcile.test.mjs`
- Modify: `src/server/commands/transfer.ts`, `src/server/commands/delivery.ts`, `src/server/commands/dock.ts`, `src/server/commands/assign.ts`

**Interfaces:**
- Consumes: `Git.mergeKeepingConflicts`, `AuditInput.noMarkersIn` (Task 3); `moons.reconciles`, `voyage.turned_back` (Task 1); `assignMoon`.
- Produces, in `reconcile.ts`:
  ```ts
  export const RECONCILE_CAP = 2;
  export function reconcileSpec(p: { taskId: string; streamId: string; mission: string; otherStreams: { id: string; mission: string }[]; files: { path: string; kind: string }[]; tier: string | null; suiteCommand: string | null }): string;
  /** The task for a turned-back voyage: written and assigned once, however often it is called. */
  export function ensureReconciliation(g: Galaxy, voyageId: string): { taskId: string; created: boolean };
  /** Conflicts in a row on this planet since a carry voyage last docked. */
  export function conflictsInARow(g: Galaxy, planetId: string): number;
  ```
  - Task id `<stream-id>-RECONCILE-<n>`, `n` counting the planet's reconciliation tasks. Spec path under `pipeline.tasks_dir`; written with `recordTreeWrite` first. The spec must pass `parseSpec` and the gate: `# TASK:` title `reconcile <stream-id> with Fleet HQ`, Meta (`Task ID`, `Depends on: none`, `Model hint`: the implement provider's first tier, `providers[roles.implement[0]].tiers?.[0]`, omitted when it has none), Objective (both missions, the instruction to keep the intent of both sides, and to report BLOCKED with the reason when that is impossible), the Touch table listing exactly the conflicting files with each file's kind in Notes (`both changed it`, `deleted on one side, changed on the other`, …), `Do NOT touch: everything else`, Acceptance: `suiteCommand` when configured, otherwise `node -e "process.exit(0)"`; the marker check is the audit's.
  - `otherStreams`: the planets whose delivered work touched a conflicting file, found from `git log` on the integration branch for those paths (merge commit messages carry the stream id); empty is allowed.
  - `moon.assigned` payload gains `reconciles: { voyage_id, hq_sha, files }`; `assignMoon` takes an optional `reconciles` and passes it through.
- Changes in `transfer.ts` — on a conflict (`mergeNoFF` not ok):
  - `conflictsInARow(planet) >= RECONCILE_CAP` → the adrift path of Task 5 with reason `reconcile_cap` and the files in the details; no task.
  - otherwise **one transaction**: `voyage.turned_back`, `ship.released` (outcome `turned_back`); then `ensureReconciliation`; return `{ outcome: "turned_back", voyageId, taskId }`.
  - At the top of both commands, before anything else: for every `turned_back` carry voyage of the planet with no reconciliation moon, call `ensureReconciliation` (the crash between turn-back and task, spec §6.3).
- Changes in `delivery.ts`:
  - **The hold (spec §4.4):** for a first delivery to a moon whose `reconciles` is null, refuse when `dependencyState.waitingOnPlanets` is non-empty (`moon <task> is waiting on stream <ids> — a delivery can be sent once that work is at Fleet HQ`) or `suppliesDue` (`moon <task> is waiting for supplies from Fleet HQ`). Every rung.
  - **Starting point:** on the first delivery to a reconciliation moon, after the worktree is cut from the planet branch and before the gate baseline is taken, `mergeKeepingConflicts(worktree, <integration branch>, "reconcile <stream-id> with Fleet HQ", NEXUS_AUTHOR)`. Every audit of this moon passes `noMarkersIn: <its touch list>`.
- Changes in `dock.ts`: when the moon being docked has `reconciles`, the docking transaction also appends `planet.supplied` `{ hq_sha: reconciles.hq_sha, voyage_id: null }`.

- [ ] **Step 1: Write the failing tests** in `tests/server/reconcile.test.mjs`. Conflict setup: two planets with overlapping territory, each with one moon whose fake script writes a different line to the same file.
  - `"a conflict at Fleet HQ turns the transfer back and becomes a task"`: `sendTransfer(B)` → `turned_back`; voyage status `turned_back`; ship `idle`; no pending decision; a moon on B has task id `B-RECONCILE-1`, `status === "emitted"`, touch list equal to the conflicting files, `reconciles.voyage_id` the turned-back voyage; the spec file exists, parses, and names both streams' missions; no `main_tree_changed` decision was opened by writing it.
  - `"the reconciliation delivery starts from both sides and changes only the conflicting files"`: after `sendDelivery`, the moon worktree's HEAD has two parents and the conflicting file contains `<<<<<<< `; with a fake script that rewrites the file cleanly, the audit is `clean` and lists only that file in scope.
  - `"a marker left behind fails the audit"` (spec §8.5a): script leaves the file as is → audit `violations` with `conflict_markers` naming it.
  - `"once it docks the transfer reaches Fleet HQ"`: land the reconciliation moon, `sendTransfer(B)` → `docked`; the integration branch has both lines.
  - `"a conflict on a supply run is reconciled at the dependent planet, whose own first delivery waits"`: `sendSupplies(C)` → `turned_back`; `sendDelivery` for C's ordinary moon refuses `waiting for supplies`; the reconciliation moon's first delivery is accepted; after it docks `planet.supplied` is in the log and C's moon can be sent.
  - `"the first delivery to a dependent planet is refused at manual until supplies arrive"` (spec §8.3), and `"a later visit is not held"`.
  - `"a third conflict in a row sets the ship adrift and writes no third task"` (spec §8.5b): reason `reconcile_cap`, decision on the planet, two reconciliation moons only; after a docked transfer the count restarts.
  - `"a crash between the turn-back and the task writes the task once"`: kill at `tree.written`; the next `sendTransfer` call creates `B-RECONCILE-1` once; calling again creates nothing.
  - Review Focus 5, `"a delete against a change, and a name with a space, still become a task"`: touch list has the path unquoted; the Notes column says `deleted on one side, changed on the other`.
  - `"a conflict in restricted space parks the reconciliation moon before any delivery"`: conflicting file matches `routing.attention` → the moon is `adrift` with a `restricted` decision, as for any moon.
  - Each ends with `rebuild` byte-stable.
- [ ] **Step 2: Run** `npm test -- "tests/server/reconcile.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement** `reconcile.ts`, then the changes to `transfer.ts`, `assign.ts`, `delivery.ts`, `dock.ts`.
- [ ] **Step 4: Run** it, then `npm test -- "tests/server/*.test.mjs"` — expected: PASS. The slice-1 test of a hand-sent first delivery to a dependent planet now expects the refusal: update that one assertion and say so in the commit body.
- [ ] **Step 5: Commit** — `feat(reconcile): a conflict becomes a task; first deliveries wait for supplies`

### Task 7: Scheduler: plan and run transfers and supply runs

**Files:**
- Modify: `src/server/scheduler/plan.ts`, `src/server/scheduler/loop.ts`
- Test: `tests/scheduler/transfers.test.mjs`

**Interfaces:**
- Consumes: `planetActions`, `planetState` (Task 4); `sendTransfer`, `sendSupplies` (Tasks 5, 6).
- Changes: `PlannedAction.action` gains `"transfer" | "supply"`; `PlannedAction` gains `planetId?: string` (set for those two, with `taskId: ""`, `first: false`). Planned at `verdicts` and `roundabout`, never at `manual`; sorted in the same group as `dock`; never passed to `chooseProvider`. **Not planned while the planet's ship is adrift** (the owner's send is the reply, spec §6.2).
- The send rule for moons: the `waitingOnPlanets.length === 0` test stays and now also requires `!dependencies.suppliesDue`; a reconciliation moon (`reconciles` set) skips both.
- Loop: executes them synchronously; writes `scheduler.acted` with the planet's scope and `{ action, planet_id, rung }`. A refusal or error is reported through `runner.report({ taskId: planetId, message })` and remembered per planet with the pair (`cargo_sha`, integration branch tip): the same planet is not attempted again until either changes. It never parks a moon for a planet's action.

- [ ] **Step 1: Write the failing tests**
  - `"at verdicts and roundabout the plan carries ready cargo and due supplies; at manual it plans nothing"`.
  - `"transfers and supply runs come before deliveries and customs"`.
  - `"an adrift transfer is not planned"`.
  - `"a first delivery on a dependent planet is planned only after its supplies arrived; a reconciliation moon is planned at once"`.
  - `"a planet's failed action is not retried until its commits change"`: stub `sendTransfer` to throw via a dirty HQ worktree; two passes give one attempt and one report; after cleaning the worktree and a new dock, it is attempted again.
  - Review Focus 4, `"supplies arrive while a delivery is in flight on the dependent planet"`: with C's first moon `implementing` (script `slow`), upstream A lands a second moon; a pass transfers A and supplies C; C's flying voyage is still `working`, and it later docks.
- [ ] **Step 2: Run** `npm test -- "tests/scheduler/transfers.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and `npm test -- "tests/scheduler/*.test.mjs"` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(scheduler): the server runs the waterfall`

### Task 8: HTTP commands, CLI, snapshot and status reads

**Files:**
- Modify: `src/server/http/commands.ts`, `src/cli/run.ts`, `src/server/commands/query.ts`, `src/server/commands/system.ts`
- Test: `tests/http/transfer-commands.test.mjs`, `tests/cli/transfer.test.mjs`

**Interfaces:**
- Commands: `"transfer.send": { fields: { planetId: s() } }`, `"supplies.send": { fields: { planetId: s() } }`; both answer 200 with the `TransferResult`.
- CLI: `transfer send <planet-id>` and `supplies send <planet-id>`; printed lines: `transfer <voyage-id> docked at Fleet HQ`, `supplies <voyage-id> arrived at <planet-name>`, `nothing left to carry: already at Fleet HQ`, `turned back: conflict in <n> files — reconciliation task <task-id> assigned`, `transfer ship adrift: <reason>` (exit 2 for the last). Usage text gains both lines.
- Snapshot: each assigned planet row gains `stage: number | null`, `blocked: string | null`, `state: PlanetState` and `actions: PlanetAction[]`; each system gains `hq: { delivered: number; streams: number }`; `snapshot.voyages` also lists every carry voyage (with `ship`, `cargo`, `owner: null`, and `direction`). `Snapshot` and `ShipView` types updated. `showSystem` returns the same per-planet fields; `nexus system show` and `nexus status` print one line per assigned planet: `Stage <n>  <planet-name>  <stream-id>  <state.line>` (or `Blocked  …  <blocked>`), and `Fleet HQ: <d> of <s> streams delivered`.

- [ ] **Step 1: Write the failing tests**
  - HTTP: `runCommand(w.g, {}, "transfer.send", { planetId })` → 200 with `outcome: "docked"`; an unknown field → `BadRequest`; a refusal → `errorResponse` status 409 with the plain reason.
  - Snapshot: for the A, B, C(A,B) world: stages 1, 1, 2; `actions` `["transfer"]` on a planet with ready cargo; `hq` `{ delivered: 1, streams: 3 }` after one transfer; the carry voyage is in `voyages` with `direction: "hq"` and its ship's fleet `hq`; `pools` has no `hq` entry.
  - CLI (child process, as `tests/cli/cli.test.mjs` does): `transfer send`, `supplies send`, and `system show` printing the stage lines; a refusal exits 2 with the reason on stderr.
- [ ] **Step 2: Run** `npm test -- "tests/http/transfer-commands.test.mjs"` and `npm test -- "tests/cli/transfer.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both, then `npm test -- "tests/http/*.test.mjs"` and `npm test -- "tests/cli/*.test.mjs"` — expected: PASS.
- [ ] **Step 5: Commit** — `feat(bridge): transfer and supplies commands; planets report stage and state`

### Task 9: Page: stages, planet state lines, buttons

**Files:**
- Create: `web/src/components/PlanetActions.tsx`, `web/src/planets.ts`, `tests/http/page-planets.test.mjs`
- Modify: `web/src/types.ts`, `web/src/components/SystemView.tsx`, `web/src/components/Fleet.tsx`, `web/src/style.css`

**Interfaces:**
- Consumes: the snapshot fields of Task 8, re-declared in `web/src/types.ts` (the page never imports from `src/`).
- Produces: `groupByStage(planets): { label: string; planets: PlanetRow[] }[]` in `web/src/planets.ts` — labels `Stage 1`, `Stage 2`, …, then `Blocked`; barren planets stay in today's list below the stages. `PlanetActions({ b, planet })` renders one button per action — `Send transfer` → `transfer.send`, `Send supplies` → `supplies.send` — using `useCommand` from `ActionBar.tsx`, with the error shown beneath as other actions do.
- Layout (spec §7): the system header shows `Fleet HQ: <d> of <s> streams delivered`; under each stage label, one row per planet: name, stream id, `state.line`, then its buttons. The fleet panel lists `hq` ships under the heading `Fleet HQ` with no fuel gauge.

- [ ] **Step 1: Write the failing tests** in `tests/http/page-planets.test.mjs` (same harness as `tests/http/page-ships.test.mjs`)
  - `"planets are grouped by stage, blocked last"`: `groupByStage` on a five-planet fixture.
  - `"a planet row shows its state line and the button for each action"`: rendered text contains `cargo ready for transfer` and a `Send transfer` button; a planet with no action has no button.
  - `"the button sends the command with the planet id"`.
  - `"Fleet HQ's ships are listed without a fuel gauge"`.
- [ ] **Step 2: Run** `npm test -- "tests/http/page-planets.test.mjs"` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it, `npm test -- "tests/http/page-*.test.mjs"` and `npm run build:web` — expected: PASS and a clean build.
- [ ] **Step 5: Commit** — `feat(page): the waterfall by stage, with each planet's state in words`

### Task 10: End-to-end scenarios, wording, fork notes

**Files:**
- Create: `tests/e2e/waterfall.test.mjs`
- Modify: `CLAUDE.md`, `docs/2026-10-10-aether-nexus-design.md` (§14.1 row for slice 3: piece 1 built, with the spec and plan paths)

- [ ] **Step 1: Write the tests** (a real `nexus serve` scheduler on the fake provider, as `tests/e2e/ships.test.mjs` does)
  - Spec §8.1, `"roundabout runs a three-planet waterfall with no command after the assigns"`: A, B independent, C depending on both; wait for `planet.delivered` on C; assert the order (C's `planet.supplied` after A's and B's `planet.delivered`, C's first `voyage.launched:implement` after its `planet.supplied`), that a file written on A is in C's moon worktree commit, and that the integration branch holds all three streams.
  - Spec §8.2, the same at `verdicts`: transfers and the supply run happen; C's moon stays `emitted` until `delivery.send` is called by the test; then the rest follows.
  - Spec §8.5, `"a conflict at Fleet HQ is reconciled with no command and no decision"`: overlapping planets at `roundabout`; wait for the second planet's `planet.delivered`; assert one `voyage.turned_back`, one reconciliation moon `merged`, zero decisions opened.
  - Spec §8.4, second half: a moon added to A after C started: C is supplied again and C's visited moon was never held.
  - Every scenario ends with `rebuild` byte-stable.
- [ ] **Step 2: Run** `npm test -- "tests/e2e/waterfall.test.mjs"` — expected: PASS (everything it needs is built); fix what it finds in the owning task's files and note it in the commit body.
- [ ] **Step 3: `CLAUDE.md`.** Add a fork note "v1 slice 3 piece 1 (date)" in the style of the others: what a transfer and a supply run are, the names, who sends them at each rung, that a conflict becomes a `<stream>-RECONCILE-<n>` task with a cap of two, the `hq` fleet, migration 004, and the design and plan paths. Gotchas: the HQ worktree path; a first delivery to a dependent planet is refused until supplies arrive, at every rung; an adrift transfer is never re-sent by the server; tests use `tests/fixtures/waterfall.mjs`. Update "Still open" if anything here closes an item.
- [ ] **Step 4: Run** the full suite, `npm test` — expected: PASS with only the live tests skipped. Run `node dist/cli/main.js validate --selftest` — expected: PASS.
- [ ] **Step 5: Commit** — `test(e2e): the waterfall runs itself; docs: fork notes for transfers`
