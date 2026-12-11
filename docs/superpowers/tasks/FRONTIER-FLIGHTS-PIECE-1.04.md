# TASK: map-split-approve

## Meta
- **Task ID**: FRONTIER-FLIGHTS-PIECE-1.04
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-flights-piece-1.md
- **Depends on**: FRONTIER-FLIGHTS-PIECE-1.01 (the map's text), .02 (the brief), .03 (the split: `MapView.split`, `split_choices`, `splitMap`)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Approving a map that was drawn under a split sights the prospect it names for the rest, first on the frontier, in the same transaction as the approval; until that approval nothing is sighted. The expedition's waiting list says when a map could be split.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §6.2 ("When it takes effect", "A closed sector"). After task .03 a split map waits with `mapView(...).split.prospect` set, and approving it would assign the kept streams' planets and lose the rest. This task makes the approval write the rest down as a new prospect.

Decisions the code cannot tell you:
- **One transaction.** `approveMap` already writes `map.approved` and the decision's resolution in one `appendAll`. The new prospect's `prospect.sighted` and the `frontier.ordered` that places it first are appended in that same `appendAll`, after them. A refusal inside it writes nothing.
- The reducers are lenient and the commands are the guard: `prospect.sighted` and `frontier.ordered` are appended directly here (not through `sightProspect` / `orderFrontier`, which open their own transactions), so this task repeats the one check that matters: the id must be free.
- The new prospect: `sector_id` is the original prospect's sector unless that sector's `status` is `closed` (then no sector); `builds_on` is the original's own list, followed by the original's id when the block says `Builds on: this`; `split_from` is the original's id. It is in no expedition.
- `frontier.ordered` takes the whole order: the new id first, then the frontier exactly as it stood (`frontierView(g).frontier` ids, in order).
- With `map approve --file` the prospect block is the file's; the map check (mode `split`) already refuses a file without one, with an id that is taken, or with streams other than the kept ones.
- The prospect's own title and purpose (the original's) are not changed by a split.

Vocabulary for anything a person reads: a prospect is **sighted**; the owner **approves** or **splits** a map. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/map-split-approve.test.mjs` | create | every criterion below |
| `src/server/commands/map.ts` | modify | `approveMap` only (and `showMap` to render the prospect block) |
| `src/server/commands/map-state.ts` | modify | status `approved`: `split.prospect` from `map.approved.payload.split` |
| `src/server/commands/frontier-state.ts` | modify | `ownerWaits`: the one wording change below |

### Do NOT touch
- `src/validate/**` — task .01 (landed), security-routed.
- `src/server/commands/frontier.ts`, `src/server/commands/expedition.ts`, `src/server/commands/system.ts` — consumed only.
- `src/db/**` — the reducers for `prospect.sighted` and `frontier.ordered` and the statements below exist. If one you need is missing, STOP and report BLOCKED naming it.
- `tests/fixtures/**`, `tests/helpers.mjs`, every existing test file.
- `src/server/http/**`, `src/cli/**`, `web/**`, `src/server/scheduler/**` — tasks .05, .06, .07.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/validate/map-check.ts
export type MapProspect = { id: string; title: string; purpose: string; buildsOnThis: boolean };
export function renderMap(m: { …; brief?: string; split?: MapSplit | null; prospect?: MapProspect | null }): string;   // writes the prospect block after the streams

// src/server/commands/map-state.ts (after task .03)
export type MapView = { /* … */ brief: string | null; split_choices: SplitChoice[];
  split: { kept: string[]; note: string | null; prospect: MapProspect | null } | null };

// src/server/commands/map.ts (after tasks .02 and .03)
export function approveMap(g: Galaxy, input: { systemId: string; text?: string; via?: Via }): { systemId: string; streams: string[]; assigned: string[]; edited: boolean; finished: boolean };
//   one appendAll writes map.approved { voyage_id, streams, overview, edited, brief? } and clearMapTrouble(…"approved"…); then assignRest().
//   With `text`, the file is parsed and checked in the system's mode (modeOf); in mode "split" parsed.prospect is the file's block.
export function showMap(g: Galaxy, systemId: string): string;

