# Loose Threads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the six review leftovers ruled "to fix" on 2026-12-14 and the four small guards the second real project (HockeyVision) showed were missing, before founding is designed.

**Architecture:** No new commands, tables or events. Each fix is a change inside one existing function plus its test. The owner sees the results in three places: the lines Fleet HQ and the course print, what `nexus init` writes, and the survey's prompt.

**Tech Stack:** TypeScript (Node 22.14, `node:sqlite`, `node:test`); prompts are Markdown templates in `prompts/`.

**Spec:** `docs/notes/open-items-2.md` (the rulings and where each fault is), `docs/notes/founding.md` (what the second project found), `docs/OPEN.md` ("To fix" and "Found on the second real project's run").

## Task/Lane Map

| task | lane | tier | depends-on |
|---|---|---|---|
| 1. A reply and a pickup cannot cross | KEEP | — | — |
| 2. The course: discard under a stop, the fuel line, refusal details | DELEGATE | terra | — |
| 3. Fleet HQ's line: a put-back system, a standing split | DELEGATE | terra | — |
| 4. The survey's prompt states the galaxy's test commands | DELEGATE | terra | — |
| 5. `nexus init`: no `fake` in the roles, ignore rules for build leftovers, the branch warning | DELEGATE | terra | — |
| 6. `system create` refuses when the galaxy's branch does not exist | DELEGATE | luna | — |
| 7. Records, the full suite once, review | KEEP | — | 1–6 |

No task touches a `security_routed` file (`src/core/git.ts` and `src/validate/**` are only called, never edited). Tasks 2–6 touch disjoint source files, so they can be dispatched together; Task 1 shares no file with them.

## Global Constraints

- Branch `fix/loose-threads`, cut from `main` after PR #39 and the `docs/open-items-2` branch are merged (both edit `docs/OPEN.md`). Never commit on `main`.
- A delegate runs only its own task's tests: `npm test -- "<the task's test file>"`, and the regression guard `npm test -- "tests/wording.test.mjs"` (it builds the whole tree). The full suite runs once, in Task 7, with nothing else running on the PC (`docs/notes/verification-runs-once.md`).
- Words a person reads follow `docs/notes/shown-words.md` and the owner's wording rules: places persist, ships move; a stop is issued and lifted; never "hold", "pause", "freeze". `tests/wording.test.mjs` enforces the stored-word rules for `src/`, `web/src/` and `prompts/`.
- Tests pin `c.roles` to fake providers (`.claude/rules/tests.md`); no test may reach a real adapter.
- No change to `web/` (the Bridge page is temporary), to migrations, or to event kinds.
- Real adapters (`NEXUS_LIVE=1`) are not run by this plan. Task 4 changes a prompt; whether a live survey check follows is the owner's call, asked in Task 7.

## Review Focus

Inputs the spec implies and no fix's main test covers. Each is pinned by a test in the task named.

1. `nexus init` in a folder that is not a git repository, and in a repository with no commit yet (the branch exists in name only): init must finish and say something true about the branch, not throw. (Task 5)
2. A `.git/info/exclude` that already holds some of the ignore rules, or has CRLF line ends: no rule is written twice and nothing already there is changed. (Task 5)
3. A galaxy whose landings go by pull request (`landing.via: "pull_request"`): there the local branch need not exist, so `system create` must not refuse. (Task 6)
4. A put-back system that has since landed, or is under a ground stop: its line keeps what it said before. (Task 3)
5. A stop on one system, not on all traffic: the course's actions are exactly as without a stop. (Task 2)

---

### Task 1: A reply and a pickup cannot cross (LANE: KEEP)

**Files:**
- Modify: `src/server/commands/park.ts` (`replyMoon`, `releaseMoonVoyages`, `resolveDecisions`)
- Test: `tests/server/recall.test.mjs`

