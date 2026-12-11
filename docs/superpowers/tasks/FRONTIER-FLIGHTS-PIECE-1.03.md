# TASK: map-split

## Meta
- **Task ID**: FRONTIER-FLIGHTS-PIECE-1.03
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-flights-piece-1.md
- **Depends on**: FRONTIER-FLIGHTS-PIECE-1.01 (the map's text), .02 (the brief; `modeOf`, `MapView.brief`)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
While a prospect's map waits for approval, the owner can split it by naming the streams that stay: the map is drawn again for those streams only, with a prospect block for the rest, and every drawing of that map from then on is a split drawing until the map is discarded. The waiting map says when a split is on offer.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §6.2. A prospect's map may turn out to be two pieces of work. The owner answers `split` with the streams to keep; the orchestrator then draws the kept streams again with a narrowed brief and names one new prospect for everything else. **Nothing is sighted here**: the new prospect only exists as a block on the waiting map; a later task (.04) sights it when the owner approves.

Decisions the code cannot tell you:
- A split is a redraw. It is recorded as `map.set_aside` with `outcome: "split"` (the stored key is `outcome`, as for `redrawn` and `discarded`), written in the launch transaction like a redraw's note, so it outlives a drawing that never comes back.
- **Where the split stands is read from the log**: the newest `map.set_aside` with outcome `split` after the newest one with outcome `discarded`. While it stands, `modeOf` returns `split`, whoever sends the drawing and by which command (`drawMap`, `redrawMap`, the scheduler). A discard ends it.
- The set-aside event stores `kept` and `patterns` (every territory pattern of the kept streams in the map that was split), so the check needs no older event.
- Only a system opened from a prospect (`systems.prospect_id` not null) can be split, and only once: a map drawn under a split offers no further split.
- The map check already knows the rules of a split map (task .01, mode `split`): only kept streams, only patterns they had, a prospect block, no second suggestion. You pass it `splitFrom` and `prospectTaken`; you do not re-implement the rules.
- The `approve_map` decision is resolved `redrawn` by a split, as a redraw resolves it.
- No rung of the scheduler splits; this task does not touch the scheduler.

Vocabulary for anything a person reads: the owner **splits** a map; streams are **kept**; the rest becomes a **prospect**. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/map-split.test.mjs` | create | every criterion below |
| `src/server/commands/map-state.ts` | modify | `split_choices`, `split`, `mapHistory().split`, `setMapAside`, `mapLine` |
| `src/server/commands/map.ts` | modify | `splitMap`, `modeOf`, `checkInput`, `recordMap`, the prompt's split parts |
| `src/server/commands/system.ts` | modify | `MapAction` gains `split_map`; `mapActions` offers it |
| `prompts/map.md` | modify | two new placeholders, empty in mode `plain` |

### Do NOT touch
- `src/validate/**` — task .01 (landed), security-routed.
- `src/server/commands/frontier-state.ts`, `src/server/commands/frontier.ts`, `src/server/commands/expedition.ts` — task .04 or consumed only. `approveMap` is task .04's: do not change what an approval writes.
- `src/db/**` — no new statement, reducer or event kind is needed (`map.set_aside` has a no-op reducer; `prospects.byId` exists). If a statement you need is missing, STOP and report BLOCKED naming it.
- `tests/fixtures/**`, `tests/helpers.mjs`. An existing test may be edited **only** (a) to add `"split_map"` to an expected `mapActions` list for a prospect's map of two or more streams, or (b) to add `split: null` to a deep-equal of `mapHistory`'s whole result, or `split_choices: []` / `split: null` to a deep-equal of a whole `MapView`; list each such edit under DEVIATIONS. Never hide a field (no non-enumerable properties) to keep an old expectation.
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
export type MapSplit = { keep: string[]; reason: string };
export type MapProspect = { id: string; title: string; purpose: string; buildsOnThis: boolean };
export type ParsedMap = { /* … */ brief: string; split: MapSplit | null; prospect: MapProspect | null; /* … */ };
export type MapCheckInput = { /* … */ mode: "plain" | "prospect" | "split";
  splitFrom?: { kept: string[]; patterns: string[] }; prospectTaken?: (id: string) => boolean };
