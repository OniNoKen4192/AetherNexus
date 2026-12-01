# TASK: traffic-refusals

## Meta
- **Task ID**: V1-GROUND-STOP.04
- **Parent plan**: docs/superpowers/plans/2026-11-29-v1-ground-stop.md
- **Depends on**: V1-GROUND-STOP.02
- **Estimated scope**: L (four small edits of one kind plus one test file; kept together because they are one rule)
- **Model hint**: sol

## Objective
While a ground stop covers a place, a delivery, a customs inspection, a dock, a transfer and a supply run to that place are refused before anything is written or created, and the same commands work again once the stop is lifted; work already begun (a dock or a carry voyage that crashed halfway) can still be finished.

## Context
A ground stop (design `docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md` §4.2, §4.3) stops new work at a place; it does not question or undo anything. Task .02 built `refuseIfStopped`; this task calls it from the five commands that send or move work. `src/server/dispatch.ts` refuses a launch too (a KEEP task, not yours), but the commands must refuse earlier, before a worktree, a gate baseline, a limiter question or a spec amendment exists, so a refused command leaves no trace. Decisions made: a merge that has begun is finished even under a stop, because half a merge is worse than a finished one; a fresh one is refused. The record-only transfer ("already there, no ship flies") is refused too: under a stop nothing changes at the place. Commands that only talk, record or remove are deliberately not refused (list below). Affected workflow IDs is "none": the project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/traffic-refusals.test.mjs` | create | see Acceptance |
| `src/server/commands/delivery.ts` | modify | `sendDelivery` precheck |
| `src/server/commands/customs.ts` | modify | `sendCustoms` precheck |
| `src/server/commands/dock.ts` | modify | `dockCargo` precheck, except a dock being finished |
| `src/server/commands/transfer.ts` | modify | `carry` (both directions), except an open voyage being finished |

### Do NOT touch
- `src/server/commands/traffic.ts` — task .02, finished; import from it. If it lacks something, STOP and report BLOCKED
- `src/server/commands/park.ts` — tasks .02 and .03
- `src/server/commands/planets.ts`, `query.ts`, `system.ts` — task .05
- `src/server/scheduler/**`, `src/server/cargo-lore.ts` — task .06
- `src/server/http/**`, `src/cli/**` — task .07
- `web/**` — tasks .08 and .09
- `recordVerdict`, `unrecordedReturn`, `amendForFix` in `customs.ts`; `auditTask`, `runAuditOrPark` in `delivery.ts`: unchanged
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
/** Throws Refusal("ground stop on …", { stop }) when a stop covers the place. */
export function refuseIfStopped(g: Galaxy, place: Place): void;
export function stopTraffic(g: Galaxy, input: { target: "galaxy" | "system" | "planet" | "moon"; id?: string; note?: string }): { stop: StopView; inFlight: number };  // id for a moon is the task id
export function resumeTraffic(g: Galaxy, input: { target: "galaxy" | "system" | "planet" | "moon"; id?: string }): { lifted: StopView };

// src/server/dispatch.ts (read only)
export function moonScope(g: Galaxy, moon: MoonRow): Pick<NexusEvent, "system_id" | "planet_id" | "moon_id" | "task_id" | "assignment_id">;

