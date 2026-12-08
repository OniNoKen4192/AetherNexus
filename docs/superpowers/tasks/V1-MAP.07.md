# TASK: map-read-model-and-actions

## Meta
- **Task ID**: V1-MAP.07
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: V1-MAP.06
- **Estimated scope**: M
- **Model hint**: sol

## Objective
What a system's map stands at can be read from the database alone: `mapView` gives its status, streams, findings and history flags; `mapLine` gives Fleet HQ's state line; `setMapAside` gives the events that set a map aside; and `showSystem` carries the view, the line and the map actions a person may take (`draw_map`, `redraw_map`, `approve_map`, `discard_map`).

## Context
Nexus is gaining the map (design: `docs/superpowers/specs/2026-12-04-v1-map-design.md` §4, §6, §9): the orchestrator at Fleet HQ draws a map of streams for a system; the owner approves it, has it redrawn with a note, or discards it; approval assigns one planet per stream. This task is the read side only. The commands that draw, record, approve and discard a map come in task 08 and will write exactly the events described below; here the tests append those events by hand. Nothing in this task launches a voyage, calls a provider, writes a file or reads git. A drawing is a voyage of role `map` that belongs to a system and has **no ship** (`voyages.ship_id` NULL, `voyages.system_id` set; migration 007, landed). The model for this file is `src/server/commands/survey-state.ts`, which does the same for a planet's survey: read it first. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary (enforced by review, and for `freighter`/`carrier` by `tests/wording.test.mjs`): the orchestrator **draws** the map; the owner **approves** it, has it **redrawn**, or **discards** it. In any text a person reads (state lines, messages, test names) never say of a map or of Fleet HQ: survey, chart, adrift, planned, hold, pause. The stored voyage status of a failed drawing is `adrift`; the words a person reads are "the drawing failed".

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/map-state.test.mjs` | create | criteria 1–14 |
| `src/server/commands/map-state.ts` | create | the read model; database only |
| `src/server/commands/system.ts` | modify | `mapActions`, and three new fields on what `showSystem` returns |

### Do NOT touch
- `src/db/**`, `src/core/transitions.ts`, `tests/db/**`, `tests/fixtures/old-schema.mjs` — landed with task 01
- `src/validate/**`, `tests/fixtures/map.mjs` — landed with task 04 (import the **type** `MapStream` from `src/validate/map-check.ts`; do not change the file)
- `src/server/dispatch.ts`, `src/server/limiter/**`, `src/providers/**`, `src/config/schema.ts` — tasks 02, 03, 05
- `src/server/commands/assign.ts`, `survey.ts`, `survey-state.ts`, `planets.ts`, `traffic.ts`, `decision.ts`, `answer.ts`, `territory.ts` — read only (task 08 changes some of them later)
- `src/server/commands/query.ts`, `src/server/http/**`, `src/cli/**`, `src/server/scheduler/**`, `web/**` — tasks 09–11 (the snapshot gains the new fields in task 10; do not add them there)
- In `system.ts`: `createSystem`, `HqView` and the `hq` object `showSystem` returns stay exactly as they are (tests deep-equal `hq`). The three new fields are added beside `hq`, not inside it.
- Existing tests. They must keep passing unchanged. If an existing test run by the acceptance command fails, STOP and report BLOCKED naming the file and line.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### What is in the database (landed; current code)

```ts
// src/db/statements.ts
"voyages.mapBySystem": "SELECT * FROM voyages WHERE system_id = @system_id AND role = 'map' ORDER BY rowid",   // every drawing of a system's map, oldest first
"events.mapBySystem":  "SELECT * FROM events WHERE system_id = @system_id AND kind IN ('map.drawn','map.rejected','map.set_aside','map.approved') ORDER BY id",
"events.byVoyage":     "SELECT * FROM events WHERE voyage_id = @voyage_id ORDER BY id",
"events.byId":         "SELECT * FROM events WHERE id = @id",
"systems.byId":        "SELECT * FROM systems WHERE id = @id",          // columns include title, brief, map_from ('orchestrator' | 'hand' | NULL), map_event_id (the map.approved event, or NULL)
"planets.bySystem":    "SELECT * FROM planets WHERE system_id = @system_id ORDER BY orbit_index",   // body_status 'barren' | 'assigned'; stream_id
"decisions.pendingByTarget": "SELECT * FROM decisions WHERE status = 'pending' AND target_id = @target_id ORDER BY id",   // columns: id, kind, target_kind, target_id, reasoning
// a voyages row: id, ship_id (NULL for a map voyage), system_id, role, round, provider, model, status, report (JSON text or NULL), last_event_id, …
//   status of a map voyage: launched | working (open) · docked (its reply came back) · adrift (it failed) · out_of_fuel · recalled · superseded
//   report of an adrift voyage: {"adrift":{"reason":"…","details":"…"|null}}
//   last_event_id: the id of the newest event that changed the row; compare it with event ids to tell which fact is newer

// src/db/events.ts
export function rowToEvent(row): NexusEvent;      // NexusEvent: { id, ts, kind, system_id, planet_id, moon_id, voyage_id, ship_id, task_id, assignment_id, provider, payload }
// src/server/lock.ts
export function pidAlive(pid: number): boolean;
// src/validate/map-check.ts
export type MapStream = { id: string; mission: string; territory: string[]; dependsOn: string[]; provides: string };
// src/server/commands/traffic.ts
export function stopCovering(g: Galaxy, place: { systemId?: string | null; planetId?: string | null; moonId?: string | null }): StopView | null;
```

The events of a system's map, as task 08 will write them and as the tests of this task append them by hand (every one carries `system_id`; none carries a planet, a moon or a ship):

```text
voyage.launched   voyage_id "hq/<system-id>/map/<round>", provider, payload { role: "map", round, provider, model?, worktree, owner_pid }
voyage.returned   voyage_id, payload { role: "map", report: { status, raw }, session_id? }        → the voyage is docked
voyage.adrift     voyage_id, payload { reason, details? }                                          → the drawing failed
voyage.out_of_fuel / voyage.recalled   voyage_id, payload {…}
voyage.superseded voyage_id, payload {}                                                            → only from adrift (among others)
map.drawn         payload { voyage_id, streams: MapStream[], overview: string, notes: string[] }   → a map waits for approval
map.rejected      payload { voyage_id, kind: "check" | "questions", findings: string[] }           → findings: the check's findings, or the orchestrator's questions
map.set_aside     payload { outcome: "redrawn" | "discarded" | "by_hand", note?: string }
map.approved      payload { voyage_id: string | null, streams: MapStream[], overview: string, edited: boolean }   → the reducer sets systems.map_event_id
decision.opened   payload { kind, target_kind: "system", target_id: <system-id>, reasoning }       kinds about a map: approve_map, map_rejected, map_questions, map_failed, rate_limited; and main_tree_changed
decision.resolved payload { decision_id, outcome }
```

### Produced: `src/server/commands/map-state.ts`

Imports only: `Galaxy` (type), `rowToEvent` and `NexusEvent` from `../../db/events.js`, `Row` (type), `pidAlive` from `../lock.js`, and the type `MapStream`. It must not import `dispatch.ts`, `decision.ts`, `planets.ts`, `system.ts` or (later) `map.ts`.

```ts
export type MapStatus = "none" | "drawing" | "ready" | "rejected" | "questions" | "failed" | "approved";
export type MapView = {
  status: MapStatus;
  /** drawing: the open voyage. ready, rejected, questions: the voyage the map or the rejection came from. failed: the failed voyage. approved: the approved event's voyage_id. Else null. */
  voyage_id: string | null;
  /** The provider of that voyage; null when there is none. */
  provider: string | null;
  /** ready and approved: the streams, each with its stage (1 = depends on nothing in the map; else 1 + the highest stage among the streams it depends on; a dependency that is not in the map is ignored). Else []. */
  streams: (MapStream & { stage: number })[];
  /** ready and approved: the overview text. Else null. */
  overview: string | null;
  /** rejected: the check's findings. questions: the orchestrator's questions. failed: one entry, the reason. Else []. */
  findings: string[];
  /** ready: what the drawn map also said under QUESTIONS (map.drawn's notes). Else []. */
  notes: string[];
  /** The owner's last redraw note since the last discard; null when there is none. */
  note: string | null;
  /** approved: map.approved's `edited`. Else false. */
  edited: boolean;
  /** approved: how many of the map's streams have their planet (an assigned planet of this system with that stream_id). Else 0. */
  assigned: number;
  map_from: "orchestrator" | "hand";                 // NULL in the row reads as "hand"
  /** The owner threw the last map away and nothing has been drawn since: nothing is drawn unasked. */
  discarded: boolean;
  /** The newest drawing ended this way and no newer fact about the map exists. Null otherwise, and always null while drawing or approved. */
  ended: "out_of_fuel" | "recalled" | null;
  /** drawing only: the process that draws it is gone (its owner_pid is not this process and not alive). */
  stale: boolean;
  /** A drawing came back (docked) and neither a map nor a rejection was written for it, and it was not set aside since. */
  unrecorded: boolean;
  /** How many check rejections stand at the end of the map's history with nothing but each other after them. */
  rejectionsInARow: number;
};
export function mapView(g: Galaxy, systemId: string): MapView;

