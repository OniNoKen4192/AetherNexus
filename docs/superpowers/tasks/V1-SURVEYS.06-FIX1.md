# TASK: territories-tasks-from-planet-amend-fix1

## Meta
- **Task ID**: V1-SURVEYS.06-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: sol

## Objective
Six existing tests in five files fail on round 0 of V1-SURVEYS.06 because they pin behaviour that task changes: a planet assigned with a territory now records `tasks_from: "survey"` in its `planet.assigned` event, and a second planet of a system can no longer be given another planet's territory. This round brings the old-schema fixture and four expectations in line. After it the acceptance command below exits 0.

## Context
Round 0 of V1-SURVEYS.06 is committed in this worktree (`territory.ts`, `assignPlanet` with `byHand` and the overlap check, `amendPlanet`, the new test file, repairs to four test files); keep all of it and change no source. A full-suite run on round 0 gave exactly these six failures, all in files the original spec's Touch list did not name: the emitter's error, not the implementation's.

Two causes:
- **An old log never carried `tasks_from`.** `tests/fixtures/old-schema.mjs` builds a database "as an older schema left it" by copying the rows and the log of a galaxy built by today's code. Today's `assignPlanet` writes `tasks_from` into the `planet.assigned` payload, so the copied log now holds a key no log written before schema 6 could hold; the migrated row then reads NULL while a rebuild from that log reads `survey`, and the migration tests see a difference that no real database has. The fixture is the one place that maps today's shapes to yesterday's, so the payload key is dropped there.
- **Two tests assign a second planet `src/**`**, which the world's first planet (`P1`) already holds.

"Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/fixtures/old-schema.mjs` | modify | `oldRow` only, and the comment above it |
| `tests/db/migration-006.test.mjs` | modify | one assertion |
| `tests/e2e/scheduler.test.mjs` | modify | one territory value |
| `tests/http/commands.test.mjs` | modify | one territory value |

### Do NOT touch
- `src/**` — all of it, and in particular `src/db/migrations/**` and `src/db/reducers/**`
- `tests/db/migration-003.test.mjs`, `tests/db/migration-004.test.mjs` — they pass unedited once the fixture is right; if either still fails, STOP and report BLOCKED with the difference it prints
- Every file round 0 changed or created
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
Existing, in `tests/fixtures/old-schema.mjs` (signatures unchanged by this round):

```js
function oldRow(table, row, version)          // a row of today's schema as schema `version` stored it; returns `row` itself when version >= 6
export function copyRowsDown(from, to, version = 2)   // copies "events" and every projection table, each row through oldRow
```
The `events` table's columns are `id, ts, kind, system_id, planet_id, moon_id, voyage_id, ship_id, task_id, assignment_id, provider, payload`; `payload` is JSON text.

Produced:
1. `oldRow`: for `version < 6`, a row of table `events` whose `kind` is `planet.assigned` is returned as a copy whose `payload` is the same JSON without the key `tasks_from` (parse, delete the key, `JSON.stringify`). A payload that has no such key is returned unchanged, byte for byte. Every other event row, and every row at `version >= 6`, is returned as today. The doc comment above `oldRow` gains the sentence: "Before 006 a `planet.assigned` event carried no `tasks_from`."
2. `tests/db/migration-006.test.mjs`, test "planet.assigned stores tasks_from; planet.amended replaces mission, territory and tasks_from; planet.surveyed marks the planet", its first assertion:
   ```js
   assert.equal(planetRow(w).tasks_from, null, "worldWithMoon assigns through today's command, which says nothing yet");
   ```
   becomes
   ```js
   assert.equal(planetRow(w).tasks_from, "survey", "worldWithMoon's planet has a territory, so its tasks come from a survey");
   ```
3. `tests/e2e/scheduler.test.mjs`, test "a planet with dependencies starts once its dependency is at Fleet HQ": in its `planet.assign` post for stream `P2`, `territory: ["src/**"]` becomes `territory: []`.
4. `tests/http/commands.test.mjs`, the `planet.assign` entry of the synchronous-commands table: in `success`, `territory: ["src/**"]` becomes `territory: ["docs/**"]`. The `refusal` row of that entry is unchanged.

## Constraints
- Change exactly what Interfaces lists. No other assertion, test title, helper or line changes.
- The fixture change must not alter what `copyRowsDown` writes for any version at or above 6, nor any row other than a `planet.assigned` event.
- If a test named under Acceptance still fails after these changes, STOP and report BLOCKED with its actual and expected values; do not adjust an expectation to whatever the code returns, and do not change `src/`.
- Tests import from `dist/`; `npm test` builds first. No new dependencies. No real provider is called.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/db/migration-*.test.mjs" "tests/e2e/scheduler.test.mjs" "tests/http/commands.test.mjs" "tests/server/territory.test.mjs" "tests/server/assign.test.mjs"
```
It is red now: six failures (`tests/db/migration-003.test.mjs`, `tests/db/migration-004.test.mjs`, two in `tests/db/migration-006.test.mjs`, `tests/e2e/scheduler.test.mjs`, `tests/http/commands.test.mjs`).

**Behavioral criteria**:
1. "003 keeps every ship, voyage and verdict of a schema-2 database", "004 keeps every row of a schema-3 database and fills a planet's cargo from the log" and "006 keeps every existing row; an old planet has no tasks_from" pass with no edit to their files' assertions other than item 2 above.
2. The `planet.assigned`/`planet.amended`/`planet.surveyed` test of `tests/db/migration-006.test.mjs` passes, asserting `survey` for the world's planet.
3. "a planet with dependencies starts once its dependency is at Fleet HQ" passes with stream `P2` holding no territory.
4. "each synchronous command maps success to 200 and a refusal to 409" passes with `planet.assign` succeeding on `docs/**`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- No source change, no new test, no migration.
- Do not change `tests/fixtures/world.mjs` or what territory the shared worlds assign.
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
