# TASK: course-surface

## Meta
- **Task ID**: FRONTIER-COURSE.07
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.04, .05, .06 (all landed on the working branch)
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The course gets its surface: five commands over HTTP, five in the terminal, and the reads (the snapshot and `nexus status`) carry the course, what the owner may do with it, and its one line.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §7.5–7.6. The functions exist (`src/server/commands/course.ts`: `plotCourse`, `replotCourse`, `setCourse`, `discardCourse`, `showCourse`, `courseRefusal`; `course-state.ts`: `courseView`, `courseLine`, `courseHistory`); this task only exposes them. The map's surface is the pattern: `map.draw` / `map.redraw` / `map.approve` / `map.discard` / `map.show` in `src/server/http/commands.ts`, `case "map …"` and `mapLines` in `src/cli/run.ts`, `tests/http/map-commands.test.mjs`, `tests/cli/map.test.mjs`. Where this spec is silent, do what the map does.

Decisions the code cannot tell you:
- A course belongs to the galaxy, so no command takes an id. A flight started over HTTP is tracked by the runner under the key `"galaxy"` (`runner.start("galaxy", …)`).
- `snapshot.roles.course` and the `config.roles` validator already know the role `course`; `snapshot.planning` does not yet carry `max_prospects`.
- For `course plot`, `--note` and `--file` are two ways to give the **owner's text** (what the course should be about); for `course replot`, `--note` is the note. For `course set`, `--file` is the edited course.
- Vocabulary for anything a person reads: the orchestrator **plots** a course; the owner **sets** it, has it **plotted again**, **discards** it. Never draw, survey, chart, approve or propose for a course. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/course-commands.test.mjs` | create | first |
| `tests/cli/course.test.mjs` | create | first |
| `src/server/commands/query.ts` | modify | `courseActions`, the snapshot's and the status's new keys |
| `src/server/http/commands.ts` | modify | the five commands |
| `src/cli/run.ts` | modify | the five commands, the usage text, `status` |
| `src/cli/format.ts` | modify | `courseLines`, `courseSetLine` |

### Do NOT touch
- `src/server/commands/course.ts`, `course-state.ts`, `course-apply.ts`, `expedition-facts.ts`, `src/server/http/server.ts`, `runner.ts`, `auth.ts`, `src/server/scheduler/**`, `src/core/words.ts`, `web/**`, `prompts/**`, `src/db/**`.
- Every existing test file and fixture. In particular `tests/http/reads.test.mjs`, `tests/http/commands.test.mjs` and `tests/cli/cli.test.mjs` must pass unedited: if a new snapshot or status key breaks a whole-object comparison there, STOP and report BLOCKED with the assertion.
- Any file not listed under Touch.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/server/commands/course.ts
export type CourseResult =
  | { outcome: "plotted"; voyageId: string; decisionId: number; counts: { sighted: number; changed: number; dropped: number; expedition: number }; notes: string[]; flew?: boolean }
  | { outcome: "rejected"; voyageId: string; kind: "check" | "questions"; findings: string[]; decisionId: number | null }
  | { outcome: "failed" | "out_of_fuel" | "recalled"; voyageId: string; reason: string }
  | { outcome: "tree_question"; voyageId: string; decisionId: number };
export function plotCourse(g, input: { text?; note?; provider?; override?; via?; askedBy?; onEvent?; signal?; onLaunched?; timeoutMs?; recallPollMs? }): Promise<CourseResult>;
export function replotCourse(g, input: { note: string; text?; provider?; override?; via?; onEvent?; signal?; onLaunched? }): Promise<CourseResult>;
export function setCourse(g, input: { text?: string; via?: Via }): { edited: boolean; sectors: string[]; sighted: string[]; amended: string[]; dropped: string[]; ordered: boolean; expedition?: { id: string; prospects: string[] } };
export function discardCourse(g, input: { via?: Via }): { discarded: true };
export function showCourse(g): string;
export function courseRefusal(g, opts?: { replot?: boolean }): string | null;

// src/server/commands/course-state.ts
export function courseView(g): CourseView;     // status: "none" | "plotting" | "ready" | "rejected" | "questions" | "failed" | "set" | "discarded"; stale; debrief_due; unrecorded; ended; …
export function courseLine(view: CourseView, opts: { rung: string }): string;

// src/server/http/commands.ts — the table COMMANDS: { fields, run(g, runner, input) }; field helpers s(optional?), boolean(optional?), strings();
//   every command accepts `via`; flight commands are listed in runCommand so a launch answers 202 { voyageId }.
// src/server/commands/query.ts — snapshot(g, …): Snapshot; status(g, systemId?); effectiveRung(level); chooseProvider is already imported there.
// src/cli/run.ts — dispatch(g, pos, o, out); helpers need(value, name), interruptible(fn); textOrFile(text, file, what) is typed for "mission" | "purpose" and has its own wording, so read the course's `--note` / `--file` with a small reader of its own giving exactly the messages below; options o.note, o.file, o.out, o.provider, o.override, o.refuel; the list of first words; USAGE.
```

### Produced

```ts
// src/server/commands/query.ts
export type CourseAction = "plot_course" | "replot_course" | "set_course" | "discard_course";
export function courseActions(g: Galaxy): CourseAction[];
// Snapshot gains:  course: CourseView;  course_actions: CourseAction[];  course_line: string;  planning.max_prospects: number
// status() result gains:  course_line: string

// src/cli/format.ts
export function courseLines(result: CourseResult): string[];
export function courseSetLine(result: SetCourseResult): string;   // SetCourseResult is exported by course.ts
```

**`courseActions`**, in this order in the list: `plot_course` when `courseRefusal(g)` is null; `replot_course` when `courseRefusal(g, { replot: true })` is null and the status is `ready`, `rejected`, `questions` or `failed`; `set_course` when the status is `ready` and `stale` is null; `discard_course` when the status is `ready`, `rejected`, `questions` or `failed`. Under a stop on all traffic: `[]`.

**`course_line`** (snapshot and status): `courseLine(courseView(g), { rung: g.config.automation.level })`; in the snapshot only, `waiting on <provider> fuel` instead when the effective rung is `highways`, `plot_course` is on offer, a debrief is due, and `chooseProvider(g, { role: "course", tier: null, mayRefuel: false })` answers `held` (as the system loop there does for a map).

**HTTP** (`src/server/http/commands.ts`):
| Command | Body | Runs | Answer |
|---|---|---|---|
| `course.plot` | `{ text?: string, provider?: string, override?: boolean }` | `runner.start("galaxy", …plotCourse)` | 202 `{ voyageId }` when it flew, else 200 `{ result }` |
| `course.replot` | `{ note: string, provider?: string, override?: boolean }` | `runner.start("galaxy", …replotCourse)` | the same |
| `course.set` | `{ text?: string }` | `setCourse` | 200 `{ result }` |
| `course.discard` | `{}` | `discardCourse` | 200 `{ result }` |
| `course.show` | `{}` | `showCourse` | 200 `{ result: { text } }` |
Bodies are strict as every other command's (an unknown key or a wrong type is 400); `via` is accepted on each and passed through.

**CLI** (`src/cli/run.ts`; `course` joins the list of first words):
- `nexus course plot [--note <text> | --file <path>] [--provider <id>] [--override]`: the owner's text from `--note` or from the file (both given → `Refusal` `give --note or --file, not both`; an unreadable file → `cannot read <path>`; an empty one → `<path> is empty`). Neither: no text. `--refuel` → `Refusal` `a course never refuels`. Prints `courseLines`; exit 1 for `failed`, 2 for every other outcome but `plotted`.
- `nexus course replot --note <text> [--provider <id>] [--override]`: the same printing and exit codes.
- `nexus course set [--file <path>]`: the file is the edited course (`cannot read <path>` when unreadable); prints `courseSetLine`.
- `nexus course discard`: prints `course discarded`.
- `nexus course show [--out <path>]` and plain `nexus course`: prints the text, or writes it and prints `course written to <path>`.
- `nexus status` prints `course_line` first whenever it is not empty, before the expedition's line.
- The usage text gains one line per command, beside the map's.

**`courseLines(result)`**:
- `plotted` → `course plotted: <parts> — waiting for you (nexus course show)` where the parts are `<n> new prospect(s)`, `<m> changed`, `<d> dropped`, `an expedition of <k>`, comma-separated, each left out at 0 (with none: `course plotted — waiting for you (nexus course show)`); prefixed `record finished, nothing flew: ` when `flew` is not true; then, with notes, `the orchestrator also noted:` and one `  - <note>` line each.
- `rejected`, kind `check` → `course rejected:` then `  - <finding>` lines; kind `questions` → `the orchestrator has questions:` then the lines; in both, `a decision is open on the galaxy` last when `decisionId` is not null.
- `tree_question` → `the course is back; answer the main-tree question first: nexus decision answer <id> --mine | --not-mine`
- `out_of_fuel` → `out of fuel — plot it again after the reset`; `recalled` → `recalled: a ground stop covers all traffic`; `failed` → `plotting the course failed: <reason>`.

**`courseSetLine(result)`**: `course set` (or `course set as edited` when `edited`), then `: ` and the parts joined by `, ` — `<n> sector(s)` for `sectors`, `<n> prospect(s) sighted`, `<n> amended`, `<n> dropped`, `the frontier reordered` — each left out when 0 or false; then, when an expedition was sent, `; expedition <id> set out with <a, b>`. With no part and no expedition: `course set: nothing changed`.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`.
- No hidden (non-enumerable) properties: the new snapshot and status fields are plain keys.
- **One `test(...)` per numbered criterion** under Acceptance, its title starting with the number and a colon (`test("3: …"`), at the start of a line; never merge two criteria into one test, and assert every clause (exact words, exact status codes and exit codes, whole objects where the criterion gives one). One statement per line. Thin tests are the usual reason this lane's work is sent back.
- Tests use the fake provider only: HTTP tests as `tests/http/map-commands.test.mjs` (its helpers in `tests/http/helpers.mjs`), CLI tests as `tests/cli/map.test.mjs` (a child process with `NEXUS_FAKE_SCRIPTS`; a course script is `course.json` or `course-<round>.json` whose last step is `{ "done": { "course": "<reply>" } }`; replies from `courseReply` / `courseProspect` in `tests/fixtures/course.mjs`). A child-process galaxy needs `roles.course` on `fake`: give `--provider fake`, as the map's CLI test does.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const miss=[];for(const [f,n] of [['tests/http/course-commands.test.mjs',9],['tests/cli/course.test.mjs',9]]){const t=fs.readFileSync(f,'utf8').split(/\r?\n/).filter(l=>l.startsWith('test('));for(let i=1;i<=n;i++)if(t.some(l=>l.slice(6).startsWith(i+':'))===false)miss.push(f+' '+i)}if(miss.length){console.error('no test titled: '+miss.join(', '));process.exit(1)}"
```
```
npm test -- "tests/http/course-commands.test.mjs" "tests/cli/course.test.mjs" "tests/http/commands.test.mjs" "tests/http/reads.test.mjs" "tests/cli/cli.test.mjs" "tests/words-parity.test.mjs"
```
The two new files do not exist yet: creating them is this task's first step. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the commands outside it.

### Behavioral criteria

`tests/http/course-commands.test.mjs`:
1. `course.plot` with `{ text }` answers 202 with `voyageId: "galaxy/course/1"`; once the flight has settled the snapshot's `course.status` is `ready`, `course_actions` deep-equals `["replot_course", "set_course", "discard_course"]`, and `course_line` is the ready line.
2. Strict bodies: `course.plot` with an unknown key, with a non-string `text`, `course.replot` without `note`, `course.set` with a non-string `text`, `course.discard` with an unknown key: each 400.
3. A refusal is 409 with the words: `course.plot` while a course waits (`a course is waiting: set it, plot it again with a note, or discard it`); `course.set` with nothing waiting (`no course is waiting to be set`); `course.show` with nothing (`there is no course to show`).
4. `course.set` with `via: "page"` answers 200 with the result object (its `sighted` list), and the `set_course` decision's resolution in the log carries `via: "page"`.
5. `course.show` answers `{ text }` that starts with the course line; `course.set` with `{ text: <that text with one prospect block removed> }` answers `edited: true`.
6. `course.replot` with a note answers 202 with `galaxy/course/2`; `course.discard` answers `{ discarded: true }` and the snapshot's `course.status` is `discarded` with `course_actions` `["plot_course"]`.
7. An empty galaxy's snapshot: `course.status` `none`, `course_actions` `["plot_course"]`, `course_line` `""`, `planning.max_prospects` 20, `roles.course` an array.
8. Under a stop on all traffic the snapshot's `course_actions` is `[]`.
9. `courseActions` for a stale waiting course is `["plot_course", "replot_course", "discard_course"]` (no `set_course`); for a rejected course `["plot_course", "replot_course", "discard_course"]`.

`tests/cli/course.test.mjs`:
1. `course plot --note <text> --provider fake` prints `course plotted: 2 new prospects, an expedition of 2 — waiting for you (nexus course show)` (for a reply with two prospects and an expedition of both) and exits 0; `course.requested` holds the text.
2. `course plot --file <path>` takes the text from the file; `--note` with `--file` exits non-zero with `give --note or --file, not both`; an empty file with `<path> is empty`; `--refuel` with `a course never refuels`.
3. A rejected course prints `course rejected:` and the finding and exits 2; a `QUESTIONS` reply prints `the orchestrator has questions:` and exits 2.
4. `course show` and plain `course` print the same text; `course show --out <path>` writes it and prints `course written to <path>`.
5. The round trip: `course show --out f`, delete one prospect block in `f` (and its mentions), `course set --file f` prints a line starting `course set as edited: ` and exits 0; `nexus frontier` then lists the remaining prospect and not the deleted one.
6. `course set` (no file) for a course with a sector, two prospects and an expedition prints exactly `course set: 1 sector, 2 prospects sighted; expedition E-1 set out with a, b`.
7. `course replot` without `--note` exits non-zero naming `--note`; with one it prints the plotted line; `course discard` prints `course discarded`.
8. `nexus status` prints the course line as its first line while a course waits, and no course line in an empty galaxy.
9. `nexus` usage text (an unknown command's output) holds the five lines `course plot`, `course replot`, `course set`, `course discard`, `course show`.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- The page (`web/**`), the scheduler, words in `src/core/words.ts` (already there).
- Any change to what the course functions do.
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

### A1 — 2026-12-11 — accepted deviations (round 0)
- **Original sha256**: 4a9fb4c26a127cc64bbdd667180a5831b6347225c86497cfc4170d50af680f97
- **Verdict ref**: FIX (round 0), FRONTIER-COURSE.07, lanes-reviewer
- **Deviations**: (a) the five usage lines carry `[--quiet]` and `--provider <p>`; (b) `course plot --file` strips a BOM, turns line ends into `\n` and trims before the empty check, while `course set --file` passes the file as read; (c) `course show --out <path>` writes to and prints the path as given; (d) "one statement per line" is not kept in the cleanup idiom and one loop of the two test files; (e) CLI 5 checks `nexus frontier` with word-boundary patterns, and CLI 2's `--file` happy path checks the recorded text, not the printed line.
- **Reason accepted**: (a) the map's usage lines have that form; (b) what `--mission-file` and `map approve --file` do, and the course parser takes CRLF and a BOM (probed); (c) `map show --out` does the same; (d) the reference test files' idiom, hiding no assertion; (e) both assert the clause their criterion states.
- **Affected paths**: `src/cli/run.ts`, `tests/http/course-commands.test.mjs`, `tests/cli/course.test.mjs`
- **Acceptance criteria**: CLI 2 and CLI 9 are replaced by c02 and c09 of `FRONTIER-COURSE.07-FIX1.md`; a course that only sends an expedition prints `course set: expedition <id> set out with <a, b>` (c14).
