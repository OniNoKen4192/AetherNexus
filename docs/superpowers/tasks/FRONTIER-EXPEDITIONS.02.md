# TASK: frontier-commands

## Meta
- **Task ID**: FRONTIER-EXPEDITIONS.02
- **Parent plan**: docs/superpowers/plans/2026-12-10-frontier-expeditions.md
- **Depends on**: FRONTIER-EXPEDITIONS.01 (landed: migration 009, its reducers and statements)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
The galaxy keeps sectors and an ordered frontier of prospects: the owner can add, amend and close a sector; sight, amend and drop a prospect; order the frontier; and read all of it back, as data (`frontierView`) and as plain text (`showFrontier`).

## Context
Design: `docs/superpowers/specs/2026-12-10-backlog-sprints-design.md` (§2 gives the names; its body uses working words that must never appear in code). A **sector** is a lasting goal that groups prospects. A **prospect** is a system that has been **sighted** and not yet **opened**; the **frontier** is the ordered list of prospects still waiting. A later task sends **expeditions** (a set of prospects worked on together) and opens prospects as systems; this task builds neither, but its read model already answers for their rows.

Decisions the code cannot tell you:
- The tables, the reducers and the statements exist (`src/db/migrations/009.sql`, `src/db/reducers/frontier.ts`, `src/db/statements.ts`). This task writes commands that validate and append events, and a read model. It adds no statement, no reducer, no event kind.
- **The reducers are lenient on purpose; the commands are the guard.** `frontier.ordered` renumbers only the ids it is given and accepts a repeated, dropped or opened id. A dropped prospect keeps its `position`, so positions are not unique; never assume they are. `prospects.all` returns every prospect, dropped ones too, `ORDER BY position, id`.
- A prospect's state is read, not stored. The row stores `status` (`sighted` | `dropped`), `system_id` (set once it was opened as a system) and `expedition_id`.
- Every precheck runs inside the transaction that appends (`append(db, ev, precheck)` or `appendAll(db, build)`), so two processes cannot both pass it.
- A refusal is `throw new Refusal(message)` with the id in the message. A person reads these messages: no stored identifier with an underscore, no table or column name.

Vocabulary for anything a person reads or a name in code: a sector is **added**, **amended**, **closed**; a prospect is **sighted**, **amended**, **dropped**; the frontier is **ordered**. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`. `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/frontier.test.mjs` | create | every criterion below |
| `tests/fixtures/frontier.mjs` | create | `sight` |
| `src/server/commands/frontier-state.ts` | create | the read model |
| `src/server/commands/frontier.ts` | create | the commands, `showFrontier` |

### Do NOT touch
- `src/db/**` — consume the statements and events as they are. If a statement you need is missing, STOP and report BLOCKED naming it.
- `src/server/commands/expedition.ts`, `src/server/commands/expedition-return.ts` — FRONTIER-EXPEDITIONS.05 and .06 (they do not exist yet; do not create them)
- `src/server/commands/system.ts`, `src/server/commands/landing.ts`, `src/server/commands/shakedown*.ts`, `src/server/commands/decision.ts` — other tasks
- `src/server/http/**`, `src/cli/**`, `src/core/words.ts`, `web/**`, `src/server/scheduler/**` — other tasks
- Every existing test, `tests/fixtures/**` other than the new file, `tests/helpers.mjs`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/server/galaxy.ts
export type Galaxy = { repoRoot: string; config: NexusConfig; db: NexusDb; git: Git; now: () => number; /* … */ };

// src/server/errors.ts
export class Refusal extends Error { constructor(message: string, details?: Record<string, unknown>) }

// src/validate/spec.ts  (import only; never modify)
export const SAFE_ID: RegExp;                 // /^[A-Za-z0-9][A-Za-z0-9._-]*$/
export function idError(id: string): string;  // the refusal text for an id that fails SAFE_ID; used as  if (!SAFE_ID.test(id)) throw new Refusal(idError(id));

// src/db/events.ts
export function append(db: NexusDb, ev: NexusEvent, precheck?: () => void): EventRow;     // precheck runs inside the transaction
export function appendAll(db: NexusDb, build: () => NexusEvent[]): EventRow[];            // build runs inside the transaction

// src/db/statements.ts — read through g.db.get(name, params) / g.db.all(name, params)
//   "sectors.all"        every sector, in the order added          "sectors.byId"   { id }
//   "prospects.all"      every prospect, ORDER BY position, id     "prospects.byId" { id }     "prospects.bySystem" { system_id }
//   "systems.byId"       { id } → a row with status 'open' | 'landed'
//   "expeditions.out"    the expedition that is out, or undefined  "expeditions.byId" { id }
// Rows: sectors    { id, title, goal, status: 'open'|'closed', added_ts, last_event_id }
//       prospects  { id, title, purpose, sector_id: string|null, builds_on: string (a JSON list of ids), position: number,
//                    status: 'sighted'|'dropped', system_id: string|null, expedition_id: string|null, sighted_ts, last_event_id }

