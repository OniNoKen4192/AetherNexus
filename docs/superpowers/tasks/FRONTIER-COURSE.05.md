# TASK: course-plot

## Meta
- **Task ID**: FRONTIER-COURSE.05
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.01, .02, .03, .04 (all landed on the working branch)
- **Estimated scope**: L
- **Model hint**: sol

## Objective
The orchestrator **plots a course** for the galaxy: one read-only flight that looks at the landed code and the frontier and proposes changes to the frontier (sectors, prospects, drops, an order) and, when no expedition is out, the next expedition, with a debrief when an expedition has returned. This task builds everything up to the waiting course: the galaxy's checkout, the prompt, `plotCourse`, `recordCourse`, `replotCourse`, `discardCourse`, `showCourse`, the two endings of a dead plotting, and the main-tree question. **Setting** a course (applying it) is the next task and is not built here.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §7. The map is the model for all of it: `src/server/commands/map.ts` (`draw`, `drawMap`, `redrawMap`, `recordMap`, `rejectMap`, `discardMap`, `showMap`, `failStaleMap`, `recallStaleMap`, `answerMapTree`) does for a system what this task does for the galaxy. Read it first and follow it step for step; where this spec is silent, do what the map does.

Decisions the code cannot tell you:
- A course voyage flies **for the galaxy**: `runVoyage(g, { galaxy: true, role: "course", … })`. It has no system, planet, moon or ship; its id is `galaxy/course/<round>`; `round` is the number of course voyages so far plus one. Only a stop on **all** traffic covers it. Its decisions sit on `target_kind: "galaxy"`, `target_id: ""`.
- Recording a plotted course writes **nothing** to sectors, prospects, the order or expeditions. It writes `course.plotted` and the decision `set_course`. The changes are applied only when the owner sets the course (next task).
- The reply is checked twice: its shape by `courseCheck` (`src/validate/course-check.ts`), and its changes by a **dry run** of the frontier's own commands (`courseFindings` in `course-apply.ts`), whose findings are passed to `courseCheck` as `applyFindings`.
- The galaxy's checkout is `.nexus/worktrees/galaxy` (`path.join(g.paths.worktrees, "galaxy")`): detached at the landed head, recreated when deleted, reset to that commit before each flight.
- The fake provider picks its script from the prompt's first line `COURSE FOR THE GALAXY: round <n>`: `course-<n>.json`, else `course.json`. A script's last step is `{ "done": { "course": "<reply text>" } }` (see `tests/fixtures/scripts/course.json`).
- In the reply format the `Why:` line of the expedition block is ONE line, and each plain block (`DEBRIEF`, `OVERVIEW`, `DROP`, `ORDER`, `EXPEDITION`, `QUESTIONS`) may appear once. The prompt must say both.
- Vocabulary for anything a person reads (refusals, decision reasonings, the prompt, `showCourse`): the orchestrator **plots** a course; the owner **sets** it, has it **plotted again**, **discards** it. Never draw, survey, chart, approve or propose for a course. A prospect is sighted, amended, dropped; an expedition sets out and returns. Never, in any casing, in `src/` or `prompts/`: `saga`, `epic`, `sprint`, `backlog`. "freighter" and "carrier" are not used either (`tests/wording.test.mjs`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/fixtures/course.mjs` | modify | first: add `scriptCourse`, `returnedWorld`; change nothing that exists |
| `tests/server/course.test.mjs` | create | |
| `tests/server/course-recovery.test.mjs` | create | |
| `prompts/course.md` | create | |
| `src/server/commands/course.ts` | create | |
| `src/server/commands/answer.ts` | modify | route a galaxy question to `answerCourseTree`; add the optional `course` key to the result |

### Do NOT touch
- `src/server/commands/course-state.ts`, `expedition-facts.ts`, `course-apply.ts`, `frontier.ts`, `expedition.ts`, `frontier-state.ts`, `map.ts`, `map-state.ts`, `src/providers/**`, `src/db/**`, `src/server/http/**`, `src/cli/**`, `src/server/scheduler/**`, `src/server/commands/query.ts`, `web/**`.
- Every existing test file; every fixture except `tests/fixtures/course.mjs`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/server/dispatch.ts
export function runVoyage(g: Galaxy, input: VoyageInput & { galaxy: true }): Promise<DrawingOutcome>;
//   input: { galaxy: true, role: "course", provider, worktree, touch: [], model?, job: { role: "course", specPath: "", specText: "", prompt, round },
//            beforeLaunch?: () => NexusEvent[], onEvent?, signal?, onLaunched?, timeoutMs?, recallPollMs? }
//   outcome: { done: boolean; voyageId: string; parkReason?: string }   (as map.ts reads it)
export function galaxyFailEvents(g: Galaxy, p: { voyageId: string; reason: string; details?: string; decisionKind?: "course_failed" | "rate_limited" }): NexusEvent[];
export function refuseIfAtCap(g: Galaxy, provider: string): void;
export function refuseIfSkyFull(g: Galaxy): void;
export function promptPath(name: string): string;
export function renderPrompt(templatePath: string, vars: Record<string, string>): string;   // {{name}} placeholders, as prompts/map.md

// src/server/limiter/limiter.ts
export function chooseProvider(g: Galaxy, p: { role; tier: string | null; mayRefuel: boolean; requested?: string; override?: boolean }): Choice;   // use it exactly as map.ts `draw` does, with role "course"

// src/server/commands/traffic.ts
export type Place = { systemId?: string | null; planetId?: string | null; moonId?: string | null };
export function stopCovering(g: Galaxy, place: Place): StopView | null;     // for the galaxy: { systemId: null, planetId: null, moonId: null } — only a stop on all traffic matches

// src/config/schema.ts
export function landingSettings(config: NexusConfig): { via: "merge" | "pull_request"; branch: string; remote: string; pollMs: number };
// g.config.planning.max_prospects: number (default 20)

// src/core/git.ts (methods of g.git)
revParse(ref: string): string;  currentBranch(): string | null;  fetchRemote(remote: string): void;
worktreeAddDetached(dir: string, sha: string): void;      // under .nexus/worktrees; already there: left as it is
resetWorktreeTo(cwd: string, sha: string): void;          // brings a nexus worktree to exactly sha

// src/validate/course-check.ts
export function parseCourse(raw: string): ParsedCourse;   // { status: "PLOTTED" | "QUESTIONS" | null, debrief, overview, sectors, prospects, drops, order, expedition, questions, findings }
export type CourseCheckInput = { factsGiven: boolean; expeditionOut: string | null; known: { prospects: string[]; sectors: string[] }; maxProspects: number; fromFile: boolean; applyFindings: string[] };
export function courseCheck(parsed: ParsedCourse, input: CourseCheckInput): string[];
export function renderCourse(c: Omit<ParsedCourse, "findings" | "status"> & { status?: "PLOTTED" | "QUESTIONS" }): string;

// src/server/commands/course-apply.ts
export function courseFindings(g: Galaxy, course: CourseChanges): string[];   // CourseChanges = { sectors, prospects, drops, order, expedition }

// src/server/commands/course-state.ts
export function courseView(g: Galaxy): CourseView;       // status, voyage_id, round, provider, course, facts, notes, findings, unrecorded, ended, stale, dead, debrief_due, counts
export function courseLine(view: CourseView, opts: { rung: string }): string;
export function courseHistory(g: Galaxy): { text: string | null; note: string | null; lastCourse: CourseBody | null; findings: string[]; questions: string[]; askedBy: "owner" | "return" | null };
export function clearCourseTrouble(g: Galaxy, outcome: string, via: Via): NexusEvent[];
export function setCourseAside(g: Galaxy, outcome: "replotted" | "discarded", via: Via, note?: string): NexusEvent[];
export function pendingGalaxyTree(g: Galaxy): { id: number; reasoning: string } | undefined;

// src/server/commands/expedition-facts.ts
export function expeditionFacts(g: Galaxy, expeditionId: string): ExpeditionFacts;
export function factsText(facts: ExpeditionFacts): string;

// src/server/commands/frontier-state.ts
export function frontierView(g: Galaxy): { sectors: SectorView[]; frontier: ProspectView[]; elsewhere: ProspectView[] };
export function expeditionView(g: Galaxy): ExpeditionView | null;

// statements: "voyages.courseAll", "events.courseLog", "events.byVoyage", "voyages.byId", "decisions.byId", "decisions.pendingByTarget", "prospects.all", "sectors.all", "expeditions.out"
```

### Produced

```ts
// src/server/commands/course.ts
export type CourseResult =
  | { outcome: "plotted"; voyageId: string; decisionId: number; counts: CourseView["counts"]; notes: string[]; flew?: boolean }
  | { outcome: "rejected"; voyageId: string; kind: "check" | "questions"; findings: string[]; decisionId: number | null }
  | { outcome: "failed" | "out_of_fuel" | "recalled"; voyageId: string; reason: string }
  | { outcome: "tree_question"; voyageId: string; decisionId: number };
export type PlotInput = { text?: string; note?: string; provider?: string; override?: boolean; via?: Via; askedBy?: "owner" | "return";
  onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; onLaunched?: (voyageId: string) => void; timeoutMs?: number; recallPollMs?: number };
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

// src/server/commands/answer.ts
// answerQuestion's result gains the optional key `course?: CourseResult`; a decision with target_kind "galaxy" returns
// { moonStatus: null, parked: false, course: answerCourseTree(g, input) }.
```
`flew` is a plain key present (true) only on the result of a call that flew; `decisionId` of a rejection is the opened decision's id or null.

**`galaxyWorktree`**: `dir` = `path.join(g.paths.worktrees, "galaxy")`. With `landing.via` `merge`: `sha` = `revParse("refs/heads/<branch>")`; a missing branch is a `Refusal` `the galaxy's branch '<branch>' does not exist, so no course is plotted: set landing.branch to the branch systems land on`; `from` = `"main tree"` when the owner's folder is on that branch, else the branch name. With `pull_request`: `fetchRemote(remote)`, `sha` = `revParse("refs/remotes/<remote>/<branch>")`, `from` = `<remote>/<branch>`; any failure is a `Refusal` `<remote>/<branch> could not be fetched, so no course is plotted: <first line of the error>`. Then `worktreeAddDetached(dir, sha)` and `resetWorktreeTo(dir, sha)`.

**`courseRefusal(g, { replot })`**, first match, else null:
1. a stop on all traffic stands → the stop's own refusal message (what `refuseIfStopped` would throw for the galaxy's place). The callers throw it with `details: { stop }`, as `draw` does.
2. status `plotting` → `a course is being plotted`
3. not a replot, status `ready` and `stale === null` → `a course is waiting: set it, plot it again with a note, or discard it`
4. a replot, and `courseHistory` has no `lastCourse`, no findings and no questions → `there is no course to plot again — plot one first`

**`plotCourse`**, in this order (as `drawMap` + `draw`):
1. A reply that came back and was never recorded (`courseView().unrecorded`, status not `plotting`): if a galaxy tree question is pending, refuse (`the galaxy has an unanswered main-tree question (decision <id>) — answer it first`); else `recordCourse` of that voyage and return — no flight, no provider, no limiter, also under a ground stop.
2. A plotting whose process died (`status === "plotting" && dead`) and no stop on all traffic: `failStaleCourse` first.
3. `courseRefusal`; a refusal is thrown as a `Refusal`.
4. The provider: `chooseProvider({ role: "course", tier: null, mayRefuel: false, requested?, override })`. `held` → `Refusal` `the galaxy is waiting on <provider> fuel (<reason>)<, resets <until>>` with the same details object as the map's; `none` → its message; an unconfigured provider, `refuseIfAtCap`, `refuseIfSkyFull`, the model (the provider's first tier), and `limiter.rerouted` (payload `{ from, to, reason }`, no place) as in `draw`.
5. `galaxyWorktree(g)`.
6. The text of record is `input.text?.trim()` when not empty, else `courseHistory(g).text`. The expedition to debrief is `courseView(g).debrief_due`, decided here; its facts are `expeditionFacts`.
7. The prompt (below), round = course voyages + 1.
8. `runVoyage` with `beforeLaunch`: ask `courseRefusal` again (throw a `Refusal`); return `[{ kind: "course.requested", payload: { round, asked_by: input.askedBy ?? "owner", text?, note?, expedition_id? } }, ...rest]` where `text` is the text of record (left out when there is none), `note` the trimmed note (left out when empty), `expedition_id` the expedition to debrief (left out when none), and `rest` is `setCourseAside(g, "replotted", via, note)` when a course waits (status `ready`, stale or not) or a note was given, else `clearCourseTrouble(g, "replotted", via)`.
9. Not done: `recalled` / `out_of_fuel` → that outcome with `reason`; anything else → `failed`. Done: a pending galaxy tree question → `tree_question`; else `recordCourse`, with `flew: true` added to a `plotted` result.

**`replotCourse`**: a note is required (`plotting again needs a note: say what the next course must do differently`); an unrecorded reply is recorded first (tree question pending → the refusal of step 1); then steps 2–9 with `courseRefusal(g, { replot: true })`. The owner's text is the text of record.

**`recordCourse(g, voyageId)`**:
- The voyage must be a `course` voyage that is `docked`, else `Refusal` `voyage '<id>' is not a plotting of a course that came back`.
- Already recorded (a `course.plotted` or `course.rejected` names it) → that result again (`decisionId`: the pending `set_course` decision's id or 0; a rejection's `decisionId` null). Set aside after it came back (a `course.set_aside` newer than the voyage's `last_event_id`) → `Refusal` `the course '<id>' was set aside before it was recorded`. Both are asked before the parse and **again inside the transaction** that writes.
- An empty reply → check rejection `the course came back empty`.
- `parsed = parseCourse(raw)`. The check input: `factsGiven` = the `course.requested` event of this voyage's round has an `expedition_id`; `expeditionOut` = the id of the expedition that is out, or null; `known` = every prospect id (`prospects.all`) and every sector id (`sectors.all`); `maxProspects` = `planning.max_prospects`; `fromFile: false`; `applyFindings` = `[]` when `parsed.findings` is not empty or the status is `QUESTIONS`, else `courseFindings(g, <the parsed changes>)`, where the changes carry `expedition: null` when an expedition is out (the shape check already says why).
- `findings = courseCheck(parsed, input)`. Not empty → check rejection with them. Empty and status `QUESTIONS` → questions rejection with the non-empty lines of `parsed.questions`. Else plotted.
- **Plotted**, one transaction: `{ kind: "course.plotted", voyage_id, payload: { voyage_id, round, expedition_id?, facts?, debrief?, overview, sectors, prospects, drops, order, expedition, notes } }` (`expedition_id` and `facts` = `expeditionFacts(g, expedition_id)` when the request carried one; `debrief` when not empty; `notes` = the non-empty lines of `parsed.questions`) and `{ kind: "decision.opened", payload: { kind: "set_course", target_kind: "galaxy", target_id: "", reasoning } }`. The reasoning says in plain words what the course holds (the counts) and that setting it, plotting it again with a note, or discarding it is the reply. Inside the transaction also refuse when a course is being plotted (`the course has moved on: the plotting '<id>' is not recorded`).
- **Rejected**, one transaction (as `rejectMap`, with its `also` parameter for the tree answer): `{ kind: "course.rejected", voyage_id, payload: { voyage_id, kind, findings } }`; `questions` opens `course_questions` at once; `check` opens `course_rejected` when, leaving `course.requested` events aside, the newest `course.*` event before this one is a check rejection (the second in a row). Both decisions on the galaxy, with a reasoning that names the findings and says plotting again (with a note that answers, for questions) is the reply.

**`discardCourse`**, one transaction: status `plotting` → `Refusal` `a course is being plotted — issue a ground stop on all traffic to end the plotting, then discard`; `setCourseAside(g, "discarded", via)` empty → `Refusal` `there is no course to discard`; else append it.

**`showCourse`**: status `ready` or `set`, else `Refusal` `there is no course to show`. The text: `courseLine(view, { rung: g.config.automation.level })` when not empty, a blank line; when the view has facts: `The expedition, as recorded:`, `factsText(facts)`, a blank line; then `renderCourse` of the course (status `PLOTTED`, `questions` = the notes joined by newlines).

**`failStaleCourse`** / **`recallStaleCourse`** (as the map's, one transaction each): the newest course voyage must be `launched` or `working` with a dead owner (`pidAlive(owner_pid, <launch event's ts>)` false and not this process), else `Refusal` (`no course is being plotted`, `the course is being plotted in a live process (<id>)`). Fail: `galaxyFailEvents(g, { voyageId, reason: "stale", details: "the plotting's process is gone" })`. Recall: needs a stop on all traffic (`no ground stop covers the galaxy`), writes `{ kind: "voyage.recalled", voyage_id, payload: { stop: { target_kind, target_id }, stale: true } }`.

**`answerCourseTree`** (as `answerMapTree`): the decision must be pending, `main_tree_changed`, on the galaxy (`decision <id> is not a main-tree question about a course`). The voyage is named in the decision's reasoning (JSON `voyage_id`). The voyage brought nothing back → only the resolution is written and the result is `failed` / `out_of_fuel` / `recalled`. `mine` → resolve, then `recordCourse`. `not_mine` → a check rejection `the main tree changed while the course was plotted`, written with the resolution in one transaction.

**`prompts/course.md`** and the prompt: the first line is exactly `COURSE FOR THE GALAXY: round {{round}}`. The rendered prompt holds, in this order: the owner's text (or one sentence that none was given and the orchestrator is to say what the frontier needs); the galaxy as it stands — every open sector (id, title, goal), the frontier in order (id, title, purpose, sector, builds on), everything elsewhere by id, title and state in words, and the expedition that is out with its prospects; when a debrief is due, the facts (`factsText`) under a heading, with the instruction to explain what happened and why, and not to restate the numbers; what came before since the last discard (`courseHistory`: the last course rendered with `renderCourse`, the owner's note, why the last one was turned away, the questions asked); `planning.max_prospects`; the reply's shape exactly as the design's §7.3 gives it (copy the block layout from the design; `tests/fixtures/course.mjs` `courseReply` writes the same shape); and the rules a reply is refused for, in plain words (a debrief only when facts were given and then always; no expedition block while one is out; the `Why:` line is one line; one block of each plain kind; ids are lowercase words with dashes; a block for an id on record amends it). The exact wording is yours.

### Fixtures (`tests/fixtures/course.mjs`, added)

```js
/** Write a course script answering with `reply` into the world's scripts folder: course-<round>.json, or course.json with no round. `extra` is merged into the script (e.g. { steps: [...] } for a wall hit). */
export function scriptCourse(w, reply, { round, extra } = {}) → the script's name
/** sentWorld(["p1","p2"], patch) with p1 opened on the fixture's own system (w.systemId) and landed, p2 put back with the note "not now", and the expedition returned. */
export async function returnedWorld(patch) → w   // w.expedition.id is "E-1"
```
`returnedWorld` appends `prospect.opened` and `system.landed` by hand the way `tests/server/prospect-open.test.mjs` does (copy its small `landed` helper's payload), then calls `putBackProspect`, which writes the return.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- An event that ends a voyage or records its reply is written in one transaction with what goes with it (`appendAll`). Every check that guards a write is asked again inside that transaction.
- `course.ts` may import `dispatch.ts`, the limiter, `traffic.ts`, the read models and `course-apply.ts`. `course-state.ts` must not come to import `course.ts`. `answer.ts` imports `course.ts`; `course.ts` does not import `answer.ts`, `decision.ts`, `map.ts` or `expedition.ts`.
- Nothing here writes a file into the owner's folder; the only checkout touched is `.nexus/worktrees/galaxy`.
- No hidden (non-enumerable) properties on any result; an optional field is an optional key.
- **One `test(...)` per numbered criterion** under Acceptance, its title starting with the number and a colon (`test("5: …"`), at the start of a line; never merge two criteria into one test, and assert every clause of the criterion (exact refusal words, exact event kinds in order, whole objects where the criterion gives one). A criterion with several cases may use sub-steps inside its one test. Thin tests are the usual reason this lane's work is sent back.
- `courseView().voyage_id` and `round` always name the NEWEST course voyage, which for a waiting course may be a later plotting that was recalled or ran dry: find the voyage a record belongs to from the `course.plotted` / `course.rejected` event's `voyage_id`, never from the view.
- Tests: fake provider only (`worldWithStreams` pins the roles to `fake`; `roles.course` then defaults to `["fake"]`); they import from `dist/`, and each ends by checking that `rebuild` leaves `dumpProjections` byte-equal and by `w.cleanup()`. Tests move `g.now` instead of sleeping (a wall hit holds a pool for at least 60 s).
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const t=['tests/server/course.test.mjs','tests/server/course-recovery.test.mjs'].flatMap(f=>fs.readFileSync(f,'utf8').split(/\r?\n/)).filter(l=>l.startsWith('test('));const miss=[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17].filter(n=>t.some(l=>l.slice(6).startsWith(n+':'))===false);if(miss.length){console.error('no test titled: '+miss.join(' '));process.exit(1)}"
```
```
npm test -- "tests/server/course.test.mjs" "tests/server/course-recovery.test.mjs" "tests/server/via.test.mjs" "tests/validate/course-check.test.mjs" "tests/server/course-flight.test.mjs"
```
The first two files do not exist yet: creating them is this task's first step, and the command cannot run before they exist. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
`tests/server/course.test.mjs`:
1. A first course from the owner's text in a galaxy with no prospect: `plotCourse({ text })` returns `plotted` with `flew: true` and the counts; the log holds `course.requested` (with the text, `asked_by: "owner"`, `round: 1`) before `voyage.launched`, then `course.plotted` and a pending `set_course` decision on the galaxy; `sectors.all` and `prospects.all` are as before.
2. The prompt (captured from the fake adapter's job, or by reading the launch as the map tests do) starts with `COURSE FOR THE GALAXY: round 1`, and holds the owner's text, each frontier prospect's id and purpose, and, in `returnedWorld`, the `factsText` of the expedition; `course.requested` then carries `expedition_id: "E-1"` and `course.plotted` carries `facts` and the debrief.
3. Each `courseRefusal` with its exact words and nothing launched: a stop on all traffic (with `details.stop`); a course being plotted; a course waiting; a replot with nothing to plot again. A stop on one system refuses nothing.
4. While an expedition is out: a reply with no expedition block is plotted; one with an expedition block is rejected with `expedition E-1 is out: this course may only change the frontier` and no second finding about the expedition.
5. A check rejection carries the dry run's labelled finding (`prospect p9: unknown prospect 'zz'`); the next plot's prompt holds the finding; a second check rejection in a row opens `course_rejected`; a replot with a note in between does not make it "in a row".
6. A reply of status `QUESTIONS` opens `course_questions` at once with the questions as findings; an empty reply is the check rejection `the course came back empty`; a reply with a debrief and no facts given is rejected; in `returnedWorld` a reply without a debrief is rejected.
7. A wall hit (a script step `{ error: { classification: "rate_limited", … } }` as the map tests use) ends `out_of_fuel` with no decision; after `g.now` moves past the reset, `plotCourse({})` with no text flies and its `course.requested` still carries the owner's text.
8. `replotCourse` without a note refuses; with one, the new `course.requested` carries the text of record and the note, the waiting course is set aside `replotted` (its `set_course` decision resolved `replotted`), and the prompt holds the last course's prospect and the note.
9. A stale course (a course waits while an expedition is out, then the expedition returns: `courseView().stale` is not null) is set aside `replotted` by a plain `plotCourse`, and its proposals are in the new prompt.
10. `discardCourse` resolves the pending course decisions `discarded`, the view reads `discarded`, a second discard refuses `there is no course to discard`, and a discard while plotting refuses.
11. The set-aside race: a `course.set_aside` written between `recordCourse`'s first check and its transaction (use the getter stand-in on `g.config.planning.max_prospects`, as `tests/server/map-split.test.mjs` does on `max_streams`) refuses `the course 'galaxy/course/1' was set aside before it was recorded` and writes nothing.
12. `galaxyWorktree`: the checkout is at the head of the galaxy's branch; deleted by hand it is recreated by the next plot; with `landing.via: "pull_request"` and no such remote, `plotCourse` refuses `…could not be fetched, so no course is plotted…` before any launch.
13. `showCourse`: refuses for `none`; for a waiting course prints the line, then (in `returnedWorld`) `The expedition, as recorded:` and the facts before the course text; the course text parses back with `parseCourse` to the same blocks.
14. Every decision this task opens or resolves carries `target_kind: "galaxy"`, and every resolution carries the `via` given.

`tests/server/course-recovery.test.mjs`:
15. A reply left unrecorded (append `voyage.launched` and `voyage.returned` by hand with a report `{ raw }`) is recorded by the next `plotCourse` with no second voyage, also under a stop on all traffic.
16. A dead plotting (a launch with a dead `owner_pid`): `failStaleCourse` sets it adrift with `course_failed` on the galaxy; a `plotCourse` does that by itself first and then flies; under a stop on all traffic `recallStaleCourse` recalls it with no decision, and `failStaleCourse`/`recallStaleCourse` refuse a live plotting.
17. The main-tree question: a change to the main tree during the flight (as the map's test makes one) returns `tree_question`; `answerQuestion(… "mine")` records the course (`course: { outcome: "plotted" … }`); `not_mine` writes the check rejection `the main tree changed while the course was plotted` with the resolution; while the question is pending, `plotCourse` refuses.
18. `tests/server/via.test.mjs`, `tests/validate/course-check.test.mjs` and `tests/server/course-flight.test.mjs` pass unedited.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- `setCourse` and anything that applies a course's changes.
- HTTP, CLI, the snapshot, words, the page, the scheduler.
- Any change to the map, the frontier commands, the adapters or the read models.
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

### A1 — 2026-12-11 — contract change (controller, after the review of round 0)
- **Original sha256**: 1dee000fa241424b39b9b2fd0cbd5c13b6dbf63c1d95354f1b78d3ee91b4b762
- **Verdict ref**: FIX (review of round 0), FRONTIER-COURSE.05, lanes-reviewer
- **Change**: `courseRefusal` gains a fifth rule, last: a pending main-tree question on the galaxy (`pendingGalaxyTree`) refuses with `the galaxy has an unanswered main-tree question (decision <id>) — answer it first`, for a plot and a replot, before any provider is chosen and again in `beforeLaunch`. The prompt's "galaxy as it stands" also lists closed sectors (id and the word `closed`) and dropped prospects (id, title, `dropped`). The fixed wording of the prompt lives in `prompts/course.md`, as the map's does in `prompts/map.md`.
- **Reason**: the reviewer's probe showed a flight spent behind an older, unanswered question (the map's `mapRefusal` has the same rule and the spec's list left it out); a reply that reuses a dropped id or a closed sector is turned away, which costs a flight the prompt can prevent; the design's §7.2 says "sectors", not "open sectors"; every other flight's wording is in `prompts/*.md`, where the owner reads and edits it.
- **Affected paths**: `src/server/commands/course.ts`, `prompts/course.md`, `tests/server/course.test.mjs`, `tests/server/course-recovery.test.mjs`
- **Acceptance criteria**: as the fix round's delta spec (`FRONTIER-COURSE.05-FIX1.md`) gives them.

### A2 — 2026-12-11 — accepted deviation
- **Original sha256**: fb39575e128245fc8b885ac848b0d8e8dcf3e67d2243ded268be3540f1f9cc41
- **Verdict ref**: APPROVE (review of fix round 2), FRONTIER-COURSE.05-FIX2, lanes-reviewer
- **Deviation**: test h01 asserts the order of `## Facts to debrief`, `## What came before` and `## What to do` by the positions of those strings in the prompt, not by their indexes among the prompt's lines.
- **Reason accepted**: the three headings stand as lines of their own in that order (the reviewer's line-level probe of ten renderings); the weaker form misses only a heading glued to the line before it, which the current code cannot produce. A Minor to tighten.
- **Affected paths**: `tests/server/course.test.mjs`
- **Acceptance criteria**: unchanged, except that h01's "in that order" clause reads "the strings appear in that order in the prompt".
