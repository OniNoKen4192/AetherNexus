# TASK: territories-tasks-from-planet-amend

## Meta
- **Task ID**: V1-SURVEYS.06
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: L
- **Model hint**: sol

## Objective
Two planets of one system can no longer be given the same file: `planet assign` refuses a territory that overlaps another assigned planet's. A planet records where its tasks come from (`survey` or `hand`), and a new command, `amendPlanet`, replaces an assigned planet's mission, its territory and that choice.

## Context
Surveys are coming (design: `docs/superpowers/specs/2026-11-29-v1-planning-design.md` §4.5, §4.6, §5.3): a survey ship will chart the tasks of a planet's stream inside the planet's territory. For that the territories of one system must not overlap, and the scheduler must know which planets it may survey unasked. Task 1 of the plan has landed: the `planets` table has `tasks_from` (`'survey' | 'hand' | NULL`, NULL reading as `hand`), the `planet.assigned` reducer stores an optional `tasks_from`, and the event `planet.amended` (`{ mission, territory, tasks_from }`, the whole resulting values) overwrites the three columns. This task makes the commands write them. Decisions already made: a planet with a territory defaults to `survey`; a planet with no territory is always `hand`; an empty territory overlaps nothing and is still accepted (hand-written work needs none); only files tracked at the tip of the system's integration branch can be compared, files that do not exist yet are caught later by the plan check; planets assigned before this task are not re-checked; dependencies are never changed by an amend. Hand-written specs (`moon assign`) are not checked against any territory, so two streams can still be given the same file by hand: the existing conflict tests rely on that after this task (see Step under Constraints). "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary: a planet is "not surveyed" or "surveyed", never "planned". The words `freighter` and `carrier` must not appear in anything this task adds (`tests/wording.test.mjs`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/territory.test.mjs` | create | behavioral criteria 1–10 |
| `src/server/commands/territory.ts` | create | overlap between planets' territories |
| `src/server/commands/assign.ts` | modify | `assignPlanet` (byHand, tasks_from, overlap), new `amendPlanet`; `assignMoon` untouched |
| `tests/fixtures/waterfall.mjs` | modify | `worldWithStreams` passes `byHand` (see Interfaces) |
| `tests/server/reconcile.test.mjs` | modify | repair only: see Constraints |
| `tests/server/scheduler-transfers.test.mjs` | modify | repair only |
| `tests/e2e/waterfall.test.mjs` | modify | repair only, if it fails |
| `tests/server/planet-state.test.mjs` | modify | repair only, if it fails |
| `tests/http/cargo-lore.test.mjs` | modify | repair only, if it fails |
| `tests/server/cargo-lore.test.mjs` | modify | repair only, if it fails |
| `tests/server/deps.test.mjs` | modify | repair only, if it fails |
| `tests/server/scheduler-plan.test.mjs` | modify | repair only, if it fails |

