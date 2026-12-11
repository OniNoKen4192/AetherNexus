# TASK: page-shakedown

## Meta
- **Task ID**: V1-LANDING.14
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.13
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The Bridge page shows a system's shakedown and lets the owner run it and land the system: pure helpers in `web/src/shakedown.ts`, a component `web/src/components/Shakedown.tsx` mounted under Fleet HQ's line, and the snapshot types. Function only: this page is temporary, so no styling work beyond the class names the neighbouring sections already use.

## Context
Design: `docs/superpowers/specs/2026-12-10-v1-landing-design.md` §10 (Bridge). A **shakedown** is the trial of a whole system once every stream has delivered: Fleet HQ takes in the galaxy, the server runs the suite, the orchestrator reads the system and reports findings (`blocking` or `note`). The owner then **lands** the system in the galaxy; blocking findings can be **overruled** with a note; a red suite never lands. With a pull request the system **awaits its merge**.

Decisions the code cannot tell you:
- The server decides what is on offer: `system.system_actions` (`shakedown`, `land`, `land_anyway`, `check_landing`). The page shows a button only for an offered action and never works the rule out again.
- The helpers are pure and are compiled alone by the test, without Preact and without any other page file except `types.ts` (as `tests/http/page-map.test.mjs` compiles `map.ts`). So `shakedown.ts` imports only from `./types`.
- Everything read from the snapshot is read defensively (a missing or malformed field gives a neutral value, never a throw), as `asMap` does.
- A person never reads a stored identifier: a status or reason with an underscore is shown through `labels.ts` or as the words given here.