// The functions changed (signatures stay exactly as they are)
export async function sendDelivery(g: Galaxy, input: { taskId: string; provider?: string; override?: boolean; refuel?: boolean; onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; onLaunched?: (voyageId: string) => void }, deps?: { audit?: typeof audit }): Promise<{ voyageId: string; audit: AuditReport | null; moonStatus: MoonStatus }>;
export async function sendCustoms(g: Galaxy, input: { taskId: string; provider?: string; override?: boolean; onEvent?: (e: AgentEvent) => void; reviewScript?: string; signal?: AbortSignal; onLaunched?: (voyageId: string) => void }): Promise<{ voyageId: string; verdict: ReviewReport | null; moonStatus: MoonStatus }>;
export function dockCargo(g: Galaxy, input: { taskId: string }): { mergeSha: string | null; planetBranch: string; moonStatus: "merged" | "adrift" };
export function sendTransfer(g: Galaxy, input: { planetId: string }): TransferResult;   // carry(g, planetId, "hq")
export function sendSupplies(g: Galaxy, input: { planetId: string }): TransferResult;   // carry(g, planetId, "planet")
```

Behaviour:
- `sendDelivery`, `sendCustoms`: `refuseIfStopped` for the moon's place as the first precheck after `requireTreeAnswered`, before any worktree, gate, limiter question or spec write. `--override` and `--refuel` do not get past a stop.
- `dockCargo`: refused for a stopped moon unless the dock is being finished: the existing `finishing` case (moon already `merged`) and the existing `resuming` case (voyage already `docked`).
- `carry` in `transfer.ts`, both directions: refused for a stopped planet unless an open voyage of this planet is being finished (the existing `open` case: a carry voyage left `launched` or `working`). The check also runs inside the launch transaction (the existing `stillOffered` closure), so a stop and a launch cannot cross. The record-only path (nothing left to carry, no ship flies) is refused under a stop as well.
- Not changed and not refused: `recordVerdict`, `replyMoon`, `parkStaleMoon`, `cancelDelivery`, `assignPlanet`, `assignMoon`, `answerDecision`.

## Constraints
- TypeScript, ES modules with `.js` import suffixes. No new dependencies. No SQL outside `src/db/statements.ts`; this task adds none.
- A refused command appends no event (`events.maxId` unchanged), creates no worktree and no gate state, and commissions no ship.
- The refusal message is `refuseIfStopped`'s own; do not wrap or reword it.
- Importing `traffic.ts` from these four files must not create an import cycle through `dispatch.ts` (`traffic.ts` does not import it).
- Vocabulary: a ground stop is **issued** and **lifted**; never "hold", "held", "pause", "freeze" or "close" for it in identifiers, messages or comments. `tests/wording.test.mjs` must pass.
- Tests are `node --test` `.mjs` files importing from `dist/`; `npm test` builds first; never run two `npm test` at once in one tree. For more than one planet use `worldWithStreams` / `startStreams` / `landMoon` from `tests/fixtures/waterfall.mjs`; a config patch must pin `c.roles` to fake providers.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/traffic-refusals.test.mjs" "tests/server/delivery*.test.mjs" "tests/server/customs*.test.mjs" "tests/server/dock.test.mjs" "tests/server/transfer.test.mjs"
```
The first Touch entry creates the first file; the others exist and are green now.

**Behavioral criteria** (each a named test in `tests/server/traffic-refusals.test.mjs`; for each refusal assert the message starts `ground stop on`, `events.maxId` is unchanged and no worktree was created):
1. `"delivery.send is refused under a moon, planet, system and galaxy stop"` (four cases).
2. `"customs.send is refused for a stopped moon"` (moon `audited`).
3. `"cargo.dock is refused for a stopped moon"` (moon `reviewing` with an APPROVE verdict).
4. `"transfer.send and supplies.send are refused for a stopped planet"`.
5. `"a transfer left open by a dead process is finished under a stop; a fresh one is refused"`: set the open voyage up the way `tests/server/transfer.test.mjs` does for its crash case.
6. `"a dock that crashed after its merge is finished under a stop"`: follow the resume case in `tests/server/dock.test.mjs`.
7. `"the record-only transfer is refused under a stop"`.
8. `"override and refuel do not get past a stop"`: `sendDelivery` with `override: true` and with `refuel: true` is refused the same way.
9. `"verdict.record, a reply, a hand park, delivery.cancel, planet assign and moon assign still work under a stop"`.
10. `"the same commands work again after the lift"`: after `resumeTraffic` the delivery, the customs inspection, the dock and the transfer of the earlier cases succeed.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not recall a ship in flight or change how a voyage ends (task .03, in `dispatch.ts`).
- Do not change any read, action list or state line (task .05), the scheduler (task .06), or any HTTP or CLI surface (task .07).
- Do not refuse replies, verdict records, cancels, assigns or decision answers.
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