/** What the next drawing is told, read from the log since the last discard. */
export function mapHistory(g: Galaxy, systemId: string): {
  lastMap: { overview: string; streams: MapStream[] } | null;
  note: string | null; findings: string[]; questions: string[];
};

/** The decision kinds that are about a system's map and nothing else. */
export const MAP_DECISIONS: ReadonlySet<string>;   // approve_map, map_rejected, map_questions, map_failed, rate_limited

/** What clears a map's trouble without setting the map itself aside: every failed drawing is superseded and every pending map decision is resolved with `outcome`. Events only; the caller appends them in its own transaction. */
export function clearMapTrouble(g: Galaxy, systemId: string, outcome: string): NexusEvent[];

/** Set aside whatever stands short of approval. Events only; the caller appends them in its own transaction. */
export function setMapAside(g: Galaxy, systemId: string, outcome: "redrawn" | "discarded" | "by_hand", note?: string): NexusEvent[];

/** A pending main_tree_changed decision whose target is the system itself. */
export function pendingSystemTree(g: Galaxy, systemId: string): { id: number; reasoning: string } | undefined;

/** Fleet HQ's state line for a system's map. */
export function mapLine(view: MapView): string;
```

**`mapView`, exactly.** Let *voyages* be `voyages.mapBySystem`, *events* be `events.mapBySystem` as events, and *system* the `systems` row. A system that does not exist reads as status `none` with `map_from: "hand"`.

1. `system.map_event_id` is set → status `approved`: `streams`, `overview`, `edited`, `voyage_id` from that event (`events.byId`), `assigned` counted as described, `provider` from the voyage row when `voyage_id` names one.
2. Else the newest voyage is `launched` or `working` → status `drawing`: `voyage_id` and `provider` from it; `stale` from the `owner_pid` in its `voyage.launched` event (`events.byVoyage`), as `survey-state.ts` does it.
3. Else the **deciding fact** is the newest of these, by event id:
   - a `map.drawn` event → `ready` (`streams`, `overview`, `notes`, `voyage_id` from its payload);
   - a `map.rejected` event → `rejected` when its kind is `check`, `questions` when its kind is `questions` (`findings`, `voyage_id` from its payload);
   - a voyage whose status is `adrift` (its fact's id is the row's `last_event_id`) → `failed` (`voyage_id` it, `findings` `[<the reason from its report, or "unknown">]`);
   - a `map.set_aside` event → `none`.
   With no such fact the status is `none`.
4. `ended`: when the newest voyage's status is `out_of_fuel` or `recalled` and its `last_event_id` is greater than the deciding fact's id (or there is no deciding fact), `ended` is that status; the status itself stays what rule 3 gave.
5. `unrecorded`: the newest voyage whose status is `docked` has no `map.drawn` and no `map.rejected` event naming it in `payload.voyage_id`, and no `map.set_aside` event has an id greater than that voyage's `last_event_id`. Always false when approved.
6. `discarded`: the newest of *events* is a `map.set_aside` with outcome `discarded`, and no voyage has a `last_event_id` greater than that event's id. (A drawing sent later clears it.)
7. `note`: the `payload.note` of the newest `map.set_aside` with outcome `redrawn` that carries a non-empty note and comes after the last `map.set_aside` with outcome `discarded`; else null.
8. `rejectionsInARow`: walking *events* from the newest backwards, the number of `map.rejected` events of kind `check` before the first event that is anything else.
9. Fields a status does not use hold their empty value (`[]`, `null`, `false`, `0`). Payload values of the wrong type are read as empty, never thrown on (the style of `survey-state.ts`).

**`mapHistory`.** Only *events* after the last `map.set_aside` with outcome `discarded` count (all of them when there is none). `lastMap` is the newest `map.drawn` among them (its overview and streams), or null. `note` is as in rule 7. `findings` are those of the newest `map.rejected` of kind `check` among them, and `questions` those of the newest of kind `questions`, in both cases only when that rejection is newer than the newest `map.drawn` among them (a rejection the last map already answered is history); else `[]`.

**`clearMapTrouble(g, systemId, outcome)`** returns, in this order: `{ kind: "voyage.superseded", system_id, voyage_id, payload: {} }` for every map voyage of the system whose status is `adrift`, oldest first; then `{ kind: "decision.resolved", system_id, payload: { decision_id, outcome } }` for every pending decision with `target_kind === "system"`, `target_id === systemId` and a kind in `MAP_DECISIONS`, in id order. A `main_tree_changed` decision is never resolved here.

**`setMapAside(g, systemId, outcome, note?)`** returns `[]` when nothing stands, else `{ kind: "map.set_aside", system_id, payload: { outcome, ...(note is a non-empty string after trimming ? { note: <trimmed> } : {}) } }` followed by `clearMapTrouble(g, systemId, outcome)`. Something stands when: the view's status is `ready`, `rejected`, `questions` or `failed`; or `unrecorded` is true; or `ended` is not null; or `clearMapTrouble` returns at least one event; or `outcome === "redrawn"` (a redraw always records its note, whatever it sets aside). It is the caller's business not to call it while a map is being drawn or once one is approved.

**`pendingSystemTree`**: among `decisions.pendingByTarget` for the system id, the first whose kind is `main_tree_changed` and whose `target_kind` is `system`; `reasoning` is `""` when the column is NULL.

**`mapLine(view)`**, by status:

```text
approved, assigned === streams.length   map approved
approved, assigned <  streams.length    map approved, <assigned> of <streams.length> planets assigned
drawing                                 drawing the map (<provider>)
ready                                   map ready for approval
rejected                                map rejected: <findings[0]>            (no finding: "map rejected")
questions                               the orchestrator has questions: <findings[0]>   (none: "the orchestrator has questions")
failed                                  the drawing failed: <findings[0]>
none                                    no map yet
```

### Produced: `src/server/commands/system.ts`

Existing (current code; `createSystem` gained `byHand` in task 06):

```ts
export type HqView = { delivered: number; streams: number };
export function showSystem(g: Galaxy, systemId: string): { system: Row & { stopped: StopView | null; traffic_actions: TrafficAction[] }; hq: HqView; planets: PlanetView[] };
```

Produced:

```ts
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "discard_map";
/** What a person may do about the system's map right now, in this order: draw_map, redraw_map, approve_map, discard_map. */
export function mapActions(g: Galaxy, systemId: string): MapAction[];
export function showSystem(g: Galaxy, systemId: string): {
  system: …unchanged…; hq: HqView; planets: PlanetView[];
  map: MapView; map_actions: MapAction[];
  /** Fleet HQ's state line. */
  hq_line: string;
};
```

`mapActions`, with `view = mapView(g, systemId)`, *planets assigned* = the system's planets with `body_status === "assigned"`, and *half assigned* = `view.status === "approved" && view.assigned < view.streams.length`:
- A system that does not exist: `[]`.
- Under a ground stop covering the system (`stopCovering(g, { systemId })`): `["approve_map"]` when half assigned (finishing what was approved is allowed), else `[]`.
- `draw_map`: the status is `none`, `rejected`, `questions` or `failed`, or `drawing` with `stale`; **and** no planet is assigned; **and** the system's brief is not empty after trimming; **and** there is no `pendingSystemTree`.
- `redraw_map`: the status is `ready`, `rejected` or `questions`; and there is no `pendingSystemTree`.
- `approve_map`: the status is `ready`, or half assigned.
- `discard_map`: the status is `ready`, `rejected`, `questions` or `failed`; or the status is `none` and (`view.ended !== null`, or `view.unrecorded`, or a pending decision of a kind in `MAP_DECISIONS` targets the system).
- Nothing else is offered: no action while a live drawing is open, and none but finishing once a map is approved.

`hq_line`: `ground stop` when a stop covers the system; else `mapLine(view)` when no planet is assigned or the map is half assigned; else `<delivered> of <streams> streams delivered` (the two numbers of `hq`).

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first.
- Test worlds: `worldWithStreams([], { map: true })` from `tests/fixtures/waterfall.mjs` gives a galaxy with one system (`w.systemId`, title `Waterfall`, brief `fixture`), no planet assigned and `map_from` `orchestrator`; `w.g.db` is the database. Append events by hand with `append(w.g.db, { kind, system_id: w.systemId, voyage_id?, provider?, payload })` from `dist/db/events.js` (it returns the stored event with its `id`). `tests/db/migration-007.test.mjs` shows a map voyage launched, returned and ended by hand. A planet is assigned with `assignPlanet(w.g, { systemId, streamId, mission, territory: [], byHand: true })` from `dist/server/commands/assign.js`. A ground stop: `stopTraffic(w.g, { target: "system", id: w.systemId })` from `dist/server/commands/traffic.js`. A process id that is not alive: `2147483646`. A second system, for example one with an empty brief: `createSystem(w.g, { slug: "blank", title: "Blank", brief: "", byHand: false })` from `dist/server/commands/system.js` (it returns `{ systemId }`).
- Every test ends by checking that a rebuild leaves the projections byte-equal: `const before = dumpProjections(db); rebuild(db); assert.equal(dumpProjections(db), before)` (`dist/db/rebuild.js`), then `w.cleanup()`.
- `map-state.ts` reads the database only: no `fs`, no git, no config, no clock.
- SQL lives only in `src/db/statements.ts` (`tests/db/registry.test.mjs`); the statements listed above are enough, add none.
- No new dependencies. No real provider is called by any test.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/map-state.test.mjs" "tests/server/planet-state.test.mjs" "tests/server/traffic-reads*.test.mjs" "tests/server/survey-state.test.mjs"
```
The first Touch entry creates the new test file; the command also runs the existing tests of `showSystem` and its neighbours.

