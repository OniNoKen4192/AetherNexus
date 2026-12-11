# TASK: course-state

## Meta
- **Task ID**: FRONTIER-COURSE.04
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.01, FRONTIER-COURSE.03 (both landed on the working branch)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Two read models, read from the log and the projections and writing nothing by themselves:
- `expedition-facts.ts`: the **facts** of a returned expedition (what landed and how, what was put back and why, splits, tokens per provider), and their plain-words text.
- `course-state.ts`: the state of the galaxy's **course** (`courseView`), its one-line summary (`courseLine`), what the next plotting must be told about what came before (`courseHistory`), and the event builders that clear a course's open decisions (`clearCourseTrouble`, `setCourseAside`), plus `pendingGalaxyTree`.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §7.4 and §7.6. A **course** is the orchestrator's proposal for the galaxy: changes to the frontier and, when none is out, the next expedition. The orchestrator **plots** it (a voyage of role `course`, for the galaxy: no system, no planet, no moon, no ship, id `galaxy/course/<round>`); the owner **sets** it, has it **plotted again**, or **discards** it. The commands that write the events below come in later tasks; this task only reads them, and its tests append them by hand, as `tests/server/map-state.test.mjs` does for the map. `src/server/commands/map-state.ts` is the pattern to follow throughout (`mapView`, `mapHistory`, `clearMapTrouble`, `setMapAside`, `pendingSystemTree`, `launchedAfter`): read it first.

Decisions the code cannot tell you:
- The five `course.*` events have no-op reducers (nothing is projected): everything about a course is read from `events.courseLog` and `voyages.courseAll`.
- A decision about the course sits on `target_kind: "galaxy"`, `target_id: ""` (the empty string). `decisions.pendingByTarget { target_id: "" }` finds them; filter on `target_kind === "galaxy"`.
- A galaxy-scoped event carries no `system_id`: `voyage.superseded` and `decision.resolved` for the course are written with `voyage_id` / payload only.
- Tokens are summed from the feed's `usage` events (`voyage.event` whose `payload.event.kind === "usage"`, with `payload.event.data.input_tokens` / `output_tokens`), not from a voyage's `cost` (that is dollars). The plan's line "summed from the returned voyages' cost" is superseded by the design.
- Vocabulary for anything a person reads: the orchestrator **plots** a course; the owner **sets** it, has it **plotted again**, **discards** it. Never draw, survey, chart, approve or propose for a course. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/expedition-facts.test.mjs` | create | first |
| `tests/server/course-state.test.mjs` | create | first |
| `src/db/statements.ts` | modify | add exactly the one statement `voyages.ofSystem` (below); change nothing that exists |
| `src/server/commands/expedition-facts.ts` | create | |
| `src/server/commands/course-state.ts` | create | |

### Do NOT touch
- Every existing test file and fixture (`tests/fixtures/**`, `tests/helpers.mjs`).
- `src/server/commands/frontier-state.ts`, `shakedown-state.ts`, `map-state.ts`, `course-apply.ts`, `frontier.ts`, `expedition.ts`, `src/db/reducers/**`, `src/db/events.ts`, `src/server/http/**`, `src/cli/**`, `web/**`, `src/server/scheduler/**`, `prompts/**`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/db/statements.ts
"events.courseLog":  "SELECT * FROM events WHERE kind IN ('course.requested','course.plotted','course.rejected','course.set','course.set_aside','expedition.set_out','expedition.returned') ORDER BY id"
"voyages.courseAll": "SELECT * FROM voyages WHERE role = 'course' ORDER BY rowid"   // columns: id, round, provider, status, report, last_event_id, …
"events.byVoyage" { voyage_id }, "events.byId" { id }, "events.kindSince" { kind, id }
"decisions.pendingByTarget" { target_id }          // rows: id, kind, target_kind, target_id, reasoning
"expeditions.byId" { id }, "expeditions.out", "expeditions.count"       // rows: id ("E-<n>"), status "out" | "returned", set_out_ts, returned_ts
"expeditionProspects.byExpedition" { expedition_id }                     // rows: prospect_id, put_back_event_id, put_back_note; in the expedition's order
"prospects.byId" { id }, "prospects.all"                                 // rows: id, title, purpose, sector_id, builds_on (JSON), status, system_id, expedition_id

// src/db/events.ts
export type NexusEvent = { kind: string; ts?: string; system_id?: string | null; voyage_id?: string | null; /* … */ payload: Record<string, unknown> };
export function rowToEvent(row): EventRow;          // as map-state.ts uses it

