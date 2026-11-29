# TASK: scheduler-runs-the-waterfall

## Meta
- **Task ID**: V1-TRANSFERS.07
- **Parent plan**: docs/superpowers/plans/2026-11-28-v1-transfers.md
- **Depends on**: V1-TRANSFERS.04, V1-TRANSFERS.05, V1-TRANSFERS.06
- **Estimated scope**: L
- **Model hint**: sol

## Objective
At the rungs `verdicts` and `roundabout` the scheduler sends transfers and supply runs by itself, as soon as one is ready or due, so a system whose streams depend on each other runs to the end with no command; at `manual` it still does nothing.

## Context
Nexus can now carry a planet's finished work ("cargo") to Fleet HQ (`sendTransfer`) and carry supplies from Fleet HQ to a planet that depends on other streams (`sendSupplies`); a merge conflict turns the ship back and becomes a reconciliation task on the planet. Those commands exist and are tested (tasks .05, .06). What is missing is the scheduler: today it plans actions for moons only. The owner's requirement (design `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` §1, §4.5): the owner never times a transfer. Decisions already made, not to be relitigated:

- A transfer or supply run is planned at the same rungs at which the scheduler docks deliveries: `verdicts` and `roundabout`.
- It asks no limiter and takes no flight slot: it never goes through `chooseProvider`, never produces a `Hold`, and is unaffected by `scheduler.max_concurrent_ships`.
- **The server never re-sends an adrift transfer.** `planetActions` keeps offering the action while the planet's ship is adrift, because the owner's send is the reply. The scheduler must skip a planet whose `planetState(...).adrift` is set.
- A planet's failed action never parks a moon. It is reported once and not attempted again until something about the planet changes.
- `planetActions` offers nothing while a carry voyage of the planet is still open (`launched` or `working`). Such a voyage is left behind only by a process that died between the launch and its last events; `sendTransfer` / `sendSupplies` finish it when called again. So the scheduler must also plan the action for a planet whose open carry voyage is not owned by another live process.
- Since task .06, `sendDelivery` refuses a first delivery to a moon whose planet has unmet dependencies or is due supplies. The plan must not propose a delivery the command would refuse.

"Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-transfers.test.mjs` | create | all behavioral criteria except 9 |
| `tests/fixtures/waterfall.mjs` | modify | add `startStreams` only; change nothing that exists |
| `src/server/scheduler/plan.ts` | modify | plan planet actions; the two send-rule changes |
| `src/server/scheduler/loop.ts` | modify | execute, record and remember planet actions |
| `tests/e2e/scheduler.test.mjs` | modify | the one test named in criterion 9 |
| `tests/server/scheduler-plan.test.mjs` | modify | only expectations that change because a transfer or a supply run is now planned; list each in the report |
| `tests/server/scheduler-loop.test.mjs` | modify | same rule |
| `tests/e2e/ships.test.mjs` | modify | same rule |
| `tests/e2e/fuel.test.mjs` | modify | same rule |
| `tests/e2e/lifecycle.test.mjs` | modify | same rule |
| `tests/e2e/bridge.test.mjs` | modify | same rule |
| `tests/e2e/scheduler-hard-kill.test.mjs` | modify | same rule |

For the seven existing test files: change an assertion only where it fails because the scheduler now sends a transfer or a supply run (for example an exact list of `scheduler.acted` actions, or a "plan is empty after the dock" check). Never weaken an assertion about moons, deliveries, customs or docks. A file that needs no change is left untouched.

### Do NOT touch
- `src/server/commands/**` — owned by tasks V1-TRANSFERS.04, .05, .06 (merged); read them
- `src/db/**`, `src/core/**`, `src/validate/**` — owned by tasks .01, .02, .03
- `src/server/http/**`, `src/cli/**`, `src/server/commands/query.ts`, `web/**` — owned by tasks .08, .09
- `tests/server/transfer.test.mjs`, `tests/server/reconcile.test.mjs`, `tests/server/planet-state.test.mjs`, `tests/fixtures/world.mjs`, `tests/helpers.mjs`, `tests/http/helpers.mjs`, `tests/fixtures/scripts/**`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, consumed unchanged:

```ts
// src/server/commands/planets.ts
export type PlanetAction = "transfer" | "supply";
export type PlanetState = { planetId: string; streamId: string; /* ... */ supplyDue: boolean;
  reconciling: { taskId: string; files: number } | null;
  adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null; line: string };
export function planetState(g: Galaxy, planetId: string): PlanetState;      // throws Refusal for an unknown or barren planet
export function planetActions(g: Galaxy, planetId: string): PlanetAction[]; // [] while a carry voyage is open

// src/server/commands/transfer.ts — synchronous; never throw for a conflict or a post-launch failure
export type TransferResult =
  | { outcome: "docked"; voyageId: string; mergeSha: string }
  | { outcome: "already"; voyageId: null }
  | { outcome: "turned_back"; voyageId: string; taskId: string }
  | { outcome: "adrift"; voyageId: string; reason: string };
export function sendTransfer(g: Galaxy, input: { planetId: string }): TransferResult;
export function sendSupplies(g: Galaxy, input: { planetId: string }): TransferResult;
// They throw Refusal when the action is not on offer, when the target worktree has uncommitted changes
// ("the worktree at <path> has uncommitted changes — nothing was merged"), or when the planet's open carry voyage
// belongs to another live process.

// src/server/commands/reconcile.ts
export function parseReconciles(value: string | null | undefined): { voyage_id: string; hq_sha: string; files: { path: string; kind: string }[] } | null;
// moons.reconciles (TEXT, JSON) is on the row loadMoon returns; its TypeScript type does not list it:
//   parseReconciles((moon as { reconciles?: string | null }).reconciles)

// src/server/commands/deps.ts
export type DependencyState = { visited: boolean; waitingOn: string[]; waitingOnPlanets: string[]; suppliesDue: boolean };

// src/server/lock.ts
export function pidAlive(pid: number): boolean;

// statements (src/db/statements.ts), all existing:
// "voyages.carryByPlanet": every carry voyage of a planet, oldest first; columns id, status, direction ('hq' | 'planet'), ...
// "events.byVoyage": every event of a voyage; the `voyage.launched` event's payload has owner_pid
// "planets.bySystem", "planets.byId": rows carry cargo_event_id, delivered_event_id, supplied_event_id, body_status, stream_id
// "systems.all"

// src/server/http/runner.ts
// runner.report(f: { taskId: string; message: string }): void   -- a failure notice shown on the Bridge

// tests/http/helpers.mjs
export async function startWorld(script, patchConfig, opts = {}); // -> { w, srv, webRoot, origin, api, close }; the server runs in-process on w.g
```

Changed and produced:

```ts
// src/server/scheduler/plan.ts
export type PlannedAction = {
  action: "dock" | "park_stale" | "record_verdict" | "inspect" | "send" | "transfer" | "supply";
  taskId: string;            // "" for "transfer" and "supply"
  first: boolean;            // false for "transfer" and "supply"
  /** Present only for "transfer" and "supply": the planet the ship flies for. */
  planetId?: string;
  provider?: string; model?: string; refuel?: true;   // unchanged
};
```

```js
// tests/fixtures/waterfall.mjs — added; nothing else in the file changes
/**
 * worldWithStreams plus a server on it, in the shape tests/http/helpers.mjs startWorld returns:
 * { w, srv, webRoot, origin, api, close }. `opts.server` is passed to startServer (for example { pollMs: 20, schedulerTickMs: 200 }).
 * close() stops the server, then cleans up the world and the web root.
 */
export async function startStreams(streams, patchConfig, opts = {});
```

Rules:

- **Which planets get an action** (rung `verdicts` or `roundabout`; never at `manual`), for every assigned planet (`body_status !== "barren"` and a `stream_id`) of every system, in system then orbit order:
  1. `planetState(planet).adrift` is set → nothing.
  2. The planet's newest carry voyage is `launched` or `working`: if its `voyage.launched` event's `owner_pid` is not `ctx.ownPid` and `pidAlive(owner_pid)` → nothing; otherwise plan `transfer` when its `direction` is `hq`, `supply` when `planet`.
  3. Otherwise one planned action per entry of `planetActions(planet)`, in the order it returns them.