// mode "split" without both splitFrom and prospectTaken throws. A split map must draw every kept stream:
// a missing one is the finding "'<id>': a kept stream is missing from the split map".
export function streamGroups(streams: MapStream[]): string[][];            // connected groups by Depends on, in map order
export function keepRefusal(streams: MapStream[], keep: string[]): string | null;
//   "a split keeps at least one stream" | "stream '<id>' is named more than once" | "'<id>' is not a stream of this map"
//   | "a split that keeps every stream is no split" | "<a> depends on <b>, which is not kept" | null
// In mode "prospect" a valid `=== SPLIT ===` block passes the check and is in parsed.split; an invalid one is a finding.

// src/server/commands/map-state.ts (after task .02)
export type MapView = { status: MapStatus; voyage_id: string | null; provider: string | null; streams: (MapStream & { stage: number })[];
  overview: string | null; brief: string | null; findings: string[]; notes: string[]; note: string | null; edited: boolean; assigned: number;
  map_from: "orchestrator" | "hand"; discarded: boolean; ended: "out_of_fuel" | "recalled" | null; stale: boolean; unrecorded: boolean; rejectionsInARow: number };
export function mapHistory(g, systemId): { lastMap: { overview: string; streams: MapStream[]; brief?: string } | null; note: string | null; findings: string[]; questions: string[] };
//   lastMap.brief is a plain key, present only when the map was drawn with a brief. tests/server/map-state.test.mjs deep-equals mapHistory's whole
//   result: the new `split` key you add would break it, so that ONE expectation may gain `split: null` (say so under DEVIATIONS).
export function setMapAside(g: Galaxy, systemId: string, outcome: "redrawn" | "discarded" | "by_hand", via: Via, note?: string): NexusEvent[];
export function mapLine(view: MapView): string;                           // "map ready for approval" for status ready
export function pendingSystemTree(g: Galaxy, systemId: string): { id: number; reasoning: string } | undefined;

// src/server/commands/map.ts (after task .02)
type DrawInput = { via?: Via; systemId: string; provider?: string; override?: boolean; note?: string; mapScript?: string; onEvent?; signal?; onLaunched?; timeoutMs?; recallPollMs? };
async function draw(g: Galaxy, input: DrawInput, redraw: boolean): Promise<MapResult>;   // beforeLaunch writes setMapAside(…"redrawn"…) or clearMapTrouble
export async function redrawMap(g: Galaxy, input: DrawInput & { note: string }): Promise<MapResult>;   // records an unrecorded reply first
function modeOf(g: Galaxy, systemId: string): "plain" | "prospect" | "split";            // returns plain | prospect today
function historyText(g: Galaxy, systemId: string, note: string | undefined): string;

// src/server/commands/system.ts
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "discard_map";
export function mapActions(g: Galaxy, systemId: string): MapAction[];

// statements: "systems.byId" { id } → row with prospect_id;  "prospects.byId" { id } → row or undefined
// tests: as in tests/server/map-brief.test.mjs (task .02) — sentWorld(["one"]), openProspect, systemIdFor("one"), scriptMap, mapReply({ brief, split, prospect }), mapStream.
//   A wall hit for a fake script: see tests/server/limiter-map.test.mjs and tests/server/map.test.mjs for a drawing that ends out_of_fuel.
```

### Produced

```ts
// src/server/commands/map-state.ts
export type SplitChoice = { keep: string[]; why: "group" | "suggested"; reason: string | null };
export type MapView = { /* …plus: */
  split_choices: SplitChoice[];
  /** the split that stands since the last discard; `prospect` once a map drawn under it waits or is approved, else null */
  split: { kept: string[]; note: string | null; prospect: MapProspect | null } | null;
};
export function mapHistory(g, systemId): { /* …plus: */ split: { kept: string[]; patterns: string[]; note: string | null } | null };
export function setMapAside(g: Galaxy, systemId: string, outcome: "redrawn" | "discarded" | "by_hand" | "split", via: Via, note?: string,
  split?: { kept: string[]; patterns: string[] }): NexusEvent[];
