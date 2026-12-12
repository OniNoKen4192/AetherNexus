# The course — Implementation Plan (frontier part 2, piece 2 of 2)

> **For agentic workers:** this plan is lane-tagged for Lanes (`.lanes/config.json`). Run it with `/lanes-run`: DELEGATE tasks are emitted as specs and dispatched; KEEP tasks use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the orchestrator plots a **course** for the galaxy (the debrief of the expedition that returned, changes to the frontier, the next expedition) in one flight; the owner reads one thing and gives one answer, and setting the course applies every change and sends the expedition in one transaction.

**Architecture:** A fourth voyage target, the galaxy, for a voyage of role `course` with no ship (`galaxy/course/<round>`), reading a detached checkout of the landed head. The reply is marked plain text, parsed and shape-checked by a pure module (`src/validate/course-check.ts`). The frontier's rules are not written twice: the frontier and expedition commands are refactored into **steps** (check, then return the event), and a course is the same steps run in one transaction, either for real (`setCourse`) or as a dry run that is always rolled back (the check). The course's state is read from the log (`course-state.ts`), as the map's is. The scheduler plots at `highways` when a debrief is due; no rung sets.

**Tech Stack:** Node ≥ 22.13, TypeScript, `node:sqlite`, git; Preact + Vite for the page; tests with `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-11-frontier-flights-design.md`, §7 (read §1–§4, §8 and §11 too). Piece 1 (§6) is built and merged (PR #32); its fork note (`docs/notes/frontier-split.md`) is the pattern for how a flight's reply, check, record and read model fit together, and `src/server/commands/map.ts` / `map-state.ts` are the code to follow.

## Global Constraints

- **Vocabulary.** The orchestrator **plots** a course; the owner **sets** it, has it **plotted again** with a note, or **discards** it. A course carries a **debrief**. Never for a course, in shown text or in names: draw, survey, chart, approve, propose. Never anywhere in `src/`, `web/src/` or `prompts/`: `saga`, `epic`, `sprint`, `backlog`.
- **Names are fixed.** Commands (HTTP / function / CLI): `course.plot` / `plotCourse` / `nexus course plot [--note <text> | --file <path>] [--provider <id>] [--override]`; `course.replot` / `replotCourse` / `nexus course replot --note <text>`; `course.set` / `setCourse` / `nexus course set [--file <path>]`; `course.discard` / `discardCourse` / `nexus course discard`; `course.show` / `showCourse` / `nexus course [show] [--out <path>]`. Actions `plot_course`, `replot_course`, `set_course`, `discard_course`. Scheduler actions `plot_course`, `finish_course`, `fail_stale_course`, `recall_stale_course`. Voyage role `course`, id `galaxy/course/<round>`. Decisions on `target_kind: "galaxy"`, `target_id: ""`: `set_course`, `course_rejected`, `course_questions`, `course_failed`, `rate_limited`, `main_tree_changed`. Events: `course.requested { round, asked_by: "owner" | "return", text?, note?, expedition_id? }`, `course.plotted { voyage_id, round, expedition_id?, facts?, debrief?, overview, sectors, prospects, drops, order, expedition, notes }`, `course.rejected { voyage_id, kind: "check" | "questions", findings }`, `course.set { voyage_id, sectors, prospects, drops, order, expedition, edited }`, `course.set_aside { outcome: "replotted" | "discarded", note? }`. Config: `roles.course` (default the review order), `planning.max_prospects` (default 20).
- **Nothing takes effect unaccepted.** Plotting writes nothing to sectors, prospects, the frontier's order or expeditions. Only `setCourse` does, and all of it is one transaction with no git in it.
- **One set of rules.** A course that passes its check is a course that `setCourse` accepts unless the frontier moved in between. No frontier rule is written in `course-check.ts` or in `course.ts`: both go through the steps of Task 2.
- **The numbers in a debrief come from the server** (`expeditionFacts`), never from the model. `course show` prints the facts as the server wrote them, then the account.
- **No rung sets, plots again with a note, or discards.** Below `highways` nothing is plotted unasked.
- A course flight takes a flight slot, asks the limiter with the role `course`, never refuels; only a stop on all traffic covers it. A wall hit ends it `out_of_fuel` with no decision; a second in a row on the same provider opens `rate_limited`.
- Every state change is an appended event with a reducer; after any test scenario `rebuild` must leave `dumpProjections` byte-equal. A reducer never reads the config, git, the disk or the clock. `course.*` events are read from the log (their reducers write nothing, as `map.*` do), except what Task 3 says about the voyage rows.
- The stored-pid rule: every reader of `owner_pid` passes the launch event's `ts` to `pidAlive`.
- Import rules: `course-state.ts` imports no command file except the other read models (`frontier-state.ts`, `map-state.ts`, `shakedown-state.ts`); it must not import `course.ts`, `expedition.ts`, `system.ts` or `dispatch.ts`. `landing.ts` must still not import `expedition.ts`. `traffic.ts` must not import `dispatch.ts`.
- SQL lives only in `src/db/statements.ts`. A person never reads a stored identifier (`src/core/words.ts`, `web/src/labels.ts`, `tests/words-parity.test.mjs`).
- **A new field on a result or a read that an existing whole-object deep-equal covers is an optional key, never a hidden property.** (Piece 1 hit this twice.)
- No new dependencies. No test calls a real provider; a config patch pins `c.roles` (including `course`) to fake providers.
- **Security-routed files are edited only in the KEEP tasks that name them:** `src/validate/course-check.ts` (Task 1), `src/db/migrations/010.sql` and `src/server/dispatch.ts` (Task 3). No other task touches `src/validate/**`, `src/core/git.ts`, `src/server/dispatch.ts`, `src/server/lock.ts`, `src/server/http/auth.ts`, `src/db/migrations/**`. No change to `src/core/git.ts` is expected (`worktreeAddDetached`, the reset of a detached worktree used by the shakedown, and the fetch used by `openProspect` exist); if one turns out to be needed it is a KEEP change with the owner's go.
- Tests import from `dist/`; `npm test` builds first. One area: `npm test -- "tests/<dir>/<file>.test.mjs"`. Never two `npm test` at once on the machine. A task runs its own tests and `npm test -- "tests/wording.test.mjs"`; the full suite runs once, at the final review.
- Each task lands as one commit on branch `feat/frontier-course`. End commit messages with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

**Before the run:** set `pipeline.ledger` in `.lanes/config.json` to `.superpowers/sdd/2026-12-11-frontier-course/progress.md`.

## Review Focus

Inputs the spec implies and a person will meet; each has its test in the task named.

1. **The frontier moved between the plot and the set** (the owner dropped a prospect the course amends, sighted an id the course sights, sent an expedition by hand). `setCourse` is refused with the findings by name, nothing is written, and plotting again is on offer (Task 6).
2. **A course flight that never comes back** (wall hit, recall, failure, a check rejection), for a plot the owner started with text. The next plot, whoever sends it, still carries the owner's text: it is on `course.requested` from the launch (Tasks 5 and 8).
3. **A stale course:** an expedition returned, or set out, after the course was plotted. It cannot be set, its line says why, and a new plot carries what it proposed under "What came before" (Tasks 4, 5 and 6).
4. **An edited file for `course set --file`** with blocks deleted (accepting part of a course), with a changed debrief (ignored), with a new prospect whose `Builds on` names a prospect whose block was deleted (refused by name) (Task 6).
5. **A reply that restates or invents numbers.** The facts shown and stored are the server's; the reply's debrief is stored as the account only, and a debrief block with no facts given (or facts given and no debrief) is a finding (Tasks 1 and 5).
6. **A course in a galaxy with no frontier at all** (the first use: a product description and nothing else), and **a course while an expedition is out** (no expedition block allowed) (Tasks 1 and 5).
7. **A dry run that leaks.** After any check, passed or failed, the database is byte-for-byte what it was: no event, no row, no consumed id (Task 2).
8. **An older log and a default config:** a galaxy from before this piece opens, reads `course: none`, and a config without `roles.course` or `planning.max_prospects` loads with the defaults (Tasks 3 and 4).

## Builder's calls, decided here

- **Steps, not a second rule book.** `src/db/events.ts` gains `appendSteps` and `trySteps`; `frontier.ts` and `expedition.ts` export one step per command and the commands become one-step calls. The course check's frontier findings are `trySteps` over the course's steps; `setCourse` is `appendSteps` over the same list. The pure module checks only what needs no database.
- **The galaxy as a voyage target** is `{ galaxy: true }` on `VoyageTargetInput`. The voyage row has no system, planet, moon or ship. A galaxy decision has `target_kind: "galaxy"`, `target_id: ""` (the empty id the ground stop already uses for the galaxy); `decisions.target_kind` has no CHECK, so migration 010 only widens `voyages.role`.
- **`courseView` reads the log** through one statement (`events.courseLog`: every `course.*` event plus `expedition.set_out` and `expedition.returned`), and the voyage rows of role `course`. Staleness and "debrief due" are comparisons of event ids, so they replay.
- **A course's round** is the count of `course` voyages plus one. **A debrief is due** when the newest expedition is `returned` and no `course.set` after its `expedition.returned` event carries its `expedition_id`.
- **The facts** live in a file of their own, `src/server/commands/expedition-facts.ts` (a read model: it imports `frontier-state.ts`, `shakedown-state.ts` and statements only).
- **The galaxy's checkout** is `.nexus/worktrees/galaxy`, made by `galaxyWorktree(g)` in `course.ts`: detached at the landed head, recreated if deleted, reset before each flight; with `landing.via: "pull_request"` the head is `<remote>/<branch>` after a fetch, and a failed fetch refuses before any fuel is spent (the same base rule as `openProspect`; share its helper, do not copy it).
- **The fake provider** reads `course-<round>.json`, else `course.json`; the round is in the prompt's first line (`COURSE FOR THE GALAXY: round <n>`).
- **`prospect amend` refuses a move into a closed sector** (design §7.3). A prospect already in a sector that was closed later may stay there and be amended otherwise.
- **`--file` for `plot`** is the owner's text read from a file (a product description); **`--file` for `set`** is the course as edited text. An edited debrief is ignored without a finding.
- **Not built here:** the standing conversation; a repair loop; taking a put-back system into a later expedition; a Bridge editor for a course.

## Task/Lane Map

| task | lane | tier | depends-on |
|---|---|---|---|
| 1 The course's text: parse, shape check, render | KEEP | — | — |
| 2 Steps: one set of frontier rules, and the dry run | DELEGATE | sol | — |
| 3 The galaxy flight's plumbing: role, migration, voyage target | KEEP | — | — |
| 4 The read model and the debrief's facts | DELEGATE | sol | 1, 3 |
| 5 Plotting: the checkout, the prompt, plot, record, plot again, discard, show | DELEGATE | sol | 2, 4 |
| 6 Setting a course | DELEGATE | sol | 5 |
| 7 HTTP, CLI, the snapshot and words | DELEGATE | terra | 6 |
| 8 The scheduler | DELEGATE | sol | 7 |
| 9 The page | DELEGATE | terra | 7 |
| 10 End to end, wording, docs | KEEP | — | 8, 9 |

Security-routed (`.lanes/config.json`): Task 1 touches `src/validate/**`; Task 3 touches `src/db/migrations/**` and `src/server/dispatch.ts`. Both need the owner's go before the run starts; they are built by the controller with a fresh reviewer each.

## File map

| File | Responsibility | Task |
|---|---|---|
| `src/validate/course-check.ts` | `parseCourse`, `courseCheck` (shape only), `renderCourse` | 1 |
| `tests/fixtures/course.mjs` | `courseReply`, `courseSector`, `courseProspect`, later `scriptCourse`, `returnedWorld` | 1, 5 |
| `src/db/events.ts` | `appendSteps`, `trySteps` | 2 |
| `src/server/commands/frontier.ts`, `expedition.ts` | one exported step per command; closed-sector rule | 2 |
| `src/server/commands/course-apply.ts` | `courseSteps`, `courseFindings` | 2 |
| `src/db/migrations/010.sql`, `src/db/reducers/*`, `src/db/statements.ts` | role `course`; galaxy voyages; `course.*` events | 3 |
| `src/providers/**`, `src/config/schema.ts`, `src/server/limiter/*` | the role everywhere a role is listed; `roles.course`, `planning.max_prospects` | 3 |
| `src/server/dispatch.ts` | the galaxy target of `runVoyage`, `galaxyFailEvents` | 3 |
| `src/server/commands/course-state.ts` | `courseView`, `courseLine`, `courseHistory`, `clearCourseTrouble`, `setCourseAside` | 4 |
| `src/server/commands/expedition-facts.ts` | `expeditionFacts`, `factsText` | 4 |
| `prompts/course.md`, `src/server/commands/course.ts` | the checkout, the prompt, the commands | 5, 6 |
| `src/server/commands/answer.ts` | a galaxy's main-tree question goes to `answerCourseTree` | 5 |
| `src/server/http/commands.ts`, `src/cli/run.ts`, `src/cli/format.ts`, `src/server/commands/query.ts`, `src/core/words.ts`, `web/src/labels.ts` | surface, snapshot, words | 7 |
| `src/server/scheduler/plan.ts`, `loop.ts` | the four actions; the hold on the galaxy | 8 |
| `web/src/course.ts`, `web/src/components/Course.tsx`, `web/src/types.ts`, `web/src/App.tsx` | the page | 9 |
| `tests/e2e/course.test.mjs`, `tests/wording.test.mjs`, `docs/FRONTIER.md`, `CLAUDE.md`, `tests/live/course.live.test.mjs` | the whole thing; the record | 10 |

---

### Task 1: The course's text: parse, shape check, render

**Lane:** KEEP (security-routed: `src/validate/**`)

**Files:**
- Create: `src/validate/course-check.ts`, `tests/validate/course-check.test.mjs`, `tests/fixtures/course.mjs`

**Interfaces:**
- Consumes: `SAFE_ID`, `idError` from `src/validate/spec.ts`; `parseMap` in `map-check.ts` as the model for tolerance (CRLF, blank lines, a status line only outside blocks, unknown marker lines, a block with no end marker).
- Produces:
```ts
export type CourseSector = { id: string; title: string; goal: string };
export type CourseProspect = { id: string; title: string; purpose: string; sector: string | null | undefined; buildsOn: string[] | undefined };
//   sector: a string id, null for "none", undefined when the block has no Sector line (leave as it is / none for a new one)
//   buildsOn: [] for "none", undefined when the block has no Builds on line
export type ParsedCourse = {
  status: "PLOTTED" | "QUESTIONS" | null; debrief: string; overview: string;
  sectors: CourseSector[]; prospects: CourseProspect[]; drops: string[]; order: string[];
  expedition: { prospects: string[]; why: string } | null; questions: string; findings: string[] };
export type CourseCheckInput = {
  factsGiven: boolean;            // the prompt carried facts of an expedition to debrief
  expeditionOut: string | null;   // the id of the expedition that is out
  known: { prospects: string[]; sectors: string[] };   // every id on record, dropped ones included
  maxProspects: number;
  fromFile: boolean;              // an edited file: no status line needed, the debrief rule is not applied
  applyFindings: string[];        // what the dry run of the steps refused (Task 2); passed through
};
export function parseCourse(text: string): ParsedCourse;
export function courseCheck(parsed: ParsedCourse, input: CourseCheckInput): string[];
export function renderCourse(c: Omit<ParsedCourse, "findings" | "status"> & { status?: "PLOTTED" | "QUESTIONS" }): string;   // parseCourse(renderCourse(x)) gives x back
```
- `tests/fixtures/course.mjs`: `courseSector(id, { title, goal })`, `courseProspect(id, { title, purpose, sector, buildsOn })`, `courseReply({ status = "PLOTTED", debrief, overview = "what changes", sectors = [], prospects = [], drops = [], order = [], expedition, questions })` returning the reply text.

**The shape rules of `courseCheck`** (each a finding in plain words; frontier rules are NOT here):
1. no status line (unless `fromFile`); two status lines that disagree.
2. status `QUESTIONS` with nothing under `=== QUESTIONS ===`.
3. no overview.
4. a sector or prospect block with no title; a new sector (id not in `known.sectors`) with no goal; a new prospect (id not in `known.prospects`) with no purpose; an id that fails `SAFE_ID`; the same id in two blocks of a kind; an id twice in `DROP`, `ORDER` or `EXPEDITION`; a prospect both dropped and changed, ordered or sent.
5. more new prospects than `maxProspects` (`the course sights <n> new prospects; at most <max> (planning.max_prospects)`).
6. an `EXPEDITION` block with no prospect, or with no `Why:` line; an `EXPEDITION` block while `expeditionOut` is set (`expedition <id> is out: this course may only change the frontier`).
7. unless `fromFile`: `factsGiven` and no debrief (`an expedition returned: the course has no debrief`); a debrief with no facts given (`a debrief with no returned expedition to account for`).
8. nothing at all: no sector, prospect, drop, order, expedition and no debrief (`the course changes nothing`).
9. every entry of `applyFindings`, after the others.

- [ ] **Step 1: Write the failing tests** in `tests/validate/course-check.test.mjs`: the round trip of a full course through `renderCourse` / `parseCourse`; each rule above with its exact finding; parser tolerance (CRLF; a status line inside a block does not count; an unknown `=== X ===` line is a finding; a block cut short; `Sector: none` → `null`, no line → `undefined`; `Builds on: none` → `[]`; a multi-line purpose; a field given twice is a finding); a `QUESTIONS` course with questions and nothing else has only the findings rules 1–2 allow (it is not "changes nothing").
- [ ] **Step 2: Run** `npm test -- "tests/validate/course-check.test.mjs"`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the three functions. Pure: no import outside `src/validate/`.
- [ ] **Step 4: Run** the file and `npm test -- "tests/wording.test.mjs"`. Expected: pass.
- [ ] **Step 5: Fresh review** of the diff (parser silent drops are the risk piece 1's Task 1 had: a field or block that is read and dropped must be a finding), then commit `feat(course): the course's text is parsed, shape-checked and rendered`.

### Task 2: Steps: one set of frontier rules, and the dry run

**Lane:** DELEGATE (sol)

**Files:**
- Modify: `src/db/events.ts`, `src/server/commands/frontier.ts`, `src/server/commands/expedition.ts`
- Create: `src/server/commands/course-apply.ts`, `tests/db/steps.test.mjs`, `tests/server/course-apply.test.mjs`
- Test (must pass unchanged): `tests/server/frontier.test.mjs`, `tests/server/expedition.test.mjs`, `tests/server/prospect-open.test.mjs`, `tests/http/frontier-commands.test.mjs`, `tests/cli/frontier.test.mjs`

**Interfaces:**
- Consumes: `ParsedCourse` (type only) from Task 1 — if Task 1 has not landed, declare the consumed shape locally as `CourseChanges = Pick<ParsedCourse, "sectors" | "prospects" | "drops" | "order" | "expedition">` and import the type once it exists.
- Produces:
```ts
// src/db/events.ts
export type Step = () => NexusEvent[];     // runs inside the transaction and reads the database as the steps before it left it; a throw refuses
export function appendSteps(db: NexusDb, steps: Step[]): EventRow[];
//   one transaction; each step's events are inserted and applied before the next step runs; a throw anywhere appends nothing
export function trySteps(db: NexusDb, steps: { label: string; step: Step }[], refusal: (error: unknown) => string | null): string[];
//   runs the steps like appendSteps and ALWAYS rolls back. A step whose throw `refusal` turns into a message adds `<label>: <message>`
//   to the result and the run goes on with the next step; any other throw is rethrown after the rollback.

// src/server/commands/frontier.ts — each returns a Step that checks exactly what the command checks today and returns its one event
export function addSectorStep(g, input): Step;      export function amendSectorStep(g, input): Step;
export function sightProspectStep(g, input): Step;  export function amendProspectStep(g, input): Step;
export function dropProspectStep(g, input): Step;   export function orderFrontierStep(g, input): Step;
// src/server/commands/expedition.ts
export function setOutStep(g, input: { prospects: string[]; via?: Via }): Step;
// The existing commands keep their signatures, results and refusal texts, and become appendSteps(g.db, [xStep(g, input)]).

// src/server/commands/course-apply.ts
export function courseSteps(g: Galaxy, course: CourseChanges, via: Via): { label: string; step: Step }[];
//   in this order: sectors (add when the id is not on record, else amend), prospects (sight when not on record, else amend;
//   an amend passes only the fields the block gives), drops, the order (one step, when not empty), the expedition (one step, when present).
//   Labels: `sector <id>`, `prospect <id>`, `drop <id>`, `order`, `expedition`.
export function courseFindings(g: Galaxy, course: CourseChanges): string[];   // trySteps over courseSteps, with Refusal → its message
```
- **New rule** in `amendProspectStep`: a `sectorId` that names a closed sector is refused, `sector '<id>' is closed`, unless it is the sector the prospect is already in.
- `setOutExpedition` still calls `settleFirst` before its transaction; `setOutStep` does not.

**Test requirements:**
- `tests/db/steps.test.mjs`: a later step sees an earlier step's rows; a throw in step 3 of `appendSteps` leaves `events.maxId` and `dumpProjections` unchanged; `trySteps` returns the labelled messages of every refused step, goes on after a refusal, rethrows a non-refusal, and in every case leaves `events.maxId`, `dumpProjections` and the next event id (append one event afterwards and compare its id with `maxId + 1`) as they were.
- `tests/server/course-apply.test.mjs`: a course that sights `p2` building on a `p1` sighted in the same course has no findings; one finding per rule the design names (an unknown or closed sector, an unknown, dropped or cyclic `builds_on`, a change to a prospect no longer on the frontier, a drop of a prospect something still builds on, an order naming what is not on the frontier, an expedition member not on the frontier, an expedition whose member builds on a prospect neither landed nor in it, an expedition while one is out), each with the command's own words behind its label; `appendSteps(g.db, courseSteps(...).map((s) => s.step))` on a clean course writes the events in the order above and `rebuild` is byte-equal; the closed-sector rule on `amendProspect` (refused for a move, allowed for a prospect already there).

- [ ] **Step 1:** write `tests/db/steps.test.mjs` and `tests/server/course-apply.test.mjs`; run them: FAIL.
- [ ] **Step 2:** implement `appendSteps` / `trySteps` (the dry run throws a private sentinel inside `db.transaction` to force the rollback).
- [ ] **Step 3:** refactor `frontier.ts` and `expedition.ts` into steps; add the closed-sector rule; write `course-apply.ts`.
- [ ] **Step 4:** run the two new files and the five existing ones listed above, then the wording guard. Expected: all pass, the existing ones unedited.
- [ ] **Step 5:** commit `refactor(frontier): commands are steps; a course's changes run as the same steps, for real or as a dry run`.

### Task 3: The galaxy flight's plumbing: role, migration, voyage target

**Lane:** KEEP (security-routed: `src/db/migrations/**`, `src/server/dispatch.ts`)

**Files:**
- Create: `src/db/migrations/010.sql`, `tests/server/course-flight.test.mjs`, `tests/db/migration-010.test.mjs`
- Modify: `src/providers/adapter.ts`, `src/providers/index.ts`, `src/providers/fake/index.ts`, `src/providers/claude-sdk/index.ts`, `src/providers/codex-exec/index.ts`, `src/config/schema.ts`, `src/server/limiter/limiter.ts`, `src/server/limiter/wall.ts`, `src/db/reducers/voyages.ts`, `src/db/reducers/index.ts`, `src/db/statements.ts`, `src/server/dispatch.ts`, `src/core/words.ts`, `web/src/labels.ts`

**Interfaces:**
- Produces:
```ts
// src/providers/adapter.ts
export type Role = "implement" | "review" | "plan" | "map" | "shakedown" | "course";
export type CourseReport = { raw: string };            // parseCourseReport(raw) beside parseMapReport; never resumes a session

// src/config/schema.ts
roles.course: string[]            // optional in the file; default the review order
planning.max_prospects: number    // optional in the file; default 20

// src/server/dispatch.ts
export type VoyageTargetInput = … | { galaxy: true; taskId?: undefined; planetId?: undefined; systemId?: undefined };
export function runVoyage(g, input: VoyageInput & { galaxy: true }): Promise<DrawingOutcome>;   // shipId: null
export function galaxyFailEvents(g, p: { voyageId: string; reason: string; details?: string; decisionKind?: "course_failed" | "rate_limited" }): NexusEvent[];
//   voyage.adrift + decision.opened { kind, target_kind: "galaxy", target_id: "", reasoning: "plotting the course failed (<voyage>): … Plotting it again is the reply." }

// src/server/limiter/wall.ts — endOutOfFuel takes { galaxy: true } as a fourth owner of a wall hit (no ship): fuel.exhausted, then
//   voyage.out_of_fuel, or galaxyFailEvents with rate_limited when the course voyage before this one on the same provider also ended at the wall

// src/db/statements.ts
"voyages.courseAll": every voyage of role 'course', oldest first
"events.courseLog":  every event whose kind starts with 'course.' or is 'expedition.set_out' / 'expedition.returned', oldest first
```
- The galaxy target: `scope` is `{}` (no system, planet or moon on the envelope), `ship: false`, `label` gives the id `galaxy/course/<round>`, `place` has all three ids null (so `stopCovering` finds only a stop on all traffic), `decision` is `{ target_kind: "galaxy", target_id: "" }`, `recalled` writes nothing more.
- Migration 010 widens `voyages.role` to include `'course'` by 008's set-aside-and-refill method. Nothing else: `decisions.target_kind` has no CHECK.
- Reducers: the voyage reducers accept a `course` voyage with no system; `course.requested`, `course.plotted`, `course.rejected`, `course.set`, `course.set_aside` are registered and write nothing. `decision.opened` already takes any `target_kind`.
- The fake adapter: role `course`; the script is `course-<round>.json` when it exists, else `course.json`, the round read from the prompt's first line `COURSE FOR THE GALAXY: round <n>`; a step `{ done: { course: "<reply>" } }`. `tests/fixtures/scripts/course.json` is added with a minimal plotted reply (one new prospect).
- Every list of roles in the providers gains `course`; Codex and the Claude SDK treat it like `map` (fresh session, the frontier model, read-only).
- Words: role `course` → "course"; a `course` voyage that is `docked` reads "returned"; decision kinds `set_course` → "set the course", `course_rejected` → "course rejected", `course_questions` → "questions about the course", `course_failed` → "plotting failed". The same in `web/src/labels.ts` (`tests/words-parity.test.mjs`).

- [ ] **Step 1: Tests.** `tests/db/migration-010.test.mjs`: a database at 009 with voyages of every role migrates with every row intact, and a `course` voyage row can then be inserted (follow `tests/fixtures/old-schema.mjs`). `tests/server/course-flight.test.mjs`, calling `runVoyage(g, { galaxy: true, role: "course", … })` directly with fake scripts: a flight writes `voyage.launched` with no system and id `galaxy/course/1`, takes a flight slot, writes no ship event, and returns the report's raw text; a role and target that disagree throw (`a 'course' voyage cannot fly for a system`, `a 'map' voyage cannot fly for nothing`); a stop on all traffic refuses the launch and recalls a flying one (`recallPollMs`), a stop on a system does neither; a wall hit ends `out_of_fuel` with `fuel.exhausted` and no decision, a second in a row opens `rate_limited` on the galaxy; a backend failure opens `course_failed` on `target_kind: "galaxy"`; a main-tree change during the flight opens `main_tree_changed` on the galaxy; `beforeLaunch` events are written with the launch; `rebuild` byte-equal after each. Config: a file without `roles.course` / `planning.max_prospects` loads with the defaults; `roles.course: []` is refused like the other roles are.
- [ ] **Step 2: Run** both files: FAIL.
- [ ] **Step 3: Implement**, the migration and reducers first, then the role lists, then `dispatch.ts` and `wall.ts`.
- [ ] **Step 4: Run** both files, `tests/words-parity.test.mjs`, `tests/db/registry.test.mjs`, `tests/server/map.test.mjs`, `tests/server/shakedown.test.mjs`, `tests/server/limiter-map.test.mjs` and the wording guard. Expected: pass.
- [ ] **Step 5: Fresh review** (the launch transaction and the wall are where a mistake costs a pool), then commit `feat(course): a voyage of role course flies for the galaxy`.

### Task 4: The read model and the debrief's facts

**Lane:** DELEGATE (sol)

**Files:**
- Create: `src/server/commands/course-state.ts`, `src/server/commands/expedition-facts.ts`, `tests/server/course-state.test.mjs`, `tests/server/expedition-facts.test.mjs`

**Interfaces:**
- Consumes: `events.courseLog`, `voyages.courseAll` (Task 3); `ParsedCourse` shapes (Task 1); `pidAlive(pid, since)`; `expeditionView`, `prospectState` (`frontier-state.ts`); `shakedownView` (`shakedown-state.ts`).
- Produces:
```ts
// expedition-facts.ts
export type ExpeditionFacts = {
  expedition_id: string; set_out: string; returned: string;
  prospects: ({ id: string; title: string; outcome: "landed"; landed: string; shakedown: "passed" | "problems"; overruled: { finding: string; note: string }[]; notes: number }
            | { id: string; title: string; outcome: "put_back"; note: string })[];
  splits: { from: string; sighted: string; title: string }[];          // prospect.sighted with split_from one of this expedition's prospects
  tokens: { provider: string; input: number; output: number }[];       // summed from the returned voyages' cost of the expedition's systems
};
export function expeditionFacts(g: Galaxy, expeditionId: string): ExpeditionFacts;
export function factsText(facts: ExpeditionFacts): string;             // what the prompt and `course show` print: plain lines, no stored identifiers

// course-state.ts
export type CourseStatus = "none" | "plotting" | "ready" | "rejected" | "questions" | "failed" | "set" | "discarded";
export type CourseBody = { debrief: string; overview: string; sectors: CourseSector[]; prospects: CourseProspect[]; drops: string[]; order: string[]; expedition: { prospects: string[]; why: string } | null };
export type CourseView = {
  status: CourseStatus; voyage_id: string | null; round: number; provider: string | null;
  course: CourseBody | null; facts: ExpeditionFacts | null; notes: string[]; findings: string[];
  unrecorded: boolean; ended: string | null; stale: string | null;      // stale: why, in words, or null
  dead: boolean;                                                         // a plotting whose owner process is gone
  debrief_due: string | null;                                            // the expedition id
  counts: { sighted: number; changed: number; dropped: number; expedition: number };
};
export function courseView(g: Galaxy): CourseView;
export function courseLine(view: CourseView, opts: { rung: string }): string;   // "" when there is nothing to say
export function courseHistory(g: Galaxy): { text: string | null; note: string | null; lastCourse: CourseBody | null; findings: string[]; questions: string[]; askedBy: "owner" | "return" | null };
export const COURSE_DECISIONS: ReadonlySet<string>;                             // set_course, course_rejected, course_questions, course_failed, rate_limited
export function clearCourseTrouble(g: Galaxy, outcome: string, via: Via): NexusEvent[];
export function setCourseAside(g: Galaxy, outcome: "replotted" | "discarded", via: Via, note?: string): NexusEvent[];
export function pendingGalaxyTree(g: Galaxy): { id: number; reasoning: string } | undefined;
```
- **Status**, from the newest course voyage and the log since the newest `discarded` set-aside: `plotting` (a voyage launched or working), `ready` (`course.plotted` newest), `rejected` (a check rejection, twice in a row or the newest event), `questions`, `failed` (the voyage adrift), `set` (`course.set` after the newest `course.plotted`), `discarded` (a discard and nothing launched after it), `none`. Follow `mapView`, including `unrecorded` and how a discard is decided by "was anything launched after it".
- **Stale** (only for `ready`): `expedition <id> has returned since this course was plotted` when an `expedition.returned` event is newer than the `course.plotted`; `expedition <id> has set out since this course was plotted` when an `expedition.set_out` is newer and the course has an expedition of its own.
- **`debrief_due`:** the newest expedition is `returned` and no `course.set` newer than its `expedition.returned` carries its `expedition_id`.
- **`courseLine`**, first match: `plotting a course (<provider>)`; ready and stale → `a course is waiting but <stale>: plot it again or discard it`; ready → `a course is ready for you: <n> new prospects, <m> changed, an expedition of <k> (nexus course show)` (parts with a zero count left out; with none left, `a course is ready for you (nexus course show)`); `course rejected: <first finding>`; `the orchestrator has questions: <first>`; `plotting the course failed: <first>`; with `debrief_due`, status `none` or `set`, and a rung below `highways` → `expedition <id> has returned: plot a course when you like`; else `""`.
- **`courseHistory`** gives the next prompt what came before since the last discard: the owner's text (from the newest `course.requested` that has one), the newest note, the last plotted course, unanswered findings and questions.
- Import rule: only `db/*`, `validate/course-check`, `galaxy`, `lock`, `via`, `frontier-state`, `shakedown-state`, `expedition-facts`.

**Test requirements:** `tests/server/course-state.test.mjs` appends events by hand (as `tests/server/map-state.test.mjs` does) and covers every status, both stale reasons, `debrief_due` before and after a `course.set` that carries it, every line of `courseLine` at `manual` and `highways`, `unrecorded`, a dead plotting (a launch with a dead pid), history after a discard, and a galaxy with no course event at all (`none`, line `""`). `tests/server/expedition-facts.test.mjs` builds a returned expedition with one landed prospect (a shakedown with an overruled finding and two notes), one put back with its note, and one split, with voyages carrying `cost`, and deep-equals the facts; `factsText` contains no underscore-joined identifier. `rebuild` byte-equal at the end of each.

- [ ] **Step 1:** write both test files; run: FAIL.
- [ ] **Step 2:** implement `expedition-facts.ts`, then `course-state.ts`.
- [ ] **Step 3:** run both files and the wording guard: pass.
- [ ] **Step 4:** commit `feat(course): the course's state and the debrief's facts are read from the log`.

### Task 5: Plotting: the checkout, the prompt, plot, record, plot again, discard, show

**Lane:** DELEGATE (sol)

**Files:**
- Create: `prompts/course.md`, `src/server/commands/course.ts`, `tests/server/course.test.mjs`, `tests/server/course-recovery.test.mjs`
- Modify: `src/server/commands/answer.ts`, `tests/fixtures/course.mjs`

**Interfaces:**
- Consumes: Tasks 1–4; `chooseProvider`, `refuseIfAtCap`, `refuseIfSkyFull`, `renderPrompt`, `promptPath`; `stopCovering`; `landingSettings` and the base-head helper `openProspect` uses; `frontierView`, `expeditionView`.
- Produces:
```ts
export type CourseResult =
  | { outcome: "plotted"; voyageId: string; decisionId: number; counts: CourseView["counts"]; notes: string[]; flew?: boolean }
  | { outcome: "rejected"; voyageId: string; kind: "check" | "questions"; findings: string[]; decisionId: number | null }
  | { outcome: "failed" | "out_of_fuel" | "recalled"; voyageId: string; reason: string }
  | { outcome: "tree_question"; voyageId: string; decisionId: number };
type PlotInput = { text?: string; note?: string; provider?: string; override?: boolean; via?: Via; askedBy?: "owner" | "return";
  onEvent?; signal?; onLaunched?; timeoutMs?; recallPollMs? };
export function galaxyWorktree(g: Galaxy): { dir: string; sha: string; from: string };
export function courseRefusal(g: Galaxy, opts?: { replot?: boolean }): string | null;
export function plotCourse(g: Galaxy, input: PlotInput): Promise<CourseResult>;
export function replotCourse(g: Galaxy, input: PlotInput & { note: string }): Promise<CourseResult>;
export function recordCourse(g: Galaxy, voyageId: string): CourseResult;
export function discardCourse(g: Galaxy, input: { via?: Via }): { discarded: true };
export function showCourse(g: Galaxy): string;
export function failStaleCourse(g: Galaxy): { voyageId: string };
export function recallStaleCourse(g: Galaxy): { voyageId: string };
export function answerCourseTree(g: Galaxy, input: { decisionId: number; answer: "mine" | "not_mine"; via?: Via }): CourseResult;
```
- **`plotCourse`** follows `draw` in `map.ts` step for step: end a dead plotting first; `courseRefusal`; the limiter with role `course` (`mayRefuel: false`; a wait is a `Refusal` `the galaxy is waiting on <provider> fuel (…)`); the galaxy's checkout; the prompt; `runVoyage({ galaxy: true, role: "course", touch: [] })` with `beforeLaunch` re-asking `courseRefusal` and returning `course.requested { round, asked_by, text?, note?, expedition_id? }` plus `setCourseAside("replotted")` when a course waits stale or a note was given, else `clearCourseTrouble("replotted")`; then `recordCourse`, or the tree question. A reply that came back and was never recorded is recorded instead of flying.
- **`courseRefusal`**, in this order: a stop on all traffic (the stop's own message, with `details.stop`); `a course is being plotted`; a course waits and is not stale → `a course is waiting: set it, plot it again with a note, or discard it` (not for a replot); for a replot with nothing to plot again → `there is no course to plot again — plot one first`.
- **Plot again** flies with the text of record (`courseHistory().text`) and the new note.
- **`recordCourse`**: the set-aside question first and again inside the transaction (`the course '<id>' was set aside before it was recorded`, the rule piece 1's Task 3 added to maps); `parseCourse`; an empty reply is a check rejection `the course came back empty`; `courseCheck` with `applyFindings: courseFindings(g, parsed)`, `factsGiven`, `expeditionOut`, `known`, `planning.max_prospects`; then in one transaction `course.plotted` (with `facts` as given to the prompt, `debrief`, the changes, `notes` from QUESTIONS text of a plotted course) and `decision.opened { kind: "set_course", target_kind: "galaxy", target_id: "" }`; or `course.rejected` (`check`: a second in a row opens `course_rejected`; `questions`: opens `course_questions` at once).
- **The facts given** are `expeditionFacts` of `courseView().debrief_due`, decided before the launch and stored on `course.requested` as `expedition_id`, so the record uses the same expedition the prompt was told about.
- **`prompts/course.md`**: first line `COURSE FOR THE GALAXY: round {{round}}`; the owner's text; the galaxy as it stands (sectors; the frontier in order with id, title, purpose, builds on; everything elsewhere by id, title and state; the expedition that is out); the facts (`factsText`) with the instruction to explain and not restate numbers; what came before; `planning.max_prospects`; the reply's shape exactly as design §7.3; the rules a reply is refused for, in plain words. The exact wording is the builder's.
- **`showCourse`**: the line; when there are facts, `The expedition, as recorded:` and `factsText`; then `renderCourse` of the waiting (or set) course. Refuses `there is no course to show` for `none`.
- **`answer.ts`**: a decision with `target_kind: "galaxy"` goes to `answerCourseTree` (`mine` records the reply, `not_mine` discards it as a check rejection).
- `tests/fixtures/course.mjs` gains `scriptCourse(w, reply, { round, extra })` and `returnedWorld()` (an expedition of two prospects, one landed and one put back, returned), built on `sentWorld` and the appended-event shortcuts the frontier tests use.

**Test requirements** (`tests/server/course.test.mjs`, fake provider, `c.roles.course = ["fake"]`): a first course from the owner's text in an empty galaxy is plotted, opens `set_course`, writes nothing to sectors or prospects, and `course.requested` holds the text; the prompt holds the text, the frontier, and (in `returnedWorld`) the facts; each refusal of `courseRefusal` with its words, nothing launched; a plot while an expedition is out is recorded when it has no expedition block and rejected when it has one; a check rejection carries the dry run's labelled finding (`prospect p9: unknown prospect 'zz'`), the next prompt carries the findings, the second in a row opens `course_rejected`; questions open `course_questions`; an empty reply; a wall hit then a plot after `g.now` moves on still carries the owner's text; a replot needs a note and carries text and note; a stale course (append `expedition.returned` after the plot) is set aside `replotted` by the next plot and its proposals are in the new prompt; a discard resolves the decisions and stands; the set-aside race (the getter stand-in piece 1's split tests use, on `g.config.planning.max_prospects`); the galaxy's checkout is at the landed head, is recreated when deleted, and a failed fetch with `landing.via: "pull_request"` refuses before any launch; `showCourse` prints the facts before the account. `tests/server/course-recovery.test.mjs`: a reply left unrecorded is recorded by the next plot with no second flight; a dead plotting is failed (`failStaleCourse`) or recalled under a stop; the main-tree question both ways. `rebuild` byte-equal at the end of each.

- [ ] **Step 1:** fixtures and both test files; run: FAIL.
- [ ] **Step 2:** `prompts/course.md` and `course.ts` (everything but `setCourse`); `answer.ts`.
- [ ] **Step 3:** run both files, `tests/server/via.test.mjs` and the wording guard: pass.
- [ ] **Step 4:** commit `feat(course): the orchestrator plots a course for the galaxy`.

### Task 6: Setting a course

**Lane:** DELEGATE (sol)

**Files:**
- Modify: `src/server/commands/course.ts`
- Create: `tests/server/course-set.test.mjs`

**Interfaces:**
- Consumes: `courseSteps` (Task 2), `courseView`, `clearCourseTrouble` (Task 4), `parseCourse`, `courseCheck`, `renderCourse` (Task 1), `settleExpedition`.
- Produces:
```ts
export function setCourse(g: Galaxy, input: { text?: string; via?: Via }):
  { edited: boolean; sectors: string[]; sighted: string[]; amended: string[]; dropped: string[]; ordered: boolean; expedition?: { id: string; prospects: string[] } };
//   `expedition` is a plain key present only when this call sent one.
```
- **Refused before anything:** no course waits (`no course is waiting to be set`); the course is stale (`the course cannot be set: <stale> — plot it again`); a stop on all traffic when the course sends an expedition (the stop's message); with `text`: the shape findings of `courseCheck({ fromFile: true, … })` as `the course no longer passes its check: <findings>`.
- **With `text`:** the changes are the file's; the debrief and the facts stay as plotted, whatever the file says; `edited` is true when the file's changes differ from the plotted ones.
- **One `appendSteps` transaction**, in this order: a first step that re-reads `courseView` (still `ready`, same voyage, not stale; else `Refusal` `no course is waiting to be set`) and returns `course.set { voyage_id, …the changes as set, edited, expedition_id? }` and the `set_course` decision resolved `set`; then every step of `courseSteps`. A step that refuses turns the whole set into one `Refusal`: `the course no longer applies: <label>: <message>` with every finding of `courseFindings` listed, and nothing is written.
- A missed expedition return is settled first (`settleFirst`, as `setOutExpedition` does), outside the transaction.

**Test requirements:** a full course (a new sector, two new prospects one building on the other, an amended prospect, a drop, an order, an expedition of the two) is set: the events are `course.set`, `decision.resolved`, then the ordinary events in the design's order, all with consecutive ids; the frontier and the expedition read as the course said; the result's keys; `debrief_due` is cleared by a set that carries the debrief; each Review Focus item 1 case (dropped by hand, id sighted by hand, expedition sent by hand) refuses with the labelled finding and leaves `events.maxId` unchanged; a stale course; `--file` text with a block deleted sets the rest with `edited: true`; a changed debrief in the file is ignored and `edited` stays false when nothing else changed; a file whose new prospect builds on a deleted block's prospect is refused by name; a file with no status line passes; setting twice refuses the second; a course with no expedition block sets while an expedition is out; a stop on all traffic refuses a course that sends an expedition and writes nothing; `rebuild` byte-equal.

- [ ] **Step 1:** the test file; run: FAIL.
- [ ] **Step 2:** `setCourse`.
- [ ] **Step 3:** run the file, `tests/server/course.test.mjs` and the wording guard: pass.
- [ ] **Step 4:** commit `feat(course): setting a course applies every change and sends the expedition in one transaction`.

### Task 7: HTTP, CLI, the snapshot and words

**Lane:** DELEGATE (terra)

**Files:**
- Modify: `src/server/http/commands.ts`, `src/cli/run.ts`, `src/cli/format.ts`, `src/server/commands/query.ts`
- Create: `tests/http/course-commands.test.mjs`, `tests/cli/course.test.mjs`

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces:
  - HTTP: `course.plot { text?, note?, provider?, override? }` and `course.replot { note, provider?, override? }` through `runner.start` (a flight: 202 with `voyageId`); `course.set { text? }`, `course.discard {}`, `course.show {}` (`{ text }`) synchronous. Every one accepts `via`.
  - `courseActions(g): ("plot_course" | "replot_course" | "set_course" | "discard_course")[]` in `course.ts` or `query.ts`: `plot_course` when `courseRefusal` is null; `set_course` when ready and not stale; `replot_course` and `discard_course` when a course waits, was rejected, has questions or failed; none under a stop on all traffic.
  - Snapshot: `course: CourseView`, `course_actions`, `course_line` (`courseLine` at the config's rung; `waiting on <provider> fuel` instead when a plot is on offer at `highways` with a debrief due and the limiter would hold it), `roles.course`, `planning.max_prospects`. `status()` gains `course_line`.
  - CLI: the five commands of the Global Constraints. `course plot --note <text>` and `course plot --file <path>` are two ways to give the owner's text (not both; an empty or unreadable file is refused; neither is fine: the course then comes from the galaxy as it stands); `course set --file <path>` reads the edited course; `course show --out <path>` writes what `--file` takes; plain `nexus course` is `course show`. Output: `course plotted: 3 new prospects, 1 changed, an expedition of 2 — waiting for you (nexus course show)`; `course rejected:` and the findings (exit 2); `the orchestrator has questions:` (exit 2); `plotting the course failed: <reason>` (exit 1); `course set: 3 prospects sighted, 1 amended, 1 dropped; expedition E-2 set out with a, b`; `course discarded`. `nexus status` prints the course line first whenever it is not empty, before the expedition's line. `--refuel` is refused (`a course never refuels`). Usage text gains the five lines.

**Test requirements:** HTTP: strict bodies (an unknown key, a non-string `text`), the 202 of a plot and the snapshot's `course` afterwards, a refusal's 409 with the words, `via: "page"` stored on the `set_course` resolution, `course.set` with `text`. CLI: each command's output and exit code, `show --out` → edit → `set --file` round trip, `status` printing the line first, the usage lines. `tests/words-parity.test.mjs` passes.

- [ ] **Step 1:** both test files; run: FAIL.
- [ ] **Step 2:** implement.
- [ ] **Step 3:** run both files, `tests/words-parity.test.mjs`, `tests/http/commands.test.mjs`, `tests/cli/cli.test.mjs`, the wording guard: pass.
- [ ] **Step 4:** commit `feat(course): course commands over HTTP and in the terminal; the snapshot carries the course`.

### Task 8: The scheduler

**Lane:** DELEGATE (sol)

**Files:**
- Modify: `src/server/scheduler/plan.ts`, `src/server/scheduler/loop.ts`
- Create: `tests/server/scheduler-course.test.mjs`

**Interfaces:**
- Consumes: `courseView`, `courseHistory`, `plotCourse`, `recordCourse`, `failStaleCourse`, `recallStaleCourse`, `chooseProvider` with role `course`.
- Produces: `PlannedAction.action` gains `plot_course`, `finish_course`, `fail_stale_course`, `recall_stale_course` (no system, planet or task id); a `Hold` for the galaxy has `role: "course"` and no `systemId`, and `limiter.held` for it carries no system id.
- **The plan**, placed after `return_expedition` and before `open_prospect`:
  - from `verdicts` up: `finish_course` when `courseView().unrecorded`; `fail_stale_course` when a plotting is dead and no stop covers all traffic, `recall_stale_course` when one does.
  - at `highways` only, with no stop on all traffic and no pending decision on the galaxy other than one a plot answers: `plot_course` when a debrief is due and nothing has been plotted, set or discarded since that return; when a waiting course is stale because an expedition returned; once after a first check rejection (not after a second); after a plot ended `out_of_fuel` or `recalled`. A discard since the return means no plot.
  - `plot_course` asks the limiter first; held → a hold, not an action.
- **The loop:** `plot_course` runs `plotCourse(g, { askedBy: <the asked_by of the plot it repeats, else "return"> })` through the runner (no text of its own: the text of record is carried by `plotCourse`); the other three call their functions; `scheduler.acted` carries `{ action, rung }`; an action refused twice in a row is reported as a failure (`the scheduler could not plot a course: …`) and left until the course's state changes, as `open_prospect` is.

**Test requirements** (follow `tests/server/scheduler-map.test.mjs` and `scheduler-frontier.test.mjs`): at `highways` a returned expedition leads to one plotted course carrying the debrief, and to nothing at `manual`, `verdicts` and `roundabout`; no second plot while that course waits; nothing after a discard; a stale waiting course is plotted again once; one retry after a first check rejection, none after the second; a wall hit holds once (`limiter.held` with role `course`) and is plotted again after the reset, with the owner's text when the owner started it; `finish_course`, `fail_stale_course` and `recall_stale_course` from `verdicts`; the order in a pass (`return_expedition`, then the course actions, then `open_prospect`); no pass ever sets, discards or plots with a note; after the owner sets the course, `open_prospect` opens its first prospect.

- [ ] **Step 1:** the test file; run: FAIL.
- [ ] **Step 2:** `plan.ts`, then `loop.ts`.
- [ ] **Step 3:** run the file, `tests/server/scheduler-map.test.mjs`, `tests/server/scheduler-frontier.test.mjs`, the wording guard: pass.
- [ ] **Step 4:** commit `feat(scheduler): at highways a course is plotted when an expedition returns`.

### Task 9: The page

**Lane:** DELEGATE (terra)

**Files:**
- Create: `web/src/course.ts`, `web/src/components/Course.tsx`, `tests/http/page-course.test.mjs`
- Modify: `web/src/types.ts`, `web/src/App.tsx`

**Interfaces:**
- Consumes: `snapshot.course`, `course_actions`, `course_line`; `command()` in `web/src/api.ts` (it adds `via: "page"`).
- Produces (pure helpers in `web/src/course.ts`, importing only `./types`): `asCourse(value): CourseView` (defensive; an older snapshot reads `status: "none"`), `courseActionsOf(snapshot)`, `courseButtons(actions)` (`Plot course…`, `Set course`, `Plot again…`, `Discard`), `plotCommand(text)`, `replotCommand(note)`, `setCommand()`, `discardCommand()` (each `{ name, body }`; there is no generic fall-through), `courseSummary(view)` (the counts in words), `courseText(view)` (facts first, then debrief, overview, and each change as plain lines).
- `Course.tsx`: at the top of the left column, above the expedition: the line, the course's text, a text box for `Plot course…` and a note box for `Plot again…` (Send disabled while empty for the note; a plot may be sent with no text), `Set course`, `Discard`, and a refusal shown the way the map panel shows one. Function only: the Bridge is temporary.

**Test requirements** (`tests/http/page-course.test.mjs`, compiling `web/src/course.ts` and `types.ts` alone as the other page tests do): `asCourse` defaults and pass-through; buttons per action list; each command's name and body (trimmed text; no `text` key when empty); `courseSummary` wording; `courseText` puts the facts before the account. `npm test` runs the web build, which type-checks the component.

- [ ] **Step 1:** the test file; run: FAIL.
- [ ] **Step 2:** helpers, types, the component, its place in `App.tsx`.
- [ ] **Step 3:** run `npm test -- "tests/http/page-course.test.mjs" "tests/words-parity.test.mjs"` and the wording guard (the worktree needs the `node_modules` link; remove it before the worktree is removed): pass.
- [ ] **Step 4:** commit `feat(bridge): the course on the page`.

### Task 10: End to end, wording, docs

**Lane:** KEEP

**Files:**
- Create: `tests/e2e/course.test.mjs`, `tests/live/course.live.test.mjs`
- Modify: `tests/wording.test.mjs`, `docs/FRONTIER.md`, `CLAUDE.md`

- [ ] **Step 1: Wording.** `tests/wording.test.mjs` gains a check that the course files (`src/server/commands/course*.ts`, `src/validate/course-check.ts`, `prompts/course.md`, `web/src/course.ts`, `web/src/components/Course.tsx`) do not use, as whole words in shown text, `draw`, `drawn`, `survey`, `chart`, `approve`, `propose` and their inflections (allow-list the lines that name another command, such as `approve the map`, by exact phrase).
- [ ] **Step 2: End to end** (`tests/e2e/course.test.mjs`, through HTTP against a server at `highways`, fake provider, scripts written at `manual` first): from an empty frontier the owner plots with a product description; the course sights two prospects and proposes an expedition of them; the owner sets it; the fleet opens, maps (the owner approves), delivers and tries each; the owner lands both; the expedition returns; the scheduler plots a second course by itself, carrying the debrief with the server's facts; the snapshot's line says a course is ready; the owner sets it (it sights one more prospect and sends it); `decisions.pending` is empty at the end and every owner answer has `via: "page"`; `rebuild` byte-equal.
- [ ] **Step 3: Run** the e2e file and the wording guard: pass.
- [ ] **Step 4: Docs.** `docs/FRONTIER.md`: a section "The course" (what it is, the five commands, what a stale course is, what each rung does, that setting is always the owner's), the waiting entries and lines, and the "planned next" paragraph removed. `CLAUDE.md`: a fork note "The frontier, part 2 piece 2 (date)" with the names, the steps and the dry run, the galaxy target, the events, the read model, the scheduler's rules, departures from the design and what is open; the Commands list; Gotchas (the default `roles.course` reroutes to `fake`; the tests' fixtures; `course-state.ts` import rule; the dry run's rollback).
- [ ] **Step 5: The full suite, once:** `npm test`. Expected: all pass (rerun alone any known load flake: `tests/e2e/fuel.test.mjs:363`, `tests/server/shakedown-recovery.test.mjs:48`).
- [ ] **Step 6: Whole-branch review**, read-only, then fixes with their own tests.
- [ ] **Step 7: Ask the owner** before the one live check (it spends a real pool): a course from a short product description on the Claude SDK provider, `tests/live/course.live.test.mjs` after the pattern of `tests/live/map-split.live.test.mjs`; record the one sample in `CLAUDE.md`.
- [ ] **Step 8: Commit** `test,docs: the course end to end; fork notes`.

## Self-review notes

- **Spec coverage:** §7.1 → Tasks 3, 5; §7.2 → 5; §7.3 → 1, 2, 5; §7.4 → 4, 5; §7.5 → 5, 6, 7; §7.6 → 3, 4, 7, 9; §7.7 → 8; §8 → Global Constraints, 3, 10; §11 calls 6–10, 12, 13 → Tasks 5, 4, 8, 6, 1, 8, 2.
- **Departures from the design, for the owner to see:** the course check is two parts (shape in the pure module, frontier rules as a dry run of the commands' own steps), which is one of the two ways §7.3 offers; the facts sit in `expedition-facts.ts`, not `frontier-state.ts` (§7.4 allows "or beside it"); the migration only widens `voyages.role` (the galaxy's decisions need no schema change).
- **Open, to decide in the build if they bite:** whether the galaxy's fuel wait shows at rungs below `highways` (this plan: no, nothing is plotted unasked there); whether `course plot` with neither text nor a debrief due and an empty frontier should be refused before a flight is spent (this plan: it flies, and the check's `the course changes nothing` is the answer).