- **Order:** every planet action comes before every moon action. Among themselves they keep system then orbit order.
- **Limiter and capacity:** planet actions are appended to `actions` without calling `chooseProvider`, never produce a `Hold`, and do not change `capacity`.
- **The send rule for moons** (the two places that test `dependencies.waitingOnPlanets.length === 0`): a first delivery at `roundabout` also requires `!dependencies.suppliesDue`; and a moon whose `reconciles` parses (a reconciliation task) skips both planet conditions (its own `waitingOn` still applies).
- **Loop, executing:** `transfer` calls `sendTransfer(g, { planetId })`, `supply` calls `sendSupplies(g, { planetId })`, synchronously, inside the pass. Any `TransferResult` is success. Before executing, append `{ kind: "scheduler.acted", system_id, planet_id, payload: { action, planet_id, rung } }` (no `task_id` key in the payload).
- **Loop, failing:** when the command throws: if the plan no longer contains that action for that planet, it was a race, not a failure (as for moons). Otherwise call `runner.report({ taskId: planetId, message })` once, with a message starting `the scheduler could not send the transfer for <planet id>: ` or `the scheduler could not send supplies to <planet id>: ` followed by the error's message, and remember the planet's state key. While the key is unchanged the action is skipped: not executed, no `scheduler.acted`, no further report. The key is built from the database only: the planet's `cargo_event_id`, `delivered_event_id` and `supplied_event_id`, the highest `delivered_event_id` among the system's planets, and the id and status of the planet's newest carry voyage. A planet action never calls `parkMoonOnly` and never touches the existing `failed` map's moon logic.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` `.mjs` files importing from `dist/`. `npm test` builds first; never run two `npm test` at once in one tree.
- No SQL outside `src/db/statements.ts`; this task needs no new statement.
- The plan stays a pure read: `planWithHolds` appends nothing and merges nothing.
- No test may reach a real provider: `worldWithStreams` pins roles to `fake` (`tests/guard.mjs` is the backstop).
- A moon whose delivery should stay in flight for a test: overwrite its script `path.join(w.scriptsDir, "w-<task id>.json")` with steps that start with `{ "delay_ms": <n>, "text": "working" }` (format of `tests/fixtures/scripts/slow.json`).
- A reconciliation task's spec names no fake script, so the fake provider runs `happy`; a test that needs it to resolve a conflict overwrites `path.join(w.scriptsDir, "happy.json")` (see `reconcileWith` in `tests/server/reconcile.test.mjs`). The scripts directory is the world's private copy.
- Vocabulary: a planet is never "finished", "closed" or "adrift" (the ship is adrift). Do not use the words `freighter` or `carrier`.
- Every test ends by checking `rebuild` leaves `dumpProjections` byte-equal (see `finish` in `tests/e2e/scheduler.test.mjs` or `stable` in `tests/server/transfer.test.mjs`).
- No new dependencies.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/scheduler-transfers.test.mjs" "tests/e2e/scheduler.test.mjs"
```
The first Touch entry creates the first test file; the second file exists and is green now, and criterion 9 changes one test in it.

