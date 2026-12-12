# TASK: course-scheduler

## Meta
- **Task ID**: FRONTIER-COURSE.08
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.04, .05, .06, .07 (all landed on the working branch)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
At the rung `highways` the scheduler has a course plotted by itself when an expedition returns, plots once more after a first check rejection, and plots again after a wall hit or a recall. From `verdicts` up it finishes a course whose record a crash cut short and ends a plotting whose process died. It never sets a course, never discards one and never plots with a note: those are the owner's.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §7.7. The pattern is the map's (`draw_map`, `finish_map`, `fail_stale_map`, `recall_stale_map` in `src/server/scheduler/plan.ts` and `loop.ts`) and the frontier's (`open_prospect`, `return_expedition`); the difference is that a course belongs to the galaxy, so its actions carry no system, planet, task, prospect or expedition id. Where this spec is silent, do what the map does.

Decisions the code cannot tell you:
- `courseView(g)` and `courseRefusal(g)` already hold most of the rules: `courseRefusal(g)` is not null under a stop on all traffic, while a course is being plotted, while a course waits that is not stale, and while the galaxy has an unanswered main-tree question.
- "Since the return" is read from `events.courseLog` (it holds the `course.*` events and `expedition.set_out` / `expedition.returned`, oldest first): the return is the newest `expedition.returned` whose `payload.id` is `courseView(g).debrief_due`.
- A decision "on the galaxy" is a pending row of `decisions.pendingByTarget` with `target_id: ""` whose `target_kind` is `galaxy`.
- The galaxy's default `roles.course` is `["claude", "fake"]`; tests pin `c.roles.course = ["fake"]` (and the other roles) in the world's config patch.
- Vocabulary for anything a person reads: the orchestrator **plots** a course; never draw, survey, chart, approve or propose for a course. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-course.test.mjs` | create | first |
| `src/server/scheduler/plan.ts` | modify | the four actions, the hold |
| `src/server/scheduler/loop.ts` | modify | running them, the hold's record, the failure memory |

### Do NOT touch
- `src/server/commands/**` (in particular `course.ts`, `course-state.ts`, `query.ts`), `src/server/limiter/**`, `src/server/http/**`, `src/cli/**`, `src/db/**`, `web/**`, `prompts/**`.
- Every existing test file and fixture. `tests/server/scheduler-map.test.mjs`, `scheduler-frontier.test.mjs` and `scheduler-shakedown.test.mjs` must pass unedited; if one of their whole-list comparisons breaks, STOP and report BLOCKED with the assertion.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/server/commands/course-state.ts
export type CourseView = { status: "none" | "plotting" | "ready" | "rejected" | "questions" | "failed" | "set" | "discarded"; voyage_id: string | null; round: number;
  unrecorded: boolean;                       // a plotting came back and its record was cut short
  ended: "out_of_fuel" | "recalled" | null;  // how the newest plotting ended, when nothing was decided after it
  stale: string | null;                      // a waiting course an expedition has overtaken
  dead: boolean;                             // status "plotting" and the process that flies it is gone
  debrief_due: string | null;                // the returned expedition no set course has debriefed
  /* … */ };
export function courseView(g: Galaxy): CourseView;
export function courseHistory(g: Galaxy): { askedBy: "owner" | "return" | null; /* … */ };   // who asked for the newest plotting since the last set or discard

// src/server/commands/course.ts
export function courseRefusal(g: Galaxy, opts?: { replot?: boolean }): string | null;
export function plotCourse(g: Galaxy, input: { askedBy?: "owner" | "return"; signal?: AbortSignal; onLaunched?: (voyageId: string) => void; /* … */ }): Promise<CourseResult>;
//   carries the text of record and the debrief's facts by itself; finishes an unrecorded course without a flight
export function recordCourse(g: Galaxy, voyageId: string): CourseResult;       // voyageId: the newest course voyage whose status is "docked" (voyages.courseAll, oldest first)
export function failStaleCourse(g: Galaxy): { voyageId: string };
export function recallStaleCourse(g: Galaxy): { voyageId: string };

// src/server/limiter/limiter.ts
chooseProvider(g, { role: "course", tier: null, mayRefuel: false, capacity })   // kind "fly" | "held" (provider, reason, until?) | …, as for role "map"

