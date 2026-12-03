# TASK: cancel-a-task-no-delivery-has-visited

## Meta
- **Task ID**: V1-SURVEYS.09
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: terra

## Objective
`delivery.cancel` also works on a moon that no delivery has visited under its current assignment (status `emitted`, or `gated` with no delivery voyage): the moon is cleared and is barren again, its spec file stays on disk, and the Bridge's action list offers `cancel_delivery` beside `send` for such a moon.

## Context
Surveys are coming (design: `docs/superpowers/specs/2026-11-29-v1-planning-design.md` §5.4): a survey ship will chart several tasks for a planet at once, and the owner reads the charted specs before the first delivery. A spec's body cannot be edited after its moon is assigned, so the only way to act on a task the owner dislikes is to cancel it before it starts; today `cancelDelivery` refuses every moon that is not `adrift`, `quarantined` or `awaiting_pickup`. The transition table already allows `moon.dropped` from `emitted` and `gated` (landed); this task widens the command and the action list. "Visited" has one definition in the code base: `dependencyState(g, taskId).visited` (an implement voyage exists for the assignment). A `gated` moon that was visited (a launch refused after its gate on a later round) must stay as it is today: not cancellable. Tasks that depend on the cancelled one keep that dependency and wait; nothing is done about them here. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary: the stored words `dropped` / `moon.dropped` are old names that stay in the log; messages to the owner say "cancel". The words `freighter` and `carrier` must not appear in anything this task adds (`tests/wording.test.mjs`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/cancel-unvisited.test.mjs` | create | all behavioral criteria |
| `src/server/commands/park.ts` | modify | `requireDroppable` / `cancelDelivery` only |
| `src/server/commands/query.ts` | modify | `usualActions` only |
| `tests/http/reads.test.mjs` | modify | only assertions that pin an unvisited moon's actions to `["send"]`; see Constraints |
| `tests/server/customs-unrecorded.test.mjs` | modify | same rule |
| `tests/e2e/bridge.test.mjs` | modify | same rule, only if it fails |
| `tests/server/park.test.mjs` | modify | one assertion, see Constraints |
| `tests/server/park-fuel.test.mjs` | modify | one assertion, see Constraints |
| `tests/server/tree.test.mjs` | modify | one assertion, see Constraints |

### Do NOT touch
- `src/core/transitions.ts`, `src/db/**` — owned by task 1 (landed)
- `src/server/commands/deps.ts`, `src/server/commands/traffic.ts`, `src/server/commands/delivery.ts` — read them, do not change them
- `src/server/dispatch.ts`, `src/server/limiter/**` — task 5
- `src/server/commands/assign.ts`, `src/server/commands/planets.ts`, `src/server/commands/system.ts` — tasks 6 and 7
- `src/server/scheduler/**`, `src/server/http/**`, `src/cli/**`, `web/**` — tasks 10 to 12
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, in `src/server/commands/park.ts` (current code):

```ts
function requireDroppable(moon: MoonRow): void {
  if (moon.status !== "adrift" && moon.status !== "quarantined" && moon.status !== "awaiting_pickup") {
    throw new Refusal(`moon ${moon.task_id} is '${moon.status}' — only an adrift or quarantined moon, or one whose cargo awaits pickup, can be dropped`);
  }
}
export function cancelDelivery(g: Galaxy, input: { taskId: string }): { moonId: string };
// today: requireDroppable; remove the task worktree and branch nexus/<task-id>; remove the gate state file;
// releaseMoonVoyages(g, moon, "drop"); resolveDecisions(g, moon, "drop", ""); append moon.dropped;
// then one transaction: moon.cleared + liftMoonStop(g, moon.id, "delivery_cancelled")
```

Existing, in `src/server/commands/deps.ts`:

```ts
export type DependencyState = { visited: boolean; waitingOn: string[]; waitingOnPlanets: string[]; suppliesDue: boolean };
export function dependencyState(g: Galaxy, taskId: string): DependencyState;
// visited: a delivery has been sent to this moon under its current assignment (an implement voyage exists)
```

Existing, in `src/server/commands/query.ts`:

```ts
export type Action = "send" | "inspect" | "record_verdict" | "dock" | "reply" | "cancel_delivery" | "park_stale" | "cancel" | "answer";
function usualActions(g: Galaxy, taskId: string, ctx: OwnerCtx): Action[];
//   pending main-tree question -> ["answer", + "cancel_delivery" when adrift | quarantined | awaiting_pickup]
//   emitted | gated            -> ["send"]
export function availableActions(g: Galaxy, taskId: string, ctx: OwnerCtx): Action[];
//   under a ground stop: usualActions minus "send", "inspect", "dock"
```

Produced (same signatures, new behaviour):