// outcome "split" always writes the event (like "redrawn") with payload { outcome: "split", kept, patterns, note? }

// src/server/commands/system.ts
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "split_map" | "discard_map";   // offered in this order

// src/server/commands/map.ts
export async function splitMap(g: Galaxy, input: DrawInput & { keep: string[] }): Promise<MapResult>;

// Event payloads
//   map.set_aside { outcome: "split", kept: string[], patterns: string[], note?: string }
//   map.drawn     { …, suggested?: MapSplit }    mode "prospect", when the reply carried a split block
//   map.drawn     { …, prospect?: MapProspect }  mode "split"
```

**`MapView.split_choices`** is filled only when the status is `ready`, the system has a `prospect_id`, no split stands and the map has two or more streams: one `{ keep, why: "group", reason: null }` per group when `streamGroups(view.streams)` gives more than one, in that order; then `{ keep, why: "suggested", reason }` from `map.drawn.payload.suggested` when there is one. In every other case it is `[]`.

**`MapView.split`** is `mapHistory(...).split` without `patterns`, plus `prospect`: the `prospect` of the `map.drawn` event (status `ready`) or `null`. (Status `approved` is task .04's.) Null when no split stands.

**`mapLine`** for status `ready`: `map ready for approval (could be split)` when `split_choices` is not empty; `map ready for approval (split: <prospect id> goes to the frontier)` when `split?.prospect` is set; otherwise as today.

**`mapActions`** offers `split_map` (between `approve_map` and `discard_map`) when the status is `ready`, the system has a `prospect_id`, no split stands, the map has two or more streams, no stop covers the system and no main-tree question is pending.

**`modeOf`** returns `split` when `mapHistory(g, systemId).split` is not null (checked before `prospect`).

**`checkInput`** in mode `split` adds `splitFrom: { kept, patterns }` from the history and `prospectTaken: (id) => g.db.get("prospects.byId", { id }) !== undefined`.

**`recordMap`**: mode `prospect` stores `suggested: parsed.split` on `map.drawn` when the reply had a split block (the check already made sure it is valid); mode `split` stores `prospect: parsed.prospect`. The decision's reasoning for a split map adds `; the rest would become prospect <id>`.

**`splitMap`** — refusals in this order, before any provider is chosen, each a `Refusal` with exactly these words (`<name>` = the system's title, or its id when it has none):
1. `system <name> was not opened from a prospect — only a prospect's map can be split`
2. `the map of <name> is already split — discard it to start again from the whole prospect`
3. `no map of <name> is waiting — a split is the answer to a waiting map` (status is not `ready`; a reply that came back and was never recorded is recorded first, as `redrawMap` does, and may make it `ready`)
4. `keepRefusal(view.streams, input.keep)` when it is not null

Then it draws as a redraw: the same path as `redrawMap` (limiter, flight slot, stop, tree question — all refusals of `mapRefusal` with `redraw: true` still apply), and its `beforeLaunch` returns `setMapAside(g, systemId, "split", viaOf(input), note, { kept: input.keep, patterns })`, where `patterns` is every territory pattern of the kept streams in the waiting map, in map order, without duplicates. `note` is optional for a split.