**Behavioral criteria** (1 to 8 and 10 to 12 each covered by a test in `tests/server/scheduler-transfers.test.mjs`; 9 by the test in `tests/e2e/scheduler.test.mjs`):
1. Plan only (no server): a planet with ready cargo gives `{ action: "transfer", taskId: "", first: false, planetId }` at `verdicts` and at `roundabout`, and nothing at `manual`. A dependent planet whose dependencies have arrived gives `supply` the same way.
2. Plan only: with a planet action available and, on another planet, a moon ready to dock, a moon to inspect and a moon to send, every planet action precedes every moon action.
3. Plan only: a planet whose transfer ship is adrift (make `w.g.git.mergeNoFF` throw once, as `tests/server/transfer.test.mjs` does) is not planned at any rung, though `planetActions` still returns `["transfer"]`.
4. Plan only, `roundabout`: a moon on a dependent planet is not planned for a first delivery while the planet waits on a stream, nor while supplies are due; it is planned once the supply run has docked. With every pool dry (see `fuelPatch` in `tests/fixtures/world.mjs` or how `tests/server/scheduler-plan.test.mjs` makes a pool dry) a ready transfer is still planned and no `Hold` names a planet.
5. Plan only, `roundabout`: after a conflict (`sendTransfer` returns `turned_back`) the reconciliation moon is planned for its first delivery even though its planet is due supplies or waits on nothing, and the planet itself has no planned action.
6. Plan only: a planet with an open carry voyage whose owner pid is dead (launch one by hand with `owner_pid: 2147483646`, as `tests/db/migration-004.test.mjs` does, direction `hq`) is planned `transfer`; with `owner_pid: process.ppid` (another live process) it is not planned; with direction `planet` and a dead owner it is planned `supply`.
7. With a server (`startStreams`, rung `roundabout`, three streams A, B and C depending on A and B, one moon each, no command after start): every moon reaches `merged`, each planet gets a `planet.delivered`, C's `planet.supplied` comes after A's and B's `planet.delivered`, C's first `voyage.launched` with role `implement` comes after C's `planet.supplied`, and the file A's moon wrote is on the system's integration branch and in C's planet branch. `scheduler.acted` events exist with actions `transfer` (three) and `supply` (one), each with `planet_id` and no `task_id` in the payload.
8. With a server at `verdicts`, same three streams: after the test posts `delivery.send` for A's and B's moons, both planets are transferred and C is supplied with no further command; C's moon stays `emitted` until the test posts `delivery.send` for it, after which C's cargo reaches Fleet HQ.
9. `tests/e2e/scheduler.test.mjs`, the test now titled "a planet with dependencies gets no first delivery": retitle it "a planet with dependencies starts once its dependency is at Fleet HQ". At `roundabout`, with no `delivery.send` posted for D: T1 is merged, P1 is delivered, P2 is supplied, D's first `voyage.launched` comes after P2's `planet.supplied`, D reaches `merged`. Remove the 409 assertions. Its two moons use the shared `happy` script and so write the same file; the test must still pass (P2's branch already holds P1's version of the file when D is sent, so nothing conflicts).
10. With a server at `roundabout`: a transfer the command refuses (create the Fleet HQ worktree with `hqWorktree(w.g, w.systemId)` from `dist/server/commands/transfer.js` and write a stray untracked file into it before the cargo is ready) is attempted once: exactly one `scheduler.acted` with action `transfer` for that planet and exactly one failure whose message starts `the scheduler could not send the transfer for ` over at least three scheduler ticks; no moon is parked (`moon.adrift` absent). After the stray file is removed and another moon lands on the planet, the transfer is attempted again and docks.
11. With a server at `roundabout`: while a dependent planet C has a delivery in flight (slow script), upstream A lands a second moon (added with `addMoon` after C's delivery launched): A is transferred again and C is supplied again, C's flying voyage is still `launched` or `working` when the second `planet.supplied` is written, and it later docks and C's cargo reaches Fleet HQ.
12. With a server at `roundabout`, two streams given the same file (see `collision` in `tests/server/reconcile.test.mjs`), the `happy` script overwritten to resolve it: with no command, one `voyage.turned_back` is written, the reconciliation moon reaches `merged`, the second stream gets its `planet.delivered`, and no decision is ever opened.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not change `sendTransfer`, `sendSupplies`, `planetActions`, `planetState` or `sendDelivery`.
- Do not add HTTP commands, CLI commands, snapshot fields or page changes (tasks .08, .09).
- Do not make the scheduler re-send an adrift transfer, and do not add a rung or a config key.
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

### A1 — 2026-11-29 — accepted deviation
- **Original sha256**: 300ea58e38fb9048ad7fe595e296df81941dd59309316f025afbae6129dbe702
- **Verdict ref**: FIX (round 0 review), V1-TRANSFERS.07, lanes-reviewer
- **Deviation**: Criterion 12's test starts the server at `manual`, overwrites `happy.json`, then posts `config.automation { level: "roundabout" }`, instead of starting at `roundabout`.
- **Reason accepted**: `startStreams` starts the scheduler before the test can replace the script; setting the rung is the precondition, not a delivery, transfer or supply command. The reviewer's probe confirmed the same outcome with the server started at `roundabout`.
- **Affected paths**: tests/server/scheduler-transfers.test.mjs
- **Acceptance criteria**: criterion 12 reads "With a server brought to `roundabout` (it may start at `manual` and be switched by `config.automation`; no other command) …"; the rest is unchanged.

### A2 — 2026-11-29 — accepted deviation
- **Original sha256**: 300ea58e38fb9048ad7fe595e296df81941dd59309316f025afbae6129dbe702
- **Verdict ref**: FIX (round 0 review), V1-TRANSFERS.07, lanes-reviewer
- **Deviation**: `startStreams` also accepts `opts.webRoot`.
- **Reason accepted**: identical to `startWorld` in tests/http/helpers.mjs, whose shape the spec asked for.
- **Affected paths**: tests/fixtures/waterfall.mjs
- **Acceptance criteria**: unchanged

### A3 — 2026-11-29 — criterion replaced (spec error found in review; not an accepted deviation)
- **Original sha256**: 300ea58e38fb9048ad7fe595e296df81941dd59309316f025afbae6129dbe702
- **Verdict ref**: FIX (round 0 review), V1-TRANSFERS.07, lanes-reviewer
- **Deviation**: Criterion 11 cannot be met as written. `addMoon` commits a spec to the main tree; done while C's delivery is in flight, it moves HEAD and `runVoyage` opens `main_tree_changed` on C's moon, so the voyage cannot dock without an answer.
- **Reason accepted**: reviewer probes: with the commit made before anything flies and only `assignMoon` done mid-flight, no decision opens and the voyage docks.
- **Affected paths**: tests/server/scheduler-transfers.test.mjs
- **Acceptance criteria**: criterion 11 is replaced by the text in the fix-round delta spec V1-TRANSFERS.07-FIX1 (item F2). Criterion 5 additionally requires the due-supplies arrangement (F1). Criterion 12's "no decision is ever opened" is asserted on the log (F3).
