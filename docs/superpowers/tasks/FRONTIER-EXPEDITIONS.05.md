# TASK: expeditions

## Meta
- **Task ID**: FRONTIER-EXPEDITIONS.05
- **Parent plan**: docs/superpowers/plans/2026-12-10-frontier-expeditions.md
- **Depends on**: FRONTIER-EXPEDITIONS.01 (migration 009, reducers, statements), .02 (the frontier's commands and read model), .03 (`Via`), .04 (the `land` request) — all landed
- **Estimated scope**: M
- **Model hint**: sol

## Objective
The owner sends an **expedition** by naming prospects from the frontier; a prospect can be **put back** with a note; the expedition **returns** by itself once each of its prospects has landed or been put back; and a read model says, in one line, how far the expedition is and what it is waiting for the owner to do.

## Context
Design: `docs/superpowers/specs/2026-12-10-backlog-sprints-design.md` (§2 gives the names; its body uses working words that must never appear in code). A **prospect** is a system that was sighted and not yet opened; the **frontier** is the ordered list of those. An **expedition** is the set of prospects the fleet works on now: it **sets out** and **returns**; one is out at a time. A later task (.06) opens a prospect as a system; this task does not, and its tests simulate an opening by appending events.

Decisions the code cannot tell you:
- The tables, reducers and statements exist. This task adds no statement, no reducer, no event kind.
- **The reducers are lenient; the commands are the guard.** `expedition.set_out` accepts an empty or repeated list and any prospect id; only "a second expedition while one is out" throws there.
- An expedition's id is `E-<n>`, n = `expeditions.count` + 1, computed **inside** the transaction that appends. So the newest expedition is `expeditions.byId` of `E-<count>`.
- A prospect's row keeps `expedition_id` after its expedition has returned with it; `prospect.put_back` clears it. A prospect's state comes from `prospectState` (landed FRONTIER-EXPEDITIONS.02): never re-derive it.
- Every precheck runs inside the transaction that appends (`appendAll(db, build)`), so two processes cannot both pass it.
- An expedition's return is its own event, written by `settleExpedition` (check before act, inside one transaction): a second call writes nothing.
- A refusal is `throw new Refusal(message)` with the id in quotes in the message. A person reads these: no stored identifier with an underscore, no table or column name.
- `landing.ts` records a landing first and moves the owner's branch after. The expedition's return must never undo or hide a landing: a failure of `settleExpedition` there is swallowed (the scheduler and the next call repeat it).

Vocabulary for anything a person reads or a name in code: an expedition **sets out** and **returns**; a prospect is **put back**. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`. `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/expedition.test.mjs` | create | every criterion below |
| `tests/fixtures/frontier.mjs` | modify | add `sentWorld`; keep `sight` as it is |
| `src/server/commands/frontier-state.ts` | modify | add `ExpeditionView`, `expeditionView`, `expeditionDue`; change nothing that exists |
| `src/server/commands/expedition-return.ts` | create | `settleExpedition` |
| `src/server/commands/expedition.ts` | create | `setOutExpedition`, `putBackProspect`, `showExpedition` |
| `src/server/commands/landing.ts` | modify | only the calls to `settleExpedition` described under Produced |

### Do NOT touch
- `src/db/**` — consume the statements and events as they are. If a statement you need is missing, STOP and report BLOCKED naming it.
- `src/server/commands/frontier.ts` — FRONTIER-EXPEDITIONS.02 (landed)
- `src/server/commands/system.ts`, `src/server/commands/shakedown.ts`, `src/server/commands/shakedown-state.ts`, `src/server/commands/map-state.ts`, `src/server/commands/decision.ts`, `src/server/commands/via.ts` — consumed, never modified
- `src/server/http/**`, `src/cli/**`, `src/core/words.ts`, `web/**`, `src/server/scheduler/**` — FRONTIER-EXPEDITIONS.07, .08, .09
- Every existing test, `tests/fixtures/**` other than `tests/fixtures/frontier.mjs`, `tests/helpers.mjs`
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
// src/db/events.ts
export function appendAll(db: NexusDb, build: () => NexusEvent[]): EventRow[];     // build runs inside the transaction; [] appends nothing
// src/server/commands/via.ts
export type Via = "command" | "page" | "conversation";
export const viaOf = (input: { via?: Via }): Via => input.via ?? "command";

// src/server/commands/frontier-state.ts (stays as it is)
export type ProspectState = "sighted" | "in_expedition" | "opened" | "landed" | "dropped";
export function prospectState(g: Galaxy, id: string): ProspectState | null;
export function frontierView(g: Galaxy): { sectors: SectorView[]; frontier: ProspectView[]; elsewhere: ProspectView[] };
// ProspectView has waits_for: string[] — the ids on builds_on whose state is not "landed"

// src/server/commands/map-state.ts
export function mapView(g: Galaxy, systemId: string): MapView;     // .status: "none"|"drawing"|"ready"|"rejected"|"questions"|"failed"|"approved"
// src/server/commands/shakedown-state.ts
export function shakedownView(g: Galaxy, systemId: string): ShakedownView;   // .status: … "passed"|"problems"|"suite_failed" …; .stale: boolean
export function landingView(g: Galaxy, systemId: string): LandingView;       // .status: "none"|"awaiting_merge"|"landed"
export function pendingLand(g: Galaxy, systemId: string): { id: number } | undefined;   // the pending request to land

// src/server/commands/landing.ts
export type LandResult = { outcome: "landed"; … } | { outcome: "awaiting_merge"; … } | { outcome: "closed"; … };
export function checkLanding(g: Galaxy, systemId: string): LandResult | null;
export async function landSystem(g: Galaxy, input: { systemId: string; overrule?: boolean; note?: string; via?: Via }): Promise<LandResult>;

// src/db/statements.ts — read through g.db.get(name, params) / g.db.all(name, params)
//   "expeditions.out"   the expedition that is out, or undefined      "expeditions.byId" { id }      "expeditions.count" → { n }
//   "expeditionProspects.byExpedition" { expedition_id } → rows ORDER BY position
//   "prospects.byId" { id }    "prospects.all"    "systems.byId" { id } → { id, title, status: 'open'|'landed', … }
//   "planets.bySystem" { system_id } → rows with id       "moons.byPlanet" { planet_id } → rows with task_id (null when no task)
//   "decisions.pendingByTarget" { target_id } → rows { id, kind, target_kind, target_id }
//     (a system's decisions have target_id = the system id; a planet's, the planet id; a moon's, the moon's task id)
// Rows: expeditions          { id, status: 'out'|'returned', set_out_ts, returned_ts: string|null, via, last_event_id }
//       expedition_prospects { expedition_id, prospect_id, position, put_back_event_id: number|null, put_back_note: string|null }
//       prospects            { id, title, …, builds_on: string (a JSON list), position, status, system_id: string|null, expedition_id: string|null }

// Events this task appends (no system_id on any of them), and what the reducer does:
//   expedition.set_out   { id: "E-<n>", prospects: string[], via }    inserts the expedition (out), sets each prospect's expedition_id,
//                                                                    one expedition_prospects row per id, position = index + 1
//   prospect.put_back    { id, expedition_id, note }                  marks the expedition_prospects row put back with the note and
//                                                                    clears the prospect's expedition_id (its frontier position is kept)
//   expedition.returned  { id }                                       status 'returned', returned_ts = the event's ts
// Events tests append to simulate what later tasks do:
//   { kind: "prospect.opened", system_id: <an existing system's id>, payload: { id: <prospect id>, expedition_id } }   sets the prospect's system_id
//   { kind: "system.landed", system_id, payload: { via: "merge", branch: "main", hq_sha: "abc", head_before: "abc", head_after: "abc", overruled: [], removed: [] } }
//   (tests/server/frontier.test.mjs shows `system.created` with `prospect_id` when a test needs a system of its own)

// tests/fixtures/waterfall.mjs
export async function worldWithStreams(streams, patchOrOptions);   // worldWithStreams([]) → { g, systemId, cleanup, … }: one system, no planet
// tests/fixtures/map.mjs, tests/fixtures/shakedown.mjs — worlds with a drawn map, a delivered system and a run shakedown,
// for the waiting-list tests (see tests/server/map*.test.mjs, tests/server/land-request.test.mjs for how they are used)
```

### Produced

```ts
// src/server/commands/expedition.ts
export function setOutExpedition(g: Galaxy, input: { prospects: string[]; via?: Via }): { id: string; prospects: string[] };
export function putBackProspect(g: Galaxy, input: { id: string; note: string; via?: Via }): { id: string; expeditionId: string; returned: boolean };
export function showExpedition(g: Galaxy): string;

// src/server/commands/expedition-return.ts
export function settleExpedition(g: Galaxy): { id: string } | null;      // writes expedition.returned when it is due; null otherwise

// src/server/commands/frontier-state.ts (added)
export type ExpeditionView = { id: string; status: "out" | "returned"; set_out_ts: string; returned_ts: string | null;
  prospects: { id: string; title: string; state: ProspectState; system_id: string | null; put_back: string | null; waits_for: string[] }[];
  landed: number; waiting_on_owner: string[]; line: string };
export function expeditionView(g: Galaxy): ExpeditionView | null;        // the one that is out, else the newest returned, else null
export function expeditionDue(g: Galaxy): string | null;                 // the id of an expedition that is out with every prospect landed or put back
```

```js
// tests/fixtures/frontier.mjs (added)
export async function sentWorld(ids = ["p1", "p2"], patch)
// a worldWithStreams([], patch) with those prospects sighted through `sight`, each building on the one before it,
// and setOutExpedition(w.g, { prospects: ids }) called; returns the world with `expedition` = that call's result
```

**`setOutExpedition`**: one transaction appends `expedition.set_out { id, prospects, via: viaOf(input) }`; the order given is the expedition's order; returns `{ id, prospects }`. Refusals, nothing written:
1. an empty list → `an expedition needs at least one prospect`;
2. an id given twice → `prospect '<id>' is named more than once`;
3. an unknown prospect → `unknown prospect '<id>'`;
4. a prospect whose state is not `sighted` → `prospect '<id>' is not on the frontier: it is <words>` (`in_expedition` → `in the expedition`, `opened` → `open`, `landed` → `landed`, `dropped` → `dropped`);
5. an expedition is out → `expedition '<its id>' is out: one expedition at a time`;
6. a prospect that builds on one that is neither `landed` nor in the same list → `prospect '<a>' builds on '<b>', which is not landed and not in this expedition`.

**`putBackProspect`**: the note is trimmed and must not be empty (`a note is needed to put '<id>' back`). Refused: an unknown prospect; no expedition is out (`no expedition is out`); the prospect is not in the expedition that is out, or was already put back from it (`prospect '<id>' is not in expedition '<E>'`); its state is `landed` (`prospect '<id>' has landed`). One transaction appends `prospect.put_back { id, expedition_id, note }`. Before the prospect has a system it is then `sighted` again at its old frontier position; after, its system is left as it stands and the prospect reads `opened`, outside the expedition. Then `settleExpedition(g)` is called (outside that transaction); `returned` says whether it wrote the return. `via` is accepted for symmetry and is not stored (the event has no field for it).

**`expeditionDue`**: the id of the expedition that is out when every one of its `expedition_prospects` rows is either put back (`put_back_event_id` not null) or names a prospect whose state is `landed`; else `null`. An expedition whose prospects were all put back is due.

**`settleExpedition`**: inside one `appendAll`, read `expeditionDue(g)`; when it names an expedition append `expedition.returned { id }` and return `{ id }`; else append nothing and return `null`.

**`landing.ts`**: `landSystem` and `checkLanding` call `settleExpedition(g)` immediately before every `return` of a result whose `outcome` is `"landed"` (the merge path, the finished-move path, and the pull request found merged), inside `try { … } catch { /* the landing is on record; the return is repeated later */ }`. Nothing else in the file changes; no result type changes.

**`expeditionView`**: `null` when no expedition was ever sent. `prospects` = every `expedition_prospects` row in its order, `put_back` = the note for a row that was put back (else `null`), `state` from `prospectState`, `title` and `system_id` from the prospect's row, `waits_for` as in `ProspectView`. `landed` = rows not put back whose state is `landed`.

`waiting_on_owner` is empty for a returned expedition. For one that is out: for each prospect in the expedition's order that is not put back, has a system and is not landed, with `<title>` = the system's title (trimmed; the system id when empty), these entries in this order:
1. `mapView` status `ready` → `approve the map of <title>`; status `questions` or `failed`, or status `rejected` with a pending decision of kind `map_rejected` on the system → `look at the map of <title>`;
2. `pendingLand` → `land <title>`; otherwise `shakedownView` status `problems` or `suite_failed` and not stale → `look at the shakedown of <title>`;
3. `landingView` status `awaiting_merge` → `merge the pull request of <title>`;
4. n = the pending decisions on the system, on each of its planets and on each of its moons' tasks, not counting kinds `approve_map`, `map_rejected`, `map_questions`, `map_failed` and `land`; n > 0 → `answer 1 question in <title>` / `answer <n> questions in <title>`.

`line`:
- out: `expedition <id>: <landed> of <n> landed` where n = the rows not put back; when `waiting_on_owner` is not empty, followed by `; waiting for you: <first entry>` and, with k more entries, ` (and <k> more)`;
- returned: `expedition <id> returned <yyyy-mm-dd of returned_ts>: <landed> landed, <k> put back`.

**`showExpedition`**, plain text, lines joined with `\n`, no trailing newline; `no expedition has set out` when `expeditionView` is null:
```
<line>
  1. <id>  <title>: <state in words>          ← sighted → "on the frontier", in_expedition → "waiting to be opened", opened → "open", landed → "landed", dropped → "dropped"
  2. <id>  <title>: put back — <note>         ← a row that was put back, whatever its state
