# TASK: frontier-commands-fix1

## Meta
- **Task ID**: FRONTIER-EXPEDITIONS.02-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-10-frontier-expeditions.md
- **Depends on**: FRONTIER-EXPEDITIONS.02 (its four files are committed on this worktree's branch as round 0)
- **Estimated scope**: S
- **Model hint**: sol

## Objective
Three things are wrong with the frontier commands as delivered:

- **A.** `tests/server/frontier.test.mjs` does not test several behaviors the original spec's criteria require. The code already has them; the tests are missing.
- **B.** `orderFrontier` hands `append` a payload with an empty `order` array and fills that array from inside the precheck. It must build its event inside the transaction with `appendAll`.
- **C.** A key given with the value `undefined` is treated as given. Observed:
  - `amendProspect(g, { id: "p", sectorId: undefined })` appends a `prospect.amended` event with payload `{"id":"p"}`, which changes nothing, where it should refuse "nothing to change".
  - `amendSector(g, { id: "s", title: undefined })` throws a `TypeError`.
  - `amendProspect(g, { id: "p", buildsOn: undefined })` throws a `TypeError`.

## Context
The original contract is `docs/superpowers/tasks/FRONTIER-EXPEDITIONS.02.md`. Its Interfaces, refusal list and vocabulary rule still hold; read it, and do not edit it. Everything not named here passed review: do not change it.

- Every refusal message in `src/server/commands/frontier.ts` is already asserted by a passing test. No message may change.
- `appendAll(db, build)` runs `build` inside the transaction and appends the events it returns. `src/server/commands/assign.ts` (`amendPlanet`) shows the shape: checks inside the build function, then return the event.
- Vocabulary, in any casing, never: `saga`, `epic`, `sprint`, `backlog`. `freighter` and `carrier` only as catalogue data. A sector is added, amended, closed; a prospect is sighted, amended, dropped; the frontier is ordered.
- Do not run the full `npm test`. It takes the whole machine, and the controller runs it once.
- Inside a sandbox the build's last step (vite) may fail with EPERM writing under the main tree's `node_modules`; that is the sandbox, not your change. `npx tsc -p tsconfig.json --noEmit` and `node --test` on the already built `dist/` are what you can check there; the dispatcher reruns the acceptance command outside the sandbox.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/frontier.test.mjs` | modify | add the tests listed under Acceptance; replace the one assertion at line 44 |
| `src/server/commands/frontier.ts` | modify | items B and C only |

### Do NOT touch
- `src/server/commands/frontier-state.ts`, `tests/fixtures/frontier.mjs` — passed review
- `src/db/**`, `src/validate/**`, `src/server/http/**`, `src/cli/**`, `src/core/**`, `web/**`, `src/server/scheduler/**`
- Every other test, `tests/fixtures/**`, `tests/helpers.mjs`
- `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`, `package.json`, `package-lock.json`
- Any file not listed under Touch. If the fix seems to need one, STOP and report BLOCKED with the reason.
- Do not remove or weaken any existing test or assertion, other than the replacement of line 44 named below.
- Do not commit: leave your changes uncommitted.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces
Signatures are unchanged from the original spec. Behavior to change:

```ts
// B. orderFrontier: same checks, same messages, same return value ({ order: <the full frontier order> }).
//    The checks and the computation of the full order run inside appendAll's build function, which returns
//    [{ kind: "frontier.ordered", payload: { order } }]. No array is changed after it was handed to append/appendAll.

// C. In sightProspect, amendSector and amendProspect a key whose value is undefined is a key that was not given:
//    title, goal, purpose, sectorId, buildsOn. sectorId: null on amendProspect still clears the sector.
amendSector(g, { id: "s", title: undefined })                      // Refusal "sector 's' has nothing to change", nothing appended
amendProspect(g, { id: "p", sectorId: undefined })                 // Refusal "prospect 'p' has nothing to change", nothing appended
amendProspect(g, { id: "p", title: " T ", buildsOn: undefined, purpose: undefined })   // one event, payload exactly { id: "p", title: "T" }
sightProspect(g, { id: "q", title: "Q", purpose: "P", sectorId: undefined, buildsOn: undefined })   // payload exactly { id: "q", title: "Q", purpose: "P", builds_on: [] }
```

## Constraints
- TypeScript, ES modules, `.js` import suffixes, no new dependency, no SQL outside `src/db/statements.ts`.
- Every precheck stays inside the transaction that appends.
- Tests import from `dist/`, run on `worldWithStreams([])`, use the file's existing `refused(w, action, message)` helper for every refusal (exact message, and the log's length unchanged), and end with `finish(w)`.
- Use exactly the test titles given below. The check command looks for them.

## Acceptance

### Test command (both must exit 0; the first exits 1 today)
```
node -e "const fs=require('fs');const t=fs.readFileSync('tests/server/frontier.test.mjs','utf8');const c=fs.readFileSync('src/server/commands/frontier.ts','utf8');const need=['every command refuses an id that is not safe','empty text is refused on every field that takes it','amending what a prospect builds on refuses unknown, dropped, self and repeated names','a dropped id cannot be sighted again and an unknown prospect cannot be dropped','a closed sector is accepted when a prospect is amended','dropping names every prospect that still builds on it','each command appends exactly one event of its own kind','plain text names open and landed prospects and counts in the plural','a value of undefined counts as not given'];const miss=need.filter(function(n){return t.indexOf(n)<0});if(c.indexOf('appendAll(')<0)miss.push('frontier.ts: orderFrontier must build its event inside appendAll');if(t.indexOf('...last(w)')>=0)miss.push('frontier.test.mjs: the assertion that spreads last(w) into its own expected value');if(miss.length>0){console.error('NOT FIXED: '+miss.join(' | '));process.exit(1)}console.log('delta check ok')"
```
```
npm test -- "tests/server/frontier.test.mjs"
```

### Behavioral criteria (one test each, with exactly this title)
1. **`every command refuses an id that is not safe`**: with the id `"bad id"`, each of `amendSector`, `closeSector`, `sightProspect`, `amendProspect`, `dropProspect` and `orderFrontier` (`order: ["bad id"]`) is refused with `idError("bad id")`.
2. **`empty text is refused on every field that takes it`**:
   - `addSector` with a blank `goal` → `goal for '<id>' must not be empty`
   - `sightProspect` with a blank `title` → `title for '<id>' must not be empty`
   - `amendSector` with a blank `title` → `title for '<id>' must not be empty`
   - `amendProspect` with a blank `purpose` → `purpose for '<id>' must not be empty`
3. **`amending what a prospect builds on refuses unknown, dropped, self and repeated names`**: `amendProspect` on a live prospect `p` with:
   - `buildsOn: ["missing"]` → `unknown prospect 'missing'`
   - `buildsOn: ["gone"]`, where `gone` was dropped → `prospect 'gone' has been dropped`
   - `buildsOn: ["p"]` → `prospect 'p' cannot build on itself`
   - `buildsOn: ["base", "base"]` → `prospect 'base' is named more than once`
4. **`a dropped id cannot be sighted again and an unknown prospect cannot be dropped`**:
   - sighting an id that was sighted and then dropped → `prospect '<id>' already exists`
   - `dropProspect` on an id never sighted → `unknown prospect '<id>'`
5. **`a closed sector is accepted when a prospect is amended`**: `amendProspect(g, { id, sectorId: <a closed sector> })` appends one `prospect.amended` event with payload exactly `{ id, sector_id }`, and the row's `sector_id` is that sector.
6. **`dropping names every prospect that still builds on it`**: `root` with three prospects building on it, `d1`, `d2` and `d3`, where `d3` is then dropped.
   - `dropProspect` on `root` is refused with `prospect 'root' is still needed by 'd1', 'd2'`.
   - After `d1` and `d2` are dropped, `root` can be dropped.
7. **`each command appends exactly one event of its own kind`**: for each of the seven commands' happy paths, the log's length grows by exactly 1 and the last event's `kind` is, in turn, `sector.added`, `sector.amended`, `sector.closed`, `prospect.sighted`, `prospect.amended`, `prospect.dropped`, `frontier.ordered`.
   - Include `amendSector(g, { id, goal: "  G2 " })` with payload exactly `{ id, goal: "G2" }`.
   - Include `amendProspect(g, { id, purpose: " New " })` with payload exactly `{ id, purpose: "New" }`.
   - Replace the assertion at line 44 of the first test (`assert.deepEqual(last(w), { ...last(w), … })`) with separate assertions on `last(w).kind` and `last(w).payload`.
8. **`plain text names open and landed prospects and counts in the plural`**:
   - Setup: sectors `north` ("North") and `empty` ("Empty"); prospects sighted in this order: `a` in `north`, `b` in `north`, `c` with no sector, `d` in `north` with `buildsOn: ["a", "b", "c"]`.
   - Then `a` is opened as a system and that system landed, and `b` is opened as a system, using the appended events the existing tests use (`system.created` with `prospect_id`, `prospect.opened`, `system.landed`).
   - `showFrontier` equals exactly these lines joined with `\n`:
     ```
     Sectors
       north  North (3 prospects, 1 landed)
       empty  Empty (0 prospects, 0 landed)
     The frontier
       1. c  Title c
       2. d  Title d [north]  waits for: b, c
     Elsewhere
       a  Title a: landed
       b  Title b: open
     ```
   - `frontierView`: the sector `north` has `prospects: 3, landed: 1`; `d`'s `waits_for` is `["b", "c"]`; `elsewhere` is `a` (state `landed`) then `b` (state `opened`).
9. **`a value of undefined counts as not given`**: the four calls under Interfaces item C, with the results written there. The two refusals go through `refused`. For the other two, the log grows by exactly one event with exactly that payload, read back from the log.
10. `orderFrontier` builds its event inside `appendAll`. The existing ordering tests still pass unchanged.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- No change to any refusal message, to `frontier-state.ts`, to the fixture, or to the shape of any event.
- No new command, statement, reducer, HTTP or CLI wiring, and no documentation.
- Do not restructure the tests that already pass or `frontier.ts` beyond items B and C.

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