**The fault:** `replyMoon` reads the moon and checks `shipRecalled` outside any transaction, writes the spec, then appends its events one by one. Another process (the server's scheduler, a second terminal) can gate the moon for pickup between the check and the write: the ship flies without the note, and the record says the note was given.

**The fix:** the check, the spec write and every event of a reply happen inside one `g.db.transaction` (`BEGIN IMMEDIATE`, `src/db/open.ts`), with the moon read again inside it. Transactions do not nest (`append` and `appendAll` each open their own), so the two helpers first get event-building forms.

- [ ] **Step 1: Write the failing test** in `tests/server/recall.test.mjs`, after the existing reply-to-a-recalled-ship tests, reusing that file's fixture for a recalled ship:

```js
test("a reply that finds the moon picked up meanwhile is refused and writes nothing", async () => {
  // Arrange a recalled ship's moon exactly as the test above does (awaiting_pickup, latest implement voyage recalled).
  const before = fs.readFileSync(path.join(w.dir, moon.spec_path), "utf8");
  const events = w.g.db.get("events.maxId").id;
  // The pickup wins: gate the moon the way delivery.ts does, from inside the reply's own read.
  const loadOnce = w.g.db.get.bind(w.g.db); let gated = false;
  w.g.db.get = (name, params) => {
    const row = loadOnce(name, params);
    if (name === "moons.byTask" && !gated) { gated = true; append(w.g.db, { kind: "moon.gated", ...scopeOf(row), payload: {} }); }
    return row;
  };
  assert.throws(() => replyMoon(w.g, { taskId: moon.task_id, note: "use the wider margin" }), /awaits pickup|can be replied to|in flight|gated/);
  assert.equal(fs.readFileSync(path.join(w.dir, moon.spec_path), "utf8"), before, "the spec is untouched");
  assert.equal(w.g.db.all("events.afterId", { id: events }).filter((e) => e.kind === "human.message" || e.kind === "moon.amended").length, 0);
});
```

Use the statement names and the `moon.gated` payload the file's neighbours already use (read `delivery.ts` near "moon.gated" for the real payload; the names above are placeholders for what that code shows). If the interception point cannot be reached through `g.db.get`, export a test seam from `park.ts` instead: `replyMoon(g, input, hooks?: { afterFirstRead?: () => void })`.

- [ ] **Step 2: Run it and see it fail**

Run: `npm test -- "tests/server/recall.test.mjs"`
Expected: the new test FAILS (the reply succeeds and writes the spec).

- [ ] **Step 3: Give the helpers event-building forms** in `park.ts`, keeping the old functions as thin wrappers so `cancelDelivery` and the resend path are unchanged:

```ts
/** The events that release a moon's supersedable voyages. No write: the caller appends them. */
function releaseEvents(g: Galaxy, moon: MoonRow, outcome: "reply" | "delivery_cancelled" | "resent"): NexusEvent[][]  // one group per voyage
/** The events that resolve a moon's open decisions. No write. */
function resolveEvents(g: Galaxy, moon: MoonRow, outcome: "reply" | "delivery_cancelled" | "resent", note: string, via: Via): NexusEvent[]

export function releaseMoonVoyages(g, moon, outcome): void { for (const group of releaseEvents(g, moon, outcome)) appendAll(g.db, () => group); }
function resolveDecisions(g, moon, outcome, note, via): void { for (const ev of resolveEvents(g, moon, outcome, note, via)) append(g.db, ev); }
```

- [ ] **Step 4: Rewrite `replyMoon`** so that everything after `requireTreeAnswered` runs inside one `appendSteps(g.db, [...])` call (`src/db/events.ts`; each step's events are applied before the next step runs):

  1. First step: `loadMoon` again, compute `recalled = shipRecalled(g, moon)`, make the two existing checks (the `awaits pickup and nobody stopped its ship` refusal and `requireParked`), check the spec exists, build `amended`, call `recordTreeWrite`, write the spec and the worktree copy, and return the release events (none when `recalled`), flattened.
  2. Second step: return `resolveEvents(...)`, then `moon.amended`, then `human.message`, in today's order.

  The order inside the first step stays check, write, events: a file write is not rolled back, so nothing may refuse after it. `recordTreeWrite` appends nothing of its own if it writes to the database; read it first, and if it opens a transaction, move its call before `appendSteps` (it only records a path the reply is about to write).

- [ ] **Step 5: A second process waits instead of failing.** `src/db/open.ts` sets `PRAGMA busy_timeout = 5000`, so a pickup that meets the reply's transaction waits up to five seconds and then reads the amended spec. Nothing to change; do not hold the transaction open across anything slower than the two file writes.

- [ ] **Step 6: Run the tests**

Run: `npm test -- "tests/server/recall.test.mjs"` then `npm test -- "tests/server/traffic.test.mjs"`
Expected: PASS, including every existing reply test (same events, same order).

- [ ] **Step 7: Commit**

```bash
git add src/server/commands/park.ts tests/server/recall.test.mjs
git commit -m "fix(reply): a reply checks, writes and records in one transaction, so a pickup cannot cross it"
```

---

### Task 2: The course — discard under a stop, the fuel line, refusal details (LANE: DELEGATE, tier terra)

**Files:**
- Modify: `src/server/commands/query.ts` (`courseActions`, and the `course_line` lines of `snapshot`)
- Modify: `src/server/commands/course.ts` (the wrapped step in `setCourse`)
- Test: `tests/http/course-commands.test.mjs`, `tests/server/course-set.test.mjs`

**Interfaces (as the code stands):**

```ts
// query.ts
export function courseActions(g: Galaxy): CourseAction[]   // CourseAction includes "plot_course" | "replot_course" | "set_course" | "discard_course"
//   first line today: if (stopCovering(g, { systemId: null, planetId: null, moonId: null })) return [];
// in snapshot():
const courseChoice = effectiveRung(g.config.automation.level) === "highways" && course_actions.includes("plot_course") && course.debrief_due !== null
  ? chooseProvider(g, { role: "course", tier: null, mayRefuel: false }) : null;
const course_line = courseChoice?.kind === "held" ? `waiting on ${courseChoice.provider} fuel` : courseLineOf(g, course);
// course.ts, inside setCourse:
catch (error) { if (error instanceof Refusal) throw new Refusal(`the course no longer applies: ${label}: ${error.message}`); throw error; }
// errors.ts: new Refusal(message: string, details?: ...)   — read the constructor for the exact second parameter
```

**Behaviour:**

1. Under a stop on all traffic, `courseActions` returns `["discard_course"]` when the existing discard condition holds (the last `if` of the function, unchanged), and `[]` otherwise. `discardCourse` is not refused under a stop; today nothing offers it.
2. The snapshot's `course_line` shows `waiting on <provider> fuel` only when no decision is open on the galaxy. Use the same reading the scheduler uses: `g.db.all("decisions.pendingByTarget", { target_id: "" })` is empty (`src/server/scheduler/plan.ts`, `pendingGalaxy`). With a decision open the line is `courseLineOf(g, course)`.
3. The wrapped refusal passes the original refusal's `details` through as the new `Refusal`'s second argument.

**Constraints:** do not change `discardCourse`, `courseRefusal`, the scheduler, or `web/`. A stop on one system leaves `courseActions` exactly as it is today.

**Tests (write first, see each fail):**

- `tests/http/course-commands.test.mjs`, test "8: h08": it asserts `[]` under a stop with a ready course. Change its expectation to `["discard_course"]`, and add an assertion in the same test that with nothing to discard (status `none`) the answer under a stop is `[]`.
- Same file, new test beside h08: a stop issued on one system (`stopTraffic` on a system id) leaves `course_actions` deep-equal to what it was before the stop. (Review Focus 5)
- Same file, new test beside "h12": at `highways`, with a return due, the course provider's pool below its floor and one open galaxy decision of kind `course_rejected`, `snapshot(...).course_line` does not start with `waiting on`; with the decision resolved it is `waiting on claude fuel` (or the fixture's provider). Build the low pool and the decision the way h12 and that file's rejection tests already do.
- `tests/server/course-set.test.mjs`, beside the test numbered r17: a step that throws `new Refusal("no", { stop: { id: 1 } })` yields a refusal whose `details` deep-equals `{ stop: { id: 1 } }` and whose message starts `the course no longer applies:`. If no fixture can make a real step throw with details, export nothing new: assert through the smallest existing seam the r17 test uses.

**Acceptance:**

```bash
npm test -- "tests/http/course-commands.test.mjs"
npm test -- "tests/server/course-set.test.mjs"
```

**Regression guard:** `npm test -- "tests/wording.test.mjs"`

**Commit:** `fix(course): a discard is offered under a stop; the fuel line yields to an open decision; a wrapped refusal keeps its details`

---

### Task 3: Fleet HQ's line — a put-back system, a standing split (LANE: DELEGATE, tier terra)

**Files:**
- Modify: `src/server/commands/system.ts` (`showSystem`, the `hq_line` expression)
- Modify: `src/server/commands/map-state.ts` (`mapLine`)
- Test: `tests/server/map-state.test.mjs`, `tests/server/expedition.test.mjs`

**Interfaces (as the code stands):**

```ts
// map-state.ts
export function mapLine(view: MapView): string
//   view.status: "approved" | "drawing" | "ready" | "rejected" | "questions" | "failed" | none
//   view.split?: { kept: string[]; prospect: { id: string; title: string } | null; ... }
// frontier-state.ts (imports map-state.ts and shakedown-state.ts only; system.ts may import it without a cycle)
export function putBackSystem(g: Galaxy, systemId: string): boolean
// system.ts, in showSystem's return:
hq_line: unfinished ? "landing on record, the branch has not moved: land again" : landing.status === "landed" ? shakedown_line! : stopped ? "ground stop" : shakedown_line
  ?? (assigned.length === 0 || halfAssigned ? mapLine(map) : `${hq.delivered} of ${hq.streams} streams delivered`),
```

**Behaviour:**

1. `mapLine`: when `view.split` is set and the status is neither `ready` nor `approved`, the line ends with ` (split: keeps <kept joined by ", ">)`. Examples: `the drawing failed: timeout (split: keeps a, b)`, `map rejected: two streams share src/x (split: keeps a)`, `drawing the map (claude) (split: keeps a, b)`. The `ready` and `approved` lines are unchanged. The terminal's own `split standing:` line in `src/cli/format.ts` stays as it is (it carries the discard command).
2. `showSystem`: when the system's status is `open`, it is not under a stop, and `putBackSystem(g, systemId)` is true, `hq_line` ends with `; put back: the fleet starts nothing new here`. A landed system, an unfinished landing and a stopped system keep today's line.

**Constraints:** `hq_line` is read by the snapshot (`query.ts`) and the CLI; change neither. No change to `web/`. Every existing assertion in `tests/server/map-state.test.mjs` (plain maps) must pass unchanged.

**Tests (write first):**

- `tests/server/map-state.test.mjs`: `mapLine` with a view of status `failed`, `rejected`, `questions` and `drawing`, each with `split: { kept: ["a", "b"], prospect: null }`, ends with ` (split: keeps a, b)`; the same views without `split` are unchanged; a `ready` view with a split is unchanged.
- `tests/server/expedition.test.mjs`: with that file's fixture for a prospect opened and then put back (`putBackProspect`), `showSystem(g, id).hq_line` ends with `; put back: the fleet starts nothing new here`; before the put-back it does not contain `put back`.
- Same file (Review Focus 4): the put-back system under a ground stop (`stopTraffic` on the system) reads exactly `ground stop`.

**Acceptance:**

```bash
npm test -- "tests/server/map-state.test.mjs"
npm test -- "tests/server/expedition.test.mjs"
```

**Regression guard:** `npm test -- "tests/wording.test.mjs"`

**Commit:** `fix(hq): Fleet HQ's line says when a system was put back and when a split still stands`

---

### Task 4: The survey's prompt states the galaxy's test commands (LANE: DELEGATE, tier terra)

**Files:**
- Modify: `src/server/commands/survey.ts` (`surveyPrompt`, `specTemplate`)
- Modify: `prompts/plan.md`
- Test: `tests/server/survey.test.mjs`

**The fault:** nothing tells the surveyor the galaxy's test command; `prompts/plan.md` says to work it out "from what you read". On HockeyVision one surveyor read an out-of-date `.nexus/config.json` in its worktree (a worktree holds only committed files) and wrote `npm test` into eight specs of a Python project. The template it is shown also names `.lanes/config.json`, a file a galaxy does not have.

**Interfaces (as the code stands):**

```ts
// survey.ts
function surveyPrompt(g: Galaxy, planet: PlanetRow & { stream_id: string }, previous: string[]): string
//   returns renderPrompt(promptPath("plan.md"), { stream_id, mission, territory, depends_on, provides, max_tasks, tiers, exclusions, spec_template, previous_findings })
function specTemplate(): string                       // the template block cut out of templates/TEMPLATE.md
// g.config.commands: { test: string; lint: string; typecheck: string; acceptance_runner: string }   — read live from the main tree
// g.config.project: { app_subdir: string; command_prefix: string }
```

**Behaviour:**

1. `surveyPrompt` passes two more values: `test_command` = `g.config.commands.test` and `acceptance_runner` = `g.config.commands.acceptance_runner`, each with `g.config.project.command_prefix` and a space in front when the prefix is not empty.
2. `prompts/plan.md`: the bullet that begins `**The acceptance command must be runnable.**` is followed by one new bullet, exactly:

   ```
   - **Use the galaxy's commands.** A task's acceptance command is `{{acceptance_runner}}` followed by that task's test file. The regression guard is `{{test_command}}`. These are the galaxy's settings as they stand now: use them as written, also where a file you read (a `package.json`, a `.nexus/config.json` in this folder) names another command.
   ```

   and in the existing bullet the words `the project's test script, the test file the task creates` become `the galaxy's commands below, the test file the task creates`.
3. `specTemplate` returns the template with every `.lanes/config.json` replaced by `.nexus/config.json`. `templates/TEMPLATE.md` itself is not edited (the Lanes skills in this repository read it too).

**Constraints:** no other change to the prompt's text; the first line stays `SURVEY OF STREAM: <id>`; no `{{…}}` placeholder may be left in the rendered prompt (an existing assertion checks this).

**Tests (write first), in `tests/server/survey.test.mjs` beside "the prompt carries the mission, territory, …":**

- With the fixture's config patched to `commands.test = "python -m pytest"` and `commands.acceptance_runner = "python -m pytest"`, the prompt includes ``A task's acceptance command is `python -m pytest` followed by`` and ``The regression guard is `python -m pytest`.``
- With `project.command_prefix = "cd app &&"`, the prompt includes `` `cd app && python -m pytest` ``.
- The prompt does not include `.lanes/config.json` and does include `.nexus/config.json`.
- The config is read live: change `g.config.commands.test` (through the fixture's reload, as that file's config tests do) without committing, send a second survey, and the new command is in its prompt.

**Acceptance:** `npm test -- "tests/server/survey.test.mjs"`

**Regression guard:** `npm test -- "tests/wording.test.mjs"`

**Commit:** `fix(survey): the prompt states the galaxy's test commands, and the template names the galaxy's config`

---

### Task 5: `nexus init` — no `fake` in the roles, ignore rules for build leftovers, the branch warning (LANE: DELEGATE, tier terra)

**Files:**
- Modify: `src/server/commands/init.ts` (`initGalaxy`)
- Modify: `src/cli/run.ts` (the `init` branch)
- Test: `tests/server/init.test.mjs`, `tests/cli/cli.test.mjs`

**The faults:** a galaxy made by `nexus init` has roles that end in the `fake` provider, so a ship waiting on fuel is rerouted to a provider that does no work; a stack's build leftovers (`__pycache__`) are counted by the scope audit as files written out of scope, because nothing ignores them; and nothing says the galaxy's branch (`landing.branch`, default `main`) does not exist when `git init` named the first branch `master`.

**Interfaces (as the code stands):**

```ts
// init.ts
export function initGalaxy(repoRoot: string, opts: { force?: boolean; patchConfig?: (config: any) => void } = {}): { configPath: string; dbFile: string; ships: number }
//   already appends ".nexus/worktrees/" to <repo>/.git/info/exclude when it is not there
// run.ts
if (c0 === "init") {
  const r = initGalaxy(process.cwd(), { force: o.force === true });
  out(r, () => `initialized ${r.configPath} (${r.ships} ships); commit .nexus/config.json and .nexus/.gitignore`);
  return;
}
// schema.ts: DEFAULT_CONFIG.roles = { implement: ["codex","fake"], review: ["claude","fake"], plan: [...,"fake"], map: [...], shakedown: [...], course: [...] }
// schema.ts: export function landingSettings(config: NexusConfig): { via: "merge" | "pull_request"; branch: string; remote: string; pollMs: number }
// core/git.ts: new Git(repoRoot).currentBranch(): string | null ; .branchExists(name: string): boolean
```

**Behaviour:**

1. `initGalaxy` takes one more option, `realRoles?: boolean`. When true, every list in `roles` has its `fake` entries removed before the config is written (the `fake` provider itself stays under `providers`). `DEFAULT_CONFIG` is not changed, and a call without the option writes today's config, so every test fixture is unchanged. `patchConfig` still runs, after the removal.
2. `nexus init` passes `realRoles: true` unless the new flag `--with-fake` is given.
3. `initGalaxy` writes these lines to `.git/info/exclude`, each only if that exact line is not already there, after the existing `.nexus/worktrees/` line, keeping the file's own line ends:

   ```
   __pycache__/
   *.py[cod]
   .pytest_cache/
   .mypy_cache/
   .ruff_cache/
   *.egg-info/
   node_modules/
   .DS_Store
   Thumbs.db
   ```

   These are caches and machine files that are never a project's source. `dist/`, `build/` and `target/` are deliberately not in the list: a project may track them.
4. `initGalaxy`'s result gains `warnings: string[]`. One warning is possible: when the folder is a git repository, `landing.via` is `merge` and `landing.branch` does not exist, the warning is
   `systems land on '<landing.branch>', and this repository has no such branch (it is on '<current>'): rename the branch (git branch -m <landing.branch>) or set landing.branch in .nexus/config.json before the first system`
   with ` (it is on '<current>')` left out when the current branch is unknown. In a repository with no commit yet the branch exists in name only: compare the name `currentBranch()` gives against `landing.branch` and warn only when they differ.
5. `nexus init` prints each warning on its own line after the `initialized …` line, and `--json` output carries the `warnings` array.

**Constraints:** `initGalaxy` must still work in a folder with no `.git` (no exclude file written, no warning). It must not throw because git is missing or the repository is empty: a failed git reading means no warning.

**Tests (write first):**

- `tests/server/init.test.mjs`:
  - `initGalaxy(dir, { realRoles: true })` writes a config in which no role list contains `fake` and `providers.fake` exists; without the option `roles.implement` is `["codex", "fake"]`.
  - After init, `.git/info/exclude` contains each of the nine lines once and `.nexus/worktrees/` once; a second `initGalaxy(dir, { force: true })` leaves the file byte-identical.
  - (Review Focus 2) with an exclude file prepared as `"__pycache__/\r\nmine\r\n"`, init keeps `mine`, adds no second `__pycache__/`, and every line it adds ends in `\r\n`.
  - In the fixture repository (branch `main`) `warnings` is `[]`. After `git branch -m master` it holds one warning containing `systems land on 'main'` and `it is on 'master'`.
  - (Review Focus 1) in a fresh `git init -b trunk` folder with no commit, `warnings` holds the warning naming `trunk`; in a folder with no `.git`, init succeeds, `warnings` is `[]` and no `.git` folder is created.
- `tests/cli/cli.test.mjs`: `nexus init` in a fresh repository writes roles without `fake`; `nexus init --with-fake` keeps them; on a `master` repository the output's second line starts `systems land on 'main'`.

**Acceptance:**

```bash
npm test -- "tests/server/init.test.mjs"
npm test -- "tests/cli/cli.test.mjs"
```

**Regression guard:** `npm test -- "tests/wording.test.mjs"`

**Commit:** `fix(init): a new galaxy's roles name no fake provider, build leftovers are ignored, and a missing landing branch is said at once`

---

### Task 6: `system create` refuses when the galaxy's branch does not exist (LANE: DELEGATE, tier luna)

**Files:**
- Modify: `src/server/commands/system.ts` (`createSystem`)
- Test: `tests/server/dispatch-system.test.mjs`

**The fault:** on HockeyVision the repository was on `master` and systems land on `main`. Twenty tasks were built before the shakedown said `the galaxy's branch 'main' does not exist`.

**Interfaces (as the code stands):**

```ts
// system.ts
export function createSystem(g: Galaxy, input: { slug: string; kind?: "feature" | "bug"; title: string; brief: string; seed?: number; byHand?: boolean;
  prospectId?: string; baseSha?: string; alsoAppend?: (systemId: string) => NexusEvent[] }): { systemId: string; baseSha: string; planets: number; moons: number }
// The wording to match, from expedition.ts (opening a prospect already refuses):
//   `the galaxy's branch '${landing.branch}' does not exist, so no system is opened: set landing.branch to the branch systems land on`
// g.git.branchExists(name: string): boolean
// schema.ts: export function landingSettings(config: NexusConfig): { via: "merge" | "pull_request"; branch: string; remote: string; pollMs: number }
```

**Behaviour:** when `input.baseSha` is undefined (a system created by hand or by the orchestrator, not opened from a prospect), `landing.via` is `merge` and `g.git.branchExists(landing.branch)` is false, `createSystem` throws, before anything is appended:

`Refusal("the galaxy's branch '<branch>' does not exist, so no system is created: rename your branch (git branch -m <branch>) or set landing.branch to the branch systems land on")`

A system opened from a prospect (`baseSha` given) is unchanged: `expedition.ts` has already checked. With `landing.via: "pull_request"` nothing is refused.

**Tests (write first), in `tests/server/dispatch-system.test.mjs`:**

- In the fixture (branch `main`) `createSystem` works as today.
- After `git branch -m master` in the fixture, `createSystem` throws a refusal matching `/the galaxy's branch 'main' does not exist, so no system is created/`, and no `system.created` event exists.
- (Review Focus 3) the same renamed repository with `c.landing = { via: "pull_request" }` patched into the config: `createSystem` succeeds.
- With `c.landing = { branch: "master" }` on the renamed repository: succeeds.

**Acceptance:** `npm test -- "tests/server/dispatch-system.test.mjs"`

**Regression guard:** `npm test -- "tests/wording.test.mjs"`

**Commit:** `fix(system): creating a system is refused when the galaxy's branch does not exist`

---

### Task 7: Records, the full suite once, review (LANE: KEEP)

**Files:**
- Create: `docs/notes/loose-threads.md`
- Modify: `CLAUDE.md` (the notes index; the Gotchas line on default roles), `docs/OPEN.md`, `.claude/rules/surveys.md`, `.claude/rules/the-map.md`, `.claude/rules/shakedown.md`, `.claude/rules/course.md` (each names the `fake` reroute or a fault fixed here), `docs/ORCHESTRATOR.md` and `skills/orchestrator/SKILL.md` only if a sentence there is now untrue.

- [ ] **Step 1: Merge every task's branch** into `fix/loose-threads` and run `npm run build`. Expected: no error.

- [ ] **Step 2: Run the full suite once**, with nothing else running on the PC.

Run: `npm test`
Expected: every test passes. Known to fail under load and pass alone: `tests/e2e/fuel.test.mjs` and `tests/http/cargo-lore.test.mjs`; rerun only those two by file if they fail, and report both runs.

- [ ] **Step 3: Check the CLI by hand** in a scratch folder outside the repository:

```bash
git init -b master scratch && cd scratch && git commit --allow-empty -m first
node <repo>/dist/cli/main.js init
node <repo>/dist/cli/main.js system create first --title t --brief b --by-hand
```

Expected: `init` prints the `systems land on 'main'` warning and writes roles without `fake`; `.git/info/exclude` holds the nine lines; `system create` is refused with `the galaxy's branch 'main' does not exist, so no system is created`.

- [ ] **Step 4: Write the note** `docs/notes/loose-threads.md`: what each of the ten fixes changed and why, the choices made (ignore rules at `init`, not a change to the audit, because the audit already follows git's ignore rules; `--with-fake` instead of a changed default, because every test fixture pins its own roles), and what stays open (below). Add its line to the index in `CLAUDE.md`.

- [ ] **Step 5: Update the records.** In `docs/OPEN.md`: remove the six "To fix" items and the fixed HockeyVision items; keep, under founding: nothing installs a project's dependencies; no check that the test command runs (it needs the stack, which is the intake step); a reply cannot widen a task's scope; an uncommitted `.nexus/config.json` is still invisible to a ship that reads the file itself; a galaxy founded before this change has neither the ignore rules nor the role change. In `CLAUDE.md` Gotchas, reword the default-roles line: `DEFAULT_CONFIG` still ends in `fake`, a galaxy made by `nexus init` does not. Correct the same statement in the rule files listed above.

- [ ] **Step 6: Whole-branch review** by a fresh reviewer on the most capable model, given the plan, the spec files and `git diff main...fix/loose-threads`. Fix what it finds; rerun only the tests of files changed after Step 2, unless a fix touches shared code (`park.ts`, `query.ts`), in which case run the full suite once more.

- [ ] **Step 7: Ask the owner** whether to run the live survey check (`NEXUS_LIVE=1 npm test -- "tests/live/survey.live.test.mjs"`), since Task 4 changed the survey's prompt. It spends the Claude pool; do not run it unasked.

- [ ] **Step 8: Commit and open the pull request**

```bash
git add docs CLAUDE.md .claude/rules
git commit -m "docs: loose threads — what was fixed, what stays open"
```

---

## Not in this plan

Left for founding (the intake step), by the owner's order of work: installing a project's dependencies; checking that the test command runs; the starter commit; config other than the trust rung from a command. Left for a design of its own: a reply that widens a task's scope; taking a put-back system into a later expedition; the repair loop.
