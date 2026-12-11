# TASK: map-split-fix1

## Meta
- **Task ID**: FRONTIER-FLIGHTS-PIECE-1.03-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-flights-piece-1.md
- **Depends on**: FRONTIER-FLIGHTS-PIECE-1.03, round 0 — committed in this worktree; keep all of it
- **Estimated scope**: S
- **Model hint**: sol

## Objective
A drawing that was set aside after it came back is never recorded. Today a discard from another process that lands while `recordMap` is checking a split reply is overridden. The split map (streams a, b) is written as `map.drawn` after the discard and waits as an ordinary map of the whole prospect, with no split standing; approving it assigns a and b, and the rest of the prospect is lost without a word. A split reply that fails the check is likewise written as `map.rejected` after the discard, and its split-only findings go into the next whole-prospect drawing's prompt. Also: the tests assert directly that the split stands after a rejection and after a redraw.

## Context
`recordMap` in `src/server/commands/map.ts` asks "was this drawing set aside?" once, before it parses the reply, and reads the map's mode outside its transaction. Inside the transaction it asks only `recordedFor` and whether the status is `approved` or `drawing`. Since round 0 the mode is decided by `map.set_aside` events, so a set-aside written in between changes what the reply means. Every such change after a drawing came back is a `map.set_aside` with an id above the voyage's `last_event_id`, so asking that one question again inside the transaction closes it for a discard, a split and a redraw alike. The map check stays outside the transaction (it runs git through `trackedAtHq`). Nothing a normal record writes may change.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/map-split.test.mjs` | modify | add the three tests under Acceptance; change no existing test |
| `src/server/commands/map.ts` | modify | `recordMap`, `rejectMap`, `checkInput` and one new private helper only |

### Do NOT touch
- `src/server/commands/map-state.ts`, `src/server/commands/system.ts`, `prompts/map.md`, `tests/server/map-state.test.mjs`: round 0's work there passed review.
- In `map.ts`: `approveMap`, `drawMap`, `redrawMap`, `splitMap`, `splitMapRefusal`, `draw`, `mapPrompt`, `historyText`, `modeOf`, `discardMap`, `answerMapTree`.
- `src/db/**`, `src/server/http/**`, `src/cli/**`, `web/**`, `src/server/scheduler/**`, `tests/fixtures/**`, `tests/helpers.mjs`, every other test file.
- Any file not listed under Touch. If the fix seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces
```ts
// src/server/commands/map.ts — signatures unchanged
export function recordMap(g: Galaxy, systemId: string, voyageId: string): MapResult;
function rejectMap(g, system, voyageId, kind, findings, also?): MapResult;
function checkInput(g: Galaxy, systemId: string): MapCheckInput;
```
- **1a. `recordMap`.** Inside the `appendAll` that writes `map.drawn`, after `recordedFor` gave nothing, ask again whether the system has a `map.set_aside` event with an id above the docked voyage's `last_event_id` (the same question as the existing check before the parse). If so, throw ``new Refusal(`the drawing '${voyageId}' was set aside before it was recorded`)`` and write nothing.
- **1b. `rejectMap`.** The same question, in the same place, inside its `appendAll`, with the same Refusal. It can load the voyage with `voyages.byId`. `answerMapTree`'s "not mine" path only reaches `rejectMap` for a drawing with no set-aside after its dock, so it is unaffected.
- One private helper serves all three places: the existing check, 1a and 1b.
- **1c. One read for the mode.** `checkInput` takes the mode and `splitFrom` from one `mapHistory` read. Today `modeOf` and `mapHistory` are two reads, and a set-aside between them gives mode `split` with no `splitFrom`, so `mapCheck` throws a plain Error. `recordMap` uses the `mode` of the `MapCheckInput` it checked with for the payload and the decision's reasoning, with no second `modeOf` call. (`modeOf` itself stays as it is for its other callers.)

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency, no SQL outside `src/db/statements.ts`, no new event kind or statement.
- The map check is not moved inside a transaction.
- Tests import from `dist/`, end with the file's `finish(w)`, and keep every role on the `fake` provider.
- Leave the work uncommitted. If the sandbox cannot build, say so in the report; the implementer agent reruns the commands.

## Acceptance

### Test commands (both must exit 0, in this order)
```
node -e "const t=require('fs').readFileSync('tests/server/map-split.test.mjs','utf8');let bad=0;for(const s of ['a discard that lands while a split reply is being recorded wins','a discard that lands while a split reply is being turned away wins','after a rejection and after a redraw the split still stands'])if(!t.includes(s)){console.error('missing test: '+s);bad=1}process.exit(bad)"
```
```
npm test -- "tests/server/map-split.test.mjs" "tests/server/map.test.mjs" "tests/server/map-state.test.mjs" "tests/server/map-brief.test.mjs" "tests/server/map-recovery.test.mjs" "tests/http/map-commands.test.mjs"
```
The first command fails today (exit 1, three `missing test:` lines; run by the reviewer on 2026-12-11).

### Behavioral criteria
Stand-in for another process, used by F1 and F2. After `waitingWorld()` and the `scriptMap` of the reply, put a getter on the config:
`const planning = w.g.config.planning; const max = planning.max_streams; let fired = false; Object.defineProperty(planning, "max_streams", { configurable: true, get() { if (!fired) { const v = mapView(w.g, w.systemId); if (v.unrecorded && v.status !== "drawing") { fired = true; discardMap(w.g, { systemId: w.systemId }); } } return max; } });`
It fires once, while `recordMap` builds the check's input for the reply that just came back.

- **F1.** Test titled `a discard that lands while a split reply is being recorded wins: nothing is recorded`.
  - Reply: `splitReply()`.
  - `splitMap({ systemId, keep: ["a","b"], note: "ship ab first" })` rejects with a `Refusal` whose message ends `was set aside before it was recorded`.
  - `fired` is true.
  - No `map.drawn` or `map.rejected` event has an id above the `map.set_aside` event whose outcome is `discarded`.
  - `mapView(...).status` is `none` and `.split` is null.
  - `mapActions` holds neither `approve_map` nor `split_map`.
  - Today this fails: `splitMap` resolves `drawn` and `approve_map` is offered.
- **F2.** Test titled `a discard that lands while a split reply is being turned away wins: nothing is recorded`.
  - Reply: `splitReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] }), mapStream("c")] })`.
  - Same assertions as F1 (no note needed).
  - Also: `mapHistory(...).findings` is `[]` (import `mapHistory` from `dist/server/commands/map-state.js`).
  - Today this fails: the result is `rejected` and a `map.rejected` follows the discard.
- **F3.** Test titled `after a rejection and after a redraw the split still stands and the next map is checked as a split map`.
  - (b) After a split drawing rejected at the check (the reply draws only `a`) and a `drawMap` with `splitReply()` that gives `drawn`: `mapView(...).split` deep-equals `{ kept: ["a","b"], note: null, prospect: { id: "one-rest", title: "The rest", purpose: "what is left", buildsOnThis: false } }`.
  - (c) After a split with note "ship ab first" that was drawn, and `redrawMap({ note: "smaller brief" })` with `splitReply()` that gives `drawn`: `mapView(...).split.prospect.id` is `one-rest`, and `mapLine` is `map ready for approval (split: one-rest goes to the frontier)`.
  - (c, continued) A further `redrawMap({ note: "all of it" })` whose reply is the whole four-stream reply gives `rejected` with the finding `'c': not one of the kept streams (a, b)`.
- **F4.** The 81 tests that pass today in the six files still pass, and none of them is edited.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Approving a split map (task .04), HTTP, CLI, the page, the scheduler, documentation.
- Any other tightening of `recordMap`, `discardMap` or the map check.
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
