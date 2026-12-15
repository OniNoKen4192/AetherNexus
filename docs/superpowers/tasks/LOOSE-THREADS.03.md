# TASK: hq-line-put-back-split

## Meta
- **Task ID**: LOOSE-THREADS.03
- **Parent plan**: docs/superpowers/plans/2026-12-14-loose-threads.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: terra

## Objective
Fleet HQ's one line for a system says when the system was put back, and the map's line says when a split still stands on a map that is not ready.

## Context
Two review leftovers ruled "to fix" on 2026-12-14 (`docs/notes/open-items-2.md`). Decisions the code cannot tell you:
- A put-back system is one whose prospect was taken out of its expedition after opening: the fleet starts nothing new there, and today no line says so.
- A split stands across a failed, rejected or questioning redraw; the terminal's own `split standing:` line in `src/cli/format.ts` already says it there (with the discard command) and stays as it is. This task adds it to the one-line form only.
- `hq_line` is read by the snapshot (`query.ts`) and the CLI; neither changes.
- Affected workflow IDs is none: this project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/map-state.test.mjs` | modify | first; new test(s) for `mapLine` |
| `tests/server/expedition.test.mjs` | modify | new tests for the put-back line |
| `src/server/commands/map-state.ts` | modify | `mapLine` only |
| `src/server/commands/system.ts` | modify | the `hq_line` expression of `showSystem`, and one import |

### Do NOT touch
- `createSystem` in `system.ts` (task .06) and every other line of `system.ts` and `map-state.ts`.
- `src/server/commands/query.ts`, `course.ts` (task .02), `survey.ts`, `prompts/**` (task .04), `init.ts`, `src/cli/**` (task .05, and `format.ts` stays), `park.ts` (task .01), `frontier-state.ts` (read only).
- Every other test file and every fixture; every existing assertion of the two test files passes unchanged.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane (they may be called): `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- `web/**` (the Bridge page is temporary), every migration, every event kind

## Interfaces
As the code stands; no signature changes.

```ts
// src/server/commands/map-state.ts
// MapView.status: "approved" | "drawing" | "ready" | "rejected" | "questions" | "failed" | (none)
// MapView.split: { kept: string[]; note: string | null; prospect: MapProspect | null } | null
export function mapLine(view: MapView): string
//   today: "map approved…" | `drawing the map (${view.provider})` | "map ready for approval…" | `map rejected: …` | `the orchestrator has questions: …` | `the drawing failed: …` | "no map yet"

// src/server/commands/frontier-state.ts  (imports only galaxy.js, map-state.js, shakedown-state.js: system.ts may import it, no cycle)
export function putBackSystem(g: Galaxy, systemId: string): boolean

// src/server/commands/system.ts, in showSystem's return:
hq_line: unfinished ? "landing on record, the branch has not moved: land again" : landing.status === "landed" ? shakedown_line! : stopped ? "ground stop" : shakedown_line
  ?? (assigned.length === 0 || halfAssigned ? mapLine(map) : `${hq.delivered} of ${hq.streams} streams delivered`),
```

Rules after this task:
1. `mapLine`: when `view.split` is set and the status is `drawing`, `rejected`, `questions` or `failed`, the line today's code gives is followed by ` (split: keeps <kept joined by ", ">)`. Examples: `the drawing failed: timeout (split: keeps a, b)`, `map rejected: two streams share src/x (split: keeps a)`, `drawing the map (claude) (split: keeps a, b)`. The `ready`, `approved` and "no map yet" lines are unchanged.
2. `showSystem`: when the system's status is `open`, it is not under a stop, its landing is neither `landed` nor unfinished, and `putBackSystem(g, systemId)` is true, `hq_line` is today's line followed by `; put back: the fleet starts nothing new here`. In every other case `hq_line` is exactly today's.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency. No SQL outside `src/db/statements.ts`, and no new statement is needed.
- Words a person reads: places persist, ships move; a stop is issued and lifted; never "hold", "pause" or "freeze". `tests/wording.test.mjs` enforces the stored-word rules.
- Tests use the fake provider only: a config patch pins `c.roles` to fake providers; never reach a real adapter. Time moves by assigning `w.g.now`, never by sleeping. Each test cleans up its world.
- **RED first:** write the tests before touching `src/` or `prompts/`, run the acceptance command, and say in the report what each new test failed on.
- Leave the work uncommitted in the worktree; the controller commits.
- `mapLine` tests may call it with a hand-built view object (spread a real `mapView(...)` result and set `status`, `findings`, `provider`, `split`), as it is a pure function.

## Acceptance

### Test commands (each must exit 0)
```
npm test -- "tests/server/map-state.test.mjs"
```
```
npm test -- "tests/server/expedition.test.mjs"
```
```
npm test -- "tests/server/map-split.test.mjs"
```

### Behavioral criteria
1. `tests/server/map-state.test.mjs`: for a view of status `failed`, `rejected`, `questions` and `drawing`, each with `split: { kept: ["a", "b"], note: null, prospect: null }`, `mapLine` ends with ` (split: keeps a, b)` and starts with the line the same view gives with `split: null`. **[RED today]**
2. Same file: a `ready` view with that split, and an `approved` view with it, give exactly the line they give today.
3. `tests/server/expedition.test.mjs`: for a prospect opened and then put back (`putBackProspect`, built as the test "putting back before and after opening preserves the right state" builds it), `showSystem(g, systemId).hq_line` ends with `; put back: the fleet starts nothing new here`; before the put-back it does not contain `put back`. **[RED today]**
4. Same file: that put-back system under a ground stop on the system (`stopTraffic` from `dist/server/commands/traffic.js`) has `hq_line` exactly `ground stop`.
5. `tests/server/map-split.test.mjs` passes unedited (its `mapLine` assertions pin the `ready` lines).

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

## Amendments

### A1 — 2026-12-14 — accepted deviation
- **Original sha256**: 572576260d09f1bc6293d83160c321e429f9e9dea1550130b28e232a24db00a7
- **Verdict ref**: APPROVE, LOOSE-THREADS.03, lanes-reviewer
- **Deviation**: The put-back line is not covered by new tests. Two imports, three assertions and one `stopTraffic` call were added inside the existing test "putting back before and after opening preserves the right state"; the system's ground stop is issued before that test's existing last assertion.
- **Reason accepted**: No existing assertion was edited or removed; the expedition line reads no stop state; criteria 3 and 4 are both asserted.
- **Affected paths**: tests/server/expedition.test.mjs
- **Acceptance criteria**: unchanged

### A2 — 2026-12-14 — accepted deviation
- **Original sha256**: 572576260d09f1bc6293d83160c321e429f9e9dea1550130b28e232a24db00a7
- **Verdict ref**: APPROVE, LOOSE-THREADS.03, lanes-reviewer
- **Deviation**: The RED-first run was reported by the delegate only, and the acceptance commands could not run inside its sandbox (Vite EPERM); the implementer agent and the reviewer reran them outside it.
- **Reason accepted**: The reviewer confirmed the map half against the base build; the expedition half follows from the base expression. An environment limit the spec provides for.
- **Affected paths**: none
- **Acceptance criteria**: unchanged