// src/server/commands/frontier-state.ts
export function frontierView(g: Galaxy): { sectors: SectorView[]; frontier: ProspectView[]; elsewhere: ProspectView[] };   // frontier: in order, each with id
function ownerWaits(g: Galaxy, system: SystemRow): string[];   // today: map.status === "ready" → `approve the map of ${title}`

// statements: "prospects.bySystem" { system_id } → the original prospect's row { id, sector_id: string | null, builds_on: string (a JSON list), … }
//             "prospects.byId" { id } → row or undefined        "sectors.byId" { id } → { id, status: "open" | "closed" }
// Events and their reducers (src/db/reducers/frontier.ts):
//   prospect.sighted { id, title, purpose, sector_id?: string | null, builds_on?: string[] }   inserts the prospect at the end of the frontier
//   frontier.ordered { order: string[] }                                                        position = index + 1 for each id
// dist/server/commands/frontier.js: addSector(g, { id, title, goal }), amendProspect(g, { id, sectorId }), closeSector(g, { id }), sightProspect(g, { id, title, purpose })
// tests: the world and helpers of tests/server/map-split.test.mjs (task .03); a failing second assignPlanet as in tests/server/map-recovery.test.mjs.
```

### Produced

```ts
// src/server/commands/map.ts
export function approveMap(g: Galaxy, input: { systemId: string; text?: string; via?: Via }):
  { systemId: string; streams: string[]; assigned: string[]; edited: boolean; finished: boolean; sighted: string | null };
// sighted: the new prospect's id when this call sighted one, else null (also null when finishing a half-assigned approval)

