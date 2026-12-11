# TASK: map-split-approve-fix1

## Meta
- **Task ID**: FRONTIER-FLIGHTS-PIECE-1.04-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-flights-piece-1.md
- **Depends on**: FRONTIER-FLIGHTS-PIECE-1.04, round 0 — committed in this worktree; keep all of it
- **Estimated scope**: S
- **Model hint**: sol

## Objective
`approveMap`'s result says truthfully, with an ordinary key, whether this call sighted a prospect: `sighted` is the new prospect's id when `prospect.sighted` was written and is absent otherwise. A split map whose original prospect is not on record is refused instead of being approved with its rest lost.

## Context
Round 0 is in the worktree and everything else in it passed review; do not rework it. Three things are wrong:
1. `approvalResult` in `src/server/commands/map.ts` hides `sighted: null` as a non-enumerable property (`Object.defineProperty`) so that older whole-object deep-equals keep passing. Hidden properties are not allowed. The contract changed instead: the key is absent when nothing was sighted.
2. `approveMap` returns `sighted: prospect?.id ?? null` even when no `prospect.sighted` was appended. That happens when the map carries a prospect block but `prospects.bySystem` finds no row for the system: the map is approved, nothing is sighted, and the result claims otherwise.
3. The test file never asserts `mapView(...).status === "approved"` after a split approval (criterion 8 of the parent task).

Decisions already made, not to be relitigated: `sighted` is never `null` and never `undefined`-valued; the `prospectTaken: () => false` override on the no-file check stays as it is; `map.approved.payload.split` keeps `note`.

Vocabulary: a prospect is **sighted**; the owner **approves** or **splits** a map. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/map-split-approve.test.mjs` | modify | two new tests with the titles below; three assertions changed |
| `src/server/commands/map.ts` | modify | `approveMap` and its result type only; remove `approvalResult` |

### Do NOT touch
- `src/server/commands/map-state.ts`, `src/server/commands/frontier-state.ts` — round 0's changes there passed review.
- Everything else in `src/server/commands/map.ts`: `showMap`, `checkInput`, `splitMap`, `recordMap`, the no-file check's `prospectTaken` override, the event payloads, the event order.
- `src/db/**`, `src/server/commands/frontier.ts`, `expedition.ts`, `system.ts`, `src/server/http/**`, `src/cli/**`, `web/**`, `src/server/scheduler/**`.
- `tests/fixtures/**`, `tests/helpers.mjs`, every other test file.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

```ts
// src/server/commands/map.ts
export function approveMap(g: Galaxy, input: { systemId: string; text?: string; via?: Via }):
  { systemId: string; streams: string[]; assigned: string[]; edited: boolean; finished: boolean; sighted?: string };
// sighted: an ordinary own enumerable key, the new prospect's id, present only when THIS call appended `prospect.sighted`.
//   Absent (the key does not exist) when the map was not split and when a half-assigned approval is finished.
//   Never null, never a key with the value undefined, never a non-enumerable property. No Object.defineProperty.
```

Inside the approval transaction (the existing `appendAll` callback), in this order:
1. the existing `no map of <title> is waiting for approval` check;
2. the existing taken-id refusal (`prospect '<id>' already exists — approve with a file …`), unchanged;
3. new: when the map carries a prospect block and `prospects.bySystem` finds no row for the system, throw `Refusal`: `the map of <title> names prospect '<id>' for the rest, but the prospect this system was opened from is not on record — nothing is approved` (`<title>` as `nameOf(system)`). Nothing is written.

The returned `sighted` is set from the same condition that appended `prospect.sighted`, not from the prospect block alone.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`.
- Approving a map that was not drawn under a split writes exactly the events it writes today and returns exactly the five keys it returns today.
- Tests import from `dist/`, end by checking that `rebuild` leaves `dumpProjections` byte-equal and by `w.cleanup()` (the file's `finish` helper). Every role stays on the `fake` provider.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test commands (each must exit 0)
```
npm test -- "tests/server/map-split-approve.test.mjs" "tests/server/map-split.test.mjs" "tests/server/map-brief.test.mjs" "tests/server/map.test.mjs" "tests/server/map-recovery.test.mjs" "tests/server/expedition.test.mjs" "tests/server/frontier.test.mjs"
```
```
node -e "const f=require('node:fs');const m=f.readFileSync('src/server/commands/map.ts','utf8');const t=f.readFileSync('tests/server/map-split-approve.test.mjs','utf8');const bad=[];if(m.includes('defineProperty'))bad.push('map.ts: a hidden property');if(m.includes('sighted: string | null'))bad.push('map.ts: sighted typed string | null');if(t.includes('sighted, null'))bad.push('test: still expects sighted null');if(t.includes('carries sighted as an ordinary key')===false)bad.push('test: the result-shape test is missing');if(t.includes('whose original prospect is not on record')===false)bad.push('test: the missing-prospect test is missing');if(bad.length){console.error(bad.join('; '));process.exit(1)}"
```
The second command exits 1 today (run by the reviewer, 2026-12-11: all five items listed). Run both from the worktree root. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the commands outside it.

### Behavioral criteria
World: the test file's own `waitingSplit()`.
1. New test, its title containing `carries sighted as an ordinary key`:
   - After a split approval, `Object.keys(result)` includes `"sighted"` and `JSON.parse(JSON.stringify(result)).sighted === "one-rest"`.
   - For a plain approval (the `worldWithStreams([], { map: true })` world already in the file), `Object.hasOwn(result, "sighted") === false`, `("sighted" in result) === false`, and the result deep-equals `{ systemId, streams: ["a"], assigned: ["a"], edited: false, finished: false }`.
2. Finishing a half-assigned split approval (the existing test "finishing a half-assigned split approval sights nothing twice"): the second call's result has `finished: true` and `Object.hasOwn(result, "sighted") === false`; the log still holds exactly one `prospect.sighted` for `one-rest`. The old `assert.equal(result.sighted, null)` is replaced.
3. The existing plain-approval assertion in "the owner waiting text distinguishes splittable maps, and an unsplit approval sights nothing" no longer compares `sighted` with `null`: it asserts the key is absent.
4. New test, its title containing `whose original prospect is not on record`:
   - Setup: after `waitingSplit()`, append `{ kind: "prospect.opened", system_id: <the id of another system in the world, e.g. the fixture's Waterfall>, payload: { id: "one" } }`, so that `prospects.bySystem` for the split system is empty.
   - `approveMap` throws a `Refusal` whose message contains `is not on record`.
   - No `map.approved` event exists, no `prospect.sighted` for `one-rest` exists, and `mapView(...).status` is `ready`.
   - `finish(w)` passes.
5. In the existing first test, after the split approval, `mapView(w.g, w.systemId).status` is asserted to equal `"approved"`.
6. Every test of round 0 still passes with its other assertions unchanged.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Any change to what is sighted, to the event payloads or their order, to `showMap`, `mapView` or `ownerWaits`.
- HTTP, CLI, the page, the scheduler, documentation (tasks .05–.07).
- New tests for the file path's refusals or the frontier's positions.
- Do not fix unrelated failing tests; report them.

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
