# TASK: course-page

## Meta
- **Task ID**: FRONTIER-COURSE.09
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.07 (landed on the working branch)
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The Bridge page shows the course and lets the owner act on it: the course's line, its text (the server's facts first, then the orchestrator's account and every change), and the four commands `Plot course…`, `Set course`, `Plot again…`, `Discard`.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §7.6. The snapshot already carries `course`, `course_actions` and `course_line` (Task 7); the HTTP commands are `course.plot { text? }`, `course.replot { note }`, `course.set {}`, `course.discard {}`. The pattern is the frontier's panel: pure helpers in `web/src/frontier.ts` tested by `tests/http/page-frontier.test.mjs` (which compiles the helper file and `types.ts` alone in a temporary folder), and `web/src/components/Frontier.tsx` for the component (its `run` helper, its busy flag, how it shows a refusal).

Decisions the code cannot tell you:
- The Bridge page is temporary: function only. No styling work beyond the class names the frontier panel already uses.
- `b.run(name, body)` adds `via: "page"` by itself; helpers return `{ name, body }` without it.
- An older server's snapshot has no `course` key: every helper must read that as a course with status `none`, no actions and an empty line.
- The page never edits a course's text (that is `nexus course show --out` and `nexus course set --file` in the terminal).
- Vocabulary for anything a person reads: the orchestrator **plots** a course; the owner **sets** it, has it **plotted again**, **discards** it. Never draw, survey, chart, approve or propose for a course. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-course.test.mjs` | create | first |
| `web/src/course.ts` | create | pure helpers; imports only `./types` |
| `web/src/types.ts` | modify | the course's types; `Snapshot` gains optional keys; `roles` gains `course?: string[]`; `planning` gains `max_prospects?: number` |
| `web/src/components/Course.tsx` | create | the panel |
| `web/src/App.tsx` | modify | `<Course b={b} />` first in the left column, before `<Frontier b={b} />` |

### Do NOT touch
- `web/src/frontier.ts`, `web/src/map.ts`, `web/src/labels.ts`, `web/src/api.ts`, every other component, `src/**`, `prompts/**`.
- Every existing test file and fixture.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (what the server sends), consumed as it is

```ts
// snapshot.course (CourseView in src/server/commands/course-state.ts)
{ status: "none" | "plotting" | "ready" | "rejected" | "questions" | "failed" | "set" | "discarded";
  voyage_id: string | null; round: number; provider: string | null;
  course: { debrief: string; overview: string;
            sectors: { id: string; title: string; goal: string }[];
            prospects: { id: string; title: string; purpose: string; sector?: string | null; buildsOn?: string[] }[];   // sector: absent = unchanged, null = none; buildsOn: absent = unchanged, [] = none
            drops: string[]; order: string[]; expedition: { prospects: string[]; why: string } | null } | null;
  facts: { expedition_id: string; set_out: string; returned: string;
           prospects: ({ id: string; title: string; outcome: "landed"; landed: string; shakedown: "passed" | "problems"; overruled: { finding: string; note: string }[]; notes: number }
                     | { id: string; title: string; outcome: "put_back"; note: string })[];
           splits: { from: string; sighted: string; title: string }[];
           tokens: { provider: string; input: number; output: number }[] } | null;
  notes: string[]; findings: string[]; unrecorded: boolean; ended: string | null; stale: string | null; dead: boolean; debrief_due: string | null;
  counts: { sighted: number; changed: number; dropped: number; expedition: number } }
// snapshot.course_actions: ("plot_course" | "replot_course" | "set_course" | "discard_course")[]
// snapshot.course_line: string
```

### Produced

```ts
// web/src/types.ts
export type CourseAction = "plot_course" | "replot_course" | "set_course" | "discard_course";
export type CourseView = /* the shape above */;
// Snapshot gains:  course?: CourseView;  course_actions?: CourseAction[];  course_line?: string;

