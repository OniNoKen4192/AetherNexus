# TASK: course-set

## Meta
- **Task ID**: FRONTIER-COURSE.06
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.01, .02, .04, .05 (all landed on the working branch)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
The owner **sets** the waiting course: `setCourse` applies every change of the course to the frontier and, when the course has one, sends its expedition, all in **one transaction**, with the owner's decision (`course.set`) on record first. The course may be set as plotted or as an edited text (what `showCourse` prints, changed by the owner). Nothing is half applied: any refusal writes nothing.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §7.3 ("One set of rules") and §7.5. Recording a plotted course wrote nothing to the frontier (Task 5); this is the only place a course's changes are applied. The rules are the frontier's own commands, run as steps (`courseSteps` in `course-apply.ts`): a course that passed its dry run when it was plotted is accepted here unless the galaxy changed in between, and then the owner is told exactly which change no longer applies.

Decisions the code cannot tell you:
- `courseView().voyage_id` names the NEWEST course voyage, which may be a later plotting that was recalled or ran dry. The voyage a waiting course belongs to is the `voyage_id` in the payload of the newest `course.plotted` event (`events.courseLog`); use that everywhere here.
- For an edited text the shape check is `courseCheck(parsed, { fromFile: true, … })`, where `factsGiven` means "the plotted course carries a debrief" (a non-empty `debrief` on the `course.plotted` event). A file needs no status line, and a status line in it decides nothing.
- The debrief and the facts are the orchestrator's and the server's: they stay as plotted whatever the file says.
- A set course closes the conversation: `courseHistory` reads nothing older than a `course.set`, and a `course.set` that carries `expedition_id` is what clears `debrief_due`.
- Vocabulary for anything a person reads: the owner **sets** a course; never approve, accept or apply. A prospect is sighted, amended, dropped; an expedition sets out. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/course-set.test.mjs` | create | first |
| `src/server/commands/course.ts` | modify | add `setCourse` and what it needs; change no existing behaviour |

### Do NOT touch
- `src/server/commands/course-state.ts`, `expedition-facts.ts`, `course-apply.ts`, `frontier.ts`, `expedition.ts`, `expedition-return.ts`, `frontier-state.ts`, `answer.ts`, `src/db/**`, `src/server/http/**`, `src/cli/**`, `src/server/scheduler/**`, `web/**`, `prompts/**`.
- Every existing test file and fixture (use `tests/fixtures/course.mjs` and `tests/fixtures/frontier.mjs` as they are).
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/db/events.ts
export type Step = () => NexusEvent[];
export function appendSteps(db: NexusDb, steps: Step[]): EventRow[];     // one transaction; a throw appends nothing and is rethrown

// src/server/commands/course-apply.ts
export type CourseChanges = { sectors: { id; title; goal }[]; prospects: { id; title; purpose; sector: string | null | undefined; buildsOn: string[] | undefined }[]; drops: string[]; order: string[]; expedition: { prospects: string[]; why: string } | null };
export function courseSteps(g: Galaxy, course: CourseChanges, via: Via): { label: string; step: Step }[];
//   order: sectors, prospects, drops, the order, the expedition; events sector.added | sector.amended, prospect.sighted | prospect.amended,
//   prospect.dropped, frontier.ordered, expedition.set_out { id: "E-<n>", prospects, via }
export function courseFindings(g: Galaxy, course: CourseChanges): string[];   // the dry run: "<label>: <the command's refusal>", [] when all would be accepted

// src/server/commands/course-state.ts
export function courseView(g: Galaxy): CourseView;      // status, course (CourseBody: debrief, overview, sectors, prospects, drops, order, expedition), facts, stale, …
export function clearCourseTrouble(g: Galaxy, outcome: string, via: Via): NexusEvent[];   // resolves every pending course decision on the galaxy (and supersedes an adrift plotting)

// src/validate/course-check.ts
export function parseCourse(raw: string): ParsedCourse;
export function courseCheck(parsed: ParsedCourse, input: { factsGiven: boolean; expeditionOut: string | null; known: { prospects: string[]; sectors: string[] }; maxProspects: number; fromFile: boolean; applyFindings: string[] }): string[];

// src/server/commands/expedition-return.ts
export function settleExpedition(g: Galaxy): { id: string } | null;       // writes a return that was due; may throw

// src/server/commands/traffic.ts
export function stopCovering(g: Galaxy, place: Place): StopView | null;   // for all traffic: stopCovering(g, {}), as course.ts already asks
export function stopMessage(g: Galaxy, stop: StopView): string;           // the refusal: new Refusal(stopMessage(g, stop), { stop })

// src/server/commands/course.ts (Task 5): showCourse(g) prints the text an owner edits; recordCourse wrote
//   course.plotted { voyage_id, round, expedition_id?, facts?, debrief?, overview, sectors, prospects, drops, order, expedition, notes }
//   and the pending decision set_course on target_kind "galaxy", target_id "".
```

### Produced

```ts
// src/server/commands/course.ts
export function setCourse(g: Galaxy, input: { text?: string; via?: Via }):
  { edited: boolean; sectors: string[]; sighted: string[]; amended: string[]; dropped: string[]; ordered: boolean; expedition?: { id: string; prospects: string[] } };
```
`expedition` is a plain key present only when this call sent one. `sectors` are the ids of the sectors added or amended, `sighted` / `amended` / `dropped` the prospect ids, each in the order written; `ordered` is whether a `frontier.ordered` was written. All are read from the events the transaction appended.

**Before anything is written**, in this order:
1. A return that was due is settled: `try { settleExpedition(g) } catch {}` (outside the transaction, as `setOutExpedition` does).
2. `courseView(g)`: status not `ready` → `Refusal` `no course is waiting to be set`; `stale` not null → `Refusal` `the course cannot be set: <stale> — plot it again`.
3. The changes. Without `text`: the plotted course's `sectors`, `prospects`, `drops`, `order`, `expedition`, and its `overview`. With `text`: `parseCourse(text)`; `courseCheck` with `fromFile: true`, `factsGiven` as above, `expeditionOut` = the id of the expedition that is out or null, `known` = every prospect id and sector id on record, `maxProspects` = `planning.max_prospects`, `applyFindings: []`; any finding → `Refusal` `the course no longer passes its check: <findings joined by "; ">`. The changes are then the file's five change fields; the overview is the file's when not empty, else the plotted one; the debrief and the facts are the plotted ones. `edited` is true when the file's five change fields are not deep-equal to the plotted ones (compare after a JSON round trip, so an absent key and `undefined` are the same); without `text`, false.
4. When the changes send an expedition: a stop on all traffic refuses with the stop's own message and `details: { stop }`.
5. The dry run: `courseFindings(g, changes)` not empty → `Refusal` `the course no longer applies: <findings joined by "; ">`.

**The transaction**: one `appendSteps(g.db, [first, ...rest])`.
- `first` asks again under the write lock: the status is still `ready`, not stale, and the newest `course.plotted` event is the same event as before (compare its id), else `Refusal` `no course is waiting to be set`; a stop on all traffic when an expedition is sent, as in 4. It returns `{ kind: "course.set", voyage_id: <the plotted voyage>, payload: { voyage_id, expedition_id?, debrief?, facts?, overview, sectors, prospects, drops, order, expedition, edited } }` (`expedition_id`, `debrief`, `facts` copied from the `course.plotted` payload when it has them) followed by `clearCourseTrouble(g, "set", via)` (the `set_course` decision resolved `set`).
- `rest` is every step of `courseSteps(g, changes, via)`, each wrapped so that a `Refusal` it throws is rethrown as `Refusal` `the course no longer applies: <label>: <message>` (the galaxy changed between the dry run and the lock). Any other error passes through unchanged.
- A throw anywhere appends nothing.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- No step calls `append`, `appendAll`, `appendSteps`, `trySteps` or `db.transaction`; `setCourse` opens exactly one writing transaction (the dry run's is always rolled back).
- `course.ts` still does not import `expedition.ts`, `map.ts`, `answer.ts` or `decision.ts`.
- No hidden (non-enumerable) properties on the result; `expedition` is an optional key.
- **One `test(...)` per numbered criterion** under Acceptance, its title starting with the number and a colon (`test("3: …"`), at the start of a line; never merge two criteria into one test, and assert every clause of the criterion (exact refusal words, exact event kinds in order, whole objects where the criterion gives one). Thin tests are the usual reason this lane's work is sent back.
- Tests: fake provider (`worldWithStreams` / `sentWorld` / `returnedWorld`, `scriptCourse`, `courseReply`, `courseProspect`, `courseSector`), a course is put in place by `plotCourse`; they import from `dist/`, and each ends by checking that `rebuild` leaves `dumpProjections` byte-equal and by `w.cleanup()`. "Writes nothing" means `w.g.db.get("events.maxId").id` is as before the call.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const t=fs.readFileSync('tests/server/course-set.test.mjs','utf8').split(/\r?\n/).filter(l=>l.startsWith('test('));const miss=[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15].filter(n=>t.some(l=>l.slice(6).startsWith(n+':'))===false);if(miss.length){console.error('no test titled: '+miss.join(' '));process.exit(1)}"
```
```
npm test -- "tests/server/course-set.test.mjs" "tests/server/course.test.mjs" "tests/server/course-recovery.test.mjs" "tests/server/course-apply.test.mjs"
```
The test file does not exist yet: creating it is this task's first step. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the commands outside it.

### Behavioral criteria (`tests/server/course-set.test.mjs`)
1. A full course is set. World: a sector `old` and prospects `keep` (in `old`) and `gone` sighted by hand. The course: a new sector `s1`; new prospects `a` (in `s1`) and `b` building on `a`; an amendment of `keep` (new title only); a drop of `gone`; an order `b, a, keep`; an expedition of `a, b`. After `plotCourse` then `setCourse({ via: "page" })`: the events appended by the set are, in this order and with consecutive ids, `course.set`, `decision.resolved`, `sector.added`, `prospect.sighted`, `prospect.sighted`, `prospect.amended`, `prospect.dropped`, `frontier.ordered`, `expedition.set_out`; the resolution is `{ outcome: "set", via: "page" }` and `expedition.set_out` carries `via: "page"`; the result deep-equals `{ edited: false, sectors: ["s1"], sighted: ["a", "b"], amended: ["keep"], dropped: ["gone"], ordered: true, expedition: { id: "E-1", prospects: ["a", "b"] } }`.
2. After that set, the reads agree: `frontierView` shows `keep` with the new title and `gone` nowhere on the frontier; `expeditionView` is `E-1`, out, with `a` and `b`; `courseView().status` is `set`; no decision is pending on the galaxy.
3. A course with no expedition block: the result has no `expedition` key (`Object.hasOwn` false) and `ordered` false when there is no order.
4. The debrief: in `returnedWorld`, a course with a debrief is plotted (`debrief_due` is `E-1` before the set); `setCourse` writes a `course.set` whose payload carries `expedition_id: "E-1"`, the debrief and the facts as plotted; afterwards `courseView().debrief_due` is null.
5. Nothing waits: `setCourse` in a galaxy with no course, and a second `setCourse` after a first, each refuse `no course is waiting to be set` and write nothing.
6. A stale course (plotted with an expedition block, then an expedition set out by hand): refuses `the course cannot be set: expedition E-1 has set out since this course was plotted — plot it again` and writes nothing.
7. Dropped by hand: after the plot, `dropProspect` of a prospect the course amends: refuses with a message that starts `the course no longer applies: prospect <id>: ` and writes nothing.
8. A sector closed by hand: after the plot, the owner closes the sector a new prospect of the course is placed in (`closeSector`): refuses `the course no longer applies: prospect <id>: sector '<sector>' is closed` and writes nothing.
9. Two things changed by hand: both findings are in the one refusal, in step order, joined by `; `.
10. An edited text with one prospect block deleted (take `showCourse`'s text, remove the block and its mentions in the order and the expedition): the rest is set, `edited` is true, and the `course.set` payload holds the changes as set, not as plotted.
11. An edited text that only changes the debrief and the overview: `edited` is false; the `course.set` payload's debrief is the plotted one and its overview is the file's.
12. An edited text whose remaining prospect builds on a deleted block's prospect: refuses, naming it (`the course no longer applies: prospect b: unknown prospect 'a'`), and writes nothing. An edited text with a shape error (a prospect block with no title for a new id) refuses `the course no longer passes its check: prospect <id>: no title`.
13. An edited text with no status line, and one whose status line says `COURSE: QUESTIONS`, both set.
14. While an expedition is out: a course with no expedition block sets; an edited text that adds an expedition block refuses `the course no longer passes its check: expedition E-1 is out: this course may only change the frontier`.
15. A stop on all traffic: a course that sends an expedition refuses with the stop's message and `details.stop`, and writes nothing; a course that sends none sets under the same stop.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- HTTP, CLI, the snapshot, the page, the scheduler.
- Any change to plotting, recording, discarding or showing a course, to the steps, or to the read models.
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
- **Original sha256**: 490d6427042ca69ce3c057ae288a23efc74e9a9b6f93dca697eaaca9fdd31f9b
- **Verdict ref**: FIX (round 0), FRONTIER-COURSE.06, lanes-reviewer
- **Deviations**: (a) test 13 builds its two edited texts with `courseReply({ status: null | "QUESTIONS", … })` instead of taking `showCourse`'s text; (b) test 15 compares the refusal with a hand-built stop message and checks `details.stop` by `target_kind` only; (c) test 2 builds its own world and reads pending galaxy decisions through `decisions.pendingByTarget` with `target_id: ""`; (d) the result type of `setCourse` is exported as `SetCourseResult`.
- **Reason accepted**: (a) criterion 13 does not say where the text comes from, and the reviewer ran `showCourse`'s own text both ways; (b) an exact, independent check, and the whole `details` object is asserted in FIX1's r16; (c) one test per criterion forces a world of its own; (d) an addition with the exact shape the spec gives.
- **Affected paths**: `tests/server/course-set.test.mjs`, `src/server/commands/course.ts`
- **Acceptance criteria**: unchanged; the fix round's delta spec (`FRONTIER-COURSE.06-FIX1.md`) adds r01, r04, r09, r10, r16, r17.