// src/server/scheduler/plan.ts: PlannedAction, Hold, PlanCtx (busy), planWithHolds; effectiveRung, atLeast.
// src/server/scheduler/loop.ts: execute(a), recordHold(hold), pass(), busy, runner.start(key, run), runner.report({ taskId, message }),
//   the failure memory of open_prospect (failedFrontier: a count per state key, skipped from the second failure in the same state).
```

### Produced

```ts
// src/server/scheduler/plan.ts
// PlannedAction.action gains "plot_course" | "finish_course" | "fail_stale_course" | "recall_stale_course".
// A course action is exactly { action, taskId: "", first: false }, plus on plot_course only: askedBy: "owner" | "return".
//   PlannedAction gains the optional key  askedBy?: "owner" | "return"   (present only on plot_course).
// A Hold for the course is exactly { taskId: "", role: "course", provider, reason } plus until when the limiter gave one; no systemId, no planetId.
```

**Where in the pass:** the course actions (and the course's hold) come after `return_expedition` and the planet actions that already follow it, and directly before `open_prospect`; at most one course action per pass.

**The plan**, first match wins:
1. From `verdicts` up, `finish_course` when `courseView(g).unrecorded` (also under a stop).
2. From `verdicts` up, when the status is `plotting` and `dead`: `recall_stale_course` when a stop covers all traffic (`stopCovering(g, {})`), else `fail_stale_course`.
3. At `highways` only, `plot_course`, when all of these hold: `"galaxy"` is not in `ctx.busy`; `courseRefusal(g)` is null; and one of:
   - (a) **a stale waiting course**: the status is `ready`, `stale` is not null and `debrief_due` is not null; no decision is pending on the galaxy other than `set_course`. `askedBy: "return"`.
   - (b) **a return nobody has answered**: `debrief_due` is not null, the status is `none`, `set` or `discarded`, `ended` is null, no decision is pending on the galaxy, and since the return `events.courseLog` holds no `course.requested` and no `course.set_aside` with outcome `discarded`. `askedBy: "return"`.
   - (c) **a first check rejection**: the status is `rejected` and no decision is pending on the galaxy (a second rejection in a row opened `course_rejected`, and then nothing is planned). `askedBy`: `courseHistory(g).askedBy`, or `"return"` when that is null.
   - (d) **a wall hit or a recall**: `ended` is not null and no decision is pending on the galaxy (a second wall hit in a row opened `rate_limited`). `askedBy` as in (c).
   Then the limiter is asked, as for a map: `fly` → the action; `held` → the hold and no action; anything else → nothing.

Nothing else is ever planned for the course: no rung sets, discards or plots with a note, and below `highways` there is no `plot_course` and no hold.

**The loop:**
- `plot_course`: `busy.add("galaxy")`, then `runner.start("galaxy", ({ signal, onLaunched }) => plotCourse(g, { askedBy: a.askedBy, signal, onLaunched }).finally(…))` exactly as `draw_map` does with its system id (the key leaves `busy` and the scheduler wakes when the flight ends; a refused launch removes the key and rethrows). The loop's `ctx()` already passes `busy`.
- `finish_course`: `recordCourse(g, <the newest docked course voyage's id>)`. `fail_stale_course`: `failStaleCourse(g)`. `recall_stale_course`: `recallStaleCourse(g)`.
- After an action that ran: `scheduler.acted` with no scope ids and payload exactly `{ action, rung }`.
- **Failures** follow `open_prospect`: a memory keyed by the action, with a state key of the course (at least: status, round, `ended`, `stale`, `debrief_due`, `unrecorded`, the ids of the decisions pending on the galaxy, whether a stop covers all traffic). Each failure is reported with `runner.report({ taskId: "course", message })`; after two failures in the same state the action is skipped until the state changes. Messages: `the scheduler could not plot a course: <error>`, `the scheduler could not finish recording the course: <error>`, `the scheduler could not end the plotting of the course: <error>` (both stale actions).
- **The hold's record** (`recordHold`): `limiter.held` with no scope ids and payload `{ role: "course", provider, reason }` plus `until` when given. Not repeated: reading the log backwards, stop at a `voyage.launched` whose `payload.role` is `course`; a `limiter.held` with `payload.role` `course` and the same provider, reason and until means nothing is written. In `pass()`, the message for a hold that could not be recorded names `the course` where it names a system, planet or task.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- The order and content of every existing planned action and hold stay as they are; a galaxy with no course event, no course voyage and no returned expedition plans exactly what it planned before.
- No hidden (non-enumerable) properties; `askedBy` is a plain optional key.
- **One `test(...)` per numbered criterion** under Acceptance, its title starting with the number and a colon (`test("3: …"`), at the start of a line; never merge two criteria into one test, and assert every clause of the criterion (whole action objects with `deepEqual`, exact messages, exact event payloads). One statement per line. Thin tests are the usual reason this lane's work is sent back.
- Tests: fake provider only. Worlds from `tests/fixtures/course.mjs` (`returnedWorld(patch)`: expedition `E-1` has returned, `p1` landed, `p2` put back; `scriptCourse(w, reply, { round, extra })`; `courseReply`, `courseProspect`) and `tests/fixtures/frontier.mjs` (`sentWorld`). The patch pins every role to `["fake"]`, `course` included. Plan-level tests call `planWithHolds(w.g, { ownPid: process.pid, rung })`; loop-level tests build the scheduler as `startScheduler` in `tests/server/scheduler-frontier.test.mjs` does (copy its `until`, `startScheduler`, `close`, `pass` helpers) and set the rung with `setAutomationLevel`. A wall hit is a script whose steps are `[{ error: { classification: "rate_limited", message: "wall", resets_in_ms: 200 } }]` (`extra: { steps: […] }`); time moves by assigning `w.g.now`, never by sleeping for the reset. Each test ends with its scheduler closed and `w.cleanup()`.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const t=fs.readFileSync('tests/server/scheduler-course.test.mjs','utf8').split(/\r?\n/).filter(l=>l.startsWith('test('));const miss=[1,2,3,4,5,6,7,8,9,10,11,12,13,14].filter(n=>t.some(l=>l.slice(6).startsWith(n+':'))===false);if(miss.length){console.error('no test titled: '+miss.join(' '));process.exit(1)}"
```
```
npm test -- "tests/server/scheduler-course.test.mjs" "tests/server/scheduler-frontier.test.mjs" "tests/server/scheduler-map.test.mjs"
```
The test file does not exist yet: creating it is this task's first step. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the commands outside it.

### Behavioral criteria (`tests/server/scheduler-course.test.mjs`)
1. The plan after a return: in `returnedWorld`, the course actions planned at `highways` deep-equal `[{ action: "plot_course", taskId: "", first: false, askedBy: "return" }]`; at `manual`, `verdicts` and `roundabout` no action whose name ends in `_course` is planned and no hold has role `course`.
2. The loop after a return: at `highways` one course is plotted (one `voyage.launched` with role `course`, `course.requested` with `asked_by: "return"` and the debrief's expedition, one `course.plotted` carrying a debrief), `scheduler.acted` with payload exactly `{ action: "plot_course", rung: "highways" }` and no `system_id` is in the log, and further passes launch no second plotting while that course waits (`courseView().status` is `ready`, the plan holds no course action).
3. A discard: after the owner discards that course (`discardCourse`), no `plot_course` is planned at `highways`, pass after pass (no new `voyage.launched`).
4. A stale waiting course: a course plotted by the owner while `E-1` is out (`sentWorld`, frontier-only reply), then the expedition returns (as `returnedWorld` makes it return): the plan at `highways` is `plot_course` with `askedBy: "return"`; after the loop has plotted it once the new course is not stale and nothing more is planned.
5. One retry after a first check rejection: a reply that fails the check (`courseProspect("p9", { buildsOn: ["zz"] })`) as round 1 and again as round 2: the loop plots twice and no third time; after the second, the decision `course_rejected` is pending on the galaxy and the plan holds no course action.
6. The retry keeps who asked: the owner plots (`plotCourse(g, { text: "the text" })`) with a reply that fails the check, at `highways`: the planned action is `plot_course` with `askedBy: "owner"`, and the plotting the loop launches has `course.requested` with `asked_by: "owner"` and a prompt-of-record text of `the text` (`courseHistory(g).text`).
7. A wall hit: round 1 hits the wall. The plan then holds no `plot_course` and exactly one hold, deep-equal to `{ taskId: "", role: "course", provider: "fake", reason: "dry", until: <the limiter's> }`; the loop writes exactly one `limiter.held` with payload role `course` and no `system_id`, however many passes follow; once `w.g.now` is past `until`, `plot_course` is planned again and the loop plots round 2.
8. A second wall hit in a row opens `rate_limited` on the galaxy and nothing more is planned for the course.
9. `finish_course`: a course whose plotting came back and was not recorded (as test `g01` in `tests/server/course-recovery.test.mjs` builds one) is planned as `{ action: "finish_course", taskId: "", first: false }` at `verdicts`, `roundabout` and `highways`, not at `manual`, and also under a stop on all traffic; the loop at `verdicts` records it (`course.plotted`, no new `voyage.launched`) and writes `scheduler.acted` `{ action: "finish_course", rung: "verdicts" }`.
10. A dead plotting: a course voyage left `launched` by a dead process (as `tests/server/course-recovery.test.mjs` builds one) plans `fail_stale_course` at `verdicts` and up and nothing at `manual`; under a stop on all traffic it plans `recall_stale_course` instead; the loop runs each (the voyage ends `adrift` with `course_failed` pending, or `recalled` with no decision).
11. The order in a pass: with a return due, a course to finish and a prospect to open in one plan, `return_expedition` comes before the course action and the course action before `open_prospect` (build the three states in any world where all three are planned, or assert the two pairs in two worlds).
12. Never the owner's part: across the loops of criteria 2, 4 and 5 (assert in this test with its own world: a returned world run to a waiting course, then ten more passes) the log holds no `course.set`, no `course.set_aside` and no `course.requested` whose payload has a `note`.
13. After the owner sets it: the scheduler's course is set by `setCourse` (a reply that sights `a` and sends an expedition of `a`); the next plan at `highways` holds `open_prospect` for `a` and no course action.
14. A failure is remembered: with `plotCourse` made to refuse (a pending main-tree question would hide the action, so instead make the launch throw: point `w.g.adapters.fake` at an adapter whose `run` throws before launch, or give `roles.course` a provider that does not exist after planning — any way that makes `execute` throw for `plot_course` while the plan still holds it), the reports hold `the scheduler could not plot a course: …` at most twice for the same state, with `taskId: "course"`, however many passes follow.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- HTTP, CLI, the snapshot's `course_line` and its fuel wording, the page.
- Any change to what `plotCourse`, `recordCourse`, the stale functions or the read models do.
- A fuel line or a hold below `highways`.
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
- **Original sha256**: fe69a3e1a4c07d082befb4059f244d880d5f78f6409f90bd8f805c6ce0528ce7
- **Verdict ref**: FIX, FRONTIER-COURSE.08 round 0, lanes-reviewer
- **Deviation**: tests 2, 3, 4, 5, 6, 10, 11, 13 and 14 assert some clauses more loosely than "whole objects, every clause" (one further pass in test 2; the plan read once in test 3; no launch count in tests 4 and 6; `some(...)` for a pending decision or event in tests 5, 9, 10 and 13; the recall planned at `verdicts` only in test 10; index comparisons in two worlds in test 11; a direct `plotCourse(g, { askedBy: "return" })` in test 13; a stand-in runner whose `start` throws in test 14).
- **Reason accepted**: each stated clause is still pinned by what the test asserts, and the reviewer's probes confirmed the code behind each.
- **Affected paths**: `tests/server/scheduler-course.test.mjs`
- **Acceptance criteria**: unchanged

### A2 — 2026-12-11 — correction found at review (the spec's own rule)
- **Original sha256**: fe69a3e1a4c07d082befb4059f244d880d5f78f6409f90bd8f805c6ce0528ce7
- **Verdict ref**: FIX, FRONTIER-COURSE.08 round 0, lanes-reviewer
- **Deviation**: none by the implementer. Rule 1 of "The plan" as written let the scheduler record a reply kept back behind the galaxy's main-tree question; the failure memory lacked the pass-level clear that `open_prospect` has.
- **Reason**: design §7.1 keeps the reply back behind the question, as for a drawing.
- **Affected paths**: `src/server/scheduler/plan.ts`, `src/server/scheduler/loop.ts`, `tests/server/scheduler-course.test.mjs`
- **Acceptance criteria**: rule 1 becomes "`finish_course` when `courseView(g).unrecorded` and no `main_tree_changed` decision is pending on the galaxy (also under a stop)"; a change of the course's state between two passes clears the course failure memory; criteria F1, F2, F3 and the tightened 7, 8, 9 of `FRONTIER-COURSE.08-FIX1.md`.

### A3 — 2026-12-11 — accepted deviations (fix round 1)
- **Original sha256**: fe69a3e1a4c07d082befb4059f244d880d5f78f6409f90bd8f805c6ce0528ce7 (delta spec `FRONTIER-COURSE.08-FIX1.md`: 5778d2ec144666f2cadeba39b4e668b6d657fe12369a086f397b799f4136cf13)
- **Verdict ref**: APPROVE, FRONTIER-COURSE.08-FIX1 (fix round 1), lanes-reviewer
- **Deviation**: F1 runs two passes at `verdicts` and F2 two passes at `highways` before the answer, where the delta spec says three. F2 asserts a total of one `voyage.launched` of role `course` instead of a before/after comparison. In test 7, `hold.length === 1` and the self-compared `deepEqual` are replaced by a `deepEqual` of the whole `holds` list against the limiter's `until`. The implementer did not verify RED-first.
- **Reason accepted**: on round-0 source the first pass at the rung records the reply, so two passes pin the clause; the replacements are stricter. The reviewer ran the new test file against round-0 `plan.ts` and `loop.ts`: exactly F1, F2 and F3 fail; 7, 8 and 9 pass before and after.
- **Affected paths**: `tests/server/scheduler-course.test.mjs`
- **Acceptance criteria**: unchanged