// Event payloads
//   map.approved     { …, split?: { kept: string[], prospect: { id, title, purpose, builds_on: string[], sector_id: string | null } } }
//   prospect.sighted { id, title, purpose, sector_id, builds_on, split_from: <the original prospect's id> }
//   frontier.ordered { order: [<new id>, …the frontier as it stood] }
```

**`approveMap` on a map drawn under a split** (`view.split?.prospect` is set, or the file carries the block). In the existing approval transaction, in this order: `map.approved` (with `brief` and `split`), the decision's resolution (as today), `prospect.sighted`, `frontier.ordered`. Inside that transaction, before anything is returned: when `prospects.byId` finds the new id, throw `Refusal`: `prospect '<id>' already exists — approve with a file that gives the rest another id (nexus map show --out, nexus map approve --file)`. Then the planets are assigned as today. `edited` is also true when the file's prospect block differs from the waiting one (id, title, purpose or `buildsOnThis`).

**The check of an approval without a file.** Since task .03 the approval's map check runs in mode `split` for such a map, and today `approveMap` builds the checked map with `prospect: null`, so approving a waiting split map without a file is refused (`…the prospect block is missing`; seen in task .03's review). Hand the waiting map's prospect (`view.split.prospect`) to that check, so an untouched split map passes it; the map check itself is not changed.

**Finishing a half-assigned approval** (the status `approved` branch) sights nothing and returns `sighted: null`.

**`showMap`** renders the prospect block of a waiting or approved split map (from `view.split.prospect`).

**`mapView`**, status `approved`: `split` is `{ kept, note, prospect }` read from `map.approved.payload.split` (`prospect` as a `MapProspect`: `buildsOnThis` is true when `builds_on` holds the original prospect's id), so the approved map still shows what was split off.

**`ownerWaits`**: when the waiting map's `split_choices` is not empty the entry reads `approve or split the map of <title>`; otherwise `approve the map of <title>` as today.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`.
- `map.ts` must not import `frontier.ts` or `expedition.ts`; it may import `frontierView` from `frontier-state.ts`. `map-state.ts` imports none of `map.ts`, `system.ts`, `dispatch.ts`, `frontier.ts`, `expedition.ts`, `frontier-state.ts`.
- Approving a map that was not drawn under a split writes exactly the events it writes today.
- Tests import from `dist/`, end by checking that `rebuild` leaves `dumpProjections` byte-equal and by `w.cleanup()`. Any config patch keeps every role on the `fake` provider.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/server/map-split-approve.test.mjs" "tests/server/map-split.test.mjs" "tests/server/map-brief.test.mjs" "tests/server/map.test.mjs" "tests/server/map-recovery.test.mjs" "tests/server/expedition.test.mjs" "tests/server/frontier.test.mjs"
```
`tests/server/map-split-approve.test.mjs` is the first Touch entry and is created by this task. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
World: `await sentWorld(["one"])`; `addSector(w.g, { id: "s1", title: "S", goal: "g" })`; `amendProspect(w.g, { id: "one", sectorId: "s1" })`; `sight(w, "two")`; open `one`; the four-stream first map; `splitMap({ keep: ["a","b"] })` with the split reply naming prospect `one-rest` (as in task .03's tests).
1. Nothing is sighted before the approval: with the split map `ready`, `frontierView(w.g).frontier` names no `one-rest` and `prospects.byId` finds none.
2. Approving sights the rest first on the frontier: `approveMap` returns `sighted: "one-rest"`; `frontierView(w.g).frontier.map((p) => p.id)` is `["one-rest", "two"]`; the `one-rest` row has `title: "The rest"`, `purpose: "what is left"`, `sector_id: "s1"`, `builds_on: "[]"`, `expedition_id: null`; the `prospect.sighted` payload has `split_from: "one"`; planets are assigned for `a` and `b` only; `systems.brief` is the split map's brief; the events of the approval appear in the order `map.approved`, `decision.resolved`, `prospect.sighted`, `frontier.ordered`.
3. `Builds on: this` adds the original: with the reply's prospect `buildsOn: "this"`, `builds_on` is `["one"]`. With `one` itself building on a landed prospect `zero` (world `sentWorld(["zero","one"])`, `zero` opened and landed by appended events as `tests/server/prospect-open.test.mjs` does), it is `["zero","one"]`.
4. A closed sector is left out: `closeSector(w.g, { id: "s1" })` before the approval gives `sector_id: null`, and the approval succeeds.
5. An id taken meanwhile refuses the approval: after `sightProspect(w.g, { id: "one-rest", title: "T", purpose: "p" })`, `approveMap` throws a `Refusal` containing `prospect 'one-rest' already exists`; no `map.approved` event exists and the map is still `ready`. Then `approveMap({ systemId, text })` with `showMap`'s text and the id changed to `one-later` succeeds with `edited: true` and `sighted: "one-later"`.
6. A file without the prospect block is refused: the shown text minus its `=== PROSPECT … === END PROSPECT ===` block throws a `Refusal` containing `the prospect block is missing`; nothing is approved.
7. Finishing an approval sights nothing twice: with the second `assignPlanet` made to fail once, the first `approveMap` throws after `map.approved`; approving again returns `finished: true`, `sighted: null`, and the log holds exactly one `prospect.sighted` for `one-rest`.
8. The approved map still shows the split: `mapView(...).status === "approved"` with `split.prospect.id === "one-rest"`; `showMap` contains `=== PROSPECT one-rest ===`.
9. The waiting list says split: with the first four-stream map waiting, `expeditionView(w.g).waiting_on_owner` includes `approve or split the map of Title one`; with the split map waiting it includes `approve the map of Title one`.
10. A map that was never split is approved exactly as before: no `prospect.sighted`, `sighted: null`.
11. After criterion 2's scenario, `rebuild` leaves `dumpProjections` byte-equal.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- HTTP, CLI, the page, the scheduler, documentation (tasks .05–.07).
- Changing the original prospect's title or purpose; putting the new prospect into the expedition.
- `prospect amend` refusing a closed sector (a later piece).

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

### A1 — 2026-12-11 — contract correction (deviation 1 rejected as implemented)
- **Original sha256**: 1e18ac76a831bc5f11cfe59e6e6ab51c844ec139ab625c0d3aeae896a7101b97
- **Verdict ref**: FIX, FRONTIER-FLIGHTS-PIECE-1.04, lanes-reviewer, round 0
- **Deviation**: the spec asked for `sighted: string | null` on every result, which clashes with existing whole-object deep-equals of `approveMap`'s result that this task may not edit (`tests/server/map-recovery.test.mjs`). The implementer hid `sighted: null` as a non-enumerable property. That is rejected: no hidden properties.
- **Reason accepted**: the contract is corrected instead. `approveMap` returns `{ systemId, streams, assigned, edited, finished, sighted?: string }`. `sighted` is an ordinary own enumerable key holding the new prospect's id, present only when this call appended `prospect.sighted`; otherwise the key is absent (not null, not undefined). Finishing a half-assigned approval and approving a map that was not split return no `sighted` key.
- **Affected paths**: `src/server/commands/map.ts`, `tests/server/map-split-approve.test.mjs`
- **Acceptance criteria**: criterion 7 reads "… approving again returns `finished: true` and a result with no `sighted` key …"; criterion 10 reads "… no `prospect.sighted`, and the result has no `sighted` key"; new criterion 12: after a split approval `Object.keys(result)` includes `sighted` and `JSON.parse(JSON.stringify(result)).sighted` is the new id.

### A2 — 2026-12-11 — accepted deviation
- **Original sha256**: 1e18ac76a831bc5f11cfe59e6e6ab51c844ec139ab625c0d3aeae896a7101b97
- **Verdict ref**: FIX, FRONTIER-FLIGHTS-PIECE-1.04, lanes-reviewer, round 0
- **Deviation**: the approval without a file hands the waiting prospect to the map check and, for that one check, answers `prospectTaken` with `false`.
- **Reason accepted**: criterion 5 wants the in-transaction refusal (`prospect '<id>' already exists — approve with a file …`), and the map check's own finding would refuse first with other words. The in-transaction check is the authoritative one and always runs on this path: a split map without a prospect block is refused by the map check before it. The `--file` path keeps the map check's taken-id finding.
- **Affected paths**: `src/server/commands/map.ts`
- **Acceptance criteria**: unchanged

### A3 — 2026-12-11 — accepted deviation
- **Original sha256**: 1e18ac76a831bc5f11cfe59e6e6ab51c844ec139ab625c0d3aeae896a7101b97
- **Verdict ref**: FIX, FRONTIER-FLIGHTS-PIECE-1.04, lanes-reviewer, round 0
- **Deviation**: `map.approved.payload.split` is `{ kept, note, prospect: { id, title, purpose, builds_on, sector_id } }`; the spec's payload had no `note`.
- **Reason accepted**: the approved view's `split` is `{ kept, note, prospect }` and is read from this payload alone, so the note has to be on it.
- **Affected paths**: `src/server/commands/map.ts`, `src/server/commands/map-state.ts`
- **Acceptance criteria**: unchanged

### A4 — 2026-12-11 — contract addition (deviation 4 rejected as implemented)
- **Original sha256**: 1e18ac76a831bc5f11cfe59e6e6ab51c844ec139ab625c0d3aeae896a7101b97
- **Verdict ref**: FIX, FRONTIER-FLIGHTS-PIECE-1.04, lanes-reviewer, round 0
- **Deviation**: when the system's original prospect row is not found (`prospects.bySystem` empty; not reachable through commands, only through a fabricated `prospect.opened`), the implementation approved the map, sighted nothing and still returned `sighted: <id>`.
- **Reason accepted**: the spec was silent. A split map whose rest cannot be sighted is not approved: inside the approval transaction, after the taken-id check, a map that carries a prospect block and has no original prospect row throws a `Refusal` containing `is not on record`, and nothing is written.
- **Affected paths**: `src/server/commands/map.ts`, `tests/server/map-split-approve.test.mjs`
- **Acceptance criteria**: new criterion 13: with the original prospect moved to another system by an appended `prospect.opened`, `approveMap` throws a `Refusal` containing `is not on record`; no `map.approved` and no `prospect.sighted` exist; the map is still `ready`.

### A5 — 2026-12-11 — accepted deviation
- **Original sha256**: 1e18ac76a831bc5f11cfe59e6e6ab51c844ec139ab625c0d3aeae896a7101b97
- **Verdict ref**: FIX, FRONTIER-FLIGHTS-PIECE-1.04, lanes-reviewer, round 0
- **Deviation**: criterion 7's failing assign is made by intercepting `g.db.run("planets.assign")` on its second call, not by appending events as `tests/server/map-recovery.test.mjs` does; the eleven criteria are covered by five tests.
- **Reason accepted**: the interception runs the real approval transaction and the real crash point, which hand-appended events would not. Each criterion is still traceable to assertions.
- **Affected paths**: `tests/server/map-split-approve.test.mjs`
- **Acceptance criteria**: unchanged, except that criterion 8's `status === "approved"` assertion is required by FIX1.