**Behavioral criteria** (each covered by a named test in `tests/server/map-state.test.mjs`; every line asserts the `mapLine` too):
1. A new system reads `none`: no voyage, no streams, `map_from` `orchestrator`, `discarded` false, line `no map yet`. A system created by hand reads `map_from` `hand`.
2. An open drawing reads `drawing` with its voyage id and provider, line `drawing the map (fake)`; `stale` is false for this process's pid and true for a dead `owner_pid`; after `voyage.event` (status `working`) it still reads `drawing`.
3. `map.drawn` reads `ready` with the streams in order, each with its stage (a → 1, b depending on a → 2, c depending on a and b → 3, a dependency missing from the map ignored), the overview and the notes; line `map ready for approval`.
4. `map.rejected` of kind `check` reads `rejected` with the findings, line `map rejected: <first>`; of kind `questions` reads `questions`, line `the orchestrator has questions: <first>`. `rejectionsInARow` counts 1, then 2 for two check rejections, and falls to 0 after a `map.drawn`, a questions rejection or a `map.set_aside`.
5. A drawing ended by `voyage.adrift` reads `failed` with the reason as its one finding, line `the drawing failed: <reason>`; a `map.drawn` appended later reads `ready` (the newer fact wins); a failed drawing that is newer than a waiting map reads `failed`.
6. `voyage.out_of_fuel` and `voyage.recalled` on the newest drawing leave the status what it was (`none` on a new system; `rejected` after a rejection) and set `ended`; a drawing launched after it clears `ended`.
7. `map.approved` reads `approved` with its streams and stages, overview and `edited`; with no planet assigned the line is `map approved, 0 of 2 planets assigned`; after one of the two streams' planets is assigned `assigned` is 1; after both the line is `map approved`. A planet assigned to a stream that is not in the map does not count.
8. A discard (`map.set_aside`, outcome `discarded`) after a waiting map reads `none` with `discarded` true; a drawing launched afterwards clears `discarded`, also once that drawing has ended.
9. A docked drawing with no `map.drawn` and no `map.rejected` naming it is `unrecorded`; it is not once either event names it, and not once a `map.set_aside` follows it.
10. `mapHistory`: after `map.drawn` M1 then a redraw note N then a check rejection F, it gives `lastMap` M1, `note` N, `findings` F, `questions` []; a rejection older than the newest map is left out; a questions rejection newer than the map gives `questions`; after a discard everything is empty; what is drawn after the discard counts again.
11. `clearMapTrouble` supersedes every failed drawing and resolves every pending map decision on the system with the given outcome, in that order, and leaves a `main_tree_changed` decision and another system's decisions alone; applied with `appendAll`, the view reads `none` and no decision of those kinds is pending.
12. `setMapAside`: on a waiting map it returns `map.set_aside` then the resolutions; on a new system with nothing standing it returns `[]` for `discarded` and for `by_hand`; for `redrawn` it always returns a `map.set_aside` carrying the trimmed note; with a blank note the payload has no `note` key; on a system whose newest drawing ran out of fuel `discarded` returns a `map.set_aside` (and the view then reads `discarded`).
13. `mapActions`, one assertion per situation: new system `["draw_map"]`; empty brief `[]`; live drawing `[]`; stale drawing `["draw_map"]`; ready `["redraw_map", "approve_map", "discard_map"]`; rejected and questions `["draw_map", "redraw_map", "discard_map"]`; failed `["draw_map", "discard_map"]`; out of fuel on a new system `["draw_map", "discard_map"]`; discarded `["draw_map"]`; approved and half assigned `["approve_map"]`; approved and fully assigned `[]`; a system with a planet assigned by hand and no map `[]`; a pending `main_tree_changed` on the system removes `draw_map` and `redraw_map`; under a ground stop `[]`, except `["approve_map"]` when half assigned.
14. `showSystem` returns `map`, `map_actions` and `hq_line`: `no map yet` for a new system; `ground stop` under a stop; the `mapLine` while the map is half assigned; `0 of 1 streams delivered` for a system with one planet assigned by hand; and its `hq` object still deep-equals `{ delivered, streams }` with no other key.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- No command that draws, records, approves, redraws or discards a map (task 08); no `prompts/map.md`.
- No scheduler, HTTP, CLI, snapshot or page change (tasks 09–11).
- Do not add a key to `HqView` or change `planetState` / `planetActions`.
- Do not read files, git, the config or the clock in `map-state.ts`.
- Do not update documentation.
- Do not fix unrelated failing tests or lint warnings — report them instead.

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