// Events this task appends (no system_id on any of them), and what the reducer does:
//   sector.added      { id, title, goal }
//   sector.amended    { id, title?, goal? }                         only the keys present are changed
//   sector.closed     { id }
//   prospect.sighted  { id, title, purpose, sector_id?, builds_on: string[] }     position = the highest in use + 1
//   prospect.amended  { id, title?, purpose?, sector_id?, builds_on? }            only the keys present; sector_id: null clears it
//   prospect.dropped  { id }
//   frontier.ordered  { order: string[] }                           position = index + 1 for each id given, nothing else moves

// tests/fixtures/waterfall.mjs
export async function worldWithStreams(streams, patchOrOptions);    // worldWithStreams([]) → { g, systemId, cleanup, … }: a galaxy with one system and no planet
// dist/db/rebuild.js
export function rebuild(db): { events: number };  export function dumpProjections(db): string;
```

### Produced

```ts
// src/server/commands/frontier-state.ts
export type ProspectState = "sighted" | "in_expedition" | "opened" | "landed" | "dropped";
export type ProspectView = { id: string; title: string; purpose: string; sector_id: string | null; builds_on: string[];
  position: number; state: ProspectState; system_id: string | null; expedition_id: string | null;
  waits_for: string[] };          // the ids on builds_on whose state is not "landed", in builds_on's order
export type SectorView = { id: string; title: string; goal: string; status: "open" | "closed"; prospects: number; landed: number };
export function prospectState(g: Galaxy, id: string): ProspectState | null;     // null for an unknown id
export function frontierView(g: Galaxy): { sectors: SectorView[]; frontier: ProspectView[]; elsewhere: ProspectView[] };

// src/server/commands/frontier.ts
export function addSector(g: Galaxy, i: { id: string; title: string; goal: string }): { id: string };
export function amendSector(g: Galaxy, i: { id: string; title?: string; goal?: string }): { id: string };
export function closeSector(g: Galaxy, i: { id: string }): { id: string };
export function sightProspect(g: Galaxy, i: { id: string; title: string; purpose: string; sectorId?: string; buildsOn?: string[] }): { id: string; position: number };
export function amendProspect(g: Galaxy, i: { id: string; title?: string; purpose?: string; sectorId?: string | null; buildsOn?: string[] }): { id: string };
export function dropProspect(g: Galaxy, i: { id: string }): { id: string };
export function orderFrontier(g: Galaxy, i: { order: string[] }): { order: string[] };   // the full frontier order after the move
export function showFrontier(g: Galaxy): string;
```

```js
// tests/fixtures/frontier.mjs
export function sight(w, id, extra = {})   // sightProspect(w.g, { id, title: `Title ${id}`, purpose: `Purpose of ${id}.`, ...extra })
```

**`prospectState`**, first match: row `status` is `dropped` → `dropped`; `system_id` is set → `landed` when that system's `status` is `landed`, else `opened`; `expedition_id` is set → `in_expedition`; else `sighted`.

**`frontierView`**: `sectors` in the order added, each with `prospects` = its prospects that are not dropped and `landed` = those whose state is `landed`. `frontier` = prospects whose state is `sighted`, in `prospects.all`'s order. `elsewhere` = `in_expedition`, `opened` and `landed` ones, same order. Dropped prospects are in neither list. `builds_on` is the parsed list.

**Text and trimming.** `title`, `goal` and `purpose` are stored trimmed. `sectorId: null` on amend clears the sector (event payload `sector_id: null`); `sectorId` absent leaves it. The event carries only what the caller gave (`sector_id` only when given, `builds_on` always on `prospect.sighted`, `[]` when not given).

**Refusals** (each a `Refusal`; nothing is written; the message carries the id in quotes, e.g. `prospect 'ledger' …`):
1. An id that fails `SAFE_ID` → `idError(id)`.
2. `addSector`: a sector with that id exists. `sightProspect`: a prospect with that id exists, dropped ones included.
3. A `title`, `goal` or `purpose` that is empty after trim (on add and sight: required; on amend: when the key is given).
4. `amendSector`, `closeSector`: unknown sector. `closeSector`: the sector is already closed.
5. `sightProspect`: `sectorId` names an unknown sector, or a closed one. `amendProspect`: `sectorId` names an unknown sector (a closed one is accepted).
6. `buildsOn` (sight and amend) names: an unknown prospect; a dropped one; the prospect itself; the same id twice; or, on amend, a prospect that already builds on this one directly or through others (a cycle). The message names the offending id. Cycle check: depth-first over `builds_on` with the amended list substituted for this prospect's.
7. `amendProspect`, `dropProspect`: unknown prospect; a dropped prospect.
8. `amendSector`, `amendProspect`: nothing to change (no key given besides `id`).
9. `amendProspect` with `purpose` or `buildsOn` when the prospect's state is `opened` or `landed`: the message ends `it is a system now: amend the system's planets instead`. `title` and `sectorId` may still be amended then.
10. `dropProspect` when the state is not `sighted` (says what it is, in words: "in an expedition", "open", "landed"); or when a prospect that is not dropped builds on it (the message names every such prospect).
11. `orderFrontier`: an empty list; an id given twice; an unknown id; an id whose state is not `sighted` (`prospect '<id>' is no longer on the frontier`).

