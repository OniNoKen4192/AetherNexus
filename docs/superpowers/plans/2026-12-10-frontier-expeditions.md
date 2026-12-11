# The frontier and expeditions — Implementation Plan (part 1 of 2)

> **For agentic workers:** this plan is lane-tagged for Lanes (`.lanes/config.json`). Run it with `/lanes-run`: DELEGATE tasks are emitted as specs and dispatched; KEEP tasks use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the galaxy keeps an ordered frontier of prospects (systems sighted and not yet opened), grouped by sector; the owner sends an expedition by naming prospects; each prospect is opened as a system when everything it builds on has landed; the expedition returns when every prospect has landed or been put back.

**Architecture:** Sectors, prospects, the frontier's order and expeditions are events with projections (migration 009), written by plain synchronous commands. Opening a prospect is `createSystem` with the prospect's id on `system.created`, in one transaction with `prospect.opened`; from there the system runs exactly as today (map, surveys, deliveries, shakedown, landing). The scheduler opens prospects at `highways` and records an expedition's return from `verdicts` up. Two cross-cutting additions ride along: every resolved decision stores where its answer came from (`via`), and a passed shakedown opens a `land` request on the system.

**Tech Stack:** Node ≥ 22.13, TypeScript, `node:sqlite`, git; Preact + Vite for the page; tests with `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-10-backlog-sprints-design.md` (read it first; section numbers below refer to it). The spec's body uses working words (saga, epic, backlog, sprint); §2's table gives the real names, and this plan uses only those.

**What part 1 leaves to part 2** (its own plan, after this one lands): every orchestrator flight of the spec — frontier proposals (§5 "Proposals"), expedition proposals (§6 "Proposing"), the brief written at opening (§6, §11.5), the split (§6, §11.2), the debrief (§6 "The review", §11.7), and the scheduler proposing the next expedition (§8, §11.6). Until then a prospect's system gets its brief from the prospect's own title and purpose, and an expedition is sent by naming prospects. Part 1 is useful by itself: at `highways` an expedition of several prospects runs from frontier to landings with the owner approving each map and landing each system.

## Global Constraints

- **Vocabulary (spec §2).** A **sector** is added, amended, closed. A **prospect** is **sighted**, amended, dropped, **opened** (it then is a system), **put back**. The **frontier** is ordered. An **expedition** **sets out** and **returns**. Never in `src/`, `web/src/` or `prompts/`, in any casing, as a whole word: `saga`, `epic`, `sprint`, `backlog` (Task 8 adds them to `tests/wording.test.mjs`; none is there today).
- **Names are fixed.** Events: `sector.added`, `sector.amended`, `sector.closed`, `prospect.sighted`, `prospect.amended`, `prospect.dropped`, `frontier.ordered`, `expedition.set_out`, `prospect.opened`, `prospect.put_back`, `expedition.returned`. Commands / functions / CLI:

  | HTTP command | function | CLI |
  |---|---|---|
  | `sector.add` | `addSector` | `nexus sector add <id> --title <t> --goal <g>` |
  | `sector.amend` | `amendSector` | `nexus sector amend <id> [--title] [--goal]` |
  | `sector.close` | `closeSector` | `nexus sector close <id>` |
  | `prospect.sight` | `sightProspect` | `nexus prospect sight <id> --title <t> (--purpose <p> \| --purpose-file <path>) [--sector <id>] [--builds-on <id>...]` |
  | `prospect.amend` | `amendProspect` | `nexus prospect amend <id> [--title] [--purpose \| --purpose-file] [--sector <id> \| --sector none] [--builds-on <id>... \| --builds-on none]` |
  | `prospect.drop` | `dropProspect` | `nexus prospect drop <id>` |
  | `frontier.order` | `orderFrontier` | `nexus frontier order <id>...` |
  | `frontier.show` | `showFrontier` | `nexus frontier` |
  | `expedition.set_out` | `setOutExpedition` | `nexus expedition set-out <prospect-id>...` |
  | `expedition.show` | `showExpedition` | `nexus expedition` |
  | `prospect.open` | `openProspect` | `nexus prospect open <id>` |
  | `prospect.put_back` | `putBackProspect` | `nexus prospect put-back <id> --note <text>` |

  Scheduler actions: `open_prospect`, `return_expedition`. Decision kind: `land`. Decision field: `via` (`command` \| `page` \| `conversation`).