Vocabulary for anything a person reads: Fleet HQ **runs** a shakedown; it **passes**, **finds problems** or **fails**; the owner **lands** a system and may **overrule** findings. Never review, inspect, audit, customs, clear, hold, pause or freeze. `freighter` and `carrier` are hull words in catalogue data only.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-shakedown.test.mjs` | create | criteria 1–8 |
| `web/src/shakedown.ts` | create | the pure helpers |
| `web/src/components/Shakedown.tsx` | create | the section |
| `web/src/components/SystemView.tsx` | modify | mount the section under Fleet HQ's line |
| `web/src/types.ts` | modify | the snapshot's new fields |

### Do NOT touch
- `src/**` — the server is done; if a field you need is not in the snapshot, STOP and report BLOCKED naming it
- `web/src/labels.ts`, `src/core/words.ts`, `tests/words-parity.test.mjs` — the shown words exist already; if one is missing, STOP and report BLOCKED naming it
- `web/src/map.ts`, `web/src/components/SystemMap.tsx`, `web/src/planets.ts`, `web/src/traffic.ts`, `web/src/store.ts`, `web/src/api.ts`, `web/src/style.css` — consume them as they are
- Every existing test, `tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`. They must keep passing unchanged.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// The snapshot (GET /api/snapshot), each entry of `systems` — the fields this task reads:
//   id: string; title: string | null; status: "open" | "landed" | "dropped"; hq_line: string;
//   shakedown: {
//     status: "none" | "ready" | "taking_in" | "suite" | "reading" | "passed" | "problems" | "suite_failed" | "galaxy_conflict" | "rejected" | "failed";
//     stale: boolean; round: number; hq_sha: string | null; galaxy_sha: string | null;
//     suite: { passed: boolean; exit_code: number | null; duration_ms: number; timed_out: boolean; command: string; tail: string } | null;
//     overview: string;
//     findings: { n: number; severity: "blocking" | "note" | null; title: string; where: string[]; what: string; implications: string; waysForward: string[]; recommended: string }[];
//     check_findings: string[];                       // why a reply was rejected
//     conflict: { path: string; kind: string }[];     // the files of a galaxy conflict
//     reason: string | null;                          // why it failed: a sentence, or a stored identifier
//     provider: string | null; voyage_id: string | null; owner_pid: number | null; started_ts: string | null;
//     refusal: string | null;                         // why a shakedown cannot run now
//   };
//   landing: { status: "none" | "awaiting_merge" | "landed"; via: "merge" | "pull_request" | null; url: string | null; number: number | null;
//              landed_ts: string | null; overruled: Finding[]; note: string | null };
//   system_actions: ("shakedown" | "land" | "land_anyway" | "check_landing")[];
// snapshot.landing: { via: "merge" | "pull_request"; branch: string; remote: string }
// snapshot.roles: { implement; review; plan; map; shakedown: string[] }
// snapshot.decisions: rows with id, kind, target_kind, target_id (a system's main-tree question has kind "main_tree_changed", target_kind "system")

// HTTP commands (POST /api/commands/<name>):
//   "shakedown.run" { systemId }                       -> 202 { voyageId } | 200 { result } | 409 { error }
//   "system.land"   { systemId, overrule?, note? }     -> 200 { result } | 409 { error }
//   "decision.answer" as the map's tree question uses it (see SystemMap.tsx)

// web/src/store.ts
//   b.run(name: string, body: Record<string, unknown>): Promise<{ ok: true; … } | { ok: false; message: string; details?: unknown }>
//   b.snapshot: Snapshot | null

// web/src/labels.ts — reasonText / parkReasonText and the status words; use what is exported there for a stored reason.

// web/src/components/SystemView.tsx:130 mounts the map section:
//   {systemMap !== null ? <SystemMap key={systemId} b={b} system={selected} map={systemMap} /> : headquarters !== null && <div className="system-hq">{headquarters}</div>}
// web/src/components/SystemMap.tsx is the model for a section with buttons, a note box, an error line and a tree question.
```

### Produced, in `web/src/shakedown.ts` (pure; imports only `./types`)

```ts
export function asShakedown(value: unknown): ShakedownView | null;     // null when it is not an object with a known status; every other field read defensively
export function asLanding(value: unknown): LandingView;                 // a malformed value reads as status "none"
export function systemActionsOf(system: Record<string, unknown>): SystemAction[];   // only the four known actions, in the server's order
export function shakedownButtons(system: Record<string, unknown>):
  { run: "Run shakedown" | "Run again" | null; land: "Land in the galaxy" | null; landAnyway: "Land anyway…" | null; check: "Check the pull request" | null };
export function shakedownCommand(action: SystemAction, systemId: string, note?: string): { name: string; body: Record<string, unknown> };
export function suiteSummary(view: ShakedownView): string | null;
export function findingRows(view: ShakedownView): { n: number; severity: "blocking" | "note"; title: string; where: string; what: string; implications: string; waysForward: string[]; recommended: string }[];
export function shakedownTrouble(view: ShakedownView): { heading: string; items: string[] } | null;
export function shakedownNeedsAttention(view: ShakedownView, landing: LandingView): boolean;
export function landingNote(landing: LandingView): string | null;
```

Rules:
- `shakedownButtons`: `run` is offered only when `system_actions` includes `shakedown`: `"Run shakedown"` when the view's status is `none` or `ready`, else `"Run again"`. `land` only when it includes `land`; `landAnyway` only when it includes `land_anyway`; `check` only when it includes `check_landing`. Everything is null when the actions are missing or malformed.
- `shakedownCommand`: `shakedown` → `shakedown.run { systemId }`; `land` and `check_landing` → `system.land { systemId }`; `land_anyway` → `system.land { systemId, overrule: true, note: <trimmed note> }`.
- `suiteSummary`: null without a suite; `suite passed in <n> s` / `suite failed in <n> s (exit <code>)` / `suite timed out after <n> s`; `<n>` is whole seconds, at least 1; a null exit code prints `(no exit code)`.
- `findingRows`: blocking findings first, then notes, each group in `n` order; a null severity reads as `note`; `where` joined by `, `.
- `shakedownTrouble`: `rejected` → `{ heading: "The shakedown's reply was rejected:", items: check_findings }`; `galaxy_conflict` → `{ heading: "The galaxy conflicts with Fleet HQ:", items: <path (kind)> }`; `failed` → `{ heading: "The shakedown failed:", items: [reason with underscores turned into spaces] }` (no items when the reason is null); else null.
- `shakedownNeedsAttention`: true for `problems`, `suite_failed`, `galaxy_conflict`, `rejected`, `failed`, for `passed` that is not stale (it waits for the owner to land it), and for a landing that awaits its merge; false for a landed system and otherwise.
- `landingNote`: `awaiting_merge` → `awaiting merge: <url>`; `landed` → `landed <the date part of landed_ts>` plus ` by pull request` when `via` is `pull_request`, plus `, <n> findings overruled: <note>` when any were (`1 finding`); `none` → null.

`web/src/types.ts` gains `Finding`, `SuiteView`, `ShakedownView`, `LandingView`, `SystemAction`; `Snapshot.roles` gains `shakedown: string[]` (optional, as newer fields there are); each system gains optional `shakedown`, `landing`, `system_actions`; `Snapshot` gains optional `landing`.

### The component `Shakedown({ b, system })`
Shown for a system whose shakedown reads (via `asShakedown`) and whose status is not `none`, or whose landing is not `none`. In this order: the buttons (disabled while a command of this section is running); the stale marker (`stale: Fleet HQ or the galaxy has moved since` when `stale`); the refusal as a muted line (`view.refusal`, only when it is not null, the status is not `taking_in`, `suite` or `reading`, and the landing's status is `none`); the landing note with the pull request's URL as a link (`target="_blank" rel="noreferrer"`, only for a URL that starts with `https://` or `http://`); the suite's summary and its output tail inside a collapsed `<details>`; the overview; each finding row (severity, title, where, what, implications, ways forward as a list, recommended); the trouble block; the system's main-tree question with its two answers, as `SystemMap` shows the map's; the last command's error. `Land anyway…` opens a note box and its confirm button is disabled until the note is not blank. A `shakedown.run` answered with a result (no round started) shows nothing special: the snapshot refresh carries the state.

Mounted in `SystemView.tsx` directly under the Fleet HQ block (the line that mounts `SystemMap` or the plain headquarters line), for the selected system, keyed by the system id.

## Constraints
- No new dependency; Preact and the hooks the page already uses.
- No new CSS file and no edit of `style.css`: reuse existing class names (`system-hq`, the map section's and the survey section's). Layout and looks are out of scope.
- `shakedown.ts` has no side effects and imports only types from `./types`.
- Text from the server (overview, findings, tail, refusals, URLs) is rendered as text, never as HTML.
- TypeScript strict as the page compiles it; no `any`.

## Acceptance

### Test command
```
npm test -- "tests/http/page-shakedown.test.mjs"
```
`tests/http/page-shakedown.test.mjs` is the first Touch entry and is created by this task. It compiles `web/src/shakedown.ts` and `web/src/types.ts` alone, the way `tests/http/page-map.test.mjs` compiles `map.ts`.

### Behavioral criteria
1. `asShakedown` returns null for a non-object and for an unknown status, and reads a view with missing fields as neutral values (`suite: null`, `findings: []`, `stale: false`, `refusal: null`); `asLanding` reads a malformed value as status `none`; `systemActionsOf` drops unknown actions and a non-array.
2. `shakedownButtons`: `Run shakedown` for `ready` with `shakedown` on offer; `Run again` for `passed`, `problems`, `suite_failed`, `rejected`, `failed`, `galaxy_conflict` with it on offer; nothing when it is not on offer (a ground stop, a round under way).
3. `Land in the galaxy` only with `land` on offer; `Land anyway…` only with `land_anyway` on offer; for a `suite_failed` system offering only `shakedown`, the only button is `Run again`; for a system awaiting a merge offering `check_landing`, the only button is `Check the pull request`; a landed system has none.
4. `shakedownCommand` gives the four bodies above; `land_anyway` trims the note.
5. `suiteSummary` gives the four forms above (passed, failed with a code, failed with a null code, timed out) and null without a suite.
6. `findingRows` orders blocking before notes and by `n`, reads a null severity as `note`, and joins `where`.
7. `shakedownTrouble` gives the three blocks and null otherwise; a `failed` reason `backend_failure` is shown as `backend failure`.
8. `shakedownNeedsAttention` and `landingNote` give the values above for each status, including a landing by pull request with one overruled finding and a note.

The component has no test of its own (the page has no component tests); `npm run build` must succeed with it mounted.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```
(it builds the whole tree, the page included)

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
