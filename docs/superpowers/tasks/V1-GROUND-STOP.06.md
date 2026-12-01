# TASK: scheduler-leaves-stopped-places

## Meta
- **Task ID**: V1-GROUND-STOP.06
- **Parent plan**: docs/superpowers/plans/2026-11-29-v1-ground-stop.md
- **Depends on**: V1-GROUND-STOP.05
- **Estimated scope**: M
- **Model hint**: terra

## Objective
While a ground stop covers a place the scheduler plans nothing there and reports no fuel hold for it, and cargo lore is not requested for a stopped system; after the lift both carry on by themselves.

## Context
A ground stop is the owner saying "nobody acts here until I say so" (design `docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md` §4.2, §4.4). Task .05 already removed `send`, `inspect` and `dock` from a stopped moon's actions and every action from a stopped planet, so most of the plan empties by itself. Three things do not: a stopped moon still offers `park_stale` and `record_verdict` to a person, and the planner would take them; a carry voyage left open by a dead process is planned from the voyage itself, not from `planetActions`; and a moon waiting on fuel would still be reported as a hold. Decision made: under a stop the scheduler does none of these (finishing an open carry voyage under a stop is for a person). Nothing is parked and nothing is remembered: the next planning pass after the lift simply finds the place again. Cargo lore spends a model's pool, so it is not requested for a stopped system either. Affected workflow IDs is "none": the project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-traffic.test.mjs` | create | see Acceptance |
| `src/server/scheduler/plan.ts` | modify | `planWithHolds` skips stopped planets and moons |
| `src/server/cargo-lore.ts` | modify | no lore request for a stopped system |

### Do NOT touch
- `src/server/commands/traffic.ts` — task .02; import from it. If it lacks something, STOP and report BLOCKED
- `src/server/commands/planets.ts`, `query.ts`, `system.ts` — task .05
- `src/server/commands/delivery.ts`, `customs.ts`, `dock.ts`, `transfer.ts`, `park.ts` — tasks .02 to .04
- `src/server/scheduler/loop.ts` — it acts on what `plan.ts` decides; no change is needed there. If one seems needed, STOP and report BLOCKED
- `src/server/limiter/**`
- `src/server/http/**`, `src/cli/**` — task .07; `web/**` — tasks .08 and .09
- `tests/fixtures/**`, `tests/helpers.mjs`, every existing test file — they must keep passing unchanged
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Consumed:

```ts
// src/server/commands/traffic.ts (task .02)
export type Place = { systemId?: string | null; planetId?: string | null; moonId?: string | null };
export function stopCovering(g: Galaxy, place: Place): StopView | null;   // nearest standing stop covering the place, or null
export function stopTraffic(g: Galaxy, input: { target: "galaxy" | "system" | "planet" | "moon"; id?: string; note?: string }): { stop: StopView; inFlight: number };  // moon: id is the task id
export function resumeTraffic(g: Galaxy, input: { target: "galaxy" | "system" | "planet" | "moon"; id?: string }): { lifted: StopView };
```

Changed (signatures stay exactly as they are):

```ts
// src/server/scheduler/plan.ts
export type PlannedAction = { action: "dock" | "park_stale" | "record_verdict" | "inspect" | "send" | "transfer" | "supply"; taskId: string; first: boolean; provider?: string; model?: string; refuel?: true; planetId?: string };
export type Hold = { taskId: string; role: Role; provider: string; reason: "dry" | "low"; until?: string };
export function planWithHolds(g: Galaxy, ctx: PlanCtx): { actions: PlannedAction[]; holds: Hold[] };
export function plan(g: Galaxy, ctx: PlanCtx): PlannedAction[];

// src/server/cargo-lore.ts
export async function generateCargoLore(g: Galaxy, systemId: string, complete: TextCompletion, options: { provider: string; model: string; signal: AbortSignal; timeoutMs?: number }): Promise<"held" | undefined>;
export function startCargoLore(g: Galaxy): { onEvents(rows: readonly EventRow[]): void; stop(): void } | undefined;
```

Behaviour:
- `planWithHolds`: a planet a stop covers contributes no planet action, including the finish of an open carry voyage (the branch that plans from the newest `launched` / `working` carry voyage). A moon a stop covers contributes no candidate at all: no action (not `park_stale`, not `record_verdict`) and so no hold.
- `generateCargoLore`: returns `"held"` without asking the model and without recording anything when a stop covers the system itself (`stopCovering(g, { systemId })`: the system's own stop or the galaxy's). `startCargoLore` already keeps a system whose request came back `"held"` and asks again later; make sure it asks again after `traffic.resumed` arrives in `onEvents` (as it does today when a pool recovers), so lore appears after the lift with no other event.
- A stop on a single planet or moon of the system does not stop lore for the system.

## Constraints
- TypeScript, ES modules with `.js` import suffixes. No new dependencies. No SQL outside `src/db/statements.ts`; this task adds none.
- `plan.ts` decides and stays pure of side effects: it appends no event and parks nothing because of a stop.
- With no stop standing, `planWithHolds` returns exactly what it returns today (all existing scheduler tests pass unchanged).
- Vocabulary: a ship waiting on fuel is "held"; a place under a ground stop is never "held", "paused" or "frozen" in identifiers, messages or comments (the `"held"` return value of `generateCargoLore` is an existing name and stays). `tests/wording.test.mjs` must pass.
- Tests are `node --test` `.mjs` files importing from `dist/`; `npm test` builds first; never run two `npm test` at once in one tree. Follow `tests/server/scheduler-plan.test.mjs`, `scheduler-transfers.test.mjs`, `scheduler-loop.test.mjs` and `cargo-lore.test.mjs` for set-up; a config patch must pin `c.roles` to fake providers; move `g.now` instead of sleeping.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/scheduler-traffic.test.mjs" "tests/server/scheduler*.test.mjs" "tests/server/cargo-lore.test.mjs"
```
The first Touch entry creates the first file; the others exist and are green now.

**Behavioral criteria** (each a named test in `tests/server/scheduler-traffic.test.mjs`):
1. `"plan offers nothing for a stopped system and still plans the other system"` at `roundabout`.
2. `"a stopped moon gives no hold when its pool is low"`: `holds` has no entry for it, and has one again after the lift.
3. `"a stale voyage and an unrecorded verdict under a stop are not planned, and are planned after the lift"`.
4. `"a stopped planet's ready transfer is not planned"`, and neither is the finish of a carry voyage left open by a dead owner pid.
5. `"at roundabout the loop sends the pickup after the lift"`: with a running scheduler, a moon left `awaiting_pickup` and a stop standing, `settled()` leaves the moon untouched; after `resumeTraffic` and `settled()` the moon has moved on.
6. `"cargo lore is not requested for a stopped system"`: the completion function is not called while the system's or the galaxy's stop stands, and is called after the lift; a stop on one planet of the system does not prevent the call.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not make the scheduler issue or lift a stop, and do not park anything because of one.
- Do not change `loop.ts`, the limiter, or what any command refuses.
- Do not change what `availableActions` or `planetActions` return (task .05).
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

All three: **Original sha256** fd8cd8866d4d2a8b52e64f5362a15a669152454b82ba6045b37d9f086087a8ce; **Verdict ref** FIX (round 1) then APPROVE, V1-GROUND-STOP.06, lanes-reviewer; 2026-11-30, accepted deviation. The fix round is `V1-GROUND-STOP.06-FIX1.md`.

### A1
- **Deviation**: the tests for criteria 2 and 3 assert nothing before the stop is issued.
- **Reason accepted**: each asserts the after-lift half the criterion asks for, which proves the scenario would be planned without the stop.
- **Affected paths**: tests/server/scheduler-traffic.test.mjs. **Acceptance criteria**: unchanged.

### A2
- **Deviation**: `generateCargoLore` checks `stopCovering(g, { systemId })` a second time, after the model has answered and before recording; a stop issued while the model is answering discards the answer and returns `"held"`.
- **Reason accepted**: nothing is recorded for a stopped system; it matches the design's recall rule (§4.3). Cost: the request is paid for again after the lift. The owner accepted this on 2026-11-30.
- **Affected paths**: src/server/cargo-lore.ts, tests/server/scheduler-traffic.test.mjs. **Acceptance criteria**: adds criterion 7, the named test `"a stop issued while the model is answering records no cargo lore"`.

### A3
- **Deviation**: the working copies of `plan.ts` and `cargo-lore.ts` had mixed line endings (added lines CRLF).
- **Reason accepted**: `.gitattributes` normalises on `git add`; the index is LF.
- **Affected paths**: src/server/scheduler/plan.ts, src/server/cargo-lore.ts. **Acceptance criteria**: unchanged.