// src/validate/course-check.ts (types only)
export type CourseSector = { id: string; title: string; goal: string };
export type CourseProspect = { id: string; title: string; purpose: string; sector: string | null | undefined; buildsOn: string[] | undefined };

// src/server/lock.ts
export function pidAlive(pid: number, since?: string | number | null): boolean;   // pass the voyage.launched event's ts

// src/server/commands/via.ts
export type Via = "command" | "page" | "conversation";

// src/server/commands/frontier-state.ts
export function prospectState(g: Galaxy, id: string): "sighted" | "in_expedition" | "opened" | "landed" | "dropped" | null;

// src/server/commands/shakedown-state.ts
export function shakedownView(g: Galaxy, systemId: string): ShakedownView;   // .status ("passed" | "problems" | …), .findings: Finding[] (severity "blocking" | "note" | null, title)
export function landingView(g: Galaxy, systemId: string): LandingView;       // .status "landed", .landed_ts, .overruled: Finding[], .note: string | null
```

The course's events, as later tasks will write them (all without `system_id`):

```
voyage.launched   voyage_id "galaxy/course/<round>", provider, payload { role: "course", round, provider, worktree, owner_pid }
voyage.returned   payload { role: "course", report: { raw } }                       → voyage status "docked"
voyage.adrift     payload { reason, details? }                                      → voyage status "adrift"; report holds { adrift: { reason } } as for a map
course.requested  payload { round, asked_by: "owner" | "return", text?, note?, expedition_id? }     (written in the launch transaction, before voyage.launched)
course.plotted    payload { voyage_id, round, expedition_id?, facts?, debrief?, overview, sectors, prospects, drops, order, expedition, notes }
course.rejected   payload { voyage_id, kind: "check" | "questions", findings }
course.set        payload { voyage_id, expedition_id?, debrief?, overview, sectors, prospects, drops, order, expedition, edited }
course.set_aside  payload { outcome: "replotted" | "discarded", note? }
expedition.set_out payload { id, prospects, via }      expedition.returned payload { id }
```
`sectors` are `CourseSector[]`, `prospects` are `CourseProspect[]` as JSON (an undefined `sector` or `buildsOn` is an absent key and must read back as `undefined`; `sector: null` stays `null`); `expedition` is `{ prospects, why }` or `null`.

### Produced

```ts
// src/db/statements.ts — one new statement
"voyages.ofSystem": "SELECT v.id, v.provider FROM voyages v LEFT JOIN moons m ON m.id = v.moon_id LEFT JOIN planets p ON p.id = COALESCE(v.planet_id, m.planet_id) WHERE v.system_id = @system_id OR p.system_id = @system_id ORDER BY v.rowid"

// src/server/commands/expedition-facts.ts
export type ExpeditionFacts = {
  expedition_id: string; set_out: string; returned: string;                 // the expedition row's set_out_ts and returned_ts
  prospects: ({ id: string; title: string; outcome: "landed"; landed: string; shakedown: "passed" | "problems"; overruled: { finding: string; note: string }[]; notes: number }
            | { id: string; title: string; outcome: "put_back"; note: string })[];
  splits: { from: string; sighted: string; title: string }[];
  tokens: { provider: string; input: number; output: number }[];
};
export function expeditionFacts(g: Galaxy, expeditionId: string): ExpeditionFacts;
export function factsText(facts: ExpeditionFacts): string;

