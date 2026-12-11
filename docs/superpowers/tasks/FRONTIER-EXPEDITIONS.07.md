# TASK: scheduler-frontier

## Meta
- **Task ID**: FRONTIER-EXPEDITIONS.07
- **Parent plan**: docs/superpowers/plans/2026-12-10-frontier-expeditions.md
- **Depends on**: FRONTIER-EXPEDITIONS.05 (expeditions), .06 (opening a prospect) — both landed
- **Estimated scope**: S
- **Model hint**: sol

## Objective
The scheduler works an expedition by itself: at the rung `highways` it opens the expedition's prospects in turn (one per pass, each once what it builds on has landed), and from `verdicts` up it writes an expedition's return when a crash left it unwritten.

## Context
Design: `docs/superpowers/specs/2026-12-10-backlog-sprints-design.md` (§2 gives the names; its body uses working words that must never appear in code). A **prospect** is a system sighted and not yet opened; an **expedition** is the set of prospects the fleet works on now. `openProspect` creates the prospect's system (a synchronous command: no ship, no provider, no fuel); once the system exists, the scheduler's existing code draws its map in a later pass. `settleExpedition` writes `expedition.returned` when every prospect of the expedition has landed or been put back; `landSystem` calls it, so the scheduler only repeats it for the gap a crash leaves.

Decisions the code cannot tell you:
- `plan.ts` decides, `loop.ts` acts. `planWithHolds` returns nothing at `manual` (the early return stays).
- The two new actions belong to no system, planet or moon: `taskId: ""`, `first: false`, and no `systemId` / `planetId` on the planned action. They carry `prospectId` or `expeditionId` instead.
- `nextToOpen` already answers every "may it open now" question (the builds-on order, the limit `scheduler.max_concurrent_systems`, a ground stop on all traffic). The plan does not repeat those checks.
- `return_expedition` only records what is true, so a ground stop does not hold it back.
- No rung below `highways` opens a prospect. The scheduler never sends an expedition and never puts a prospect back.
- A failed opening must not be hammered every pass, and must not park anything: there is no moon to park. See the retry rule under Produced.