- `cancelDelivery` accepts, besides the three statuses it accepts today, a moon whose status is `emitted`, or `gated` with `dependencyState(g, taskId).visited === false`. Everything after the check runs exactly as today (for such a moon there is usually no worktree, branch or state file; the removals are already no-ops when they are absent, and a `gated` moon does have a state file, which is removed). The spec file under the tasks directory is never deleted.
- The refusal for every other moon becomes exactly:
  `moon <task-id> is '<status>' — a delivery can be cancelled before the first one is sent, or while the moon is adrift, quarantined or its cargo awaits pickup`
- `usualActions`: a moon that is `emitted`, or `gated` and not visited, gives `["send", "cancel_delivery"]`; a `gated` moon that was visited gives `["send"]` as today. With a pending main-tree question, `cancel_delivery` is also offered for such an unvisited moon (after `answer`), as it is for the three statuses today.
- `availableActions` is unchanged in code: under a ground stop it already filters only `send`, `inspect` and `dock`, so `cancel_delivery` stays.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first. Patterns: `tests/server/park.test.mjs` (cancel tests), `tests/fixtures/world.mjs` (`worldWithMoon`, `worldWithTwoMoons`, `writeSpecs`), `tests/server/traffic-refusals.test.mjs` (a cancel under a ground stop).
- To make a `gated` moon that was never visited, append a `moon.gated` event by hand with the moon's scope, as `tests/server/recall.test.mjs` does in its `gate(w)` helper. To make a `gated` moon that was visited, the simplest route in the existing tests is a moon whose cargo awaits pickup (a delivery that hit the wall: fake script `wall`) followed by a hand-appended `moon.gated`.
- Every new test ends by checking that `rebuild` leaves `dumpProjections` byte-equal (the `stable` / `settle` helpers in the tests named above).
- Existing tests may be changed only where an assertion pins the action list of an **unvisited** `emitted` or `gated` moon to exactly `["send"]`; change the expected list to `["send", "cancel_delivery"]` and nothing else, and list each edited line in the report. A moon that was visited keeps `["send"]`.
- Three existing assertions pin the old refusal of `cancelDelivery` and must change, and only these:
  - `tests/server/park.test.mjs`, test "reply/drop refuse a moon that is not parked": its `cancelDelivery` assertion runs on a freshly assigned (`emitted`) moon, which is now cancellable. Delete that one assertion (keep the `replyMoon` assertion and the cleanup); criterion 3 below covers the refusal.
  - `tests/server/park-fuel.test.mjs`, test "26. refusal wording says cargo awaits pickup…": its first assertion cancels an `emitted` moon. Send a delivery to that moon first (`await sendDelivery(emitted.g, { taskId: "T1" })`, which leaves it `audited`) and expect the new message: `/a delivery can be cancelled before the first one is sent, or while the moon is adrift, quarantined or its cargo awaits pickup$/`.
  - `tests/server/tree.test.mjs`, test "an audited moon with a pending question refuses all four…": change the `cancelDelivery` regex to `/a delivery can be cancelled before the first one is sent/`.
  The `replyMoon` refusal (`only an adrift or quarantined moon can be replied to`) belongs to another function and does not change.
- No new dependencies. No real provider is called by any test.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/cancel-unvisited.test.mjs" "tests/server/park*.test.mjs" "tests/server/customs-unrecorded.test.mjs" "tests/http/reads*.test.mjs" "tests/server/traffic-refusals.test.mjs" "tests/server/tree.test.mjs"
```
The first Touch entry creates the new test file.

**Behavioral criteria** (each covered by a named test in `tests/server/cancel-unvisited.test.mjs`):
1. An `emitted` moon can be cancelled: afterwards the moon's body is `barren` with no task id, the log holds `moon.dropped` then `moon.cleared` for it, and the spec file is still on disk with its content unchanged.
2. A `gated` moon with no delivery voyage can be cancelled, and its gate state file under `.nexus/state/` is gone afterwards.
3. A moon that is `implementing`, `audited`, `reviewing` or `merged` is refused with the message under Interfaces, and nothing is appended.
4. A `gated` moon that was visited is refused with that message.
5. With two tasks on one planet where the second depends on the first: after the first is cancelled unvisited, `dependencyState(g, <second>).waitingOn` still names it, and `sendDelivery` for the second is still refused as waiting on it.
6. After a cancel, a spec with the same task id can be assigned again (`assignMoon`) and gets a new assignment id.
7. `availableActions` for an `emitted` moon is `["send", "cancel_delivery"]`; for an unvisited `gated` moon the same; for a visited `gated` moon `["send"]`.
8. Under a ground stop on the planet, an `emitted` moon's actions are `["cancel_delivery"]`, and `cancelDelivery` works there and lifts the moon's own stop if it has one.
9. A pending decision whose target is the cancelled task is resolved with outcome `drop` (create one by appending `decision.opened` by hand, with the moon's scope, for an `emitted` moon).

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not delete, move or rewrite spec files.
- Do not change what happens to tasks that depend on the cancelled one.
- Do not rename the stored words `dropped` / `moon.dropped` or add a migration.
- Do not change the page (`web/**`) or the CLI; both already send `delivery.cancel` for the `cancel_delivery` action.
- Do not update documentation (handled in task 13).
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