- **A prospect opens only from landed code (spec §3.4).** `openProspect` refuses while any prospect on its `builds_on` list has not landed. No rung and no flag overrides this.
- **The fleet never lands, accepts or sends an expedition.** The scheduler opens prospects of an expedition the owner sent, and records its return; nothing else in this plan is the scheduler's.
- **One expedition is out at a time per galaxy.**
- **Nothing lives only in memory:** every state in the reads comes from the log and the projections.
- Every state change is an appended event with a reducer; after any test scenario `rebuild` must leave `dumpProjections` byte-equal. A reducer never reads the config, git, the disk or the clock.
- SQL lives only in `src/db/statements.ts` (`tests/db/registry.test.mjs`).
- Import rules: `frontier-state.ts` (the read model) imports no command file except `shakedown-state.ts` and `map-state.ts`; `traffic.ts` must not import `dispatch.ts`; `expedition.ts` imports `system.ts` (for `createSystem`), and `system.ts` imports `landing.ts`, so `landing.ts` must not import `expedition.ts`: `settleExpedition` lives in `expedition-return.ts`, which imports only `frontier-state.ts` and the database.
- A person never reads a stored identifier (`src/core/words.ts`, `web/src/labels.ts`, `tests/words-parity.test.mjs`).
- No new dependencies. No test calls a real provider or a real remote; a config patch pins `c.roles` to fake providers.
- **Security-routed files are edited only in the KEEP task that names them:** `src/db/migrations/009.sql` (Task 1). No other task touches `src/core/git.ts`, `src/validate/**`, `src/server/dispatch.ts`, `src/server/lock.ts`, `src/server/http/auth.ts`.
- Tests import from `dist/`; `npm test` builds first. One area: `npm test -- "tests/<dir>/*.test.mjs"`. Never two `npm test` at once on the machine. A task runs its own tests and `npm test -- "tests/wording.test.mjs"`; the full suite runs once, at the final review.
- Each task lands as one commit on branch `feat/frontier-expeditions`, cut from `main` after the shakedown-and-landing pull request (#28) is merged. End commit messages with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

**Before the run:** set `pipeline.ledger` in `.lanes/config.json` to `.superpowers/sdd/2026-12-10-frontier-expeditions/progress.md`.

## Review Focus

Inputs the spec implies and a person will meet; each has its test in the task named.

1. **A prospect that builds on one that was dropped, or on itself through a chain.** Sighting and amending refuse an unknown id, a self-reference and a cycle; dropping a prospect others build on is refused and names them (Task 2).
2. **Ordering the frontier with a partial, repeated or stale list** (a prospect opened or dropped since the page was drawn). Named prospects move to the front in the order given, the rest keep their relative order; a repeated or unknown id is refused; an id that is no longer on the frontier is refused by name (Task 2).
3. **A prospect whose system id already exists** (the same id sighted, opened, discarded by hand and sighted again on the same day; `createSystem` derives the id from the date and the slug). Opening is refused before anything is written and says which system holds the id (Task 6).
4. **A crash between `system.created` and the branch, or between a landing and the expedition's return.** Both are finished by the next call with no second system and no second return (Tasks 6 and 5).
5. **The owner's folder behind the remote after a landing by pull request.** The next prospect opens from the remote's branch after a fetch; a fetch that fails (offline) refuses the opening with git's own message and writes nothing (Task 6).

## Builder's calls, decided here

- **Ids.** A sector's and a prospect's id is the owner's own slug (`SAFE_ID`, as a system's slug is). An expedition's id is `E-<n>`, n = the count of `expedition.set_out` events plus one. A prospect's system is `createSystem({ slug: <prospect id> })`, so its id is `S-<yyyymmdd>-<prospect id>`.
- **Migration 009** adds tables and nullable columns only; `voyages` is not rebuilt (part 2 will widen its role check).
- **A prospect's state is read, not stored** (`prospectState` in `frontier-state.ts`): `sighted` (on the frontier), `in_expedition` (named by the expedition that is out, no system yet), `opened` (its system is open), `landed` (its system has landed), `dropped`. Stored on the row: `status` (`sighted` \| `dropped`), `system_id`, `expedition_id`.
- **The brief in part 1** is `"<title>\n\n<purpose>"`, written by `openProspect`. Part 2 replaces it with the orchestrator's.
- **An expedition's return is its own event**, written by `settleExpedition(g)` (check before act): called at the end of `landSystem`, `checkLanding` and `putBackProspect`, and planned by the scheduler from `verdicts` up for the gap a crash leaves.
- **The `land` request** is opened in the transaction that writes `system.reviewed` with result `passed`. It is resolved `landed` in the transaction that writes `system.landed` or `landing.opened`, and `rerun` at the next shakedown's claim (where the other shakedown decisions are resolved today). Departure from spec §11.3: no `stale` outcome is written, because staleness is read from git and no event marks it; the read shows the request as stale instead (`shakedownView(...).stale`).
- **`via`** is stored in `decision.resolved`'s payload and in a new column `decisions.via`. Older events have none and read `null`.
- **After a landing by pull request** the base of the next system is `<remote>/<branch>` after `g.git.fetchRemote(remote)` (it exists since the landing piece). With `landing.via: "merge"` the base is the main tree's head, as today.
- **`scheduler.max_concurrent_systems`** (default 1, read nowhere today) is the number of prospects of the expedition that may be `opened` at once. Hand-made systems and prospects put back after opening do not count (spec §11.1, §11.8).

## Task/Lane Map

| task | lane | tier | depends-on |
|---|---|---|---|
| 1 Migration 009, reducers and statements | KEEP | — | — |
| 2 The frontier: sectors, prospects, the order, the read model | DELEGATE | sol | 1 |
| 3 `via` on every answer | DELEGATE | terra | 1 |
| 4 The `land` request | DELEGATE | sol | 3 |
| 5 Expeditions: set out, put back, return | DELEGATE | sol | 2 |
| 6 Opening a prospect | KEEP | — | 5 |
| 7 The scheduler | DELEGATE | sol | 6 |
| 8 HTTP commands, CLI, snapshot, words | DELEGATE | terra | 4, 6 |
| 9 The page | DELEGATE | terra | 8 |
| 10 End to end, fork notes, user guide | KEEP | — | 7, 9 |

Security-routed (`.lanes/config.json`): Task 1 touches `src/db/migrations/**`. It needs the owner's go before the run starts; it is built by the controller with a fresh reviewer.

## File map

