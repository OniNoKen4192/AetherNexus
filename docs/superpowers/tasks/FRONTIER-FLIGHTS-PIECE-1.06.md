# TASK: map-split-page

## Meta
- **Task ID**: FRONTIER-FLIGHTS-PIECE-1.06
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-flights-piece-1.md
- **Depends on**: FRONTIER-FLIGHTS-PIECE-1.05 (HTTP `map.split`; the snapshot's `map.brief`, `map.split_choices`, `map.split`, `map_actions` with `split_map`)
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The Bridge's map panel shows a waiting map's brief, offers the split when the server does, and says what a split map would sight.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §6. The page is temporary (a 3D interface replaces it later): build function only, with the panel's existing class names and no new styling. The logic lives in pure helpers in `web/src/map.ts`, which the test compiles by itself (without the component), so every decision the component makes must be a helper's return value.

Decisions the code cannot tell you:
- An older server sends none of the three new fields: `asMap` must read their absence as `brief: null`, `split_choices: []`, `split: null`, never as an unreadable map.
- Every command the page sends carries `via: "page"`; the store's `b.run` adds it already, so helpers return only the command's own body, like `mapCommand` does.
- The split's note is optional; `Split…` therefore opens a small form (checkboxes and a note box), it does not send at once.

Vocabulary on the page: `Split…`, `Keep`, `The rest becomes prospect …`. Never: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-map.test.mjs` | modify | add tests for the new helpers and `asMap`; change no existing test |
| `web/src/types.ts` | modify | `MapView` gains three fields; `MapAction` gains `split_map` |
| `web/src/map.ts` | modify | `asMap`, `mapButtons`, the three new helpers |
| `web/src/components/SystemMap.tsx` | modify | the brief, the split form, the summary line |

### Do NOT touch
- `src/**` — the server is done. If the snapshot lacks something this spec says it carries, STOP and report BLOCKED.
- `web/src/labels.ts`, `web/src/store.ts`, `web/src/App.tsx`, other components, the stylesheet.
- `tests/fixtures/**`, `tests/helpers.mjs`, other test files.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// web/src/types.ts (today)
export type MapView = { status: "none" | "drawing" | "ready" | "rejected" | "questions" | "failed" | "approved";
  voyage_id: string | null; provider: string | null; streams: MapStreamView[]; overview: string | null; findings: string[]; notes: string[];
  note: string | null; edited: boolean; assigned: number; map_from: "orchestrator" | "hand" };
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "discard_map";

// web/src/map.ts (today)
export function asMap(value: unknown): MapView | null;
export function mapActionsOf(system: Record<string, unknown>): MapAction[];          // filters by the module's `actions` list
export function mapButtons(offered: MapAction[], map: MapView): { action: MapAction; label: string; needsNote: boolean }[];
export function mapCommand(action: MapAction, systemId: string, note?: string): { name: string; body: Record<string, unknown> };

// What the server's snapshot carries on each system's `map` (src/server/commands/map-state.ts):
//   brief: string | null
//   split_choices: { keep: string[]; why: "group" | "suggested"; reason: string | null }[]
//   split: { kept: string[]; note: string | null; prospect: { id: string; title: string; purpose: string; buildsOnThis: boolean } | null } | null
// and `map_actions` may hold "split_map". HTTP: map.split { systemId, keep: string[], note? }.

// web/src/components/SystemMap.tsx: `send(name, body)` runs a command and shows a refusal; `act(action)` sends mapCommand(...);
// the redraw note form (`noteOpen`) is the pattern for a small form with Send and Cancel.
// tests/http/page-map.test.mjs compiles web/src/map.ts, planets.ts and types.ts alone and imports the result.
```

### Produced

```ts
// web/src/types.ts
export type SplitChoice = { keep: string[]; why: "group" | "suggested"; reason: string | null };
export type MapProspectView = { id: string; title: string; purpose: string; buildsOnThis: boolean };
export type MapView = { /* …plus: */ brief: string | null; split_choices: SplitChoice[];
  split: { kept: string[]; note: string | null; prospect: MapProspectView | null } | null };
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "split_map" | "discard_map";

// web/src/map.ts
export function splitChoices(map: MapView): { label: string; keep: string[] }[];
//   why "group"     → label `Keep <ids joined by ", "> (a group of its own)`
//   why "suggested" → label `Keep <ids> (suggested: <reason>)`; with a null or empty reason, `Keep <ids> (suggested)`
export function splitCommand(systemId: string, keep: string[], note?: string): { name: "map.split"; body: Record<string, unknown> };
//   body { systemId, keep } and, only when the trimmed note is not empty, note
export function splitSummary(map: MapView): string | null;
//   `Split: keeps <kept ids joined by ", ">. The rest becomes prospect <id> (<title>).` when map.split?.prospect is set; else null
```

**`asMap`** reads the three fields defensively (a malformed choice or prospect is dropped, not thrown on); absent fields give `null`, `[]`, `null`.

**`mapActionsOf`** lets `split_map` through. **`mapButtons`** gives it `{ action: "split_map", label: "Split…", needsNote: false }`; **`mapCommand`** is not used for it (the component calls `splitCommand`), and its behaviour for the four existing actions is unchanged.

**`SystemMap.tsx`**
- In the expanded drawing, above the overview: the brief, when it is not null, as `<pre>` under a `<strong>Brief</strong>`.
- `splitSummary(map)`, when not null, as a line in the expanded drawing.
- The `Split…` button opens a form instead of sending: one checkbox per stream of the map (label: the stream id); each entry of `splitChoices(map)` as a button that checks exactly its `keep`; an optional note textarea (`aria-label="Split note"`); `Send` (disabled while busy or while no stream or every stream is checked) sends `splitCommand(systemId, checked, note)` through `send`; `Cancel` closes the form. On success the form closes and clears.

## Constraints
- TypeScript + Preact as the files are; no new dependency, no new stylesheet rules.
- `web/src/map.ts` imports only from `./types` (the test compiles it alone).
- Existing tests in `tests/http/page-map.test.mjs` are not changed.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/http/page-map.test.mjs"
```
Runnable now and red only after the new tests are added: adding them is this task's first step. The test runs `tsc` from `process.cwd()/node_modules`; the worktree has a link to the main tree's `node_modules` for this. `npm test` also runs the web build (`vite build`), which type-checks the component. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
1. `asMap` of a snapshot map without the three fields returns `brief: null`, `split_choices: []`, `split: null`; with them it returns them unchanged; a choice whose `keep` is not a list of strings is dropped.
2. `splitChoices` gives exactly `Keep a, b (a group of its own)`, `Keep c, d (a group of its own)` for two group choices, `Keep a (suggested: a is useful alone)` for a suggestion with a reason, and `Keep a (suggested)` for one without.
3. `splitCommand("S-1", ["a","b"], "  ship ab first  ")` deep-equals `{ name: "map.split", body: { systemId: "S-1", keep: ["a","b"], note: "ship ab first" } }`; without a note, or with a blank one, the body has no `note` key.
4. `splitSummary` gives `Split: keeps a, b. The rest becomes prospect one-rest (The rest).` for a split map and `null` for a map with no split or a split with no prospect yet.
5. `mapActionsOf({ map_actions: ["approve_map", "split_map", "bogus"] })` is `["approve_map", "split_map"]`; `mapButtons(["split_map"], map)` is `[{ action: "split_map", label: "Split…", needsNote: false }]`.
6. The web build passes (the component type-checks against the new types).

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Layout, styling, or a rendered test of the component.
- Editing the brief or the prospect block on the page (that is `map approve --file`).
- Any server change.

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
