# TASK: bridge-map-at-fleet-hq

## Meta
- **Task ID**: V1-MAP.11
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: V1-MAP.10
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The Bridge page shows a system's map at Fleet HQ: what Fleet HQ is doing, the waiting map by stage, the buttons to draw, approve, redraw with a note and discard, and the main-tree question of a drawing. The header's rung selector offers `highways`, a new system can be created "by hand", and a planet assigned by hand can say what it provides.

## Context
A system's **map** is the cut of its brief into streams. The orchestrator at Fleet HQ **draws** it; the owner **approves** it (one planet per stream is then assigned), has it **redrawn** with a note, or **discards** it. The server side is landed: each system in `GET /api/snapshot` carries `map`, `map_actions`, `hq_line` and `waiting_on_fuel`, and the commands `map.draw`, `map.redraw`, `map.approve`, `map.discard` exist (`src/server/http/commands.ts`). This task is the page only. The page (`web/`, Preact + Vite) never imports from `src/`; it re-declares what it reads in `web/src/types.ts` and keeps its logic in pure helper modules that a test compiles alone with `tsc` (see `web/src/planets.ts` and `tests/http/page-survey.test.mjs`: follow that pattern for `web/src/map.ts`). The closest existing piece is a planet's survey: `surveySection` in `planets.ts` and `components/PlanetSurvey.tsx`. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary (review enforces it; `tests/wording.test.mjs` enforces `freighter` / `carrier` for `web/src/`): the orchestrator **draws** the map; the owner **approves**, has it **redrawn**, **discards**; a drawing **fails**. In any text on the page never say survey, chart, adrift, planned, hold or pause of a map or of Fleet HQ.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-map.test.mjs` | create | criteria 1–9 |
| `web/src/map.ts` | create | pure helpers; imports only types from `./types` |
| `web/src/components/SystemMap.tsx` | create | the map at Fleet HQ |
| `web/src/types.ts` | modify | `MapStreamView`, `MapView`, `MapAction`; the snapshot's new fields |
| `web/src/components/SystemView.tsx` | modify | renders `SystemMap` where the Fleet HQ line is today |
| `web/src/components/Header.tsx` | modify | the rung selector offers `highways` |
| `web/src/components/NewSystem.tsx` | modify | checkbox → `byHand` |
| `web/src/components/Assign.tsx` | modify | optional "provides" field on `AssignStream` |
| `web/src/planets.ts` | modify | `decisionTarget` reads a system's decision |
| `web/src/components/Decisions.tsx` | modify | a system's decision row selects the system |
| `web/src/style.css` | modify | styles for the map section |

### Do NOT touch
- `src/**` — landed; the page is the only thing that changes
- Every existing test, including `tests/http/page-*.test.mjs` — they must keep passing unchanged (several pin exact copy and source patterns of `Header.tsx`, `planets.ts`, `Decisions.tsx`: read `page-rung.test.mjs`, `page-rung-pending.test.mjs` and `page-planets.test.mjs` before editing those files). If one fails, STOP and report BLOCKED naming the file and line.
- `web/src/traffic.ts`, `web/src/store.ts`, `web/src/api.ts`, the other components
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Consumed: what the server sends (current code)

```ts
// each entry of snapshot.systems, beside id, title, brief, hq { delivered, streams }, planets, stopped, traffic_actions:
map: {
  status: "none" | "drawing" | "ready" | "rejected" | "questions" | "failed" | "approved";
  voyage_id: string | null; provider: string | null;
  streams: { id: string; mission: string; territory: string[]; dependsOn: string[]; provides: string | null; stage: number }[];   // ready and approved
  overview: string | null; findings: string[];   // rejected: the check's findings; questions: the questions; failed: the reason
  notes: string[];                               // what the orchestrator also noted on a drawn map
  note: string | null; edited: boolean; assigned: number; map_from: "orchestrator" | "hand";
  /* more fields the page does not read */
};
map_actions: ("draw_map" | "redraw_map" | "approve_map" | "discard_map")[];
hq_line: string;        // "no map yet", "drawing the map (<provider>)", "map ready for approval", "map approved, 1 of 3 planets assigned",
                        // "map rejected: …", "the orchestrator has questions: …", "the drawing failed: …", "waiting on <provider> fuel", "ground stop", "2 of 3 streams delivered"
waiting_on_fuel: { provider: string; reason: string; until?: string } | null;
// snapshot.roles.map: string[];  snapshot.planning: { max_streams: number };
// snapshot.decisions: rows { id, kind, target_kind, target_id, reasoning, … }; a drawing's main-tree question is kind "main_tree_changed", target_kind "system", target_id the system id