| File | Responsibility | Task |
|---|---|---|
| `src/db/migrations/009.sql` | tables `sectors`, `prospects`, `expeditions`, `expedition_prospects`; `systems.prospect_id`; `decisions.via` | 1 |
| `src/db/reducers/frontier.ts` (new), `systems.ts`, `decisions.ts`, `index.ts` | reducers | 1 |
| `src/db/statements.ts`, `src/db/rebuild.ts` | statements; the new tables in `PROJECTION_TABLES` | 1 |
| `src/server/commands/frontier-state.ts` (new) | reads: `frontierView`, `prospectState`, `expeditionView`, `expeditionLine` | 2, 5 |
| `src/server/commands/frontier.ts` (new) | sector and prospect commands, `orderFrontier`, `showFrontier` | 2 |
| `src/server/commands/expedition.ts` (new) | `setOutExpedition`, `putBackProspect`, `showExpedition`, `openProspect`, `openRefusal` | 5, 6 |
| `src/server/commands/expedition-return.ts` (new) | `settleExpedition` | 5 |
| `src/server/commands/decision.ts`, `answer.ts`, and every file that writes `decision.resolved` | `via` | 3 |
| `src/server/commands/shakedown.ts`, `landing.ts`, `shakedown-state.ts` | the `land` request | 4 |
| `src/server/commands/system.ts` | `createSystem` takes `prospectId`, `baseSha` | 6 |
| `src/server/scheduler/plan.ts`, `loop.ts` | `open_prospect`, `return_expedition` | 7 |
| `src/server/http/commands.ts`, `src/cli/run.ts`, `src/cli/format.ts`, `src/server/commands/query.ts`, `src/core/words.ts`, `web/src/labels.ts`, `tests/wording.test.mjs` | surface | 8 |
| `web/src/frontier.ts` (new), `web/src/components/Frontier.tsx` (new), `web/src/App.tsx`, `web/src/types.ts` | the page | 9 |
| `tests/fixtures/frontier.mjs` (new) | `sight(w, id, extra?)`, `sentWorld(prospects, patch?)` | 2, 5 |
| `docs/FRONTIER.md` (new), `CLAUDE.md` | user guide, fork notes | 10 |

---

### Task 1: Migration 009, reducers and statements (LANE: KEEP)

**Files:**
- Create: `src/db/migrations/009.sql`, `src/db/reducers/frontier.ts`, `tests/db/frontier-reducers.test.mjs`
- Modify: `src/db/reducers/index.ts`, `src/db/reducers/systems.ts`, `src/db/reducers/decisions.ts`, `src/db/statements.ts`, `src/db/rebuild.ts`, `tests/fixtures/old-schema.mjs` (if it pins the schema number)

**Interfaces — Produces:**

```sql
CREATE TABLE sectors (id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','closed')), added_ts TEXT NOT NULL, last_event_id INTEGER NOT NULL REFERENCES events(id));
CREATE TABLE prospects (id TEXT PRIMARY KEY, title TEXT NOT NULL, purpose TEXT NOT NULL, sector_id TEXT REFERENCES sectors(id),
  builds_on TEXT NOT NULL CHECK (json_valid(builds_on)), position INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sighted','dropped')), system_id TEXT REFERENCES systems(id), expedition_id TEXT,
  sighted_ts TEXT NOT NULL, last_event_id INTEGER NOT NULL REFERENCES events(id));
CREATE TABLE expeditions (id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK (status IN ('out','returned')),
  set_out_ts TEXT NOT NULL, returned_ts TEXT, via TEXT, last_event_id INTEGER NOT NULL REFERENCES events(id));
CREATE TABLE expedition_prospects (expedition_id TEXT NOT NULL REFERENCES expeditions(id), prospect_id TEXT NOT NULL REFERENCES prospects(id),
  position INTEGER NOT NULL, put_back_event_id INTEGER, put_back_note TEXT, PRIMARY KEY (expedition_id, prospect_id));
ALTER TABLE systems ADD COLUMN prospect_id TEXT;
ALTER TABLE decisions ADD COLUMN via TEXT;
```

Event payloads and what each reducer does (events carry no `system_id` unless said):

| Event | Payload | Reducer |
|---|---|---|
| `sector.added` | `{ id, title, goal }` | insert, `open` |
| `sector.amended` | `{ id, title?, goal? }` | set only the keys present |
| `sector.closed` | `{ id }` | `closed` |
| `prospect.sighted` | `{ id, title, purpose, sector_id?, builds_on: string[] }` | insert `sighted` at `position` = max + 1 |
| `prospect.amended` | `{ id, title?, purpose?, sector_id? (null clears), builds_on? }` | set only the keys present |
| `prospect.dropped` | `{ id }` | `dropped` |
| `frontier.ordered` | `{ order: string[] }` (every prospect then on the frontier, in order) | `position` = index + 1 for each id |
| `expedition.set_out` | `{ id, prospects: string[], via }` | insert `out`; one `expedition_prospects` row each; each prospect's `expedition_id` |
| `prospect.opened` | `{ id, expedition_id \| null }`, with `system_id` on the event | the prospect's `system_id` |
| `prospect.put_back` | `{ id, expedition_id, note, via }` | the row's `put_back_event_id`, `put_back_note`; the prospect's `expedition_id` = NULL |
| `expedition.returned` | `{ id }` | `returned`, `returned_ts` = the event's `ts` |
| `system.created` (existing) | gains optional `prospect_id` | `systems.prospect_id` (NULL when absent) |
| `decision.resolved` (existing) | gains optional `via` | `decisions.via` (NULL when absent) |

Statements (names fixed for later tasks): `sectors.all`, `sectors.byId`, `prospects.all` (ORDER BY position, id), `prospects.byId`, `prospects.bySystem`, `expeditions.out` (the one with status `out`), `expeditions.byId`, `expeditions.count`, `expeditionProspects.byExpedition` (ORDER BY position), plus the reducers' own writes.