All seven: **Original sha256** c152e1a70fc74e712ea7a48aa7d336926e77db3927edc97da7f8f14fb9725d65; **Verdict ref** APPROVE, V1-GROUND-STOP.04, lanes-reviewer; 2026-11-30, accepted deviation.

### A1
- **Deviation**: The Codex dispatch call timed out (1800 s, no response) after the delegate had finished writing. There is no delegate self-report; the implementer agent ran the audit, the acceptance command and the full suite itself.
- **Reason accepted**: Provenance only. The reviewer read every changed file in full for half-finished edits (none found) and reran the audit, acceptance command, typecheck and full suite.
- **Affected paths**: all five Touch paths. **Acceptance criteria**: unchanged.

### A2
- **Deviation**: In `carry`, the finish-under-a-stop exemption applies only when the open voyage is in the same direction as the command. An open voyage in the other direction under a stop gets the ground-stop refusal, not "… is still out".
- **Reason accepted**: A command in the other direction finishes nothing, so it is refused like any fresh carry. With no stop the "still out" refusal is unchanged (reviewer probe).
- **Affected paths**: `src/server/commands/transfer.ts`. **Acceptance criteria**: unchanged.

### A3
- **Deviation**: `refuseIfStopped` is called a second time in `carry`, just before the `planetActions` check, when no voyage is open.
- **Reason accepted**: Harmless. It can only fire for a stop issued by another process since the first check, and it comes before the Fleet HQ worktree is created.
- **Affected paths**: `src/server/commands/transfer.ts`. **Acceptance criteria**: unchanged.

### A4
- **Deviation**: `carry` reads `voyages.carryByPlanet` and picks the open voyage before `finishReconciliation`, not after, and reuses the result.
- **Reason accepted**: Needed so a refused carry writes nothing (`finishReconciliation` can write a spec and assign a moon). The reused result cannot be stale: `finishReconciliation` appends only `tree.written`, `moon.discovered`, `moon.assigned`, `moon.gate_failed` and `decision.opened`, and none of their reducers writes a voyage row.
- **Affected paths**: `src/server/commands/transfer.ts`. **Acceptance criteria**: unchanged. Consequence: under a stop, a turned-back voyage whose reconciliation task was never written gets its task from the first send after the lift, not from a refused send.

### A5
- **Deviation**: Test 6 covers the `resuming` dock case only. The `finishing` case (moon already `merged`) is implemented but has no test under a stop in the repo.
- **Reason accepted**: Criterion 6 names the resume case. The reviewer's probe showed the `finishing` case completes under a moon stop.
- **Affected paths**: `tests/server/traffic-refusals.test.mjs`, `src/server/commands/dock.ts`. **Acceptance criteria**: unchanged.

### A6
- **Deviation**: Test 10 issues and lifts a stop in fresh worlds, then runs the delivery, the customs inspection, the dock and the transfer. It does not reuse the worlds of the earlier tests.
- **Reason accepted**: Tests do not share worlds; test 4 shows refused, lifted, succeeds in one world for the transfer.
- **Affected paths**: `tests/server/traffic-refusals.test.mjs`. **Acceptance criteria**: criterion 10 reads "after a stop is issued and lifted, the delivery, the customs inspection, the dock and the transfer succeed".

### A7
- **Deviation**: "No worktree was created" is asserted for the delivery, customs, dock and first transfer refusals. The supply-run refusals (tests 4 and 7) and the fresh-transfer refusal in test 5 assert only the message and that no event was appended.
- **Reason accepted**: In those cases the target worktree already exists, so the assertion would prove nothing.
- **Affected paths**: `tests/server/traffic-refusals.test.mjs`. **Acceptance criteria**: for these three, message and no event appended.