// commands (POST /api/commands/<name>): map.draw { systemId }; map.redraw { systemId, note }; map.approve { systemId }; map.discard { systemId };
//   decision.answer { decisionId, answer: "mine" | "not_mine" }; system.create { …, byHand?: boolean }; planet.assign { …, provides?: string };
//   config.automation { level } accepts "highways".
// A refused command: b.run(name, body) resolves { ok: false, message, details? }; for map.approve `details.findings` may be a string[].
```

### Produced: `web/src/types.ts`

`MapStreamView`, `MapView` (the fields above that the page reads), `MapAction`; `Snapshot.roles` gains `map: string[]`; `Snapshot` gains `planning?: { max_streams: number }`; each system gains `map?: MapView; map_actions?: MapAction[]; hq_line?: string; waiting_on_fuel?: FuelWait | null`.

### Produced: `web/src/map.ts` (pure; no Preact import)

```ts
export function asMap(value: unknown): MapView | null;                     // null unless an object with a known status and a streams array; malformed streams are dropped
export function mapActionsOf(system: Record<string, unknown>): MapAction[]; // the known actions of `map_actions`, in the order sent
export function mapHeading(hqLine: unknown): string | null;                // "Fleet HQ — <line>"; null when hqLine is not a non-empty string
export function mapStages(map: MapView): { label: string; streams: MapStreamView[] }[];   // "Stage 1", "Stage 2", … ascending; streams keep their order
export function mapButtons(actions: MapAction[], map: MapView): { action: MapAction; label: string; needsNote: boolean }[];
export function mapCommand(action: MapAction, systemId: string, note?: string): { name: string; body: Record<string, unknown> };
export function mapNeedsAttention(map: MapView): boolean;                  // ready, rejected, questions, failed
export function mapTrouble(map: MapView): { heading: string; items: string[] } | null;
export function mapTreeQuestion(decisions: Record<string, unknown>[], systemId: string): number | null;   // the id of the system's pending main_tree_changed decision
export function refusalFindings(details: unknown): string[];               // details.findings when it is an array of strings, else []
```

- `mapButtons`, in the order of `actions`: `draw_map` → `Draw map` when the status is `none`, `Draw again` when it is `rejected`, `questions` or `failed`; `approve_map` → `Approve`, or `Finish assigning` when the status is `approved`; `redraw_map` → `Redraw…` with `needsNote: true`; `discard_map` → `Discard`. Every other `needsNote` is false.
- `mapCommand`: `draw_map` → `{ name: "map.draw", body: { systemId } }`; `redraw_map` → `{ name: "map.redraw", body: { systemId, note } }` (the note trimmed); `approve_map` → `map.approve`; `discard_map` → `map.discard`.
- `mapTrouble`: `rejected` → heading `The map was rejected:` with the findings; `questions` → `The orchestrator has questions:` with them; `failed` → `The drawing failed:` with them; else null.

### Produced: `web/src/components/SystemMap.tsx` and its place

`SystemMap({ b, system })` is rendered by `SystemView` in place of today's Fleet HQ line (`.system-hq`) whenever the selected system's `map` reads (`asMap` non-null); when it does not (an older server), today's line stays. It shows, top to bottom:

1. The heading `mapHeading(system.hq_line)` and beside it the buttons of `mapButtons`. A heading whose map needs attention carries the class the survey section uses for attention.
2. A main-tree question (`mapTreeQuestion` non-null): the text `The main tree changed while the map was drawn. Was that you?` with the buttons `That was me` and `Not me` (they send `decision.answer` with `mine` / `not_mine`, as `ActionBar.tsx` does for a moon).
3. `mapTrouble`: its heading and a list of its items.
4. While the status is `ready`, or `approved` with `assigned` below the number of streams: the overview (in a `<pre>`), then per stage a heading and per stream its id, its mission, `territory: <globs joined ", ">`, `builds on: <ids joined ", ">` when it depends on any, `provides: <text>` when it provides anything; then, when there are notes, `The orchestrator also noted:` and a list.
5. Once approved and fully assigned: a closed `<details>` with the summary `The map` holding the overview only.
6. `Redraw…` opens a note box (a textarea) with `Send` and `Cancel`; `Send` is disabled while the trimmed note is empty; sending runs `map.redraw` with the note and closes the box when it is accepted.
7. A refused command shows its message, and under it the `refusalFindings` as a list. Buttons are disabled while a command of this section is running.

Nothing else moves: the planets by stage stay below as today.

### Produced: the other components

- `Header.tsx`: a fourth selectable option, value `highways`, text `highways — the server also draws the map of a new system; you approve it`. The disabled extra option stays for `autopilot` only. Raising to `highways` with deliveries ready asks the same inline confirmation as `roundabout`, with the copy `Raising to highways sends ` + the count + the same endings, and `Raise` sends the level that was chosen. Every exact string `tests/http/page-rung.test.mjs` pins stays in the bundle unchanged.
- `NewSystem.tsx`: a checkbox labelled `I will assign the planets myself`; checked → `byHand: true` in `system.create` (the key is absent when unchecked); cleared with the rest of the form.
- `Assign.tsx` (`AssignStream`): an optional field labelled `provides`; a non-empty trimmed value is sent as `provides` in `planet.assign` (absent otherwise).
- `planets.ts`: `decisionTarget` gains a third result, `{ kind: "system"; systemId: string }`, for `target_kind === "system"` (the other two results unchanged). `Decisions.tsx`: such a row shows the system id followed by ` map` and a click selects the system (`b.selectSystem`).

## Constraints
- TypeScript, Preact; no new dependencies. The page never imports from `src/`.
- `web/src/map.ts` must compile alone with `./types` (the test copies the two files into a temporary directory and runs `tsc`, exactly as `tests/http/page-survey.test.mjs` does for `planets.ts`); it imports nothing else.
- Tests are `node --test` `.mjs` files; `npm test` builds the server and the page bundle (`dist/web`) first.
- No `confirm(` and no `alert(`: confirmations and note boxes are inline.
- Every clause of every behavioural criterion is an assertion in the named test file: before reporting, walk the criteria one by one against the tests, and list any clause left unasserted under DEVIATIONS. One statement per line in the tests.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test commands (each must exit 0; run them one after the other):**
```bash
npm test -- "tests/http/page-map.test.mjs"
```
```bash
npm test -- "tests/http/page-*.test.mjs"
```
The first Touch entry creates the new test file.

**Behavioral criteria** (each covered by a named test in `tests/http/page-map.test.mjs`):
1. `asMap` reads a snapshot map and returns null for a malformed one (not an object, an unknown status, streams not an array); `mapActionsOf` keeps only known actions.
2. `mapHeading` gives `Fleet HQ — map ready for approval`, and null for a missing line.
3. `mapStages` groups streams by stage in ascending order with the labels `Stage 1`, `Stage 2`.
4. `mapButtons`, one case per status: `none` + `draw_map` → `Draw map`; `rejected`, `questions`, `failed` + `draw_map` → `Draw again`; `ready` → `Approve`, `Redraw…` (needs a note), `Discard`; `approved` + `approve_map` → `Finish assigning`; no actions → no buttons.
5. `mapCommand` builds `map.draw`, `map.redraw` with the trimmed note, `map.approve`, `map.discard`, each with the system id.
6. `mapNeedsAttention` is true for `ready`, `rejected`, `questions`, `failed` and false for the rest; `mapTrouble` gives the three headings with their items and null otherwise.
7. `mapTreeQuestion` finds the system's `main_tree_changed` decision and ignores a moon's, a planet's and another system's; `refusalFindings` reads `details.findings` and gives `[]` for anything else.
8. `decisionTarget` (compiled from `planets.ts` as `page-planets.test.mjs` compiles it) returns `{ kind: "system", systemId }` for a system's decision and its two existing results unchanged.
9. The built page bundle (`dist/web/assets/*.js`) contains the exact copy: `The orchestrator also noted:`, `Draw map`, `Draw again`, `Finish assigning`, `Redraw…`, `The map was rejected:`, `highways — the server also draws the map of a new system; you approve it`, `Raising to highways sends `, `I will assign the planets myself`, `map.redraw`; and the sources of `Header.tsx` and `SystemMap.tsx` contain no `confirm(` and no `alert(`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Any server change; editing the map's text on the page (the owner edits a file and runs `nexus map approve --file`).
- The role order of `map` in the Routing panel.
- Images, animation, a new layout for the page.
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
- **Original sha256**: d108eca2075bd55b45873655b1e601fdac94263e4f02f094e2de665842caeb0b
- **Verdict ref**: FIX (round 0), V1-MAP.11, lanes-reviewer
- **Deviation**: `SystemMap` takes `{ b, system, map }`; `SystemView` reads the map once with `asMap(selected.map)` and passes it. The spec says `SystemMap({ b, system })`.
- **Reason accepted**: `SystemView` must call `asMap` anyway to choose between the section and the older line; passing the result avoids reading it twice and a null case inside the component. No other caller exists.
- **Affected paths**: web/src/components/SystemMap.tsx, web/src/components/SystemView.tsx
- **Acceptance criteria**: unchanged

### A2 — 2026-12-05 — accepted deviation
- **Original sha256**: d108eca2075bd55b45873655b1e601fdac94263e4f02f094e2de665842caeb0b
- **Verdict ref**: FIX (round 0), V1-MAP.11, lanes-reviewer
- **Deviation**: the attention class is on the section (`system-map attention`), not on the heading element; the stylesheet colours the heading through `.system-map.attention > .system-map-heading`.
- **Reason accepted**: it is how `PlanetSurvey.tsx` carries attention (`planet-survey attention` on the container), and the heading still reads as needing attention.
- **Affected paths**: web/src/components/SystemMap.tsx, web/src/style.css
- **Acceptance criteria**: unchanged

### A3 — 2026-12-05 — accepted deviation
- **Original sha256**: d108eca2075bd55b45873655b1e601fdac94263e4f02f094e2de665842caeb0b
- **Verdict ref**: FIX (round 0), V1-MAP.11, lanes-reviewer
- **Deviation**: `mapTreeQuestion` selects by kind, target_kind and target_id and checks no status; no test asserts "pending".
- **Reason accepted**: the snapshot's `decisions` is the statement `decisions.pending` (`WHERE status = 'pending'`), so every row the page sees is pending; a status check on the page would be dead code.
- **Affected paths**: web/src/map.ts, tests/http/page-map.test.mjs
- **Acceptance criteria**: criterion 7 reads "finds the system's `main_tree_changed` decision among the snapshot's (pending) decisions"; the rest unchanged