- [ ] **Step 1: Write `tests/db/frontier-reducers.test.mjs`** — one test per row of the table above: append the event(s) with `append` / `appendAll` on a fresh galaxy, read the rows through the statements, `deepEqual` the exact columns; then `rebuild` and compare `dumpProjections` byte-equal. Plus: `frontier.ordered` after a drop leaves the dropped row's position alone; an old-style `system.created` and `decision.resolved` without the new keys store NULL; a database at schema 8 with systems and decisions in it migrates to 9 and keeps every row.
- [ ] **Step 2: Run** `npm test -- "tests/db/frontier-reducers.test.mjs"` — fails: no such table.
- [ ] **Step 3: Write `009.sql`** (header comment in the style of 008: what each table holds; "adds tables and nullable columns, rebuilds nothing"), the reducers, the statements; add the four tables to `PROJECTION_TABLES` in an order that respects the foreign keys on delete.
- [ ] **Step 4: Run** the test, `npm test -- "tests/db/*.test.mjs"` and `npm test -- "tests/wording.test.mjs"` — all pass.
- [ ] **Step 5: Commit** `feat(db): migration 009, the frontier's tables and reducers`.

### Task 2: The frontier: sectors, prospects, the order, the read model (LANE: DELEGATE, tier sol)

**Files:**
- Create: `src/server/commands/frontier-state.ts`, `src/server/commands/frontier.ts`, `tests/server/frontier.test.mjs`, `tests/fixtures/frontier.mjs`

**Interfaces — Consumes:** Task 1's statements and events; `Refusal` (`src/server/errors.ts`), `SAFE_ID` / `idError` as `system.ts` uses them, `append` / `appendAll`.

**Produces:**

```ts
// frontier-state.ts
export type ProspectState = "sighted" | "in_expedition" | "opened" | "landed" | "dropped";
export type ProspectView = { id: string; title: string; purpose: string; sector_id: string | null; builds_on: string[];
  position: number; state: ProspectState; system_id: string | null; expedition_id: string | null;
  waits_for: string[] };          // ids on builds_on that have not landed
export type SectorView = { id: string; title: string; goal: string; status: "open" | "closed"; prospects: number; landed: number };
export function prospectState(g: Galaxy, id: string): ProspectState | null;
export function frontierView(g: Galaxy): { sectors: SectorView[]; frontier: ProspectView[]; elsewhere: ProspectView[] };
//   frontier: state sighted, by position.  elsewhere: in_expedition, opened, landed (not dropped), by position.

// frontier.ts
export function addSector(g: Galaxy, i: { id: string; title: string; goal: string }): { id: string };
export function amendSector(g: Galaxy, i: { id: string; title?: string; goal?: string }): { id: string };
export function closeSector(g: Galaxy, i: { id: string }): { id: string };
export function sightProspect(g: Galaxy, i: { id: string; title: string; purpose: string; sectorId?: string; buildsOn?: string[] }): { id: string; position: number };
export function amendProspect(g: Galaxy, i: { id: string; title?: string; purpose?: string; sectorId?: string | null; buildsOn?: string[] }): { id: string };
export function dropProspect(g: Galaxy, i: { id: string }): { id: string };
export function orderFrontier(g: Galaxy, i: { order: string[] }): { order: string[] };   // the full order after the move
export function showFrontier(g: Galaxy): string;   // plain text: sectors, then the frontier numbered, then "Elsewhere"
```

Rules, each a refusal with the id in the message: an id must pass `SAFE_ID` and be new among sectors (or among prospects, dropped ones included); a title, goal or purpose that is empty after trim; an unknown or closed sector on sight (amend: unknown only); `builds_on` naming an unknown or dropped prospect, the prospect itself, or closing a cycle; amend with nothing to change; amend's `purpose` or `builds_on` once the prospect is `opened` or `landed` ("it is a system now: amend the system's planets instead"); drop when the state is not `sighted`, or when another prospect that is not dropped builds on it (names them); closing a sector twice. `orderFrontier`: see Review Focus 2; an empty list is refused. Every precheck runs inside the append's transaction.

`tests/fixtures/frontier.mjs`: `sight(w, id, extra = {})` calls `sightProspect(w.g, { id, title: \`Title ${id}\`, purpose: \`Purpose of ${id}.\`, ...extra })`.

- [ ] **Step 1: Write `tests/server/frontier.test.mjs`** on `worldWithStreams([])`: the happy path of each command with the exact event payload and the exact `frontierView`; one test per refusal above asserting the message and that no event was written; Review Focus 1 and 2 as named tests; `showFrontier`'s text for two sectors and three prospects, one building on another (`waits for: <id>`); rebuild byte-equal at the end of each.
- [ ] **Step 2: Run** `npm test -- "tests/server/frontier.test.mjs"` — fails: module not found.
- [ ] **Step 3: Implement** both files. Cycle check: depth-first over `builds_on` with the amended list substituted.
- [ ] **Step 4: Run** the test and `npm test -- "tests/wording.test.mjs"` — pass.
- [ ] **Step 5: Commit** `feat(server): the frontier — sectors, prospects and their order`.

### Task 3: `via` on every answer (LANE: DELEGATE, tier terra)

**Files:**
- Modify: every file under `src/server/commands/` that builds a `decision.resolved` event (find them with `grep -rn "decision.resolved" src/`), `src/server/commands/answer.ts`, `src/server/commands/decision.ts`, `src/server/http/commands.ts`, `web/src/api.ts`
- Test: `tests/server/via.test.mjs`

**Interfaces — Produces:**

```ts
// src/server/commands/decision.ts
export type Via = "command" | "page" | "conversation";
export const viaOf = (input: { via?: Via }): Via => input.via ?? "command";
```

Every exported command function whose transaction can write `decision.resolved` takes an optional `via?: Via` in its input and puts `via: viaOf(input)` in that event's payload; a resolve the scheduler performs carries `via: "command"` too (the field says how the answer arrived, the log already says who acted). Internal helpers that build the event (`clearMapTrouble`, `setMapAside`, `setSurveyAside`, the shakedown's claim, `resendDelivery`, …) take `via` as a parameter, no default, so the compiler finds every caller. In `src/server/http/commands.ts` each such command's `fields` gains `via: s(true, ["command", "page", "conversation"])`. `web/src/api.ts` sends `via: "page"` with every command post.

