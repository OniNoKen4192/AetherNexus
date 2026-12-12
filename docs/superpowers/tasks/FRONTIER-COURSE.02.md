# TASK: frontier-steps

## Meta
- **Task ID**: FRONTIER-COURSE.02
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: sol

## Objective
The frontier's rules exist once and can be run two ways. Each frontier and expedition command becomes a **step** (a function that, inside a transaction, checks what the command checks today and returns its one event). A list of steps can be appended for real in one transaction (`appendSteps`) or run as a dry run that is always rolled back and reports every refusal (`trySteps`). A course's changes (new and changed sectors and prospects, drops, an order, an expedition) are turned into such a list by `courseSteps`, and `courseFindings` is their dry run.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §7.3, "One set of rules" and "Closed sectors". A later task (the course) will check the orchestrator's proposal with `courseFindings` and apply it with `appendSteps(courseSteps(...))`; a proposal that passes the first must be accepted by the second unless the database changed in between. That is why no rule may be copied: the commands and the course must run the same step functions.

Decisions the code cannot tell you:
- **Behaviour of the existing commands must not change**: same signatures, same results, same refusal texts, same events. Their existing tests pass unedited. The one new rule is the closed sector on `amendProspect` (below).
- A transaction here is `db.transaction(fn)` (`BEGIN IMMEDIATE` … `COMMIT`, `ROLLBACK` on a throw; not nestable). `append` and `appendAll` open one themselves, so a step must never call them: a step only reads the database and returns events; `appendSteps` / `trySteps` insert and apply them (the module-private `insertAndApply` in `src/db/events.ts`).
- `src/db/events.ts` must not import anything from `src/server/`: `trySteps` is told by its caller which throws are refusals.
- The dry run must leave no trace: no event row, no projection row, and the next real event gets the id it would have got.
- `course-apply.ts` declares the shape of a course's changes itself (structural typing); it does not import `src/validate/`.
- `setOutExpedition` keeps calling its private `settleFirst` before its transaction; the step does not.

Vocabulary for anything a person reads: a prospect is **sighted**, **amended**, **dropped**; an expedition **sets out**. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/db/steps.test.mjs` | create | first: the tests for `appendSteps` / `trySteps` |
| `tests/server/course-apply.test.mjs` | create | the tests for `courseSteps` / `courseFindings` and the closed-sector rule |
| `src/db/events.ts` | modify | add `Step`, `appendSteps`, `trySteps`; change nothing that exists |
| `src/server/commands/frontier.ts` | modify | one exported step per command; the commands call them; the closed-sector rule |
| `src/server/commands/expedition.ts` | modify | `setOutStep`; `setOutExpedition` calls it; nothing else |
| `src/server/commands/course-apply.ts` | create | `CourseChanges`, `courseSteps`, `courseFindings` |

### Do NOT touch
- Every existing test file. In particular these must pass unedited: `tests/server/frontier.test.mjs`, `tests/server/expedition.test.mjs`, `tests/server/prospect-open.test.mjs`, `tests/http/frontier-commands.test.mjs`, `tests/cli/frontier.test.mjs`.
- `src/server/commands/frontier-state.ts`, `expedition-return.ts`, `map.ts`, `system.ts`, `src/db/reducers/**`, `src/db/statements.ts`, `src/server/http/**`, `src/cli/**`, `web/**`, `src/server/scheduler/**`, `tests/fixtures/**`, `tests/helpers.mjs`.
- In `expedition.ts`: `putBackProspect`, `showExpedition`, `openRefusal`, `nextToOpen`, `openProspect`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/db/open.ts
export type NexusDb = { get<T>(name, params?): T | undefined; all<T>(name, params?): T[]; run(name, params?): …; transaction<T>(fn: () => T): T; … };

// src/db/events.ts
export type NexusEvent = { kind: string; ts?: string; system_id?: string | null; /* … */ payload: Record<string, unknown> };
export type EventRow = NexusEvent & { id: number; ts: string };
export function appendAll(db: NexusDb, build: () => NexusEvent[]): EventRow[];   // one transaction; build() runs inside it
export function append(db: NexusDb, ev: NexusEvent, precheck?: () => void): EventRow;
function insertAndApply(db: NexusDb, ev: NexusEvent): EventRow;                  // module-private: inserts the row, runs the reducer

// src/server/errors.ts
export class Refusal extends Error { /* message, optional details */ }

// src/server/commands/frontier.ts — today each command is `append(g.db, <event>, <check>)` (orderFrontier: appendAll)
export function addSector(g: Galaxy, input: { id: string; title: string; goal: string }): { id: string };
export function amendSector(g: Galaxy, input: { id: string; title?: string; goal?: string }): { id: string };
export function closeSector(g: Galaxy, input: { id: string }): { id: string };
export function sightProspect(g: Galaxy, input: { id: string; title: string; purpose: string; sectorId?: string; buildsOn?: string[] }): { id: string; position: number };
export function amendProspect(g: Galaxy, input: { id: string; title?: string; purpose?: string; sectorId?: string | null; buildsOn?: string[] }): { id: string };
export function dropProspect(g: Galaxy, input: { id: string }): { id: string };
export function orderFrontier(g: Galaxy, input: { order: string[] }): { order: string[] };

