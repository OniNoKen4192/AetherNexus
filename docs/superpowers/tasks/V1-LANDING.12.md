# TASK: scheduler-shakedown

## Meta
- **Task ID**: V1-LANDING.12
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.08, V1-LANDING.09, V1-LANDING.10, V1-LANDING.11
- **Estimated scope**: M
- **Model hint**: sol

## Objective
The scheduler runs shakedowns by itself at the rung `highways`, and from `verdicts` up it finishes a shakedown round a dead process left open, asks after open pull requests, and finishes a recorded landing whose branch has not moved. It never lands a system: landing is always the owner's.

## Context
Design: `docs/superpowers/specs/2026-12-10-v1-landing-design.md` §8 (who runs it), §5.5 (a round cut short), §6.2 (noticing the merge). A **shakedown** is the trial of a whole system once every stream has delivered: Fleet HQ takes in the galaxy, the server runs the suite, the orchestrator reads the system. `runShakedown` does all of it and is safe to call again: it records a reading that came back, carries a round on, or starts a new one. The commands exist; this task only plans and calls them.

Decisions the code cannot tell you:
- `plan.ts` decides and writes nothing; `loop.ts` acts. Keep that split.
- A snapshot of what a system's shakedown is in comes from `shakedownView`; it asks git only for a recorded result, so call it once per system per pass and only for a system that has at least one assigned planet.
- `runShakedown` takes minutes (the suite). The loop must not wait for it: it hears that the round has started through `onStarted` and goes on, as it does for a drawing through `onLaunched`.
- A check of an open pull request starts a process (`gh`): it is asked at most once per `landingSettings(g.config).pollMs` per system, measured with `g.now()` (tests move `g.now`; never use `Date.now()` for it).
- `scheduler.acted` is written for every executed system action as today, except `check_landing`, which writes it only when the answer was `landed` or `closed` (a pull request that is still open would otherwise fill the log every two minutes).

Vocabulary for anything a person reads (notices, test names, comments): Fleet HQ **runs** a shakedown; the owner **lands** a system; a ground stop is **issued** and **lifted** and a ship is **recalled**. Never review, inspect, audit, hold, pause or freeze. `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-shakedown.test.mjs` | create | criteria 1–12 |
| `src/server/scheduler/plan.ts` | modify | the six new actions |
| `src/server/scheduler/loop.ts` | modify | executing them, the poll, the hold's role, the system state key |

### Do NOT touch
- `src/server/commands/**`, `src/server/suite.ts`, `src/server/hosting.ts`, `src/server/limiter/**`, `src/server/http/**` — consume them as they are. If a read you need is missing, STOP and report BLOCKED naming it.
- `src/server/dispatch.ts`, `src/core/git.ts`, `src/validate/**`, `src/db/migrations/**`, `src/server/lock.ts` — security-routed
- `src/db/statements.ts`, `src/db/reducers/**` — SQL lives only there; if a statement is missing, STOP and report BLOCKED
- `src/cli/**`, `src/server/commands/query.ts`, `web/**` — V1-LANDING.13 and .14
- Every existing test, `tests/fixtures/**`, `tests/helpers.mjs`. They must keep passing unchanged; if `tests/server/scheduler*.test.mjs` needs a change to pass, STOP and report BLOCKED naming the file and line.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/server/commands/shakedown-state.ts
export type ShakedownStatus = "none" | "ready" | "taking_in" | "suite" | "reading" | "passed" | "problems" | "suite_failed" | "galaxy_conflict" | "rejected" | "failed";
export type ShakedownView = {
  status: ShakedownStatus; stale: boolean; round: number; /* … */
  voyage_id: string | null;      // while "reading": the orchestrator's voyage that is flying, else null
  owner_pid: number | null; started_ts: string | null;   // of the open round (taking_in | suite | reading), else null
  refusal: string | null;        // why a shakedown cannot run now; null when it can
};
export function shakedownView(g: Galaxy, systemId: string): ShakedownView;
// refusal is not null for: a landed system, no planets, a stream that has not delivered, cargo or a task still owed, a ship
// in flight, a ground stop, a round under way with a live owner, a system awaiting a merge.

// src/server/commands/shakedown.ts
export type ShakedownResult = { outcome: "passed" | "problems" | "suite_failed" | "galaxy_conflict" | "rejected" | "failed" | "recalled" | "out_of_fuel" | "tree_question"; round: number; /* … */ };
export type ShakedownInput = { systemId: string; signal?: AbortSignal; onStarted?: (round: number) => void; /* … */ };
// onStarted is called once the round is claimed, before the galaxy is taken in; it is not called when the run only
// records a reading that came back (then runShakedown returns quickly).
export async function runShakedown(g: Galaxy, input: ShakedownInput): Promise<ShakedownResult>;
export function shakedownReturned(g: Galaxy, systemId: string): boolean;   // a reading came back and is not recorded yet
export function failStaleShakedown(g: Galaxy, input: { systemId: string }): { round: number };     // refuses when the owner is alive or a reading came back
export function recallStaleShakedown(g: Galaxy, input: { systemId: string }): { round: number };   // the same, under a ground stop