- [ ] **Step 1: Write `tests/server/via.test.mjs`**: for one decision of each family — a moon's park answered by a reply, `main_tree_changed` answered `mine`, `approve_map` answered by `approveMap`, `survey_rejected` answered by a second `sendSurvey`, a shakedown decision answered by a rerun — assert `decisions.via` and the event's payload are `"command"` by default and `"page"` when passed; an event without `via` replays to NULL; rebuild byte-equal.
- [ ] **Step 2: Run** `npm test -- "tests/server/via.test.mjs"` — fails on the first assertion.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test, then `npm test -- "tests/server/map*.test.mjs" "tests/server/survey*.test.mjs" "tests/server/park*.test.mjs" "tests/server/shakedown.test.mjs"` (payload `deepEqual`s that now carry `via` are updated in place) and `npm test -- "tests/wording.test.mjs"`.
- [ ] **Step 5: Commit** `feat(server): a resolved decision records where its answer came from`.

### Task 4: The `land` request (LANE: DELEGATE, tier sol)

**Files:**
- Modify: `src/server/commands/shakedown.ts`, `src/server/commands/landing.ts`, `src/server/commands/shakedown-state.ts`, `src/core/words.ts`, `web/src/labels.ts`
- Test: `tests/server/land-request.test.mjs`

**Interfaces — Consumes:** `viaOf`, `Via` (Task 3); `landSystem(g, { systemId, overrule?, note?, via? })`, `runShakedown`, `deliveredWorld` / `scriptShakedown` / `shakedownReply` / `finding` (`tests/fixtures/shakedown.mjs`).

**Produces:** decision kind `land`, `target_kind: "system"`, `reasoning` = `JSON.stringify({ round, hq_sha, galaxy_sha })`. Shown word (both word files): `land` → "ready to land".

Behaviour:
- The transaction that writes `system.reviewed` with result `passed` also opens `land`. Results `problems` and `suite_failed` open nothing.
- The transaction that writes `system.landed` (merge) or `landing.opened` (pull request) resolves a pending `land` with outcome `landed` and the caller's `via`. Landing with `--overrule` after `problems` has no `land` to resolve and writes none.
- The next shakedown's claim resolves a pending `land` with outcome `rerun`, with the other shakedown decisions.
- `landing.closed` (a pull request closed unmerged) opens `land` again when the recorded shakedown is still `passed` and not stale.
- A pending `land` does not stop a shakedown from being run again, and is not one of the decisions that make the scheduler leave the system to the owner for a shakedown (it is the system's normal waiting state).

- [ ] **Step 1: Write `tests/server/land-request.test.mjs`**: one test per bullet above, asserting `decisions.pendingByTarget` for the system, the resolved row's `outcome` and `via`, and that exactly one `land` is ever pending; a scheduler-facing test: with `land` pending, `planWithHolds` at `highways` plans no second shakedown for the same pair of commits and no other action on the system; rebuild byte-equal.
- [ ] **Step 2: Run** `npm test -- "tests/server/land-request.test.mjs"` — fails: no decision opened.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test, `npm test -- "tests/server/shakedown*.test.mjs" "tests/server/landing*.test.mjs" "tests/e2e/landing.test.mjs" "tests/words-parity.test.mjs" "tests/wording.test.mjs"` (expected decision lists gain `land`; update them in place).
- [ ] **Step 5: Commit** `feat(server): a passed shakedown asks the owner to land`.

### Task 5: Expeditions: set out, put back, return (LANE: DELEGATE, tier sol)

**Files:**
- Create: `src/server/commands/expedition.ts`, `src/server/commands/expedition-return.ts`, `tests/server/expedition.test.mjs`
- Modify: `src/server/commands/frontier-state.ts`, `src/server/commands/landing.ts`, `tests/fixtures/frontier.mjs`

**Interfaces — Consumes:** Task 2's reads; `Via`, `viaOf`; `stopCovering(g, {})` for a stop on all traffic (`traffic.ts`); `systemActions`, `mapActions` are **not** imported here (the line below reads `map-state.ts`, `shakedown-state.ts` and pending decisions directly).

**Produces:**

```ts
// expedition.ts
export function setOutExpedition(g: Galaxy, i: { prospects: string[]; via?: Via }): { id: string; prospects: string[] };
export function putBackProspect(g: Galaxy, i: { id: string; note: string; via?: Via }): { id: string; expeditionId: string; returned: boolean };
export function showExpedition(g: Galaxy): string;

// expedition-return.ts
export function settleExpedition(g: Galaxy): { id: string } | null;      // writes expedition.returned when it is due; null otherwise

// frontier-state.ts
export type ExpeditionView = { id: string; status: "out" | "returned"; set_out_ts: string; returned_ts: string | null;
  prospects: { id: string; title: string; state: ProspectState; system_id: string | null; put_back: string | null; waits_for: string[] }[];
  landed: number; waiting_on_owner: string[]; line: string };
export function expeditionView(g: Galaxy): ExpeditionView | null;        // the one that is out, else the newest returned, else null
export function expeditionDue(g: Galaxy): string | null;                 // the id of an expedition that is out with every prospect landed or put back
```

Rules: `setOutExpedition` refuses an empty or repeated list, an unknown prospect, one whose state is not `sighted`, a second expedition while one is out, and a prospect that builds on one that is neither landed nor in the same list ("<a> builds on <b>, which is not landed and not in this expedition"). The order given is the expedition's order. `putBackProspect` needs a non-empty note and a prospect of the expedition that is out, not landed; before it has a system the prospect is `sighted` again at its old frontier position; after, its system is left as it stands and the prospect stays `opened`, outside the expedition (spec §11.1). Both call `settleExpedition` last. `landSystem` and `checkLanding` call `settleExpedition` after a `system.landed` they wrote; a failure there is swallowed after the landing is on record (the scheduler's `return_expedition` and the next call repeat it).