**`orderFrontier`**: the ids given move to the front in the order given; every other prospect on the frontier follows, keeping its relative order. The event's `order` is that full list (every prospect whose state is `sighted`), and so is the return value. Prospects elsewhere and dropped ones are not in it.

**`showFrontier`**, plain text, lines joined with `\n`, no trailing newline:
```
Sectors
  <id>  <title> (<n> prospects, <k> landed)            ← "1 prospect"; a closed sector ends " — closed"
The frontier
  1. <id>  <title> [<sector id>]  waits for: <id>, <id>     ← the bracket only with a sector; "waits for" only when waits_for is not empty
  2. …
Elsewhere
  <id>  <title>: <state in words>                      ← in_expedition → "in the expedition", opened → "open", landed → "landed"
```
A section with nothing in it prints its heading and `  (none)`.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes, as every file in `src/server/commands/`. No new dependency.
- No SQL outside `src/db/statements.ts` (`tests/db/registry.test.mjs` enforces it).
- `frontier-state.ts` imports no command file other than `shakedown-state.ts` and `map-state.ts` (it needs neither in this task), and never `frontier.ts`. `frontier.ts` imports `frontier-state.ts`.
- Nothing lives only in memory: every answer comes from the database.
- Follow `src/server/commands/traffic.ts` for the shape of a small command file (prechecks inside the append, `Refusal`s).
- Tests import from `dist/` (`npm test` builds first), run on `worldWithStreams([])`, and end each test by checking `rebuild` leaves `dumpProjections` byte-equal, then `w.cleanup()`.

## Acceptance

### Test command
```
npm test -- "tests/server/frontier.test.mjs"
```
`tests/server/frontier.test.mjs` is the first Touch entry and is created by this task.

### Behavioral criteria
1. Each command's happy path appends exactly one event with exactly the payload given under Interfaces, and `frontierView` afterwards deep-equals the expected view (two sectors, three prospects, one building on another: `waits_for` names it; sector counts are right).
2. Each of the refusals 1–11 has a test asserting the message (the id is in it) and that the event log's length did not change.
3. "A prospect that builds on one that was dropped, or on itself through a chain": sighting and amending refuse an unknown id, a dropped id, a self-reference and a cycle of length two and of length three; dropping a prospect that others build on is refused and names them; after those others are dropped too, it can be dropped.
4. "Ordering the frontier with a partial, repeated or stale list": a partial list moves the named prospects to the front in the order given and keeps the rest in their relative order; a repeated id and an unknown id are refused; an id that was dropped since, and one whose row has a `system_id` (simulate by appending `system.created` then `prospect.opened` with `appendAll`), are refused by name; the frontier's order after a drop and a re-order has no gap that changes the reading (`frontierView().frontier` ids in the expected order).
5. `prospectState` returns each of the five states for a row built to be in it (use appended events: `expedition.set_out { id: "E-1", prospects: [...], via: "command" }`, `system.created` with `prospect_id`, `prospect.opened { id, expedition_id }` with the event's `system_id`, `system.landed`), and `null` for an unknown id.
6. `amendProspect` on an opened prospect refuses `purpose` and `buildsOn` with the "it is a system now" sentence and accepts `title`.
7. `showFrontier` prints exactly the text above for two sectors (one closed) and three prospects, one building on another and one in a sector; and `(none)` under each heading for an empty galaxy.
8. Text is stored trimmed; an amend that gives `sectorId: null` clears the sector and one that omits it leaves it.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- No HTTP command, CLI command, snapshot field or page change (FRONTIER-EXPEDITIONS.08, .09).
- No expedition command and no opening of a prospect (FRONTIER-EXPEDITIONS.05, .06).
- Do not add statements, reducers or columns; do not "fix" the reducers' leniency.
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

## Amendments

### A1 — 2026-12-10 — accepted deviation
- **Original sha256**: d79b949f11fc162612d5fed3e2e0ad28f0665310736a64c425e241dc5e588af7
- **Verdict ref**: FIX verdict, round 0, FRONTIER-EXPEDITIONS.02, lanes-reviewer
- **Deviation**: every produced function in frontier.ts names its second parameter `input` where the Interfaces section writes `i`.
- **Reason accepted**: a parameter name is not part of the call contract; exported names, parameter order, types and return types match; `input` is the convention of src/server/commands/.
- **Affected paths**: src/server/commands/frontier.ts
- **Acceptance criteria**: unchanged

### A2 — 2026-12-10 — accepted deviation
- **Original sha256**: d79b949f11fc162612d5fed3e2e0ad28f0665310736a64c425e241dc5e588af7
- **Verdict ref**: FIX verdict, round 0, FRONTIER-EXPEDITIONS.02, lanes-reviewer
- **Deviation**: the delegate could not run the acceptance command inside its sandbox (the build's vite step writes into the main tree's node_modules: EPERM); the implementer agent and the reviewer ran it outside the sandbox.
- **Reason accepted**: process only; no contract or code difference. The reviewer's own rerun is the evidence.
- **Affected paths**: none
- **Acceptance criteria**: unchanged