**The prompt.** `prompts/map.md` gains `{{split_rules}}` and `{{split_shape}}`, both empty in mode `plain` (the plain prompt stays byte-for-byte as it is).
- Mode `prospect`: `split_rules` describes the optional suggestion: add a `=== SPLIT ===` block after the streams, with `Keep: <stream ids>` and `Reason:`, only when the kept streams are worth landing by themselves; every stream a kept stream depends on must be kept too; it is a suggestion the owner may take or leave. `split_shape` shows the block as optional in "Your reply".
- Mode `split`: `split_rules` says: the owner split this map; draw only the kept streams (named), under their own ids; a territory may only use patterns those streams already had; the brief covers only what stays; add exactly one `=== PROSPECT <new id> ===` block (`Title:`, `Purpose:` written for someone who has not seen this map, `Builds on: this` when the rest needs this work landed first, else `none`) for everything left out; do not suggest another split. `split_shape` shows the prospect block as required.
- `historyText` gains, whenever a split stands, a part headed `### The owner split this map` naming the kept stream ids and the split's note; a later redraw's own note is still shown under `### The owner's note`.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`.
- `map-state.ts` imports none of `map.ts`, `system.ts`, `dispatch.ts`, `frontier.ts`, `expedition.ts` (it may import types and the pure functions of `../../validate/map-check.js`).
- Every check that decides whether to write runs again inside the launch transaction (`beforeLaunch`), as `draw` already does with `mapRefusal`: two answers at once must not both win.
- A hand-made system's map behaves exactly as today: `split_choices` `[]`, `split` null, no `split_map`, the same line.
- Tests import from `dist/`, end by checking that `rebuild` leaves `dumpProjections` byte-equal and by `w.cleanup()`. Any config patch keeps every role on the `fake` provider.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/server/map-split.test.mjs" "tests/server/map.test.mjs" "tests/server/map-state.test.mjs" "tests/server/map-brief.test.mjs" "tests/server/map-recovery.test.mjs" "tests/http/map-commands.test.mjs"
```
`tests/server/map-split.test.mjs` is the first Touch entry and is created by this task. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
World: a prospect `one` opened as in task .02's tests; the first map has a brief and four streams `a`, `b` (depends on `a`), `c`, `d` (depends on `c`), each with territory `src/<id>/**`. A helper builds the split reply: `mapReply({ brief: "Build a and b.", streams: [mapStream("a"), mapStream("b", { deps: ["a"] })], prospect: { id: "one-rest" } })`.
1. A waiting map of two groups offers the split: `mapView(...).split_choices` deep-equals `[{ keep: ["a","b"], why: "group", reason: null }, { keep: ["c","d"], why: "group", reason: null }]`; `mapActions` is `["redraw_map", "approve_map", "split_map", "discard_map"]`; `mapLine` is `map ready for approval (could be split)`.
2. The orchestrator's suggestion is a choice: a one-group map (`a`, `b` depends on `a`) whose reply has `split: { keep: ["a"], reason: "a is useful alone" }` gives exactly `[{ keep: ["a"], why: "suggested", reason: "a is useful alone" }]`.
3. No split is offered for: a one-stream map of a prospect; a hand-made system's four-stream map (`worldWithStreams([], { map: true })`); an approved map. Each: `split_choices` is `[]` and `mapActions` has no `split_map`.
4. Splitting redraws with the kept streams: `splitMap({ systemId, keep: ["a","b"], note: "ship ab first" })` gives `outcome: "drawn"`; the log holds one `map.set_aside` with payload `{ outcome: "split", kept: ["a","b"], patterns: ["src/a/**","src/b/**"], note: "ship ab first" }`; the first `approve_map` decision is resolved with outcome `redrawn`; the second drawing's prompt contains `The owner split this map`, `a, b`, `ship ab first` and `=== PROSPECT`; `mapView(...).split` deep-equals `{ kept: ["a","b"], note: "ship ab first", prospect: { id: "one-rest", title: "The rest", purpose: "what is left", buildsOnThis: false } }`; `split_choices` is `[]`; `mapActions` has no `split_map`; `mapLine` is `map ready for approval (split: one-rest goes to the frontier)`; no `prospects.byId` row `one-rest` exists.
5. Each refusal of `splitMap` 1–3 has an assertion on its exact message. For refusal 4, four cases with exact messages: `keep: ["a","zz"]`, `keep: ["a","a"]`, `keep: ["a","b","c","d"]`, `keep: ["b"]`. After every refusal the log holds no `map.set_aside` and the map is still `ready`.
6. A split drawing that draws a stream outside the kept ones is turned away: a reply with `a`, `b`, `c` gives `outcome: "rejected"` with a finding `'c': not one of the kept streams (a, b)`; a reply without the prospect block gives a finding `a split map names the prospect for the rest: the prospect block is missing`.
7. A split drawing that never comes back keeps the split: (a) the split drawing ends `out_of_fuel`, then a plain `drawMap` with the passing split reply gives `drawn` and `mapView(...).split.kept` is `["a","b"]`; (b) the same after a first check rejection followed by `drawMap`; (c) after `redrawMap({ note: "smaller brief" })` on the waiting split map the prompt contains both `ship ab first` and `smaller brief`, and the new map is checked as a split map.
8. A split map cannot be split again: `splitMap` on the waiting split map throws refusal 2.
9. Discarding ends the split: after `discardMap`, a `drawMap` with a four-stream reply (with a brief, no prospect block) gives `drawn`, `mapView(...).split` is null and the two group choices are offered again.
10. After the scenario of criterion 4, `rebuild` leaves `dumpProjections` byte-equal.
11. The existing map tests pass; the plain prompt test in `tests/server/map.test.mjs` passes unchanged.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Approving a split map: sighting the prospect, `map.approved.split`, the frontier's order, the expedition's waiting list (task .04). `approveMap` is not changed here; approving a split map in this task's state would assign the kept streams and sight nothing, and no test here approves one.
- HTTP, CLI, the page, the scheduler, documentation.
- Do not re-implement the map check's split rules outside `src/validate/map-check.ts`.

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

