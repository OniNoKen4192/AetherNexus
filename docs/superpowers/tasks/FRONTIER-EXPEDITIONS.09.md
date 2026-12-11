# TASK: frontier-page

## Meta
- **Task ID**: FRONTIER-EXPEDITIONS.09
- **Parent plan**: docs/superpowers/plans/2026-12-10-frontier-expeditions.md
- **Depends on**: FRONTIER-EXPEDITIONS.08 (the snapshot parts and the HTTP commands) — landed
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The Bridge page shows the expedition (its line, what waits for the owner, its prospects) and the frontier (sectors and prospects in order), and lets the owner sight a prospect, add a sector, order the frontier, send an expedition, open a prospect, drop one and put one back, each button shown only when the snapshot offers the action.

## Context
Design: `docs/superpowers/specs/2026-12-10-backlog-sprints-design.md` (§2 gives the names; its body uses working words that must never appear in code). A **sector** is a lasting goal that groups prospects; a **prospect** is a system sighted and not yet opened; the **frontier** is the ordered list of prospects; an **expedition** is the set of prospects the fleet works on now.

Decisions the code cannot tell you:
- **The page is temporary** (a 3D interface replaces it): function only. No layout or styling work beyond reusing the class names other components use; do not edit `web/src/style.css`.
- The page's pattern: pure helpers in `web/src/<area>.ts` (no Preact, no DOM), tested by compiling them alone (`tests/http/page-shakedown.test.mjs` is the model), and a thin component in `web/src/components/` that calls them. Follow `web/src/shakedown.ts` + `components/Shakedown.tsx` and `web/src/map.ts` + `components/SystemMap.tsx`.
- A person never reads a stored identifier: a prospect's state is shown through `prospectStateText` in `web/src/labels.ts`.
- A command is sent with `b.run(name, body)` (see `Shakedown.tsx`); a refusal's message is shown next to the control that caused it. `web/src/api.ts` adds `via: "page"` by itself.
- The server's snapshot may be older than the page for a moment (or come from an older server): every new snapshot part is optional in the types, and the component renders nothing for a part that is absent.
- Every feed event already schedules a snapshot reload if the store does so for all kinds; read `web/src/store.ts` first. Change it only if the new event kinds would otherwise not reload the snapshot. `isFrontierEvent` is produced either way.

Vocabulary for anything a person reads or a name in code: a sector is **added**; a prospect is **sighted**, **dropped**, **opened**, **put back**; the frontier is **ordered**; an expedition **sets out** and **returns**. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`. `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-frontier.test.mjs` | create | the helpers' tests |
| `web/src/frontier.ts` | create | pure helpers |
| `web/src/types.ts` | modify | the new snapshot parts, all optional on `Snapshot` |
| `web/src/components/Frontier.tsx` | create | the component |
| `web/src/App.tsx` | modify | mount `<Frontier b={b} />` once, at the top of the left column |
| `web/src/store.ts` | modify | only if needed (see Context) |

### Do NOT touch
- `web/src/labels.ts`, `web/src/api.ts`, `web/src/style.css`, every other file under `web/src/` — consumed as they are
- `src/**` — the server is done (FRONTIER-EXPEDITIONS.08, landed). If the snapshot lacks something you need, STOP and report BLOCKED naming it.
- Every existing test, `tests/fixtures/**`, `tests/helpers.mjs`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// What the server's snapshot carries (src/server/commands/query.ts) — mirror these in web/src/types.ts:
type ProspectState = "sighted" | "in_expedition" | "opened" | "landed" | "dropped";
type ProspectAction = "open" | "put_back" | "drop";
type SectorView = { id: string; title: string; goal: string; status: "open" | "closed"; prospects: number; landed: number };
type ProspectView = { id: string; title: string; purpose: string; sector_id: string | null; builds_on: string[]; position: number;
  state: ProspectState; system_id: string | null; expedition_id: string | null; waits_for: string[]; actions: ProspectAction[] };
type FrontierSnapshot = { sectors: SectorView[]; frontier: ProspectView[]; elsewhere: ProspectView[] };   // frontier: in order
type ExpeditionSnapshot = { id: string; status: "out" | "returned"; set_out_ts: string; returned_ts: string | null;
  prospects: { id: string; title: string; state: ProspectState; system_id: string | null; put_back: string | null; waits_for: string[]; actions: ProspectAction[] }[];
  landed: number; waiting_on_owner: string[]; line: string };
// snapshot.frontier: FrontierSnapshot; snapshot.expedition: ExpeditionSnapshot | null; snapshot.frontier_actions: ("set_out")[]

// The commands (HTTP names and bodies; a refusal is a 409 with a message):
//   sector.add          { id, title, goal }
//   prospect.sight      { id, title, purpose, sectorId?: string, buildsOn?: string[] }     (omit sectorId when none is chosen; never send null or "")
//   prospect.drop       { id }
//   prospect.open       { id }
//   prospect.put_back   { id, note }                                                       (the note must not be empty)
//   frontier.order      { order: string[] }      the ids given move to the front in that order; send the whole new order
//   expedition.set_out  { prospects: string[] }  in the order they should be worked

// web/src/labels.ts
export function prospectStateText(state: string): string;     // "on the frontier", "in the expedition", "open", "landed", "dropped"
// web/src/store.ts
export type Bridge = { snapshot: Snapshot | null; run(name: string, body: object): Promise<CommandResult>; /* … */ };
// web/src/api.ts
export type CommandResult = { ok: true; … } | { ok: false; message: string; … };
```

### Produced

```ts
// web/src/types.ts — exported types as above (ProspectState, ProspectAction, SectorView, ProspectView, FrontierSnapshot,
// ExpeditionSnapshot), and on Snapshot:  frontier?: FrontierSnapshot; expedition?: ExpeditionSnapshot | null; frontier_actions?: string[];