// src/server/commands/expedition.ts
export function setOutExpedition(g: Galaxy, input: { prospects: string[]; via?: Via }): { id: string; prospects: string[] };
//   today: settleFirst(g); then appendAll(() => { …checks…; return [{ kind: "expedition.set_out", payload: { id, prospects, via } }] })

// src/server/commands/via.ts
export type Via = "command" | "page" | "conversation";   // viaOf(input) gives the default
```

### Produced

```ts
// src/db/events.ts
/** One part of a transaction: it reads the database as the steps before it left it and returns what to append; a throw refuses. */
export type Step = () => NexusEvent[];
/** One transaction. Each step's events are inserted and applied before the next step runs. A throw anywhere appends nothing and is rethrown. */
export function appendSteps(db: NexusDb, steps: Step[]): EventRow[];
/**
 * A dry run: the steps run as in appendSteps, and everything is ALWAYS rolled back.
 * When a step throws and `refusal(error)` returns a string, `<label>: <that string>` is added to the result and the run
 * goes on with the next step (the refused step's events are not applied). When `refusal(error)` returns null the error
 * is rethrown, after the rollback. Returns the findings in step order; [] means every step would be accepted.
 */
export function trySteps(db: NexusDb, steps: { label: string; step: Step }[], refusal: (error: unknown) => string | null): string[];

// src/server/commands/frontier.ts — each returns a Step that does exactly the command's checks and returns its one event
export function addSectorStep(g: Galaxy, input: Parameters<typeof addSector>[1]): Step;
export function amendSectorStep(g: Galaxy, input: Parameters<typeof amendSector>[1]): Step;
export function sightProspectStep(g: Galaxy, input: Parameters<typeof sightProspect>[1]): Step;
export function amendProspectStep(g: Galaxy, input: Parameters<typeof amendProspect>[1]): Step;
export function dropProspectStep(g: Galaxy, input: Parameters<typeof dropProspect>[1]): Step;
export function orderFrontierStep(g: Galaxy, input: Parameters<typeof orderFrontier>[1]): Step;
// The seven commands keep their signatures and results and are implemented as appendSteps(g.db, [xStep(g, input)]).
// closeSector may stay as it is (a course never closes a sector).

// src/server/commands/expedition.ts
export function setOutStep(g: Galaxy, input: { prospects: string[]; via?: Via }): Step;   // the checks and the expedition.set_out event; the id E-<n> is decided inside the step

// src/server/commands/course-apply.ts
export type CourseChanges = {
  sectors: { id: string; title: string; goal: string }[];
  prospects: { id: string; title: string; purpose: string; sector: string | null | undefined; buildsOn: string[] | undefined }[];
  drops: string[]; order: string[];
  expedition: { prospects: string[]; why: string } | null;
};
export function courseSteps(g: Galaxy, course: CourseChanges, via: Via): { label: string; step: Step }[];
export function courseFindings(g: Galaxy, course: CourseChanges): string[];
```

**`courseSteps`**, in this order, one entry each:
1. every sector, label `sector <id>`: when the step runs and no sector with that id is on record → `addSectorStep`; else `amendSectorStep`, passing `title` and `goal` only when they are not empty.
2. every prospect, label `prospect <id>`: no prospect with that id on record → `sightProspectStep` (`sectorId` only when `sector` is a string; `buildsOn` as given, `[]` when undefined); else `amendProspectStep`, passing `title` and `purpose` only when not empty, `sectorId` when `sector` is not undefined (`null` clears it), `buildsOn` when not undefined.
3. every drop, label `drop <id>`: `dropProspectStep`.
4. the order, label `order`, when `order` is not empty: `orderFrontierStep`.
5. the expedition, label `expedition`, when not null: `setOutStep({ prospects, via })`.

Whether an id is "on record" is decided when the step runs (inside the transaction), not when the list is built, so a prospect sighted by an earlier step is amended, not sighted twice, by a later one.

**`courseFindings`** is `trySteps(g.db, courseSteps(g, course, "command"), (error) => error instanceof Refusal ? error.message : null)`.

**The new rule**, in `amendProspectStep`: a `sectorId` that is a string naming a closed sector is refused with `sector '<id>' is closed`, unless the prospect is already in that sector. (`sightProspect` already refuses a closed sector with the same words.)

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- No step calls `append`, `appendAll`, `appendSteps`, `trySteps` or `db.transaction`.
- `trySteps` forces its rollback from inside `db.transaction` (throw a module-private sentinel and catch it outside); it never commits, also when no step refused.
- A reducer never reads the config, git, the disk or the clock; none is changed here.
- No hidden (non-enumerable) properties on any result. If a change seems to clash with an existing test's whole-object comparison, STOP and report it.
- Tests import from `dist/` and end by checking that `rebuild` leaves `dumpProjections` byte-equal (see `finish` in `tests/server/map-split.test.mjs`) and by `w.cleanup()`.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/db/steps.test.mjs" "tests/server/course-apply.test.mjs" "tests/server/frontier.test.mjs" "tests/server/expedition.test.mjs" "tests/server/prospect-open.test.mjs" "tests/http/frontier-commands.test.mjs" "tests/cli/frontier.test.mjs"
```
The first two files do not exist yet: creating them is this task's first step, and the command cannot run before they exist. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
World for all: `worldWithStreams([])` from `tests/fixtures/waterfall.mjs`, or `sentWorld` / `sight` from `tests/fixtures/frontier.mjs` where an expedition is needed. `maxId` is `w.g.db.get("events.maxId").id`.

