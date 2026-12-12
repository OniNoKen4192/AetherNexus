# TASK: course-scheduler-fix1

## Meta
- **Task ID**: FRONTIER-COURSE.08-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.08 round 0 (in the worktree, uncommitted or committed by the controller)
- **Estimated scope**: S
- **Model hint**: sol

## Objective
Three things are wrong after round 0 of FRONTIER-COURSE.08; nothing else is to change.

1. **The scheduler answers the owner's main-tree question by itself.** When a plotting comes back after the main tree changed, the reply is kept back behind the decision `main_tree_changed` on the galaxy (`plotCourse` returns `tree_question`, `courseView(g).unrecorded` is true). From `verdicts` up the scheduler today plans `finish_course` in that state and records the reply (`course.plotted`, `set_course` opens, `scheduler.acted { action: "finish_course" }`). The owner's answer then does nothing: `not_mine` writes only `decision.resolved` and the course stays waiting and can be set; `mine` returns `{ outcome: "failed", reason: "docked" }`. While that question is pending the scheduler must plan nothing for the course.
2. **The course's failure memory outlives a change of state.** After two failures of a course action, a stop on all traffic that is issued and lifted leaves the action skipped for good, because the memory is only compared when the action is planned and the state has come back to what it was. For the frontier (`failedFrontier`) any change of state between two passes clears the memory; the course must do the same.
3. **Tests 7, 8 and 9 leave stated clauses of their criteria unasserted** (the code is right in all three; only the tests change).