// src/server/commands/course-state.ts
export type CourseStatus = "none" | "plotting" | "ready" | "rejected" | "questions" | "failed" | "set" | "discarded";
export type CourseBody = { debrief: string; overview: string; sectors: CourseSector[]; prospects: CourseProspect[]; drops: string[]; order: string[]; expedition: { prospects: string[]; why: string } | null };
export type CourseView = {
  status: CourseStatus; voyage_id: string | null; round: number; provider: string | null;
  course: CourseBody | null; facts: ExpeditionFacts | null; notes: string[]; findings: string[];
  unrecorded: boolean; ended: string | null; stale: string | null;
  dead: boolean;
  debrief_due: string | null;
  counts: { sighted: number; changed: number; dropped: number; expedition: number };
};
export function courseView(g: Galaxy): CourseView;
export function courseLine(view: CourseView, opts: { rung: string }): string;
export function courseHistory(g: Galaxy): { text: string | null; note: string | null; lastCourse: CourseBody | null; findings: string[]; questions: string[]; askedBy: "owner" | "return" | null };
export const COURSE_DECISIONS: ReadonlySet<string>;      // set_course, course_rejected, course_questions, course_failed, rate_limited
export function clearCourseTrouble(g: Galaxy, outcome: string, via: Via): NexusEvent[];
export function setCourseAside(g: Galaxy, outcome: "replotted" | "discarded", via: Via, note?: string): NexusEvent[];
export function pendingGalaxyTree(g: Galaxy): { id: number; reasoning: string } | undefined;
```

**`expeditionFacts`** throws a plain `Error` (`expedition '<id>' has not returned`) for an expedition that is unknown or still out. Otherwise:
- `prospects`, in the expedition's order. A member with `put_back_event_id` set → `{ outcome: "put_back", note: put_back_note ?? "" }`. Else, when its system is landed → `outcome: "landed"`, `landed` = `landingView(...).landed_ts`, `shakedown` = `"passed"` when the landing overruled nothing, else `"problems"`, `overruled` = one `{ finding: <the finding's title>, note: <the landing's note ?? ""> }` per finding in `landingView(...).overruled`, `notes` = how many of `shakedownView(...).findings` have severity `"note"`. A member that is neither (cannot happen for a returned expedition) is left out.
- `splits`: every `prospect.sighted` event whose `payload.split_from` is one of the expedition's prospects and whose id is greater than the expedition's `expedition.set_out` event's: `{ from: split_from, sighted: payload.id, title: payload.title }`, in log order.
- `tokens`: for every member that has a system (landed or put back after opening), every voyage of `voyages.ofSystem`, every `usage` event of it; summed per provider (a missing count is 0); providers with nothing used are left out; sorted by provider.

**`factsText`**: plain lines a person and the orchestrator read: the expedition's id and its two dates (first ten characters), one line per prospect with its title and id and what happened (landed and when, whether the shakedown passed or the owner overruled findings, each overruled finding with the note, how many notes; or put back with the note), one line per split, one line of tokens per provider. No stored identifier: the text never contains a lowercase word joined by an underscore (`put_back`, `expedition_id`). The exact wording is yours.

**`courseView`**. `events` = `events.courseLog`; `voyages` = `voyages.courseAll`; the newest voyage is the last.
- `voyage_id`, `round`: the newest voyage's (null and 0 with none). `provider`: the newest voyage's while `plotting`, else the provider of the voyage the deciding record names, else null.
- **`plotting`**: the newest voyage is `launched` or `working`. `dead` is then `owner !== process.pid && !pidAlive(owner, <the launch event's ts>)` with `owner` from the `voyage.launched` payload; `dead` is false in every other status.
- Otherwise the **deciding record** is the newest (by event id) of: `course.plotted` → `ready`; `course.rejected` → `rejected` (kind `check`) or `questions` (kind `questions`), `findings` from the payload; `course.set` → `set`; a voyage that is `adrift` (at its `last_event_id`) → `failed`, `findings` = [the reason from its report, as `reportReason` in map-state.ts reads it]; `course.set_aside` → `discarded` when its outcome is `discarded` and no course voyage was launched after it (`launchedAfter`), else `none`. No record → `none`.
- `course`: for `ready` and `set`, the body read from the deciding event's payload (`debrief` and `overview` default `""`); else null. `facts`: the payload's `facts` for `ready` and `set` when it is an object, else null. `notes`: the payload's `notes` for `ready`, else `[]`.
- `ended`: `"out_of_fuel"` or `"recalled"` when the newest voyage has that status and its `last_event_id` is newer than the deciding record (or there is none); else null. The status is then whatever the deciding record says.
- `unrecorded`: the newest `docked` course voyage has no `course.plotted` / `course.rejected` naming it and no `course.set_aside` newer than its `last_event_id` (as `mapView`).
- `stale` (only for `ready`, else null): `expedition <id> has returned since this course was plotted` when an `expedition.returned` event is newer than the `course.plotted`; else `expedition <id> has set out since this course was plotted` when an `expedition.set_out` is newer and the course's `expedition` is not null. `<id>` is that event's `payload.id`; with several, the newest.
- `debrief_due`: the id of the newest expedition (`E-<expeditions.count>`) when it is `returned` and no `course.set` with an event id greater than its `expedition.returned` event's has `payload.expedition_id` equal to it; else null. Independent of the status and of any discard.
- `counts` (all 0 when `course` is null): `sighted` = prospect blocks whose id is not a row in `prospects` now; `changed` = prospect blocks whose id is; `dropped` = `drops.length`; `expedition` = the expedition block's prospect count or 0.

**`courseLine(view, { rung })`**, first match:
1. `plotting` → `plotting a course (<provider>)`
2. `ready` and `stale` → `a course is waiting but <stale>: plot it again or discard it`
3. `ready` → `a course is ready for you: <parts> (nexus course show)` with the parts `<n> new prospect(s)`, `<m> changed`, `an expedition of <k>`, comma-separated, each left out when its count is 0 (`1 new prospect`, `2 new prospects`); with no part left: `a course is ready for you (nexus course show)`
4. `rejected` → `course rejected: <first finding>`; `questions` → `the orchestrator has questions: <first finding>`; `failed` → `plotting the course failed: <first finding>`
5. `debrief_due` not null, status `none`, `set` or `discarded`, and `rung` is not `highways` → `expedition <id> has returned: plot a course when you like`
6. else `""`

**`courseHistory`** looks only at events after the newest `course.set_aside` with outcome `discarded`, and after the newest `course.set` (a set course closes the conversation): `text` = the `text` of the newest `course.requested` that has a non-empty one; `askedBy` = the newest `course.requested`'s `asked_by` (null with none); `note` = the newest `replotted` set-aside's non-empty note; `lastCourse` = the newest `course.plotted`'s body; `findings` = the newest check rejection's findings when it is newer than the newest plotted course; `questions` = the same for the newest questions rejection. Everything null / `[]` when there is nothing.

**`clearCourseTrouble(g, outcome, via)`** returns (appends nothing): one `{ kind: "voyage.superseded", voyage_id, payload: {} }` per course voyage that is `adrift`, then one `{ kind: "decision.resolved", payload: { decision_id, outcome, via } }` per pending galaxy decision whose kind is in `COURSE_DECISIONS`.

**`setCourseAside(g, outcome, via, note?)`** returns `[]` when nothing stands; else `[{ kind: "course.set_aside", payload: { outcome, note? } }, ...clearCourseTrouble(g, outcome, via)]` (`note` trimmed, left out when empty). Something stands when the status is `ready`, `rejected`, `questions` or `failed`, or `unrecorded`, or `ended` is not null, or `clearCourseTrouble` returned something, or the outcome is `replotted`.

**`pendingGalaxyTree`**: the pending `main_tree_changed` decision on the galaxy, `{ id, reasoning: reasoning ?? "" }`, or undefined.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`; the one new statement is given above, verbatim.
- Import rule: `expedition-facts.ts` imports only from `src/db/*`, `../galaxy.js`, `./frontier-state.js`, `./shakedown-state.js`. `course-state.ts` imports only from `src/db/*`, `src/validate/course-check.js` (types), `../galaxy.js`, `../lock.js`, `./via.js`, `./frontier-state.js`, `./shakedown-state.js`, `./expedition-facts.js`. Neither imports a command file, `dispatch.ts` or `map-state.ts` (copy the three small helpers you need).
- Both files only read: no `append`, `appendAll`, `appendSteps`, no git, no disk, no clock other than `pidAlive`.
- No hidden (non-enumerable) properties on any result.
- Tests import from `dist/`, append events by hand, and end by checking that `rebuild` leaves `dumpProjections` byte-equal (see `stable` in `tests/server/map-state.test.mjs`) and by `w.cleanup()`.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/server/expedition-facts.test.mjs" "tests/server/course-state.test.mjs" "tests/db/registry.test.mjs" "tests/server/map-state.test.mjs"
```
The first two files do not exist yet: creating them is this task's first step, and the command cannot run before they exist. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
Worlds: `worldWithStreams([])` from `tests/fixtures/waterfall.mjs`; `sight` / `sentWorld` from `tests/fixtures/frontier.mjs` where an expedition is needed. A course voyage is launched by appending `voyage.launched` with `voyage_id: "galaxy/course/<n>"`, `provider: "fake"`, payload `{ role: "course", round: n, provider: "fake", worktree: "wt", owner_pid: process.pid }` and no place.

`tests/server/expedition-facts.test.mjs`:
1. A returned expedition of three prospects — one landed after a shakedown with one blocking finding the owner overruled (with a note) and two findings of severity `note`; one put back with a note; and a `prospect.sighted` with `split_from` naming the first — with `usage` events on voyages of the landed system from two providers: `expeditionFacts` deep-equals the expected object (order of prospects, `shakedown: "problems"`, the overruled finding's title and the note, `notes: 2`, the split, tokens summed and sorted by provider). Build it with appended events (`prospect.opened`, `system.reviewed`, `system.landed`, `prospect.put_back`, `expedition.returned`), the way the frontier tests do.
2. A landing that overruled nothing reads `shakedown: "passed"`, `overruled: []`.
3. `expeditionFacts` throws for an unknown expedition and for one that is still out.
4. `factsText` holds each prospect's title, the put-back note, the overruled finding's title and its note, each provider's name, and matches no `/[a-z]_[a-z]/`.

`tests/server/course-state.test.mjs`:
5. A galaxy with no course event: status `none`, `voyage_id` null, `round` 0, `course` null, counts all 0, `courseLine` `""` at `manual` and at `highways`.
6. `plotting`: after a launch; line `plotting a course (fake)`; `dead` false for this process's pid and true for a launch whose `owner_pid` is a pid that is not running.
7. `ready`: a returned voyage and `course.plotted`; `course` deep-equals the body (a prospect with no `sector` key reads `sector: undefined`, one with `sector: null` reads null); `notes` from the payload; counts tell a new prospect from one already on record; the line for every combination of zero and non-zero parts, singular and plural.
8. Both `stale` reasons with their exact words and line; a course without an expedition block is not stale after an `expedition.set_out`.
9. `rejected` (check), `questions`, `failed` (a voyage set adrift), each with its findings and line.
10. `set`: a `course.set` after the plotted one; line `""` unless a debrief is due.
11. `discarded`: a discard with nothing launched after it; a launch after it reads `plotting`, and after that voyage ends `out_of_fuel` the status is `none` with `ended: "out_of_fuel"`.
12. `ended`: a ready course whose later plotting was recalled is still `ready` with `ended: "recalled"`.
13. `unrecorded`: a returned voyage with no record is `unrecorded: true`; with a `course.rejected` naming it, or a set-aside after it, false.
14. `debrief_due`: null while the expedition is out; its id once returned; still its id after a `course.set` without `expedition_id`; null after a `course.set` carrying it; the line `expedition E-1 has returned: plot a course when you like` at `manual` and `""` at `highways`.
15. `courseHistory`: the owner's text survives a rejection and a replot note; findings and questions only when newer than the last plotted course; after a discard, and after a `course.set`, everything is null / `[]`.
16. `clearCourseTrouble` returns a supersede for an adrift course voyage and a resolution for each pending galaxy decision of a course kind, and nothing for a decision on a system or for `main_tree_changed`; appending what it returns leaves no pending course decision.
17. `setCourseAside`: `[]` for `discarded` when nothing stands; the set-aside event first, with the trimmed note, when a course waits; `replotted` always writes one.
18. `pendingGalaxyTree` finds a pending `main_tree_changed` on the galaxy and ignores one on a system.
19. `tests/db/registry.test.mjs` and `tests/server/map-state.test.mjs` pass unedited.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Plotting, recording, setting or discarding a course; the prompt; HTTP, CLI, the snapshot, the page, the scheduler.
- Any reducer or projection for the course.
- Do not fix unrelated failing tests; report them.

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
- **Original sha256**: 740fa09dc7fc3f1f657ac28851cdaa4dfabd26d4dcb8ae437190cc9b16dd273f
- **Verdict ref**: FIX (review of round 0), FRONTIER-COURSE.04, lanes-reviewer
- **Deviation**: `courseLine` for a view with an empty `findings` list prints `course rejected` and `the orchestrator has questions` with no colon, and `plotting the course failed: unknown`.
- **Reason accepted**: the spec says nothing about an empty list; this is `mapLine`'s behaviour in `src/server/commands/map-state.ts`, the pattern the spec names, and it avoids a dangling colon or the word "undefined".
- **Affected paths**: `src/server/commands/course-state.ts`, `tests/server/course-state.test.mjs`
- **Acceptance criteria**: added — a test titled `a01: …` asserts the three lines (in the fix round's delta spec).