`waiting_on_owner`, one entry per thing, in the expedition's order, and `line`:
- a system whose map is `ready` → `approve the map of <system title>`; `questions` / `rejected` (second in a row) / `failed` → `look at the map of <title>`;
- a pending `land` → `land <title>`; a recorded shakedown with `problems` or `suite_failed`, not stale → `look at the shakedown of <title>`;
- a landing awaiting its merge → `merge the pull request of <title>`;
- any other pending decision on the system, its planets or moons → `answer <n> question(s) in <title>`.
- `line`: `expedition <id>: <landed> of <n> landed` and, when the list is not empty, `; waiting for you: <first>` plus ` (and <k> more)`; a returned one reads `expedition <id> returned <date>: <landed> landed, <k> put back`.

`tests/fixtures/frontier.mjs` gains `sentWorld(ids = ["p1", "p2"], patch)`: a `worldWithStreams([], patch)` with those prospects sighted (each building on the one before it unless `extra` says otherwise) and an expedition sent.

- [ ] **Step 1: Write `tests/server/expedition.test.mjs`**: set out (exact events and view); each refusal; put back before and after opening (opening is simulated by appending `system.created` with `prospect_id` and `prospect.opened` through `appendAll`, since Task 6 is not built); return after the last landing (append `system.landed` for a prospect's system, call `settleExpedition`, assert one `expedition.returned`, a second call returns null); the waiting list for each bullet above, built from appended events; Review Focus 4's second half (a landing on record, no return yet: `expeditionDue` names it and `settleExpedition` finishes it once); rebuild byte-equal.
- [ ] **Step 2: Run** `npm test -- "tests/server/expedition.test.mjs"` — fails: module not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test, `npm test -- "tests/server/landing*.test.mjs" "tests/wording.test.mjs"`.
- [ ] **Step 5: Commit** `feat(server): expeditions set out, put prospects back and return`.

### Task 6: Opening a prospect (LANE: KEEP)

**Files:**
- Modify: `src/server/commands/expedition.ts`, `src/server/commands/system.ts`, `src/server/commands/frontier-state.ts`
- Test: `tests/server/prospect-open.test.mjs`

**Interfaces — Consumes:** `createSystem` (today: `(g, { slug, kind?, title, brief, seed?, byHand? }) → { systemId, baseSha, planets, moons }`, base = `g.git.headSha()`); `landingSettings(g.config)` → `{ via, branch, remote, pollMs }`; `g.git.fetchRemote(remote)`, `g.git.revParse(ref)`, `g.git.hasRemote(remote)`; `stopCovering`; `setOutExpedition`.

**Produces:**

```ts
// system.ts — createSystem's input gains two optional keys; nothing else changes for existing callers
{ prospectId?: string; baseSha?: string; alsoAppend?: (systemId: string) => NexusEvent[] }
//   prospectId goes on system.created's payload as prospect_id; baseSha replaces the main tree's head;
//   alsoAppend's events are written in the same transaction, after system.created (appendAll).

// expedition.ts
export function openRefusal(g: Galaxy, id: string): string | null;       // why this prospect cannot be opened now; null when it can
export function openProspect(g: Galaxy, i: { id: string; via?: Via }): { id: string; systemId: string; baseSha: string; from: string };
//   from: "main tree" or "<remote>/<branch>"

// frontier-state.ts
export function nextToOpen(g: Galaxy): string | null;    // the first prospect of the expedition that is out, in its order, that openRefusal allows
```

`openRefusal`, in this order: unknown prospect; dropped; already a system (`<id> is already open as <system id>`); a stop on all traffic (`refuseIfStopped`'s wording); a prospect on `builds_on` that has not landed (`<id> builds on <b>, which has not landed`); in the expedition that is out and `scheduler.max_concurrent_systems` of its prospects are already `opened` (`<n> of <max> systems of expedition <E> are open: land or put one back first`); a system with the id `createSystem` would give it already exists (Review Focus 3). A prospect that is `sighted` and in no expedition may be opened when no expedition is out: `openProspect` then sends an expedition of one in the same transaction (spec §10.2). While an expedition is out, a prospect outside it is refused (`expedition <E> is out: open <id> after it returns, or put it in the next one`).

`openProspect`: check, resolve the base (merge: main tree's head; pull request: `fetchRemote`, then `revParse("refs/remotes/<remote>/<branch>")`, a failure is a `Refusal` carrying git's first line and nothing is written), then one transaction that re-checks `openRefusal` and writes `expedition.set_out` (only for the expedition of one), `system.created` and `prospect.opened`. The integration branch is created after the commit as `createSystem` does today; a call for a prospect whose system exists without its branch creates the branch and returns the same result (Review Focus 4, first half). The system is created with `map_from: "orchestrator"`.

- [ ] **Step 1: Write `tests/server/prospect-open.test.mjs`** on `sentWorld`: opening the first prospect (events in order, `systems.prospect_id`, the brief text, base = main tree's head, the prospect reads `opened`); the second refused until the first has landed, then opened; the limit with `max_concurrent_systems: 2` and three independent prospects; a put-back opened prospect not counting; the expedition of one; each refusal's message with nothing written; Review Focus 3, 4 and 5 (a local bare repository as `origin` with `landing.via: "pull_request"`, as `prWorld` in `tests/server/landing-pr.test.mjs` builds it: the remote's branch one commit ahead of the folder → base is the remote's commit, `from` names it; the remote removed from disk → refusal, no event); the whole chain once with real commands: open, `drawnWorld`-style map script, approve, deliver, shakedown, land, `expeditionView` shows 1 of 2 landed and `nextToOpen` names the second; rebuild byte-equal.
- [ ] **Step 2: Run** `npm test -- "tests/server/prospect-open.test.mjs"` — fails: `openProspect` is not exported.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test, `npm test -- "tests/server/expedition.test.mjs" "tests/server/map.test.mjs" "tests/wording.test.mjs"`.
- [ ] **Step 5: Commit** `feat(server): a prospect opens as a system once what it builds on has landed`.

### Task 7: The scheduler (LANE: DELEGATE, tier sol)

**Files:**
- Modify: `src/server/scheduler/plan.ts`, `src/server/scheduler/loop.ts`
- Test: `tests/server/scheduler-frontier.test.mjs`

**Interfaces — Consumes:** `nextToOpen`, `expeditionDue` (`frontier-state.ts`); `openProspect` (`expedition.ts`), `settleExpedition` (`expedition-return.ts`); `PlannedAction`, `planWithHolds(g, ctx)`, `atLeast` (`plan.ts`); the test helpers of `tests/server/scheduler-shakedown.test.mjs` (`ctx`, `startScheduler`, `close`) as the pattern.

**Produces:** `PlannedAction.action` gains `"open_prospect" | "return_expedition"`, each with `taskId: ""`, `first: false` and a new optional `prospectId` / `expeditionId`.

Rules:
- `return_expedition`: from `verdicts` up, when `expeditionDue(g)` names one; planned before every other action of the pass; allowed under a ground stop (it only records what is true).
- `open_prospect`: at `highways`, when `nextToOpen(g)` names one and no stop covers all traffic; at most one per pass; planned before map drawings, so the new system's map is drawn in the next pass.
- A refused or failed action is logged as the loop logs the others (`the scheduler could not open <id>: …`); an action refused twice in a row is not retried until something about the expedition changes (the loop's existing twice-refused rule, keyed by the prospect id).
- At `manual`, `verdicts` and `roundabout` no prospect is opened by the scheduler.

- [ ] **Step 1: Write `tests/server/scheduler-frontier.test.mjs`**: the plan at each rung for a sent expedition (only `highways` plans `open_prospect`, for the first prospect); nothing planned for the second while the first is open; after the first lands the plan holds `open_prospect` for the second; a stop on all traffic plans nothing but still plans `return_expedition`; the loop opens once (one `scheduler.acted` with action `open_prospect`, one `system.created`) and the next pass draws the map; a fetch that fails twice is not tried a third time; `return_expedition` at `verdicts` after a landing whose return was not written.
- [ ] **Step 2: Run** `npm test -- "tests/server/scheduler-frontier.test.mjs"` — fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test, `npm test -- "tests/server/scheduler-plan.test.mjs" "tests/server/scheduler-map.test.mjs" "tests/wording.test.mjs"`.
- [ ] **Step 5: Commit** `feat(scheduler): highways opens an expedition's prospects in turn`.

### Task 8: HTTP commands, CLI, snapshot, words (LANE: DELEGATE, tier terra)

**Files:**
- Modify: `src/server/http/commands.ts`, `src/cli/run.ts`, `src/cli/format.ts`, `src/cli/main.ts` (usage text), `src/server/commands/query.ts`, `src/core/words.ts`, `web/src/labels.ts`, `tests/wording.test.mjs`
- Test: `tests/http/frontier-commands.test.mjs`, `tests/cli/frontier.test.mjs`

**Interfaces — Consumes:** every function of Tasks 2, 5 and 6 with the signatures given there; the command table's helpers `s()`, `strings()`, `boolean()` in `src/server/http/commands.ts`; `--mission-file`'s reading in `run.ts` as the pattern for `--purpose-file` (not with `--purpose`; an empty or unreadable file is refused).

**Produces:**
- The twelve HTTP commands and CLI forms of Global Constraints, synchronous (200), each taking `via`.
- Snapshot: `snapshot.frontier` = `frontierView(g)`; `snapshot.expedition` = `expeditionView(g)` or `null`; each system gains `prospect_id`; each prospect in the views gains `actions`: `open` when `openRefusal` is null, `put_back` when it is in the expedition that is out and not landed, `drop` when `sighted` and nothing builds on it. `snapshot.frontier_actions`: `set_out` when no expedition is out and the frontier is not empty.
- `nexus status` prints the expedition's `line` first when one is out; `nexus frontier` prints `showFrontier`; `nexus expedition` prints `showExpedition`; `--json` prints the views.
- Words (both files, kept in step): prospect states `sighted` → "on the frontier", `in_expedition` → "in the expedition", `opened` → "open", `landed` → "landed", `dropped` → "dropped"; expedition `out` → "out", `returned` → "returned"; decision `land` (Task 4).
- `tests/wording.test.mjs`: the four forbidden words of Global Constraints, whole words, any casing, in `src/`, `web/src/`, `prompts/`.
- Exit codes: a refusal exits 2, as every other command.

- [ ] **Step 1: Write the two test files**: each command over HTTP once on the happy path (status, result, the event written, `via: "page"` stored when sent) and once refused (409 with the function's message); the snapshot's three new parts for a sent expedition with one prospect open; the CLI's printed text for `frontier`, `expedition`, `prospect sight … --purpose-file`, `prospect open`, `status`; `--json` shapes.
- [ ] **Step 2: Run** `npm test -- "tests/http/frontier-commands.test.mjs" "tests/cli/frontier.test.mjs"` — fail: unknown command.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both, plus `npm test -- "tests/wording.test.mjs" "tests/words-parity.test.mjs" "tests/http/commands.test.mjs" "tests/http/shakedown-commands.test.mjs"`.
- [ ] **Step 5: Commit** `feat: frontier and expedition commands, CLI and snapshot`.

### Task 9: The page (LANE: DELEGATE, tier terra)

**Files:**
- Create: `web/src/frontier.ts`, `web/src/components/Frontier.tsx`, `tests/http/page-frontier.test.mjs`
- Modify: `web/src/App.tsx`, `web/src/types.ts`, `web/src/store.ts` (reload on the new event kinds)

**Interfaces — Consumes:** Task 8's snapshot parts and commands; `web/src/map.ts` and `tests/http/page-shakedown.test.mjs` as the pattern (pure helpers compiled and tested without the components).

**Produces (pure helpers in `web/src/frontier.ts`):**

```ts
export function frontierRows(f: FrontierSnapshot): { id: string; title: string; sector: string | null; waitsFor: string; actions: string[] }[];
export function expeditionSummary(e: ExpeditionSnapshot | null): { heading: string; waiting: string[]; rows: { id: string; title: string; state: string; system: string | null; actions: string[] }[] } | null;
export function moved(order: string[], id: string, by: -1 | 1): string[];      // the list to send to frontier.order
export function isFrontierEvent(kind: string): boolean;                         // sector.*, prospect.*, frontier.*, expedition.*
```

The component, function only (the page is temporary; no layout work): the expedition's line and waiting list at the top of the page; the frontier as a list with up / down, `Open`, `Drop`, checkboxes and `Send expedition`; a form to sight a prospect (id, title, purpose, sector, builds on); a form to add a sector; `Put back…` with a note box on a prospect of the expedition. Buttons appear only for actions the snapshot offers. States are shown through `labels.ts`.

- [ ] **Step 1: Write `tests/http/page-frontier.test.mjs`** for the four helpers: rows for a frontier with a waiting prospect; a summary for an expedition that is out (heading = the snapshot's `line`), returned, and null; `moved` at both ends of the list; `isFrontierEvent` for each new kind and two old ones.
- [ ] **Step 2: Run** `npm test -- "tests/http/page-frontier.test.mjs"` — fails.
- [ ] **Step 3: Implement** helpers, then the component; `npm run build:web` must succeed.
- [ ] **Step 4: Run** the test, `npm test -- "tests/http/page-*.test.mjs" "tests/wording.test.mjs" "tests/words-parity.test.mjs"`.
- [ ] **Step 5: Commit** `feat(bridge): the frontier and the expedition on the page`.

### Task 10: End to end, fork notes, user guide (LANE: KEEP)

**Files:**
- Create: `tests/e2e/frontier.test.mjs`, `docs/FRONTIER.md`
- Modify: `CLAUDE.md` (a fork note for this piece, the Commands list, a Gotchas bullet for the tests' fixtures; `scheduler.max_concurrent_systems` is no longer "read nowhere")

- [ ] **Step 1: Write `tests/e2e/frontier.test.mjs`**, through the server's HTTP surface, fake provider, starting at `manual` with scripts written before the rung is raised (the pattern of `tests/e2e/landing.test.mjs`): two prospects, the second building on the first; `expedition.set_out`; raise to `highways`; the only commands sent from there are `map.approve` and `system.land`, twice each, taken from the expedition's waiting list as it appears. Assert: the second system's `base_sha` is the commit the first landing produced; the second prospect was not opened before the first `system.landed` (event ids); `expedition.returned` is written once; every `decision.resolved` the test's own commands caused carries `via: "page"` when sent so; the galaxy's branch holds both systems' files; rebuild byte-equal. A second test at `manual`: nothing opens by itself; `prospect.open` by hand works for an expedition of one.
- [ ] **Step 2: Run** `npm test -- "tests/e2e/frontier.test.mjs"` — passes, or shows a defect to fix in the task that owns the code.
- [ ] **Step 3: Write `docs/FRONTIER.md`** for the owner: what a sector, a prospect, the frontier and an expedition are in two lines each; the commands with one example run; what waits for you and where it says so; what each rung does; what part 2 will add.
- [ ] **Step 4: Update `CLAUDE.md`.**
- [ ] **Step 5: Commit** `test(e2e): an expedition of two prospects; docs: the frontier`. Then the controller runs the full suite once and the whole-branch review.

## Self-review

- **Spec coverage.** §3.1 rolling (Tasks 2, 5); §3.2 return when done (Task 5); §3.3 fuel only pauses (unchanged: the limiter); §3.4 landed code only (Task 6, e2e); §3.5 one record, `via` (Tasks 3, 4); §3.7 the fleet never lands (Task 7's rules); §4 `max_concurrent_systems` (Task 6); §5 records and commands (Tasks 1, 2, 8); §6 starting, running, waiting, putting back, ending (Tasks 5 to 7); §7 (Task 3); §8 rungs (Task 7), without the proposals; §10.2 expedition of one (Task 6); §10.3 hand-made systems untouched (no task: nothing reads them as prospects); §10.4 base from the remote (Task 6); §11.1 (Tasks 5, 6); §11.3 with the departure named in Builder's calls (Task 4); §11.4 (Task 3); §11.8 (Task 6). **Left to part 2, on purpose:** §3.6 and §6's split, §5's proposals, §6's proposing, the brief flight and §11.5, the debrief and §11.6 / §11.7.
- **Types.** `Via` / `viaOf` (Task 3) are used by Tasks 4, 5, 6, 8 under those names; `ProspectState`, `ProspectView`, `ExpeditionView`, `nextToOpen`, `expeditionDue`, `openRefusal`, `settleExpedition` keep one spelling throughout.
- **Review Focus.** Each of the five lines has a named test in Task 2, 5 or 6.