## Context
The design (`docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §7.1, the line "A main-tree change during the flight keeps the reply back behind the usual question, as for a drawing") is what rule 1 of the round-0 spec missed: the map's scheduler plans nothing while any decision is pending on its system, and the shakedown's `finish_shakedown` is not planned while `main_tree_changed` is pending. `plotCourse` itself refuses to finish an unrecorded course while the question is pending; the scheduler's `finish_course` calls `recordCourse` directly, which has no such check, so the check belongs in the plan.

Decisions the code cannot tell you:
- "The galaxy's main-tree question" is a pending row of `decisions.pendingByTarget` with `target_id: ""`, `target_kind: "galaxy"` and `kind: "main_tree_changed"` (`plan.ts` already reads these rows as `pendingGalaxy`).
- The two answers are `answerQuestion(g, { decisionId, answer: "mine" | "not_mine" })` from `dist/server/commands/answer.js`; nothing about them changes.
- A plotting that changes the main tree is built in a test by replacing `w.g.adapters.fake` with an adapter whose `dispatch` commits a file in `w.dir` and then yields `done` with the reply, exactly as `adapterChangingTree` in `tests/server/course-recovery.test.mjs` does (copy it into the test file; do not import from a test file).
- Vocabulary is unchanged: the orchestrator plots a course; never draw, survey, chart, approve or propose for a course; never `saga`, `epic`, `sprint`, `backlog`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-course.test.mjs` | modify | three new tests `F1`, `F2`, `F3`; tests `7`, `8`, `9` tightened in place; first |
| `src/server/scheduler/plan.ts` | modify | rule 1 only |
| `src/server/scheduler/loop.ts` | modify | the course failure memory only |

### Do NOT touch
- Every other line of `plan.ts` and `loop.ts`: rules 2 and 3 of the plan, the hold, `execute`, `recordHold`, the messages, `courseStateKey`'s contents, the frontier's, the map's, the shakedown's and the moons' code.
- Tests `1`–`6` and `10`–`14` of `tests/server/scheduler-course.test.mjs`: not edited, not retitled, not removed. Tests `7`, `8`, `9` keep their titles and every assertion they have now.
- `src/server/commands/**` (in particular `course.ts`, `course-state.ts`, `answer.ts`), `src/server/limiter/**`, `src/server/http/**`, `src/cli/**`, `src/db/**`, `web/**`, `prompts/**`.
- Every other test file and every fixture. `tests/server/scheduler-map.test.mjs`, `scheduler-frontier.test.mjs` and `scheduler-shakedown.test.mjs` must pass unedited.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

No signature changes. Two rules change:

```ts
// src/server/scheduler/plan.ts — rule 1 of "The plan" becomes:
// 1. From `verdicts` up, `finish_course` when `courseView(g).unrecorded`
//    AND no decision of kind `main_tree_changed` is pending on the galaxy (also under a stop).
//    While that decision is pending, rules 2 and 3 are still read in order, as they are today
//    (rule 3 already plans nothing then: `courseRefusal(g)` is not null). So with the question pending
//    and nothing else wrong, the plan holds no course action and no course hold at any rung.

// src/server/scheduler/loop.ts — the failure memory of the course actions:
// At the start of every pass the course's state key (the existing `courseStateKey()`) is compared with the key of the
// pass before; when it differs, the whole course failure memory is cleared — the same thing `frontierState` and
// `failedFrontier.clear()` do for the frontier. The per-action comparison that is there now stays.
```

Everything else of the round-0 spec's Produced section, "The plan" and "The loop" stands unchanged.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- A galaxy with no course event, no course voyage and no returned expedition still plans exactly what it planned before.
- New tests are titled `test("F1: …"`, `test("F2: …"`, `test("F3: …"`, each at the start of a line, one per criterion below, never merged. Assert every clause of the criterion: whole action objects and whole lists with `deepEqual`, exact messages, exact event payloads. One statement per line.
- Tests: fake provider only (the tree-changing adapter above stands in for it in F1 and F2). Worlds from `tests/fixtures/course.mjs` (`returnedWorld(roles)`). Loop-level tests use the file's existing `startScheduler`, `close`, `pass`, `until` helpers and set the rung with `setAutomationLevel`. Time moves by assigning `w.g.now`, never by sleeping. Each test ends with its scheduler closed and `w.cleanup()`.
- **RED first:** write F1, F2 and F3 before touching `src/`, run the second acceptance command, and confirm that exactly those three fail (the tightened 7, 8, 9 pass before and after: they pin code that is already right). Say in the report what each of the three failed on.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const t=fs.readFileSync('tests/server/scheduler-course.test.mjs','utf8').split(/\r?\n/).filter(l=>l.startsWith('test('));const want=['1','2','3','4','5','6','7','8','9','10','11','12','13','14','F1','F2','F3'];const miss=want.filter(n=>t.some(l=>l.slice(6).startsWith(n+':'))===false);if(miss.length){console.error('no test titled: '+miss.join(' '));process.exit(1)}"
```
```
npm test -- "tests/server/scheduler-course.test.mjs" "tests/server/scheduler-frontier.test.mjs" "tests/server/scheduler-map.test.mjs"
```
The first command fails today (`no test titled: F1 F2 F3`). If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the commands outside it.

### Behavioral criteria (`tests/server/scheduler-course.test.mjs`)

New tests:

- **F1 [RED today]** — the question keeps the record back, and `not_mine` is honoured. In `returnedWorld(roles)` with the tree-changing adapter, `plotCourse(w.g, { askedBy: "return" })` returns outcome `tree_question`. Then: `courseView(w.g).unrecorded` is `true`; the kinds of the decisions pending on the galaxy deep-equal `["main_tree_changed"]`; at `manual`, `verdicts`, `roundabout` and `highways` the course actions (names ending in `_course`) deep-equal `[]` and no hold has role `course`. A scheduler at `verdicts` runs three passes: the log holds no `course.plotted`, no `scheduler.acted` whose payload action is `finish_course`, and the pending kinds are still `["main_tree_changed"]`. Then `answerQuestion(w.g, { decisionId, answer: "not_mine" })`: the kinds of the events it wrote deep-equal `["course.rejected", "decision.resolved"]`, its `course.findings` deep-equal `["the main tree changed while the course was plotted"]`, and `courseView(w.g).status` is `rejected`. After the scheduler is closed, the course actions planned at `highways` deep-equal `[{ action: "plot_course", taskId: "", first: false, askedBy: "return" }]` (one retry after a first rejection, as before).
- **F2 [RED today]** — `mine` records it, once, and the scheduler never does. Same build in a world of its own; a scheduler at `highways` runs three passes (no `course.plotted`, no new `voyage.launched` of role `course`); `answerQuestion(w.g, { decisionId, answer: "mine" })` returns `course.outcome` `plotted`, and the kinds of the events it wrote deep-equal `["decision.resolved", "course.plotted", "decision.opened"]`; after three more passes the log holds exactly one `course.plotted`, exactly one `voyage.launched` of role `course`, and no `scheduler.acted` whose payload action is `finish_course`.
- **F3 [RED today]** — a change of state clears the failure memory. In `returnedWorld(roles)` with the stand-in runner of test `14` (its `start` throws `launch broke`), at `highways`: after six passes the reports deep-equal two entries `{ taskId: "course", message: "the scheduler could not plot a course: launch broke" }`. `stopTraffic(w.g, { target: "galaxy" })`, two passes: still two reports, and the plan at `highways` holds no course action. `resumeTraffic(w.g, { target: "galaxy" })`, six passes: the reports deep-equal four such entries (two more, and no fifth).

Existing tests, tightened in place (they pass before and after the code change):

- **7** — (a) the limiter's own answer is read: `chooseProvider(w.g, { role: "course", tier: null, mayRefuel: false })` (from `dist/server/limiter/limiter.js`) has kind `held`, and its `until` is a string; the plan's whole `holds` list deep-equals `[{ taskId: "", role: "course", provider: "fake", reason: "dry", until: <that until> }]` (not a list filtered by role, and not compared with itself). (b) After the passes, the payload of the one `limiter.held` deep-equals `{ role: "course", provider: "fake", reason: "dry", until: <that until> }`, and its `system_id` and `planet_id` are both `null`.
- **8** — after `rate_limited` is pending: no hold of the plan at `highways` has role `course`; three more passes; exactly two `voyage.launched` of role `course` are in the log.
- **9** — the plan is asserted **before** the stop is issued as well: `[]` at `manual`, `[{ action: "finish_course", taskId: "", first: false }]` at `verdicts`, `roundabout` and `highways`; then the stop is issued and the assertions that are there now follow unchanged.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```
Do not run the project's full suite and do not run `tests/server/scheduler-shakedown.test.mjs` (seven minutes, the whole CPU): the controller runs it once at review.

## Out of Scope
- Any other rule of the plan or the loop, including: `finish_course` while a newer plotting is in flight, the retry rules of `plot_course`, the hold.
- Any change to `recordCourse`, `plotCourse`, `answerCourseTree` or the read models.
- HTTP, CLI, the snapshot, the page.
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
