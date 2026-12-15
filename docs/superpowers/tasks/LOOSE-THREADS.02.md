# TASK: course-stop-fuel-details

## Meta
- **Task ID**: LOOSE-THREADS.02
- **Parent plan**: docs/superpowers/plans/2026-12-14-loose-threads.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: terra

## Objective
Under a stop on all traffic the course still offers its discard when there is something to discard; the snapshot's course line no longer says "waiting on fuel" while a decision is open on the galaxy; and a refusal thrown by a later step of setting a course keeps its details.

## Context
Three review leftovers ruled "to fix" on 2026-12-14 (`docs/notes/open-items-2.md`). Decisions the code cannot tell you:
- `discardCourse` is not refused under a stop; today nothing offers it, because `courseActions` returns `[]` at once. Only the discard is offered under a stop; plot, replot and set stay withheld.
- "A decision open on the galaxy" is what the scheduler already reads as `pendingGalaxy` in `src/server/scheduler/plan.ts`: `g.db.all("decisions.pendingByTarget", { target_id: "" })` is not empty. With one open, the scheduler plots nothing, so the fuel line would be untrue.
- A stop on one system does not touch the course at all, today and after this task.
- Affected workflow IDs is none: this project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/course-commands.test.mjs` | modify | first; test "8: h08" changes its expectation, two new tests |
| `tests/server/course-set.test.mjs` | modify | one new test beside "r17" |
| `src/server/commands/query.ts` | modify | `courseActions`, and the `course_line` lines of `snapshot` only |
| `src/server/commands/course.ts` | modify | the one `catch` in `setCourse` that wraps a step's refusal |

### Do NOT touch
- Every other line of `query.ts` and `course.ts`: `discardCourse`, `courseRefusal`, `courseLineOf`, `status()`, the rest of `snapshot`.
- `src/server/scheduler/**`, `src/server/commands/system.ts`, `map-state.ts` (task .03, .06), `survey.ts`, `prompts/**` (task .04), `init.ts`, `src/cli/**` (task .05), `park.ts` (task .01).
- Every other test file and every fixture; no existing test is retitled or removed.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane (they may be called): `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- `web/**` (the Bridge page is temporary), every migration, every event kind

## Interfaces
As the code stands; no signature changes.

```ts
// src/server/commands/query.ts
export function courseActions(g: Galaxy): CourseAction[] {
  if (stopCovering(g, { systemId: null, planetId: null, moonId: null })) return [];      // <- changes
  ...
  if (["ready", "rejected", "questions", "failed"].includes(view.status) || (view.status === "plotting" && view.dead) || view.ended !== null || view.unrecorded) actions.push("discard_course");   // the discard condition: unchanged, reused
  return actions;
}
// in snapshot():
const courseChoice = effectiveRung(g.config.automation.level) === "highways" && course_actions.includes("plot_course") && course.debrief_due !== null
  ? chooseProvider(g, { role: "course", tier: null, mayRefuel: false }) : null;
const course_line = courseChoice?.kind === "held" ? `waiting on ${courseChoice.provider} fuel` : courseLineOf(g, course);   // <- changes

// src/server/commands/course.ts, inside setCourse:
catch (error) { if (error instanceof Refusal) throw new Refusal(`the course no longer applies: ${label}: ${error.message}`); throw error; }   // <- changes

// src/server/errors.ts
export class Refusal extends Error { constructor(message: string, public readonly details?: Record<string, unknown>) }
```

Rules after this task:
1. Under a stop on all traffic `courseActions` returns `["discard_course"]` when the discard condition above holds, and `[]` otherwise.
2. `course_line` is `waiting on <provider> fuel` only when `courseChoice?.kind === "held"` AND `g.db.all("decisions.pendingByTarget", { target_id: "" })` is empty; otherwise `courseLineOf(g, course)`.
3. The wrapped refusal is `new Refusal(<the same message as today>, error.details)`.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- Words a person reads: places persist, ships move; a stop is issued and lifted; never "hold", "pause" or "freeze". `tests/wording.test.mjs` enforces the stored-word rules.
- Tests use the fake provider only: a config patch pins `c.roles` to fake providers; never reach a real adapter. Time moves by assigning `w.g.now`, never by sleeping. Each test cleans up its world.
- **RED first:** write the tests before touching `src/` or `prompts/`, run the acceptance command, and say in the report what each new test failed on.
- Leave the work uncommitted in the worktree; the controller commits.
- Build worlds, low pools and decisions the way the neighbouring tests in each file already do; copy a helper into the file rather than importing from another test file.

## Acceptance

### Test commands (each must exit 0)
```
npm test -- "tests/http/course-commands.test.mjs"
```
```
npm test -- "tests/server/course-set.test.mjs"
```

### Behavioral criteria
1. `tests/http/course-commands.test.mjs`, test "8: h08" (title may keep its words or become "… leaves only the discard"; keep the `8: h08:` prefix): under a stop on all traffic with a ready course the course actions deep-equal `["discard_course"]`; in the same test, with nothing to discard (course status `none`) under a stop they deep-equal `[]`. **[RED today]**
2. New test `h13:` in that file: a stop issued on one system leaves `course_actions` deep-equal to what they were before that stop.
3. New test `h14:` in that file: at `highways`, with a return due and the course provider's pool below its floor (built as test "h12" builds it) and one decision of kind `course_rejected` open on the galaxy, `course_line` does not start with `waiting on`; once that decision is resolved, `course_line` is exactly `waiting on <the fixture's provider> fuel`. **[RED today]**
4. New test `r18:` in `tests/server/course-set.test.mjs`, beside "r17" and through the same seam r17 uses: a later step that throws `new Refusal("no", { stop: { id: 1 } })` yields a `Refusal` whose message starts `the course no longer applies:` and whose `details` deep-equal `{ stop: { id: 1 } }`. **[RED today]**
5. Every existing test of both files passes, edited only as criterion 1 says.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```
Do not run the project's full suite (seven minutes, the whole CPU): the controller runs it once at review. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the commands outside it.

## Out of Scope
- Do not add options, commands, events or settings not specified above.
- Do not update documentation, notes or rule files (a later task does).
- Do not fix unrelated failing tests or lint warnings; report them.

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