// src/server/commands/landing.ts
export type LandResult = { outcome: "landed" | "awaiting_merge" | "closed"; systemId: string; /* … */ };
export function checkLanding(g: Galaxy, systemId: string): LandResult | null;      // null when no pull request is open; throws Refusal when the service cannot be read
export async function landSystem(g: Galaxy, input: { systemId: string }): Promise<LandResult>;   // for a landed system it only finishes the move, or refuses
export function landingUnfinished(g: Galaxy, systemId: string): boolean;           // a landing by merge is on record and the galaxy's branch has not moved yet

// src/server/suite.ts
export function suiteBusy(g: Galaxy): { systemId: string } | null;                 // a suite is running on this machine

// src/server/lock.ts
export function pidAlive(pid: number, since?: string | number | null): boolean;    // pass the round's started_ts as `since`

// src/config/schema.ts
export function landingSettings(config: NexusConfig): { via: "merge" | "pull_request"; branch: string; remote: string; pollMs: number };

// src/server/limiter/limiter.ts
export type Capacity = { free: number; providerUse: Map<string, number> };
export function chooseProvider(g: Galaxy, p: { role: Role | "plan" | "map" | "shakedown"; tier: string | null; mayRefuel: boolean; capacity?: Capacity }): Choice;
//   Choice: { kind: "fly"; provider; … } | { kind: "held"; provider; reason: "dry" | "low"; until? } | { kind: "none"; message }

// src/server/commands/traffic.ts
export function stopCovering(g: Galaxy, place: { systemId?: string | null }): StopView | null;

// Statements: "systems.all" rows carry id, status ('open' | 'landed' | 'dropped'), landing_event_id (not null while a pull
// request is open, and for a landed system), brief, …; "decisions.pendingByTarget" { target_id } -> pending decisions
// (kind, target_kind, target_id); "events.shakedownBySystem" { system_id }; "voyages.shakedownBySystem" { system_id }.

// src/server/scheduler/plan.ts today
export type PlannedAction = { action: "dock" | … | "draw_map" | "finish_map" | "fail_stale_map" | "recall_stale_map"; taskId: string; first: boolean; planetId?: string; systemId?: string; /* … */ };
export type Hold = { taskId: string; role: Role; provider: string; reason: "dry" | "low"; until?: string; planetId?: string; systemId?: string };
export function planWithHolds(g: Galaxy, ctx: PlanCtx): { actions: PlannedAction[]; holds: Hold[] };
// The system loop begins `if (system["status"] === "landed") continue;` — this task replaces that line by rule P1.
// Order of the returned actions today: planet actions, map actions, survey actions, moon actions.

