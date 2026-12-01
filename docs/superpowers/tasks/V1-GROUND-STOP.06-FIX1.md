# TASK: scheduler-leaves-stopped-places-fix1

## Meta
- **Task ID**: V1-GROUND-STOP.06-FIX1
- **Parent plan**: docs/superpowers/plans/2026-11-29-v1-ground-stop.md
- **Depends on**: V1-GROUND-STOP.06 (same worktree; round 0 is committed on the task branch)
- **Estimated scope**: S
- **Model hint**: terra

## Objective
`tests/server/scheduler-traffic.test.mjs` proves every behaviour of task .06: an open carry voyage is not finished under a stop, the running loop leaves a moon `awaiting_pickup` alone under a stop and sends its pickup after the lift, cargo lore is not requested under a galaxy stop and is requested after it is lifted, the lore worker asks again on `traffic.resumed` with no other event, and an answer that arrives under a stop is not recorded.

## Context
Task .06's source changes (`src/server/scheduler/plan.ts`, `src/server/cargo-lore.ts`) were reviewed and are correct: every test asked for below was prototyped against the current build and passes. Only the test file is incomplete. Three of the existing tests would pass without the task's change or do not test what their criterion says. Task .05 already removes `send`, `inspect` and `dock` from a stopped moon and every action from a stopped planet, so a test that only checks those proves nothing about `plan.ts`. A ground stop is issued and lifted; it is never "held", "paused" or "frozen" (the `"held"` return value of `generateCargoLore` is an existing name). Under a stop a refused send writes no pending reconciliation task; do not expect one. Affected workflow IDs is "none": the project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-traffic.test.mjs` | modify | see Acceptance |

### Do NOT touch
- `src/server/scheduler/plan.ts`, `src/server/cargo-lore.ts` — reviewed and correct. If a new test fails against them, the test's set-up is the first suspect; if you are sure the source is wrong, STOP and report BLOCKED with the failing output
- `src/**` — everything else too
- `tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`, every other test file. Copy a helper's set-up into this file if you need it; do not export or edit it there
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Consumed, all from `dist/` (nothing is produced or changed):

```ts
// dist/server/scheduler/loop.js
export function createScheduler(g: Galaxy, opts: { runner: VoyageRunner; pollMs: number; tickMs?: number }): { wake(): void; settled(): Promise<void>; stop(): Promise<void> };
// dist/server/http/runner.js
export function createVoyageRunner(opts: { onFailure: () => void }): VoyageRunner;   // abortAll(): Promise<void>
// dist/server/cargo-lore.js
export async function generateCargoLore(g, systemId, complete, options: { provider: string; model: string; signal: AbortSignal; timeoutMs?: number }): Promise<"held" | undefined>;
export function startCargoLore(g): { onEvents(rows: readonly EventRow[]): void; stop(): void } | undefined;   // undefined unless config.cargo_lore names a provider whose adapter has completeText
// dist/server/commands/traffic.js
export function stopTraffic(g, input: { target: "galaxy" | "system" | "planet" | "moon"; id?: string; note?: string });
export function resumeTraffic(g, input: { target: "galaxy" | "system" | "planet" | "moon"; id?: string });
// dist/server/scheduler/plan.js
export function plan(g, ctx: { ownPid: number; rung?: "manual" | "verdicts" | "roundabout"; tracks?: (voyageId: string) => boolean }): PlannedAction[];
```

Set-up known to work (verified by the reviewer):
- Open carry voyage: what `launchOpenCarry` does in `tests/server/scheduler-transfers.test.mjs` — land the moon, `sendTransfer`, then append a `voyage.launched` with role `carry`, `to: "hq"`, `owner_pid: 2147483646` on the same ship and planet.
- A moon `awaiting_pickup`: `worldWithMoon("wall", fuelPatch({}, pin()))`, then `sendDelivery(g, { taskId: "T1", provider: "fake" })` returns `moonStatus: "awaiting_pickup"`. Then move `g.now` ten minutes ahead so the pool is not what keeps the moon waiting.
- Lore worker: a config patch adding `providers.lore = { adapter: "fake", pool: { kind: "free" } }` and `cargo_lore = { provider: "lore", model: "test-fast" }`, then replace `g.adapters.lore.completeText` with a counting function (as `tests/http/cargo-lore.test.mjs` does). The worker's first run comes about 500 ms after start (its debounce).
- Event rows for `onEvents`: `g.db.all("events.since", { id: 0 })` filtered by `kind`.

## Constraints
- Tests are `node --test` `.mjs` files importing from `dist/`; `npm test` builds first; never run two `npm test` at once in one tree.
- The six existing test names stay exactly as they are. The tests for criteria 1, 2 and 3 are not changed.
- No `delay`-based "nothing happened" assertion in the loop test: use `wake()` and `await settled()`. The one exception is the lore worker test (D5), whose debounce is a real timer: bounded waits are accepted there.
- A config patch must pin `c.roles` to fake providers. Every scheduler, runner and lore worker a test starts is stopped in `finally` before `cleanup()` (`await scheduler.stop(); await runner.abortAll();` / `lore.stop()`).
- Vocabulary: a stop is issued and lifted; never "held", "paused" or "frozen" for a stop in test names, messages or comments. `tests/wording.test.mjs` must pass.
- Leave every change uncommitted.

## Acceptance

**Test command (must exit 0):**
```bash
node -e "const s=require('node:fs').readFileSync('tests/server/scheduler-traffic.test.mjs','utf8');const need=['an open carry voyage left by a dead owner is not planned under a stop, and is planned after the lift','cargo lore asks again after the lift with no other event','a stop issued while the model is answering records no cargo lore','.settled()','awaiting_pickup','createScheduler'];const miss=need.filter((n)=>!s.includes(n));if(miss.length){console.error('missing from the test file: '+miss.join(' | '));process.exit(1)}" && npm test -- "tests/server/scheduler-traffic.test.mjs" "tests/server/scheduler*.test.mjs" "tests/server/cargo-lore.test.mjs"
```
The first half exits 1 today (verified); the second is green today and must stay green with nine tests in the first file. `node --test` exits 0 for a test that does not exist: confirm the nine by name in the output.

**Behavioral criteria** (each a named test in `tests/server/scheduler-traffic.test.mjs`):
- **D1.** `"a stopped planet's ready transfer is not planned"` (existing, extend): the `transfer` action for the planet is planned before the stop is issued, not planned while the planet's stop stands, and planned again after the lift.
- **D2.** `"an open carry voyage left by a dead owner is not planned under a stop, and is planned after the lift"` (new): with a carry voyage left `launched` toward Fleet HQ by a dead owner pid, `plan` at `roundabout` contains exactly one action for the planet (`transfer`) with no stop, none with that `planetId` while the planet's stop stands, and the `transfer` again after the lift.
- **D3.** `"at roundabout the loop sends the pickup after the lift"` (existing, rewrite): a moon left `awaiting_pickup` whose pool has recovered, a stop standing on the moon, rung `roundabout`, and a scheduler built with `createScheduler`.
  - After `wake()` and `await settled()` the moon is still `awaiting_pickup` and the pass has appended no event.
  - After `resumeTraffic`, `wake()` and `await settled()` the moon is no longer `awaiting_pickup` and a `scheduler.acted` event with action `send` exists for T1.
- **D4.** `"cargo lore is not requested for a stopped system"` (existing, extend): keep the system-stop and planet-stop parts. The galaxy part uses a system whose lore would be requested (assigned planet, nothing recorded yet).
  - Under the galaxy stop `generateCargoLore` returns `"held"` with zero calls.
  - After the galaxy stop is lifted the completion function is called once and a `cargo.lore_recorded` event exists.
- **D5.** `"cargo lore asks again after the lift with no other event"` (new): `startCargoLore` on a galaxy whose system is stopped before the worker starts.
  - No call once the worker's first run has passed.
  - Still no call after `resumeTraffic` while `onEvents` has not been given anything (this shows the system was kept, not left pending).
  - After `onEvents` is given only the `traffic.resumed` row, the completion function is called once and `cargo.lore_recorded` is written.
- **D6.** `"a stop issued while the model is answering records no cargo lore"` (new): a completion function that issues a stop on the system and then returns a valid manifest.
  - `generateCargoLore` returns `"held"`, the function was called once, and no `cargo.lore_recorded` exists.
  - After the lift a further request records the manifest.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not change any source file, fixture or other test; do not "fix" line endings in `plan.ts` or `cargo-lore.ts`.
- Do not rename or weaken the tests for criteria 1, 2 and 3.
- Do not add tests beyond D1–D6.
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