### A1 — 2026-12-05 — accepted deviation
- **Original sha256**: ca6aa7f2237fbf863394e91e23ce0c5184ce70455759cfe24d6fcc3554cba988
- **Verdict ref**: APPROVE, V1-MAP.07 (round 0 + FIX1), lanes-reviewer
- **Deviation**: `map-state.ts` carries none of the doc comments the Interfaces section shows on the `MapView` fields and the exported functions.
- **Reason accepted**: names, types and shapes are exactly as specified; comments are not behaviour. Restoring them is a minor for final review.
- **Affected paths**: src/server/commands/map-state.ts
- **Acceptance criteria**: unchanged

### A2 — 2026-12-05 — accepted deviation
- **Original sha256**: ca6aa7f2237fbf863394e91e23ce0c5184ce70455759cfe24d6fcc3554cba988
- **Verdict ref**: APPROVE, V1-MAP.07 (round 0 + FIX1), lanes-reviewer
- **Deviation**: the round-0 lines of the test file put several statements on one line.
- **Reason accepted**: the spec sets no formatting rule; the assertions are present and pass; FIX1 excluded reformatting.
- **Affected paths**: tests/server/map-state.test.mjs
- **Acceptance criteria**: unchanged

### A3 — 2026-12-05 — accepted deviation
- **Original sha256**: ca6aa7f2237fbf863394e91e23ce0c5184ce70455759cfe24d6fcc3554cba988
- **Verdict ref**: APPROVE, V1-MAP.07 (round 0 + FIX1), lanes-reviewer
- **Deviation**: `mapLine` for status `failed` with an empty `findings` prints `the drawing failed: unknown`; the spec gives only `the drawing failed: <findings[0]>`.
- **Reason accepted**: neutral necessity; unreachable through `mapView` (which always gives one finding) and the same word `mapView` uses for a missing reason.
- **Affected paths**: src/server/commands/map-state.ts
- **Acceptance criteria**: unchanged