// src/server/scheduler/loop.ts today: execute(a) per action; system actions go through the `if (action.systemId)` branch of
// pass() with the `failedSystems` memo keyed by `systemStateKey(systemId)`; `recordHold` writes `limiter.held` for a system
// with the literal role "map" (three places); a drawing is started with
//   runner.start(systemId, ({ signal, onLaunched }) => drawMap(g, { systemId, signal, onLaunched }).finally(() => { busy.delete(systemId); wake(); }))
```

### Produced

`PlannedAction.action` gains `"shakedown" | "finish_shakedown" | "fail_stale_shakedown" | "recall_stale_shakedown" | "check_landing" | "finish_landing"`; each is planned with `taskId: ""`, `first: false` and `systemId`.

**Plan rules** (`plan.ts`). Nothing at `manual` (as today).

- **P1. A landed system.** From `verdicts`: `finish_landing` when `landingUnfinished(g, systemId)`. Nothing else is ever planned in a landed system.
- **P2. A system awaiting a merge** (status `open`, `landing_event_id` not null). From `verdicts`: `check_landing`, also under a ground stop. No shakedown action is planned there, and neither is a `send`, a `resend`, a `survey` or a `transfer` (the server refuses them while the pull request is open, and a moon refused twice would be set adrift); docks, customs, verdicts, supply runs and the clean-up of dead ships are planned as today.
- **P3. An open round whose owner is dead** (`view.status` is `taking_in`, `suite` or `reading`, `view.owner_pid` is not null and `pidAlive(view.owner_pid, view.started_ts)` is false). From `verdicts`, the first that holds:
  1. `shakedownReturned(g, systemId)`: `finish_shakedown`, unless a decision of kind `main_tree_changed` is pending on the system (then nothing: the owner answers first). Planned under a ground stop too.
  2. a ground stop covers the system: `recall_stale_shakedown`;
  3. `view.status === "reading"` and `view.voyage_id !== null`: `fail_stale_shakedown`;
  4. otherwise (it died while taking in the galaxy or running the suite): `finish_shakedown`.
  A round whose owner is alive plans nothing.
- **P4. Running one unasked.** Only at `highways`, for a system that is `open`, not awaiting a merge, not in `ctx.busy`, with `view.refusal === null`, no pending decision of any kind on the system, and `view.status` one of: `ready`; `rejected`; `failed`; or `passed` / `problems` / `suite_failed` with `view.stale === true`. (A result that is not stale is never run again: once per pair of commits. A second rejection in a row and every real failure leave a decision pending, so they stop here by themselves.)
- **P5. One at a time.** At most one `shakedown` per pass over all systems (the first eligible system in `systems.all` order), and none when `suiteBusy(g)` is not null or any system has an open round whose owner is alive. `finish_shakedown` under P3.4 follows the same limit (it runs the suite); `finish_shakedown` under P3.1 does not (it only records).
- **P6. Fuel and slots.** A `shakedown` (and a P3.4 `finish_shakedown`) needs a flight: ask `chooseProvider(g, { role: "shakedown", tier: null, mayRefuel: false, capacity })` with the pass's shared `capacity`, **after** every map, survey and moon candidate has asked. `fly`: plan it. `held`: no action, and a `Hold` `{ taskId: "", role: "shakedown", systemId, provider, reason, until? }`. `none`: nothing.
- **P7. Order.** `finish_landing`, `check_landing`, `recall_stale_shakedown`, `fail_stale_shakedown` and a P3.1 `finish_shakedown` come with the other system clean-up actions (where `fail_stale_map` is placed today). A `shakedown` and a P3.4 `finish_shakedown` come last, after every map, survey and moon action of the pass.
- **P8. Never a landing.** No rule plans `landSystem` for a system that is not already landed.

**Loop rules** (`loop.ts`).

- **L1.** `shakedown` and `finish_shakedown`: `busy.add(systemId)`, then `runner.start(systemId, ({ signal, onLaunched }) => runShakedown(g, { systemId, signal, onStarted: (round) => onLaunched(`${systemId}/shakedown/${round}`) }).finally(() => { busy.delete(systemId); wake(); }))`, with the same clean-up on a throw as a drawing has. The pass goes on as soon as `runner.start` resolves.
- **L2.** `fail_stale_shakedown` → `failStaleShakedown`; `recall_stale_shakedown` → `recallStaleShakedown`; `finish_landing` → `landSystem(g, { systemId })`.
- **L3.** `check_landing` → `checkLanding(g, systemId)`, at most once per `landingSettings(g.config).pollMs` per system by `g.now()` (the first ask of a system is immediate; a skipped ask is silent and writes nothing). `scheduler.acted` only when the outcome is `landed` or `closed`. When it throws, the notice is reported once per unchanged message and it is asked again at the next poll (it does not go into the `failedSystems` memo).
- **L4.** `recordHold` for a system writes and compares the hold's own role (`map` or `shakedown`), and a `voyage.launched` of that role ends the look-back, as today for `map`. A `limiter.held` for a shakedown is `{ kind: "limiter.held", system_id, payload: { system_id, role: "shakedown", provider, reason, until? } }`.
- **L5.** `systemStateKey` also changes when the system's shakedown or landing changes: include the number of `events.shakedownBySystem` rows, the newest `voyages.shakedownBySystem` row's id and status, and the system row's `status` and `landing_event_id`.
- **L6.** Failure notices (`runner.report({ taskId: systemId, message })`), by action: `the scheduler could not run the shakedown of <id>: <message>` (`shakedown`), `… could not finish the shakedown of <id>: …` (`finish_shakedown`), `… could not end the shakedown of <id>: …` (`fail_stale_shakedown`, `recall_stale_shakedown`), `… could not ask after the pull request of <id>: …` (`check_landing`), `… could not finish the landing of <id>: …` (`finish_landing`). The existing map notices keep their words.

## Constraints
- `plan.ts` writes nothing and starts no process other than what `shakedownView`, `suiteBusy`, `pidAlive` and `landingUnfinished` do themselves.
- No new SQL, no new dependency, no change to `PlanCtx`, `Scheduler` or `createScheduler`'s signature.
- The loop never calls `landSystem` for a system whose status is not `landed`.
- TypeScript strict as the project compiles it; no `any`.
- Tests pin `c.roles` to fake providers (`deliveredWorld` from `tests/fixtures/shakedown.mjs` does: implement, review and shakedown are `["fake"]`); a test that needs a map or survey sets its own. A test server or scheduler is started at `manual`, and the rung is raised after the scripts are written.
- Tests must not sleep for a clock: move `g.now`. Waiting for a pass is `await scheduler.settled()` (see `tests/server/scheduler-map.test.mjs` for the runner and the scheduler set-up; `createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 })`).
- A dead owner in a test is a pid that is not running (the existing scheduler tests show how a stale voyage is made); a round left open is made by appending `shakedown.started { round, hq_sha, owner_pid }` (and `galaxy.taken_in`, `suite.ran` as needed) with `append` from `dist/db/events.js`.
- A pull request in a test: set `w.g.hosting` to a stand-in object `{ available, findPullRequest, openPullRequest, pullRequest }` and add a local bare repository as `origin`, as `tests/server/landing-pr.test.mjs` does (`prWorld`); copy what you need into your own test file, do not import from another test.

## Acceptance

### Test command
```
npm test -- "tests/server/scheduler*.test.mjs"
```
`tests/server/scheduler-shakedown.test.mjs` is the first Touch entry and is created by this task.

### Behavioral criteria
1. At `highways` a delivered system whose shakedown is `ready` gets exactly one `shakedown` in `planWithHolds(...).actions`; at `roundabout`, `verdicts` and `manual` it gets none.
2. At `highways` no `shakedown` is planned for a system with a pending decision on it, under a ground stop, awaiting a merge, landed, or in `ctx.busy`. In a system awaiting a merge, a newly assigned task gets no `send`, a planet due a survey no `survey`, and a planet holding cargo no `transfer`, at any rung.
3. After a recorded `passed`, `problems` or `suite_failed` nothing is planned until Fleet HQ's branch or the galaxy's branch moves; after either moves, one `shakedown` is planned.
4. After a first check rejection a `shakedown` is planned once more; after a second in a row (the decision `shakedown_rejected` is pending) none is.
5. After a round that ended `out_of_fuel` and after one that ended `recalled` (the stop lifted), a `shakedown` is planned again.
6. Two delivered systems: one `shakedown` per pass; none for either while one has an open round with a live owner; none while `suiteBusy` reports a suite; the second system's is planned after the first has ended.
7. A pass with a map, a survey or a moon action and a `shakedown` lists the `shakedown` last; with one free flight slot taken by an earlier candidate, no `shakedown` is planned.
8. A low or dry pool for the role `shakedown` gives no action and one hold with `role: "shakedown"` and the `systemId`; a loop pass writes one `limiter.held` with that role for it and not a second on the next pass.
9. From `verdicts` (and not at `manual`), for a round whose owner is dead: `finish_shakedown` when a reading came back (also under a stop; not while a `main_tree_changed` decision is pending on the system); `recall_stale_shakedown` under a stop; `fail_stale_shakedown` for a reading that was flying; `finish_shakedown` for one that died in the suite. A round with a live owner plans nothing.
10. A loop pass at `highways` on a delivered system runs the shakedown to its result (`system.reviewed` is written), writes `scheduler.acted { action: "shakedown" }`, and plans nothing more for it afterwards.
11. From `verdicts`: `check_landing` for a system awaiting a merge, also under a stop; the loop asks the hosting stand-in once, not again within `pollMs`, and again after `g.now` moved past it; a merged answer makes the system `landed` and writes `scheduler.acted`; an open answer writes no `scheduler.acted`; a throwing stand-in reports one notice and is asked again after the next poll. `finish_landing` for a system whose landing is on record and whose branch has not moved, and the loop moves the branch; nothing at `manual`.
12. With a `passed` system at `highways`, ten loop passes write no `system.landed` and no `landing.opened`.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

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

### A1 — 2026-12-10 — accepted deviation
- **Original sha256**: 4f8bee32e260c41cf8548cf2d16cf4f6d45e64d9ae856a3dc3529977dbea699b
- **Verdict ref**: FIX verdict on V1-LANDING.12, lanes-reviewer, first review
- **Deviation**: (a) the test file has an `until` helper that polls with a 10 ms timer for the asynchronous shakedown's `system.reviewed`; (b) `execute` in `loop.ts` returns a boolean saying whether `scheduler.acted` is written; (c) `finish_landing` re-reads the system row and does nothing unless its status is `landed`.
- **Reason accepted**: (a) waits for an event, not a clock, and follows `tests/server/scheduler-map.test.mjs`; (b) internal, implements L3; (c) enforces the spec's own constraint on `landSystem`.
- **Affected paths**: `tests/server/scheduler-shakedown.test.mjs`, `src/server/scheduler/loop.ts`
- **Acceptance criteria**: unchanged