// web/src/frontier.ts — pure; imports only "./types" and "./labels"
export function frontierRows(f: FrontierSnapshot): { id: string; title: string; sector: string | null; waitsFor: string; actions: string[] }[];
export function expeditionSummary(e: ExpeditionSnapshot | null): { heading: string; waiting: string[]; rows: { id: string; title: string; state: string; system: string | null; actions: string[] }[] } | null;
export function moved(order: string[], id: string, by: -1 | 1): string[];
export function isFrontierEvent(kind: string): boolean;

// web/src/components/Frontier.tsx
export function Frontier({ b }: { b: Bridge }): JSX.Element | null;
```

- **`frontierRows`**: one row per prospect of `f.frontier`, in its order. `sector` = the title of the sector whose id is `sector_id` (the id itself when no such sector is listed; `null` when `sector_id` is null). `waitsFor` = `waits_for` joined with `", "` (`""` when empty). `actions` = the prospect's `actions`.
- **`expeditionSummary`**: `null` for `null`. `heading` = `e.line`; `waiting` = `e.waiting_on_owner`; one row per prospect in order: `state` = `` `put back — ${put_back}` `` when `put_back` is not null, else `prospectStateText(state)`; `system` = `system_id`; `actions` = the prospect's `actions`.
- **`moved`**: a new list with `id` swapped with its neighbour one place earlier (`by: -1`) or later (`by: 1`); at either end, or for an id not in the list, a copy of the list unchanged. Never mutates its argument.
- **`isFrontierEvent`**: true for a kind that starts with `sector.`, `prospect.`, `frontier.` or `expedition.`; false otherwise.

**The component** (renders `null` when `b.snapshot` is null or `snapshot.frontier` is absent):
1. **Expedition** (only when `expeditionSummary` is not null): the heading; under "Waiting for you" each waiting entry; each row as `id`, title, state; for a row whose actions include `open` a button `Open` (`prospect.open`); for one with `put_back` a button `Put back…` that reveals a note box and `Put back` (`prospect.put_back`, disabled while the note is empty).
2. **The frontier**: each sector as `title (<landed> of <prospects> landed)`, a closed one marked `closed`; each row of `frontierRows` with a checkbox, its number, `id`, title, sector, `waits for: …` when not empty, buttons `↑` and `↓` (send `frontier.order` with `moved(...)` of the current order; disabled at the ends), `Open` when offered, `Drop` when offered. When `frontier_actions` includes `set_out`: a button `Send expedition` that sends `expedition.set_out` with the checked ids in the frontier's order, disabled while none is checked.
3. **Sight a prospect**: inputs for id, title, purpose (a textarea), a sector select (`no sector` plus each open sector), and a "builds on" list of checkboxes (every prospect of `frontier` and `elsewhere`); a button `Sight` (`prospect.sight`), disabled while id, title or purpose is empty; the form clears after success.
4. **Add a sector**: inputs for id, title, goal; a button `Add sector` (`sector.add`); clears after success.
One command at a time (buttons disabled while one is being sent); the last refusal's message is shown in the section that sent the command.

## Constraints
- Preact with hooks and TypeScript, as the other components; no new dependency; no change to `web/src/style.css`.
- `web/src/frontier.ts` has no Preact or DOM import, so the test can compile it with `types.ts` and `labels.ts` alone.
- `npm run build:web` must succeed (it runs as part of `npm test`'s build: `tsc -p web/tsconfig.json --noEmit` then vite).
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/http/page-*.test.mjs" "tests/words-parity.test.mjs"
```
`tests/http/page-frontier.test.mjs` is the first Touch entry and is created by this task (the glob then includes it). The worktree has a `node_modules` link to the main tree's, which the page tests need; do not remove it and do not run any install. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
Each has an assertion in `tests/http/page-frontier.test.mjs`, which compiles `web/src/frontier.ts`, `web/src/labels.ts` and `web/src/types.ts` into a temporary folder the way `tests/http/page-shakedown.test.mjs` compiles its files, and imports the result.
1. `frontierRows`: for a frontier of three prospects — one in a listed sector, one with a `sector_id` no listed sector has, one with none and `waits_for: ["a", "b"]` — the rows deep-equal the expected list (order kept; `sector` = the title, the bare id, `null`; `waitsFor` = `""`, `""`, `"a, b"`; `actions` passed through).
2. `expeditionSummary`: `null` for `null`; for an expedition that is out, `heading` is exactly its `line`, `waiting` is its `waiting_on_owner`, and the rows deep-equal the expected list for one prospect `opened` (state `open`, its system id), one `in_expedition` (state `in the expedition`, system `null`) and one put back with the note `later` (state `put back — later`); for a returned one, the heading is its returned line and `waiting` is `[]`.
3. `moved`: moving the first id up and the last id down return lists deep-equal to the original; moving the middle id up and down gives the two expected orders; an unknown id returns an equal list; the argument is not mutated (the original array still deep-equals its starting value, and the result is a different array object).
4. `isFrontierEvent`: true for `sector.added`, `sector.amended`, `sector.closed`, `prospect.sighted`, `prospect.amended`, `prospect.dropped`, `prospect.opened`, `prospect.put_back`, `frontier.ordered`, `expedition.set_out`, `expedition.returned`; false for `system.created` and `voyage.launched`.
5. The build succeeds with the component mounted (the acceptance command's build step), and every existing `tests/http/page-*.test.mjs` and `tests/words-parity.test.mjs` passes unchanged.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- No amend forms (a sector's or a prospect's), no closing of a sector on the page: the CLI has them.
- No layout, styling or cosmetic work.
- No server change, no new snapshot field.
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
