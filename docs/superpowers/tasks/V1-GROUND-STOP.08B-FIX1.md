# TASK: page-traffic-helpers-fix1

## Meta
- **Task ID**: V1-GROUND-STOP.08B-FIX1
- **Parent plan**: docs/superpowers/plans/2026-11-29-v1-ground-stop.md
- **Depends on**: V1-GROUND-STOP.08B (same worktree; round 0 is committed on the task branch)
- **Estimated scope**: S
- **Model hint**: terra

## Objective
`tests/http/page-traffic.test.mjs` does not assert four parts of the contract:
- the marker for a system stop seen from a moon, and for a galaxy stop seen from a planet or a moon;
- that `asStop` keeps a string `task_id` (a reader that always returned `task_id: null` passes every test today);
- that the stop reader inside `asPlanetState` agrees with `asStop`;
- the wording of a moon stop that has no task id.

After this task, four more named tests in that file assert them and pass.

## Context
The helpers are already correct: the reviewer ran every case below against the current code and each returns the value stated. Only assertions are missing, so no source file changes. If a new assertion fails, that is a finding to report, not something to fix in source. `web/src/planets.ts` keeps its own copy of the stop reader on purpose (accepted deviation A1 of V1-GROUND-STOP.08B: the planets test harness compiles `planets.ts` without `traffic.ts`); the parity test is what keeps the two copies honest. Affected workflow IDs is "none": the project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-traffic.test.mjs` | modify | append the four tests below; reuse the modules the file already compiles (`trafficModule`, `planetsModule`) |

### Do NOT touch
- In `tests/http/page-traffic.test.mjs`: the harness at the top and the seven existing tests — no edits, no renames, no second compile step.
- `web/src/**` — every file, including `traffic.ts`, `planets.ts`, `types.ts`, `labels.ts`. If a new assertion fails against the current code, STOP and report BLOCKED with the assertion and the value returned.
- `tests/http/page-planets.test.mjs` and every other test file; `tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`.
- `src/**`, `docs/**`.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces
Existing, unchanged (`web/src/traffic.ts`, `web/src/planets.ts`):

```ts
export function asStop(value: unknown): Stop | null;
export function stopBanner(stop: Stop, formatTime: (iso: string) => string): string;
export function stopMarker(stop: Stop, ownKind: Stop["target_kind"], ownId: string): string;
export function asPlanetState(value: unknown): PlanetState | null;   // .stopped is Stop | null
```

Values to use in the new tests:

```js
const systemStop = { target_kind: "system", target_id: "S-x", task_id: null, note: "", since: "now" };
const galaxyStop = { target_kind: "galaxy", target_id: "", task_id: null, note: "", since: "now" };
const planetStop = { target_kind: "planet", target_id: "S-x/P", task_id: null, note: "", since: "now" };
const moonStop   = { target_kind: "moon", target_id: "M1", task_id: "T1", note: "wrong auth model", since: "now" };
const keyless    = { target_kind: "system", target_id: "S-x", note: "", since: "now" };   // no task_id key at all
const time = () => "14:02";
```

## Constraints
- `node:assert/strict`, `node --test`, same style as the tests already in the file. No new dependencies, no new files.
- The test titles below are exact; the acceptance command looks for them by name.
- The dash in the banner is the em dash already used in the file's second test (U+2014).
- Wording: a ground stop is issued and lifted. Never "paused", "frozen", "closed", "held" or "adrift" for it, in titles or comments. Never the words `freighter` or `carrier`.
- Never run two `npm test` at once in one tree. The worktree's `node_modules` is a link to the main tree's: leave it alone.
- Leave every change uncommitted.

## Acceptance

**Test command (must exit 0):**
```bash
node -e "const out=require('node:child_process').execFileSync(process.execPath,['--test','--test-reporter=tap','tests/http/page-traffic.test.mjs'],{encoding:'utf8'});const missing=['the marker reads the same from a planet and from a moon','asStop keeps the task id of a moon stop','asPlanetState reads a stop exactly as asStop does','a moon stop without a task id is named by its moon id'].filter((name)=>out.indexOf(' - '+name)<0);if(missing.length){console.error('missing tests: '+missing.join('; '));process.exit(1)}console.log('all four named tests ran and passed')" && npm test -- "tests/http/page-traffic.test.mjs" "tests/http/page-planets.test.mjs" "tests/http/page-moon.test.mjs"
```
The first half exits 1 today (the four tests do not exist) and exits non-zero if any test in the file fails. The second half must report 26 tests, 26 pass.

**Behavioral criteria** (each a named test in `tests/http/page-traffic.test.mjs`):
1. `"the marker reads the same from a planet and from a moon"`:
   - `stopMarker(systemStop, "moon", "M1")` → `ground stop on the system`.
   - `stopMarker(galaxyStop, "planet", "S-x/P")` and `stopMarker(galaxyStop, "moon", "M1")` → `ground stop on all traffic`.
   - `stopMarker(galaxyStop, "galaxy", "")`, `stopMarker(planetStop, "planet", "S-x/P")` and `stopMarker(moonStop, "moon", "M1")` → `ground stop`.
   - `stopMarker(moonStop, "moon", "M2")` → `ground stop on the moon`.
   - Same id, other kind: `stopMarker({ ...systemStop, target_id: "X" }, "planet", "X")` → `ground stop on the system`.
2. `"asStop keeps the task id of a moon stop"`:
   - `asStop(moonStop)` deep-equals `moonStop`.
   - `asStop(keyless)` deep-equals `{ ...keyless, task_id: null }`.
   - Each of `{ ...moonStop, task_id: 7 }`, `{ ...moonStop, since: 1 }`, `{ ...moonStop, target_id: null }`, `[]`, `[moonStop]` gives `null`.
3. `"asPlanetState reads a stop exactly as asStop does"`:
   - For every value in `[systemStop, moonStop, keyless, { ...moonStop, task_id: 7 }, { ...moonStop, target_kind: "ship" }, { ...moonStop, note: 3 }, null, "x", {}, [], undefined]`: `asPlanetState({ line: "x", stopped: value }).stopped` deep-equals `asStop(value)`.
   - `asPlanetState({ line: "x", stopped: moonStop }).stopped` deep-equals `moonStop`.
4. `"a moon stop without a task id is named by its moon id"`:
   - `stopBanner({ ...moonStop, task_id: null, note: "" }, time)` === `Ground stop: moon M1 (since 14:02)`.
   - `stopBanner(moonStop, time)` === `Ground stop: moon T1 (since 14:02) — wrong auth model`.
   - `stopBanner({ ...planetStop, target_id: "Hyperion" }, time)` === `Ground stop: planet 'Hyperion' (since 14:02)`.
   - `stopBanner(galaxyStop, time)` === `Ground stop: all traffic (since 14:02)`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not change any source file, type or wording; do not make `MoonDetail` fields optional.
- Do not edit, merge or rename the seven existing tests.
- Do not update documentation.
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