Vocabulary for anything a person reads or a name in code: an expedition **sets out** and **returns**; a prospect is **opened**. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`. `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-frontier.test.mjs` | create | every criterion below |
| `src/server/scheduler/plan.ts` | modify | the two actions |
| `src/server/scheduler/loop.ts` | modify | executing them, the retry rule |

### Do NOT touch
- `src/server/commands/**` — consumed as it is (FRONTIER-EXPEDITIONS.02, .05, .06, landed). If something you need is missing there, STOP and report BLOCKED naming it.
- `src/db/**`, `src/server/http/**`, `src/cli/**`, `src/core/words.ts`, `web/**` — other tasks
- Every existing test, `tests/fixtures/**`, `tests/helpers.mjs`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/server/commands/expedition.ts
export function nextToOpen(g: Galaxy): string | null;      // the first prospect of the expedition that is out, in its order, that may be opened now
export function openProspect(g: Galaxy, input: { id: string; via?: Via }): { id: string; systemId: string; baseSha: string; from: string };   // throws Refusal
// src/server/commands/expedition-return.ts
export function settleExpedition(g: Galaxy): { id: string } | null;   // writes expedition.returned when it is due; null otherwise
// src/server/commands/frontier-state.ts
export function expeditionDue(g: Galaxy): string | null;   // the id of an expedition that is out with every prospect landed or put back

// src/server/scheduler/plan.ts
export type Rung = "manual" | "verdicts" | "roundabout" | "highways";
export function atLeast(rung: Rung, floor: Rung): boolean;
export type PlannedAction = { action: "dock" | … | "check_landing"; taskId: string; first: boolean; provider?: string; model?: string; refuel?: true; planetId?: string; systemId?: string };
export type PlanCtx = { ownPid: number; tracks?: (voyageId: string) => boolean; busy?: ReadonlySet<string>; rung?: Rung };
export function planWithHolds(g: Galaxy, ctx: PlanCtx): { actions: PlannedAction[]; holds: Hold[] };
// inside planWithHolds today, after the loop over systems:
//   const actions: PlannedAction[] = [...planetPlanned];
//   actions.push(...systemCleanupPlanned, ...staleMapPlanned, ...finishMapPlanned);   then map drawings, surveys, moon actions, the shakedown

// src/server/scheduler/loop.ts — createScheduler(g, { runner, pollMs, tickMs? })
//   execute(a: PlannedAction): Promise<boolean>    one `if (a.action === …)` per action; true when it acted
//   the pass: `for (const action of actions)` with three branches — `if (action.systemId)`, the planet actions, the moon actions.
//   The system and planet branches remember one failure per unchanged state (`failedSystems`, `failedPlanets`, a state key)
//   and report through `runner.report({ taskId, message })`. `messageOf(error)` gives an error's text.
//   A successful system action appends:
//     { kind: "scheduler.acted", system_id, payload: { action, system_id, rung: effectiveRung(g.config.automation.level) } }
//   (`scheduler.acted` is log-only: no reducer reads it.)

// src/db/statements.ts
//   "expeditions.out" → the expedition that is out ({ id, … }) or undefined
//   "expeditionProspects.byExpedition" { expedition_id } → rows { prospect_id, position, put_back_event_id, … }
//   "prospects.byId" { id } → { system_id: string|null, expedition_id: string|null, … }      "systems.byId" { id } → { status, … }

// Tests — the pattern is tests/server/scheduler-shakedown.test.mjs (copy its small helpers into the new file; do not import from a test):
//   const ctx = (rung, extra = {}) => ({ ownPid: process.pid, rung, ...extra });
//   async function startScheduler(w, reports = []) { … createVoyageRunner, createScheduler(w.g, { runner, pollMs: 20, tickMs: 60_000 }), wake, settled … }
//   async function close(run) { await run.scheduler.stop(); await run.runner.abortAll(); }
//   setAutomationLevel (dist/server/commands/config.js) raises the rung of a world; see how that test uses it.
// tests/fixtures/frontier.mjs
export function sight(w, id, extra = {});                       // sightProspect with a title `Title <id>` and a purpose
export async function sentWorld(ids = ["p1", "p2"], patch);     // those prospects sighted, each building on the one before, and an expedition sent (E-1)
// a landing, appended by a test (as tests/server/prospect-open.test.mjs does):
//   { kind: "system.landed", system_id, payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } }
// dist/server/commands/system.js: systemIdFor(slug) → the id the system of prospect <slug> gets today
```

### Produced

```ts
// src/server/scheduler/plan.ts
export type PlannedAction = {
  action: … | "open_prospect" | "return_expedition";
  …
  /** Present only on open_prospect. */
  prospectId?: string;
  /** Present only on return_expedition. */
  expeditionId?: string;
};
```

**The plan** (`planWithHolds`), with the rung it already computes:
- `return_expedition`: when the rung is at least `verdicts` and `expeditionDue(g)` names an expedition → `{ action: "return_expedition", taskId: "", first: false, expeditionId }`, the **first** action of the list, ahead of the planet actions. Planned also under a ground stop on all traffic.
- `open_prospect`: when the rung is `highways` and `nextToOpen(g)` names a prospect → `{ action: "open_prospect", taskId: "", first: false, prospectId }`, at most one per pass, placed after the planet actions and **before** `systemCleanupPlanned` and every map drawing.
- Nothing else in the plan changes; at `manual` the list is still empty.

**The loop**:
- `execute`: `open_prospect` → `openProspect(g, { id: a.prospectId! })`; `return_expedition` → `settleExpedition(g)`, acted when it returned an expedition (`null` is not a failure: another call wrote it first).
- A new branch of the pass for these two actions (they have no `systemId`, so they must be handled before the moon branch, which would otherwise treat `taskId: ""` as a moon).
- After a successful `open_prospect` append `{ kind: "scheduler.acted", system_id: <the new system's id>, payload: { action: "open_prospect", prospect_id, system_id, rung } }`; after a `return_expedition` that acted append `{ kind: "scheduler.acted", payload: { action: "return_expedition", expedition_id, rung } }` (no `system_id`).
- A failure is reported through `runner.report`: `{ taskId: "frontier", message: "the scheduler could not open <prospect id>: <messageOf(error)>" }` or `"the scheduler could not record the return of expedition <id>: <messageOf(error)>"`. It never parks a moon and never throws out of the pass.
- **Retry rule**: per action and id, count failures in a row while the expedition's state is unchanged; after the **second** failure the action is skipped (not executed, not reported) until the state changes or the action succeeds. The state key is built from the database only: the id of the expedition that is out, each of its rows (`prospect_id`, `put_back_event_id`), each such prospect's `system_id` and that system's `status`, and whether a ground stop covers all traffic (`stopCovering(g, {}) !== null`). A change of the key forgets the count.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`.
- `plan.ts` reads; it never writes. Keep its existing ordering of every other action exactly as it is: the existing scheduler tests must pass unchanged.
- Tests import from `dist/` (`npm test` builds first). Every config patch a test passes keeps every role on the `fake` provider (`config.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["fake"], shakedown: ["fake"] }`). A test that starts the loop starts it at `manual`, prepares its world, then raises the rung, and always calls `close(run)` and `w.cleanup()`.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/server/scheduler-frontier.test.mjs" "tests/server/scheduler-plan.test.mjs" "tests/server/scheduler-map.test.mjs"
```
`tests/server/scheduler-frontier.test.mjs` is the first Touch entry and is created by this task. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
Each has an assertion in `tests/server/scheduler-frontier.test.mjs`.
1. The plan at each rung for `sentWorld(["p1", "p2"])`: at `manual`, `verdicts` and `roundabout` no `open_prospect`; at `highways` exactly one, deep-equal `{ action: "open_prospect", taskId: "", first: false, prospectId: "p1" }`.
2. While `p1` is open (after `openProspect(w.g, { id: "p1" })`) the plan at `highways` holds no `open_prospect`; after `system.landed` is appended for its system it holds one for `p2`.
3. Order: with a due return and something else planned, `return_expedition` is the first action; `open_prospect` comes before any `draw_map` (a world with a second system that the orchestrator maps and an expedition with a prospect to open: the `open_prospect` index is lower than the `draw_map` index).
4. A ground stop on all traffic (`stopTraffic(w.g, { target: "galaxy" })`): no `open_prospect` at `highways`; a due return is still planned as `{ action: "return_expedition", taskId: "", first: false, expeditionId: "E-1" }`.
5. `return_expedition` at `verdicts`: with every prospect's system landed by appended events and no `expedition.returned` on record, the plan at `verdicts` holds it and the plan at `manual` holds nothing; the loop at `verdicts` writes exactly one `expedition.returned` and one `scheduler.acted` with payload `{ action: "return_expedition", expedition_id: "E-1", rung: "verdicts" }`, and further passes add neither.
6. The loop at `highways` opens once: after the passes settle there is exactly one `system.created` for `systemIdFor("p1")`, one `prospect.opened`, one `scheduler.acted` with `action: "open_prospect"`, `prospect_id: "p1"` and that system id; `p2` is not opened; and a later pass draws the new system's map (a `voyage.launched` with role `map` for that system, or `map.drawn`, appears; wait for it with a poll, not a fixed sleep).
7. An opening that fails twice is not tried a third time: a world with `config.landing = { via: "pull_request" }` and no remote (so `openProspect` refuses: the fetch fails), an expedition sent, the loop at `highways`; after at least four passes (`scheduler.wake()` then `await scheduler.settled()`, four times) there are exactly two reports whose message starts `the scheduler could not open p1: `, no `system.created` for the prospect and no moon parked. Then the state changes and the count is forgotten: a ground stop on all traffic is issued and lifted (`stopTraffic` then `resumeTraffic` with `{ target: "galaxy" }`, one pass run while it stands), and the next four passes report exactly twice more (four such reports in all).
8. At `roundabout` the loop opens nothing: after the passes settle there is no `system.created` for the prospect.
9. The existing `tests/server/scheduler-plan.test.mjs` and `tests/server/scheduler-map.test.mjs` pass unchanged.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- HTTP commands, CLI, snapshot, words (FRONTIER-EXPEDITIONS.08); the page (.09).
- No change to how any existing action is planned or executed; no fuel or flight-slot accounting for the two new actions (they fly nothing).
- Do not update documentation.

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
