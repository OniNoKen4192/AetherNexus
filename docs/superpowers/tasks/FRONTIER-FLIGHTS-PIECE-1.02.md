# TASK: map-brief

## Meta
- **Task ID**: FRONTIER-FLIGHTS-PIECE-1.02
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-flights-piece-1.md
- **Depends on**: FRONTIER-FLIGHTS-PIECE-1.01 (the map's text reads a brief, a split suggestion and a prospect block) — landed
- **Estimated scope**: L (five source files, one concern; the plan keeps it whole because the brief is one path from prompt to column)
- **Model hint**: sol

## Objective
For a system that was opened from a prospect, the orchestrator's map reply must carry a brief; the brief is kept on the waiting map, shown and editable with it, approved with it, and on approval becomes the system's own brief. Maps of every other system behave exactly as before.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §6.1. A **prospect** is a system that was sighted and not yet opened; opening one creates a system whose `prospect_id` column names it and whose brief is, so far, only `<title>\n\n<purpose>`. From this task on, the orchestrator writes the real brief in the same reply as the map (a `=== BRIEF ===` block), and the owner's one map approval covers it.

Decisions the code cannot tell you:
- The map's text format is already extended (task .01, `src/validate/map-check.ts`, security-routed: read it, never edit it). `parseMap` returns `brief` (empty string when the text has no brief block); `mapCheck` needs `mode` and refuses a map without a brief in every mode but `plain`; `renderMap` writes the block when `brief` is not empty.
- The mode is decided by the server and never by the caller or the text: `plain` for a system with no `prospect_id`, `prospect` for one with it. A third mode, `split`, belongs to task .03, which will extend the function you write here: make it a small module-private function `modeOf(g, systemId)` in `map.ts`.
- In mode `plain` a brief block in a reply or a file is ignored: nothing is stored and `systems.brief` keeps the owner's text.
- The prospect's own title and purpose are never changed by a map.
- A reducer copies from the event only. An older `map.approved` event has no `brief`: replaying it must leave `systems.brief` alone.
- This task adds no event kind and no migration.

Vocabulary for anything a person reads: the orchestrator **writes** the brief and **draws** the map; the owner **approves**. Never, in any casing: `saga`, `epic`, `sprint`, `backlog` (`tests/wording.test.mjs`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/map-brief.test.mjs` | create | every criterion below |
| `prompts/map.md` | modify | three new placeholders; a `plain` prompt must read exactly as today |
| `src/server/commands/map.ts` | modify | `modeOf`, the prompt per mode, record, show, approve |
| `src/server/commands/map-state.ts` | modify | `MapView.brief`; `mapHistory().lastMap.brief` |
| `src/db/reducers/systems.ts` | modify | `map.approved` with a brief sets the system's brief |
| `src/db/statements.ts` | modify | add `systems.setBrief` only |

### Do NOT touch
- `src/validate/**` — task .01 (landed), security-routed. If something there seems wrong, STOP and report BLOCKED.
- `tests/fixtures/**`, `tests/helpers.mjs`, every existing test file — use the fixtures as they are (`mapReply` already takes `brief`).
- `src/server/commands/system.ts`, `src/server/commands/frontier-state.ts`, `src/server/commands/frontier.ts`, `src/server/commands/expedition.ts` — tasks .03 and .04, or consumed only.
- `src/server/http/**`, `src/cli/**`, `src/core/words.ts`, `web/**`, `src/server/scheduler/**` — tasks .05, .06, .07.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/validate/map-check.ts
export type MapStream = { id: string; mission: string; territory: string[]; dependsOn: string[]; provides: string };
export type MapSplit = { keep: string[]; reason: string };
export type MapProspect = { id: string; title: string; purpose: string; buildsOnThis: boolean };
export type ParsedMap = { status: "DRAWN" | "QUESTIONS" | null; overview: string; streams: MapStream[]; questions: string;
  brief: string; split: MapSplit | null; prospect: MapProspect | null; findings: string[]; blockFindings: string[]; noDependsOn: string[] };
// a ParsedMap built by hand (approveMap's re-check of the stored map) passes blockFindings: []
export type MapCheckInput = { maxStreams: number; takenStreams: string[]; tracked: string[]; unsurveyable: (streamId: string) => string | null;
  mode: "plain" | "prospect" | "split"; splitFrom?: { kept: string[]; patterns: string[] }; prospectTaken?: (id: string) => boolean };
export function parseMap(raw: string): ParsedMap;
export function mapCheck(parsed: ParsedMap, input: MapCheckInput): string[];   // mode "prospect" + empty brief → finding "the map has no brief"
export function renderMap(m: { status: "DRAWN" | "QUESTIONS"; overview: string; streams: MapStream[]; questions: string;
  brief?: string; split?: MapSplit | null; prospect?: MapProspect | null }): string;   // "=== BRIEF ===\n<brief>\n\n" before the overview when brief is not empty

// src/server/dispatch.ts
export function renderPrompt(templatePath: string, vars: Record<string, string>): string;   // {{name}} → vars[name]; an unknown name throws

// src/server/commands/map.ts (today)
function checkInput(g: Galaxy, systemId: string): MapCheckInput;     // passes mode: "plain" — this task makes it modeOf(g, systemId)
function mapPrompt(g: Galaxy, system: SystemRow, note: string | undefined): string;
function historyText(g: Galaxy, systemId: string, note: string | undefined): string;   // renders the last map with renderMap
export function recordMap(g: Galaxy, systemId: string, voyageId: string): MapResult;     // writes map.drawn { voyage_id, streams, overview, notes }
export function approveMap(g: Galaxy, input: { systemId: string; text?: string; via?: Via }): { systemId: string; streams: string[]; assigned: string[]; edited: boolean; finished: boolean };
export function showMap(g: Galaxy, systemId: string): string;

// src/db/statements.ts — read through g.db.get(name, params) / g.db.all(name, params)
//   "systems.byId" { id } → { id, title, brief, base_sha, map_event_id, status, prospect_id: string | null, … }
//   "prospects.bySystem" { system_id } → rows { id, title, purpose, sector_id, builds_on, … }
//   "systems.setMap" { id, event_id }       (what the map.approved reducer runs today)

// tests — see tests/server/prospect-open.test.mjs and tests/server/map.test.mjs for the patterns
// tests/fixtures/frontier.mjs
export function sight(w, id, extra = {});                          // title `Title <id>`, purpose `Purpose of <id>.`
export async function sentWorld(ids = ["p1", "p2"], patch);        // prospects sighted and an expedition sent
// dist/server/commands/expedition.js:  openProspect(g, { id })     dist/server/commands/system.js:  systemIdFor(prospectId)
// tests/fixtures/map.mjs
export function mapStream(id, { mission, territory, deps, provides, drop } = {});
export function mapReply({ status = "DRAWN", overview = "overview", streams = [], questions, brief, split, prospect } = {});
export function scriptMap(w, systemId, reply, name = `map-${systemId}`, extra = {});
// tests/fixtures/waterfall.mjs:  worldWithStreams([], { map: true }) → a world with one hand-made system the orchestrator maps (w.systemId)
// Capturing the prompt of a drawing (tests/server/map.test.mjs:44-48): wrap w.g.adapters.fake.dispatch and collect job.prompt for job.role === "map".
```

### Produced

```ts
// src/server/commands/map-state.ts
export type MapView = { /* everything it has today, plus: */ brief: string | null };
// "ready": the brief of the map.drawn event; "approved": the brief of the map.approved event; null when the event carries none, and in every other status.
export function mapHistory(g: Galaxy, systemId: string): { lastMap: { overview: string; streams: MapStream[]; brief: string | null } | null; note: string | null; findings: string[]; questions: string[] };

// src/server/commands/map.ts (module-private)
function modeOf(g: Galaxy, systemId: string): "plain" | "prospect" | "split";   // this task: "prospect" when systems.prospect_id is not null, else "plain"

// src/db/statements.ts
"systems.setBrief": "UPDATE systems SET brief = @brief WHERE id = @id"

// Event payloads (fields added; absent for mode "plain")
//   map.drawn    { voyage_id, streams, overview, notes, brief?: string }
//   map.approved { voyage_id, streams, overview, edited, brief?: string }
```

**The prompt.** `prompts/map.md` gains three placeholders: `{{work_label}}`, `{{brief_rules}}`, `{{brief_shape}}`.
- Mode `plain`: `work_label` = `Brief`, the other two are empty strings, and the rendered prompt is byte-for-byte what it is today for the same system (the existing prompt test in `tests/server/map.test.mjs` must pass unchanged).
- Mode `prospect`: `work_label` = `Purpose`; the text shown under it is the prospect's own purpose (from `prospects.bySystem`), and `Title:` is the prospect's title. `brief_rules` adds a rule section that says, in the prompt's own plain style: write a `=== BRIEF ===` block before the overview; it states what is to be built and why, what the code holds today (real paths and names), what is in and what is out, and what "done" means for someone who later reads the whole system; about a page; the owner approves it together with the map; a map without it is rejected. `brief_shape` adds the block to the "Your reply" example, before `=== OVERVIEW ===`.
- `historyText` passes the last map's brief to `renderMap`, so a later drawing sees the brief it wrote before.

**Recording.** `checkInput` passes `mode: modeOf(g, systemId)`. `recordMap` adds `brief: parsed.brief` to `map.drawn` when the mode is not `plain`.

**Showing.** `showMap` passes the view's brief to `renderMap` (nothing for a null brief).

**Approving.**
- Without a file: the brief is the view's; the re-check of the stored map passes it through (so a stored prospect map still passes rule 9).
- With a file (`text`): the file is parsed and checked in the system's mode, so a prospect map's file without a brief is refused with the existing message `the map in the file does not pass the map check: the map has no brief`. The approved brief is the file's. `edited` is also true when the file's brief differs from the view's (compare trimmed).
- `map.approved` carries `brief` when the mode is not `plain`.
- Finishing a half-assigned approval (the branch for status `approved`) is unchanged.

**The reducer.** `map.approved`: after `systems.setMap`, when `payload.brief` is a string that is not empty after trimming, run `systems.setBrief` with it. Otherwise the column is not written.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency.
- No SQL outside `src/db/statements.ts` (`tests/db/registry.test.mjs` enforces it).
- `map-state.ts` imports none of `map.ts`, `system.ts`, `dispatch.ts`, `frontier.ts`, `expedition.ts`.
- A reducer never reads the config, git, the disk or the clock, and never another table to decide what to write.
- Every existing map test passes unchanged; do not edit them.
- Tests import from `dist/` (`npm test` builds first), end by checking that `rebuild` leaves `dumpProjections` byte-equal and by `w.cleanup()` (see `finish` in `tests/server/prospect-open.test.mjs`). Any config patch a test passes keeps every role on the `fake` provider.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/server/map-brief.test.mjs" "tests/server/map.test.mjs" "tests/server/map-state.test.mjs" "tests/server/map-recovery.test.mjs" "tests/db/*.test.mjs"
```
`tests/server/map-brief.test.mjs` is the first Touch entry and is created by this task. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
World for 1–6: `const w = await sentWorld(["one"]); openProspect(w.g, { id: "one" }); const systemId = systemIdFor("one");` and map scripts written with `scriptMap(w, systemId, mapReply({ brief: "Build one.", streams: [mapStream("a")] }))`.
1. The prompt of a prospect's system contains `Purpose:`, the prospect's purpose `Purpose of one.` and `=== BRIEF ===`, and no unrendered `{{…}}`. The prompt of a hand-made system (`worldWithStreams([], { map: true })`) contains neither `Purpose:` nor `=== BRIEF ===`.
2. A drawn map keeps its brief: `drawMap` gives `outcome: "drawn"`; `mapView(...).brief === "Build one."`; the `map.drawn` event's payload has `brief: "Build one."`; `showMap` contains `=== BRIEF ===\nBuild one.`.
3. A reply without a brief is turned away: `outcome: "rejected"`, `kind: "check"`, findings include `the map has no brief`.
4. Approving sets the system's brief: after `approveMap`, the `systems.byId` row has `brief === "Build one."`, the `map.approved` payload has `brief: "Build one."`, the prospect row's `purpose` is still `Purpose of one.`, and `mapView(...).brief === "Build one."`.
5. An edited brief is an edit: `approveMap({ systemId, text })` with `showMap`'s text and the brief line changed gives `edited: true` and `systems.brief` is the changed text; the same text unchanged gives `edited: false`.
6. A file without a brief is refused: the shown text with its `=== BRIEF ===` block removed throws a `Refusal` whose message contains `the map has no brief`, and no `map.approved` event exists afterwards.
7. A hand-made system ignores a brief block: with `worldWithStreams([], { map: true })` and a reply that has `brief`, the map is drawn, `mapView(...).brief === null`, the `map.drawn` payload has no `brief` key, and after approval `systems.brief` is the system's original text.
8. A redraw is shown the brief it wrote: after a drawn prospect map, `redrawMap` with a note sends a prompt that contains `Build one.` under "What came before".
9. An older approval replays without touching the brief: append a `map.approved` event with no `brief` for a system (as `tests/server/map-state.test.mjs` builds events), run `rebuild`; `systems.brief` is unchanged.
10. After the approving scenario, `rebuild` leaves `dumpProjections` byte-equal.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Anything about a split: `split_choices`, `splitMap`, the `split` mode, the prospect block (tasks .03 and .04). Do not store `parsed.split` or `parsed.prospect`.
- HTTP, CLI, the page, the scheduler, documentation.
- Do not change what a hand-made system's map does, and do not edit existing tests to make them pass.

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

### A1 — 2026-12-11 — contract correction (controller's ruling; deviation 1 rejected as implemented)
- **Original sha256**: 3eaa4f30be46a31313e297d4fa2f797e54a6ce1f1783114352c8d7d5f943a310
- **Verdict ref**: FIX (round 1), FRONTIER-FLIGHTS-PIECE-1.02, lanes-reviewer
- **Deviation**: the spec asked for `mapHistory().lastMap: { overview; streams; brief: string | null }` and also for every existing map test to pass unchanged; `tests/server/map-state.test.mjs:160` deep-equals `lastMap` with no `brief` key, so both could not hold. The delegate hid the brief in a non-enumerable property; that is rejected.
- **Reason accepted**: the contract is `lastMap: { overview: string; streams: MapStream[]; brief?: string } | null` — `brief` is an ordinary own key, present only when the newest `map.drawn` event's payload carries a string brief, absent otherwise. The existing test passes unchanged and nothing is hidden.
- **Affected paths**: `src/server/commands/map-state.ts`, `src/server/commands/map.ts` (`historyText`), `tests/server/map-brief.test.mjs`
- **Acceptance criteria**: added — for a prospect's drawn map `Object.keys(lastMap)` holds `brief` and its value is the drawn brief; for a hand-made system's drawn map `lastMap` has no `brief` key.

### A2 — 2026-12-11 — spec error repaired by the controller
- **Verdict ref**: FIX (round 1), FRONTIER-FLIGHTS-PIECE-1.02, lanes-reviewer
- **Deviation**: criterion 3 (a prospect's map without a brief is rejected) turned `tests/server/prospect-open.test.mjs:172` and `tests/e2e/frontier.test.mjs:46` red: both draw a prospect's map through `drawnWorld` in `tests/fixtures/map.mjs`, whose reply had no brief, and the spec forbade `tests/fixtures/**`.
- **Reason accepted**: the fixture, not the behaviour, was out of date. The controller changed `drawnWorld` to send a brief (a hand-made system ignores the block), in the worktree, outside the delegate's Touch list.
- **Affected paths**: `tests/fixtures/map.mjs` (controller only)
- **Acceptance criteria**: added — `tests/server/prospect-open.test.mjs` and `tests/e2e/frontier.test.mjs` pass.