### Do NOT touch
- `src/db/**`, `src/core/transitions.ts` — task 1 (landed); `src/validate/**` — read `match.ts`, change nothing there
- `src/server/commands/planets.ts`, `src/server/commands/system.ts` — owned by task V1-SURVEYS.07
- `src/server/commands/park.ts`, `src/server/commands/query.ts` — owned by task V1-SURVEYS.09
- `src/server/dispatch.ts`, `src/server/limiter/**`, `src/providers/**`, `src/config/**` — tasks 2, 3, 5
- `src/server/http/**`, `src/cli/**`, `web/**`, `src/server/scheduler/**` — tasks 10 to 12 (the HTTP command and the CLI for `planet amend` and `--by-hand` are task 11's)
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, consumed unchanged:

```ts
// src/validate/match.ts
export function normalizePath(p: string): string;                       // backslashes -> "/", strips "./" and trailing "/"
export function matchesPattern(pattern: string, p: string): boolean;    // case-insensitive; a literal pattern also matches everything beneath it
export function matchAny(patterns: readonly string[], p: string): string | null;

// src/core/git.ts (class Git; g.git is an instance bound to the repo root)
run(args: string[], o?: { cwd?: string }): string;                      // trimmed stdout; throws GitRefusal on failure
revParse(ref: string): string;

// src/db/statements.ts (landed with task 1)
"planets.byId", "planets.bySystem", "planets.byStream"
"voyages.planByPlanet": "SELECT * FROM voyages WHERE planet_id = @planet_id AND role = 'plan' ORDER BY rowid"
// planets columns: id, system_id, name, body_status ('barren' | 'assigned' | 'settled'), stream_id, mission,
//   territory (JSON string list), depends_on (JSON string list), branch, worktree, tasks_from ('survey' | 'hand' | NULL), …
// systems columns: id, integration_branch, …

// src/db/events.ts
export function append(db: NexusDb, ev: NexusEvent, precheck?: () => void): EventRow;   // precheck runs inside the transaction; a throw appends nothing

// events (reducers landed with task 1)
//   planet.assigned  payload { stream_id, mission, territory, depends_on, branch, worktree, tasks_from? }
//   planet.amended   payload { mission: string, territory: string[], tasks_from: "survey" | "hand" }   scope: system_id + planet_id
```

Existing, in `src/server/commands/assign.ts` (current code, abridged):

```ts
export function assignPlanet(g: Galaxy, input: { systemId: string; streamId: string; mission: string; territory: string[]; dependsOn?: string[]; planetName?: string }): { planetId: string; branch: string; worktree: string; discovered: boolean };
// appends planet.assigned with a precheck that refuses, in this order: a stream already carried by another planet,
// a self-dependency, a dependency cycle, a planet that is no longer barren. Then creates the branch and the worktree.
```

Produced, in `src/server/commands/territory.ts` (new; imports `Galaxy`, `match.ts`; no import of `planets.ts`, `dispatch.ts` or `decision.ts`):

```ts
/** The territories of the system's other assigned planets (body_status 'assigned' with a stream). */
export function otherTerritories(g: Galaxy, systemId: string, exceptPlanetId: string | null): { planetId: string; streamId: string; territory: string[] }[];
/** Every file tracked at the tip of the system's integration branch, repo-relative with forward slashes. */
export function trackedAtHq(g: Galaxy, systemId: string): string[];
//   g.git.run(["ls-tree", "-r", "--name-only", "-z", <integration branch>]) split on "\0", empty entries dropped
/** Why this territory cannot be given to a planet of the system, or null. `files` is trackedAtHq's list. */
export function territoryOverlap(g: Galaxy, systemId: string, exceptPlanetId: string | null, territory: string[], files: string[]): string | null;
```
`territoryOverlap` returns the first of, checking the other planets in orbit order:
- `territory '<glob>' already belongs to stream '<id>'` — a glob of the new territory equal to one of that planet's after `normalizePath`, compared case-insensitively (`<glob>` as the caller wrote it);
- `<n> tracked file(s) would belong to both this stream and stream '<id>': <paths>` — `<n>` files of `files` match the new territory (`matchAny`) and that planet's; write `1 tracked file would belong …` for one and `<n> tracked files would belong …` otherwise; `<paths>` is the first five, comma-separated, followed by ` …` when there are more.
An empty `territory` returns null. A planet with an empty territory is never an overlap.

Produced, in `src/server/commands/assign.ts`:

```ts
export function assignPlanet(g: Galaxy, input: { systemId: string; streamId: string; mission: string; territory: string[]; dependsOn?: string[]; planetName?: string; byHand?: boolean }): { planetId: string; branch: string; worktree: string; discovered: boolean };
export function amendPlanet(g: Galaxy, input: { planetId: string; mission?: string; territory?: string[]; tasksFrom?: "survey" | "hand" }): { planetId: string; mission: string; territory: string[]; tasksFrom: "survey" | "hand" };
```
- `assignPlanet`: the `planet.assigned` payload gains `tasks_from`: `"hand"` when `territory` is empty or `byHand === true`, else `"survey"`. `trackedAtHq` is read before the append (git is not called inside the transaction for this); `territoryOverlap(g, systemId, null, territory, files)` runs inside the existing precheck, after the cycle check and before the "not barren" check, and a non-null result is thrown as a `Refusal` with that text. Everything else is unchanged.
- `amendPlanet`, all checks inside the precheck of one `append` of `planet.amended` (so a refusal appends nothing), in this order:
  1. `planet '<id>' does not exist`; `planet '<name>' has no stream assigned` (a barren planet);
  2. none of `mission`, `territory`, `tasksFrom` given: `give --mission, --territory, --by-survey or --by-hand`;
  3. a `plan` voyage of the planet with status `launched` or `working`: `a survey of planet <name> is in flight — amend it once the ship is back`;
  4. the overlap check on the resulting territory, excluding the planet itself (only when `territory` was given);
  5. `tasksFrom: "survey"` with an empty resulting territory: `a planet with no territory gets its tasks by hand`.
  The resulting values: `mission` and `territory` are the given ones, or the planet's current ones when not given; `tasks_from` is `"hand"` when the resulting territory is empty, else the given `tasksFrom`, else the planet's current value (NULL counting as `"hand"`). The event carries the three resulting values; the return value repeats them. Dependencies, branch, worktree and moons are untouched. A ground stop does not refuse an amend.

Fixture, in `tests/fixtures/waterfall.mjs`: `worldWithStreams` passes `byHand: stream.survey !== true` to `assignPlanet`, so every existing world keeps `tasks_from: "hand"`, and a test that wants a survey planet writes `{ id: "a", survey: true, moons: [] }`.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first. Patterns: `tests/server/assign.test.mjs`, `tests/server/planet-state.test.mjs`; worlds from `tests/fixtures/waterfall.mjs` (`worldWithStreams`) and `tests/helpers.mjs` (`makeGalaxy`: its repo tracks `src/lib/thing.js`, `src/auth.ts`, `README.md`).
- An in-flight survey for a test: append a `voyage.launched` by hand with `{ role: "plan", round: 1, provider: "fake", ship_id, worktree: "wt", owner_pid: process.pid }`, scope `system_id` + `planet_id`, on a ship from `idleShip(db, "fake", "survey", "standard")` (`tests/fixtures/world.mjs`).
- Every new test ends by checking that `rebuild` leaves `dumpProjections` byte-equal.
- **Repairing existing tests.** Some existing worlds give two planets of one system the same or overlapping territory (`src/shared/**` twice, `src/**` twice, `private/**` for every planet, `src/**` beside `src/shared/**`). After this task those assigns are refused. Repair each such world by giving each planet its own non-overlapping territory or an empty one (`territory: []`), changing nothing else about the test: the conflict those tests need still happens, because the moons' hand-written specs touch the shared file and no rule checks a hand-written spec against a territory. A test whose assertion reads a territory value back must be updated to the new value. List every edited test and line in the report. If a test cannot be repaired this way, STOP and report BLOCKED naming it.
- SQL lives only in `src/db/statements.ts`, which this task does not touch: use the statements listed under Interfaces.
- No new dependencies. No real provider is called by any test.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/territory.test.mjs" "tests/server/assign.test.mjs" "tests/server/planet-state.test.mjs" "tests/server/reconcile.test.mjs" "tests/server/scheduler-transfers.test.mjs" "tests/server/cargo-lore.test.mjs" "tests/http/cargo-lore.test.mjs" "tests/server/deps.test.mjs" "tests/server/scheduler-plan.test.mjs" "tests/e2e/waterfall.test.mjs"
```
The first Touch entry creates the new test file.

**Behavioral criteria** (each covered by a named test in `tests/server/territory.test.mjs`):
1. `assignPlanet` with a non-empty territory stores `tasks_from` `survey`; with `byHand: true` it stores `hand`; with an empty territory it stores `hand`, also when `byHand` is false.
2. A second planet given `./SRC/a/**` when the first holds `src/a/**` is refused with `territory './SRC/a/**' already belongs to stream '<first>'`, and no event is appended (same event count before and after, and the planet is still barren).
3. With `src/lib/thing.js` tracked and the first planet holding `src/lib/**`, a second planet given `src/**` is refused with `1 tracked file would belong to both this stream and stream '<first>': src/lib/thing.js`.
4. With seven tracked files under a shared folder, the message says `7 tracked files`, lists five paths and ends with ` …`.
5. Disjoint territories are accepted; so is a territory that matches no tracked file even though its glob textually contains another planet's folder name; so is any territory when the other planet's territory is empty.
6. A planet in another system with the identical territory is not compared (both assigns succeed).
7. `amendPlanet` replaces the mission and the whole territory list (the planet row and the `planet.amended` payload hold the new values; `depends_on`, `branch`, `worktree` are unchanged) and returns the resulting values.
8. `amendPlanet` applies the overlap check but leaves the planet itself out: re-giving a planet its own territory is accepted; giving it another planet's is refused.
9. `amendPlanet` is refused while a survey of the planet is in flight, with nothing given, for an unknown planet and for a barren planet, each with the message under Interfaces and nothing appended.
10. `amendPlanet({ tasksFrom: "survey" })` on a planet with no territory is refused; `amendPlanet({ territory: [] })` on a `survey` planet makes it `hand`; `amendPlanet({ tasksFrom: "hand" })` on a `survey` planet keeps its territory.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not add the HTTP command, the CLI flags or any page change (task 11 and 12).
- Do not check hand-written specs (`assignMoon`) against a territory.
- Do not re-check planets that are already assigned, and do not add a migration.
- Do not change a planet's dependencies in `amendPlanet`.
- Do not update documentation (handled in task 13).
- Do not fix unrelated failing tests or lint warnings — report them instead.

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

### A1 — 2026-12-02 — accepted deviation
- **Original sha256**: 0a26e8e472533db3d54dfa7d62ea841d125573217a0fb46c5dffa95bebad8b0f
- **Verdict ref**: APPROVE, V1-SURVEYS.06 (rounds 0–2), lanes-reviewer, 2026-12-02
- **Deviation**: `trackedAtHq` passes every entry of the `git ls-tree -r --name-only -z` output through `normalizePath` after splitting on NUL and dropping empty entries; the spec named only the split and the drop. The doc comment of `territoryOverlap` also omits the sentence "`files` is trackedAtHq's list." Round 0 has no implementer report (the delegate's MCP call was aborted), so the reviewer found this, not the delegate.
- **Reason accepted**: neutral. The return is still "repo-relative with forward slashes"; `matchesPattern` normalises its target anyway, so no overlap decision changes; only the path text in a refusal can differ, for a tracked name with leading/trailing whitespace or a backslash.
- **Affected paths**: `src/server/commands/territory.ts`
- **Acceptance criteria**: unchanged