`tests/db/steps.test.mjs`:
1. `appendSteps`: a second step sees the first step's row (step 1 returns `sector.added` for `s1`; step 2 reads `sectors.byId` and returns `prospect.sighted` in it); the returned rows have consecutive ids.
2. `appendSteps`: a throw in the third of three steps appends nothing: `maxId` and `dumpProjections` are as before, and the error is rethrown.
3. `trySteps`: returns `["two: no", "four: never"]` for five steps of which the second and fourth throw refusals; the third step ran and saw the first step's row; afterwards `maxId` and `dumpProjections` are as before.
4. `trySteps` with no refusal returns `[]` and still leaves `maxId` and `dumpProjections` as before.
5. `trySteps`: a throw that `refusal` maps to `null` is rethrown, and the database is as before.
6. After any `trySteps`, the next real event's id is the old `maxId + 1`.

`tests/server/course-apply.test.mjs`:
7. A course that adds sector `s1` and sights `p1` in it and `p2` building on `p1`, orders `p2, p1` and sends an expedition of `p1, p2` has no findings; `appendSteps(w.g.db, courseSteps(w.g, course, "page").map((entry) => entry.step))` then writes exactly `sector.added`, `prospect.sighted`, `prospect.sighted`, `frontier.ordered`, `expedition.set_out` (with `via: "page"`), in that order.
8. A block for a sector or prospect that is on record amends it: only the given fields change (an empty title or purpose leaves it; `sector: null` clears the sector; `buildsOn: undefined` leaves the list).
9. One finding each, with the label and the command's own words: `prospect p9: unknown sector 'zz'`; a closed sector; `prospect p9: unknown prospect 'zz'` (builds on); a dropped `builds_on`; a cycle between two amended prospects; an amendment of the purpose of a prospect that is open (`…it is a system now…`); `drop p1: prospect 'p1' is still needed by 'p2'`; `order: prospect 'p1' is no longer on the frontier` for a prospect in an expedition; `expedition: unknown prospect 'zz'`; `expedition: prospect 'p2' builds on 'p1', which is not landed and not in this expedition`; `expedition: expedition 'E-1' is out: one expedition at a time`.
10. Two findings from one course come back together, in step order, and a step after a refused one still runs (a course whose first prospect is refused and whose second is fine yields exactly one finding).
11. After `courseFindings`, with or without findings, `maxId` and `dumpProjections` are as before.
12. The closed-sector rule: `amendProspect` moving a prospect into a closed sector throws a `Refusal` `sector '<id>' is closed`; amending the title of a prospect whose own sector was closed later succeeds; naming that same closed sector again in the amendment succeeds.
13. The five existing test files pass unedited.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- The course itself: parsing, plotting, setting, HTTP, CLI, the page, the scheduler.
- `closeSector`, `putBackProspect`, `openProspect` as steps.
- Any change to refusal texts, events or reducers beyond the one new rule.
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
- **Original sha256**: a74110e546c5c395df23c4bb71025b1e61e006f470fa48a58f48b490352279a1
- **Verdict ref**: FIX (round 0), FRONTIER-COURSE.02, lanes-reviewer
- **Deviation**: Round 0 came back BLOCKED: the spec required the new closed-sector rule on `amendProspect` and also that `tests/server/frontier.test.mjs` pass unedited, while that file's test "a closed sector is accepted when a prospect is amended" asserted the old behaviour. The controller ruled that the rule stands and replaced that one test with "a prospect cannot be moved into a closed sector; one already there stays and can be amended". The delegate did not edit the file.
- **Reason accepted**: the rule is the approved design (`docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §7.3, "Closed sectors"); the replaced test asserted exactly what the design removes; the replacement asserts the design's wording, including that a prospect already in a sector closed later stays and can be amended.
- **Affected paths**: `tests/server/frontier.test.mjs` (that one test and nothing else)
- **Acceptance criteria**: criterion 13 reads "the five existing test files pass, unedited apart from that one test"; all others unchanged.