Waiting for you
  <entry>
```
The `Waiting for you` heading and its entries are printed only when `waiting_on_owner` is not empty.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes, as every file in `src/server/commands/`. No new dependency.
- No SQL outside `src/db/statements.ts` (`tests/db/registry.test.mjs` enforces it).
- Imports: `frontier-state.ts` may import `map-state.ts` and `shakedown-state.ts` and no other command file. `expedition-return.ts` imports `frontier-state.ts` and no other command file (so `landing.ts` can import it without a cycle). `expedition.ts` imports `frontier-state.ts`, `expedition-return.ts`, `via.ts`; it does not import `landing.ts`, `system.ts` or `dispatch.ts`. Do not import `systemActions` or `mapActions`.
- Nothing lives only in memory: every answer comes from the database.
- Second parameters are named `input`, as in `src/server/commands/frontier.ts`.
- Tests import from `dist/` (`npm test` builds first) and end each test by checking `rebuild` leaves `dumpProjections` byte-equal, then `w.cleanup()` (see `finish` in `tests/server/frontier.test.mjs`). Any config patch a test passes must keep every role on the `fake` provider.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/server/expedition.test.mjs" "tests/server/landing*.test.mjs" "tests/server/land-request.test.mjs"
```
`tests/server/expedition.test.mjs` is the first Touch entry and is created by this task. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
1. Setting out appends exactly one `expedition.set_out` with payload `{ id: "E-1", prospects: [...], via: "command" }` (and `via: "page"` when given), and `expeditionView` deep-equals the expected view: both prospects `in_expedition`, `landed: 0`, `waiting_on_owner: []`, line `expedition E-1: 0 of 2 landed`. A second expedition after the first returned is `E-2`.
2. Each of `setOutExpedition`'s refusals 1–6 has a test asserting the exact message and that the event log's length did not change; refusal 6 is not raised when the prospect built on is in the same list, or has landed.
3. Put back before opening: one `prospect.put_back` with the trimmed note; the prospect is `sighted`, back in `frontierView().frontier` at its old place; the view's row carries the note. Each refusal of `putBackProspect` has a test with its exact message.
4. Put back after opening (simulated): the prospect's state is `opened`, it is not in `frontierView().frontier`, its system's row is unchanged, and the expedition no longer counts it (`<landed> of <n>`).
5. Return: with two prospects opened and one `system.landed` appended, `expeditionDue` is `null` and `settleExpedition` returns `null`; after the second lands `expeditionDue` names the expedition, `settleExpedition` returns `{ id }` and appends exactly one `expedition.returned`; a second call returns `null` and appends nothing; the view then reads `returned`, with the returned line.
6. Putting back the last prospect that has not landed returns the expedition in the same call (`returned: true`); an expedition whose prospects were all put back returns with `0 landed`.
7. Two tests. (a) Through the real `landSystem`: a delivered world from `tests/fixtures/shakedown.mjs`, a prospect sighted, sent and linked to that world's system by an appended `prospect.opened`, the shakedown run and passed; landing the system returns the expedition in that same call — exactly one `expedition.returned`, after `system.landed`, and none added by calling `settleExpedition` again. (b) "A landing on record, no return yet", on appended events alone: `system.landed` is appended for the last prospect's system with the expedition still out; `expeditionDue` names it, one `settleExpedition` finishes it, a second returns `null`.
8. The waiting list: one test per entry kind 1–4 above with the exact string, and one with two systems waiting that asserts the order of entries and the line's `; waiting for you: … (and 1 more)`. Build the states with the real commands where a fixture offers them (a drawn map: `tests/fixtures/map.mjs`; a passed shakedown: `tests/fixtures/shakedown.mjs`) and with appended `decision.opened` events otherwise (`{ kind: "decision.opened", system_id, payload: { kind, target_kind, target_id, reasoning: "" } }`).
9. `showExpedition` prints exactly the text above for an expedition with one open prospect, one put back and something waiting; and `no expedition has set out` on an empty galaxy.
10. The existing landing tests and `tests/server/land-request.test.mjs` pass unchanged.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Opening a prospect as a system, `createSystem` changes (FRONTIER-EXPEDITIONS.06).
- The scheduler (FRONTIER-EXPEDITIONS.07); HTTP commands, CLI, snapshot, words (.08); the page (.09).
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
- **Original sha256**: 0b7581daef4025bb6a8dd2454cd1c5a113f7c3d7b96fa10d1c685b16a9a77609
- **Verdict ref**: FIX (round 0), FRONTIER-EXPEDITIONS.05, lanes-reviewer
- **Deviation**: for a landing by merge, `settleExpedition(g)` is called in the helper `move` in `landing.ts`, immediately before its `return { outcome: "landed", … }`, not in the body of `landSystem`. The pull-request path calls it in `checkLanding` as specified.
- **Reason accepted**: `move` holds the only `return` of a merge landing and serves both the merge path and the finished-move path, so one call covers both and sits exactly "immediately before the return"; behaviour is the same as two calls in `landSystem`.
- **Affected paths**: src/server/commands/landing.ts
- **Acceptance criteria**: unchanged

### A2 — 2026-12-10 — accepted deviation
- **Original sha256**: 0b7581daef4025bb6a8dd2454cd1c5a113f7c3d7b96fa10d1c685b16a9a77609
- **Verdict ref**: FIX (round 0), FRONTIER-EXPEDITIONS.05, lanes-reviewer
- **Deviation**: the tests group assertions where the criteria say "a test" or "two tests": the refusals of each command share one test; criterion 7(b)'s sequence is inside the criterion 5 test; four waiting-list entry kinds share one test; criterion 3's "the view's row carries the note" is asserted through `showExpedition`'s exact text, and "its old place" by the prospect's position.
- **Reason accepted**: every assertion those criteria ask for exists and would fail on a regression; the grouping changes no coverage. The assertions that were missing altogether are not accepted here: they are the delta spec FRONTIER-EXPEDITIONS.05-FIX1.
- **Affected paths**: tests/server/expedition.test.mjs
- **Acceptance criteria**: criteria 2, 3, 7 and 8 read "an assertion" where they say "a test"; otherwise unchanged