### A1 — 2026-12-11 — accepted deviation
- **Original sha256**: 29c2bc912198488f1048aa8dec9b5d767181222cd9b85465d8a949dc7b776f74
- **Verdict ref**: FIX (round 0 review), FRONTIER-FLIGHTS-PIECE-1.03, lanes-reviewer
- **Deviation**: `tests/server/map-state.test.mjs` (not in Touch) gained `split: null` in two deep-equals of `mapHistory`'s whole result, both in test "10. drawing history keeps only unanswered facts since discard" (lines 160 and 163). The Interfaces note said "that ONE expectation".
- **Reason accepted**: Do-NOT-touch exception (b) allows the edit without a count; "ONE" was the spec author's imprecision (controller's ruling). The file's diff is nothing but those two additions.
- **Affected paths**: tests/server/map-state.test.mjs
- **Acceptance criteria**: unchanged

### A2 — 2026-12-11 — accepted deviation
- **Original sha256**: 29c2bc912198488f1048aa8dec9b5d767181222cd9b85465d8a949dc7b776f74
- **Verdict ref**: FIX (round 0 review), FRONTIER-FLIGHTS-PIECE-1.03, lanes-reviewer
- **Deviation**: three criteria are asserted more loosely than worded. Criterion 4: the resolved decision is found by its outcome `redrawn`, not by kind `approve_map`. Criterion 9: the two group choices after a discard are compared by `keep` only. Criterion 10: the rebuild check runs at the end of every world, after one further refused `splitMap` in criterion 4's world.
- **Reason accepted**: in each case a regression in the behaviour still fails the test as written; the refused call writes nothing.
- **Affected paths**: tests/server/map-split.test.mjs
- **Acceptance criteria**: unchanged for 4, 9 and 10. The gaps at 7(b) and 7(c) are not accepted; see FRONTIER-FLIGHTS-PIECE-1.03-FIX1.

### A3 — 2026-12-11 — accepted deviation
- **Original sha256**: 29c2bc912198488f1048aa8dec9b5d767181222cd9b85465d8a949dc7b776f74
- **Verdict ref**: FIX (round 0 review), FRONTIER-FLIGHTS-PIECE-1.03, lanes-reviewer
- **Deviation**: in `src/server/commands/map.ts`, `brief_shape` in mode split reads "The brief for the kept streams."; the module-private `historyText`, `mapPrompt` and `draw` each take one optional extra parameter (`plannedSplit` / `splitKeep`), so the split drawing's own prompt names the kept streams before `map.set_aside` exists.
- **Reason accepted**: the prompt is built before the launch transaction that writes the set-aside, so the planned split must be handed in. Exported signatures match the spec. The wording follows "the brief covers only what stays".
- **Affected paths**: src/server/commands/map.ts
- **Acceptance criteria**: unchanged