// web/src/course.ts — pure, imports only "./types"
export function asCourse(value: unknown): CourseView;
export function courseActionsOf(snapshot: { course_actions?: unknown } | null): CourseAction[];
export function courseButtons(actions: CourseAction[]): { action: CourseAction; label: string }[];
export function plotCommand(text: string): { name: "course.plot"; body: { text?: string } };
export function replotCommand(note: string): { name: "course.replot"; body: { note: string } };
export function setCommand(): { name: "course.set"; body: {} };
export function discardCommand(): { name: "course.discard"; body: {} };
export function courseSummary(view: CourseView): string;
export function courseText(view: CourseView): string;
```

- **`asCourse`**: anything that is not an object with a string `status` gives the empty view (`status: "none"`, `voyage_id: null`, `round: 0`, `provider: null`, `course: null`, `facts: null`, `notes: []`, `findings: []`, `unrecorded: false`, `ended: null`, `stale: null`, `dead: false`, `debrief_due: null`, `counts` all 0). An object with a string `status` is returned with every missing or wrongly typed field replaced by that empty view's value (arrays must be arrays, `course` and `facts` objects or null, `counts` four numbers).
- **`courseActionsOf`**: the snapshot's `course_actions` filtered to the four known names, in the order given; `[]` for null, a missing key or a non-array.
- **`courseButtons`**: one entry per action in this fixed order, whatever order came in: `plot_course` → `Plot course…`, `set_course` → `Set course`, `replot_course` → `Plot again…`, `discard_course` → `Discard`.
- **`plotCommand(text)`**: the body is `{ text: <trimmed> }`, or `{}` (no `text` key) when the trimmed text is empty. **`replotCommand(note)`**: `{ note: <trimmed> }`.
- **`courseSummary(view)`**: the counts in words, comma-separated, each left out at 0: `<n> new prospect` / `<n> new prospects`, `<n> changed`, `<n> dropped`, `an expedition of <n>`; with none, `nothing changes`; `""` when `view.course` is null.
- **`courseText(view)`**: `""` when `view.course` is null. Otherwise these sections in this order, separated by one empty line, a section left out when it has nothing:
  1. the facts, when not null: `Expedition <id> set out <YYYY-MM-DD> and returned <YYYY-MM-DD>.`, then one line per prospect: `<title> (<id>) landed <YYYY-MM-DD>; the shakedown passed; <n> notes.` (or `the shakedown had findings overruled by the owner` for `problems`) or `<title> (<id>) was put back: <note>`; then per split `<title> (<sighted>) split from <from>.`; then per provider `<provider>: <input> input tokens, <output> output tokens.` (dates are the first ten characters of the stored time);
  2. `Debrief` on a line, then the debrief, when not empty;
  3. `Overview` on a line, then the overview;
  4. per sector: `Sector <id>: <title> — <goal>`;
  5. per prospect: `Prospect <id>: <title>`, then the purpose on the next line when not empty, then `Sector: <id>` (`Sector: none` for null; no line when absent), then `Builds on: <a, b>` (`Builds on: none` for `[]`; no line when absent);
  6. `Drop: <a, b>` when there are drops;
  7. `Order: <a, b>` when there is an order;
  8. `Expedition: <a, b>` and on the next line `Why: <why>` when there is an expedition;
  9. `The orchestrator also noted:` and one `- <note>` line each, when there are notes.

**`Course.tsx`** (`export function Course({ b }: { b: <the same prop type Frontier takes> })`): renders nothing when the snapshot is null. Otherwise a panel headed `Course` with: the snapshot's `course_line` when not empty; `courseSummary` and, in a `<pre>`, `courseText` when the view has a course; for status `rejected` / `questions` / `failed` the view's `findings` as a list; one button per `courseButtons` entry. `Plot course…` opens a text box (placeholder: what the course should be about) with `Send`, which may be sent empty; `Plot again…` opens a note box whose `Send` is disabled while the trimmed note is empty; `Set course` and `Discard` send at once. Each sends its command through `b.run(name, body)`; a refusal's message is shown in the panel the way `Frontier.tsx` shows one; buttons are disabled while a command is running.

## Constraints
- Preact + TypeScript as the rest of `web/src`; no new dependency; `web/src/course.ts` imports only `./types` (the test compiles those two files alone).
- No hidden (non-enumerable) properties.
- **One `test(...)` per numbered criterion** under Acceptance, its title starting with the number and a colon (`test("3: …"`), at the start of a line; never merge two criteria into one test, and assert every clause (whole objects and whole strings with `deepEqual` / `equal`). One statement per line. Thin tests are the usual reason this lane's work is sent back.
- The test compiles `web/src/course.ts` and `web/src/types.ts` as `tests/http/page-frontier.test.mjs` compiles its files (no `labels.ts`), with `tsc` from `process.cwd()/node_modules`.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const t=fs.readFileSync('tests/http/page-course.test.mjs','utf8').split(/\r?\n/).filter(l=>l.startsWith('test('));const miss=[1,2,3,4,5,6,7,8,9,10].filter(n=>t.some(l=>l.slice(6).startsWith(n+':'))===false);if(miss.length){console.error('no test titled: '+miss.join(' '));process.exit(1)}"
```
```
npm test -- "tests/http/page-course.test.mjs" "tests/http/page-frontier.test.mjs" "tests/words-parity.test.mjs"
```
`npm test` builds the page first (`vite build`, which type-checks `Course.tsx` and `App.tsx`), so a type error in the component fails this command. The test file does not exist yet: creating it is this task's first step. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the commands outside it.

### Behavioral criteria (`tests/http/page-course.test.mjs`)
1. `asCourse(undefined)`, `asCourse(null)`, `asCourse("x")` and `asCourse({})` each deep-equal the whole empty view as written under Interfaces.
2. `asCourse` passes a full view through unchanged (deep-equal to its input, for a `ready` view with a course, facts, notes and counts), and repairs a partial one: `{ status: "rejected", findings: "x", counts: null }` gives status `rejected`, `findings: []`, the zero counts and every other field of the empty view.
3. `courseActionsOf`: null, `{}`, `{ course_actions: "x" }` give `[]`; `{ course_actions: ["set_course", "bogus", "plot_course"] }` gives `["set_course", "plot_course"]`.
4. `courseButtons(["discard_course", "replot_course", "set_course", "plot_course"])` deep-equals the four entries in the fixed order with the four labels; `courseButtons([])` is `[]`; `courseButtons(["plot_course"])` is the one entry.
5. `plotCommand("  hello  ")` deep-equals `{ name: "course.plot", body: { text: "hello" } }`; `plotCommand("   ")` deep-equals `{ name: "course.plot", body: {} }` and its body has no `text` key (`Object.hasOwn`).
6. `replotCommand("  smaller ")` deep-equals `{ name: "course.replot", body: { note: "smaller" } }`; `setCommand()` deep-equals `{ name: "course.set", body: {} }`; `discardCommand()` deep-equals `{ name: "course.discard", body: {} }`.
7. `courseSummary`: counts `{ sighted: 2, changed: 1, dropped: 1, expedition: 2 }` give `2 new prospects, 1 changed, 1 dropped, an expedition of 2`; `{ sighted: 1, … 0 }` gives `1 new prospect`; all zero with a course gives `nothing changes`; a view with no course gives `""`.
8. `courseText` for a full view (facts with one landed prospect, one put back, one split and one provider's tokens; a debrief; an overview; one sector; two prospects, one with `sector: null` and `buildsOn: []`, one with neither key; drops; an order; an expedition; one note) equals the whole expected string, written out in the test line by line.
9. `courseText` puts the facts before the debrief and the debrief before the overview (index comparisons on the criterion-8 text), and leaves out what is empty: a view with only an overview and one prospect gives exactly `Overview\n<overview>\n\nProspect <id>: <title>\n<purpose>`.
10. `courseText` and `courseSummary` of a view with `course: null` are `""`, whatever `facts` holds; a landed prospect whose `shakedown` is `problems` reads `the shakedown had findings overruled by the owner`.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Editing a course's text on the page; a fuel line; `Send anyway`; any server change.
- Layout and looks beyond what the frontier panel already does.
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
