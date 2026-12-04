# TASK: territories-tasks-from-planet-amend-fix2

## Meta
- **Task ID**: V1-SURVEYS.06-FIX2
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: sol

## Objective
`tests/db/migration-003.test.mjs` and `tests/db/migration-004.test.mjs` each have one test that compares a migrated old-schema database with rows and a log read from the galaxy built by today's code. Today's galaxy now holds `tasks_from: "survey"` on its planet and in its `planet.assigned` event, which no database older than schema 6 can hold. Both tests are changed to compare against what an old database really holds: a planet with `tasks_from` NULL, and the log as the old file stores it. After this round the acceptance command below exits 0.

## Context
Rounds 0 and 1 of V1-SURVEYS.06 are committed in this worktree; keep all of it and change no source. Round 1 made `tests/fixtures/old-schema.mjs` drop `tasks_from` from a copied `planet.assigned` payload below schema 6, which is right, but its spec wrongly said these two tests would then pass unedited (the emitter's error): they take their expected rows and events from today's galaxy (`w.g.db.raw`), not from the old file. `tests/db/migration-005.test.mjs` and `tests/db/migration-006.test.mjs` already read their expected log from the old file before opening it; this round brings 003 and 004 to the same pattern. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/db/migration-003.test.mjs` | modify | the test "003 keeps every ship, voyage and verdict of a schema-2 database" only |
| `tests/db/migration-004.test.mjs` | modify | the test "004 keeps every row of a schema-3 database and fills a planet's cargo from the log" only |

### Do NOT touch
- `src/**` — all of it, and in particular `src/db/migrations/**` and `src/db/reducers/**`
- `tests/fixtures/old-schema.mjs`, `tests/db/migration-005.test.mjs`, `tests/db/migration-006.test.mjs` and every other file earlier rounds changed
- Every other test in the two Touch files
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
Consumed unchanged, from `tests/fixtures/old-schema.mjs`:

```js
export function oldSchemaFile(version, fill)            // returns the path of a database file as schema `version` left it
export function copyRowsDown(from, to, version = 2)     // below schema 6 a planet row has no tasks_from, and a planet.assigned payload has none either
export function rawDump(raw)                            // every projection row of a raw handle
```
`DatabaseSync` is already imported from `node:sqlite` in both files.

The pattern to follow, as `tests/db/migration-006.test.mjs` has it:

```js
const file = oldSchemaFile(5, (raw) => copyRowsDown(w.g.db.raw, raw, 5));
const old = new DatabaseSync(file); /* read from `old` */ old.close();
const db = openDb(file);
```

Changes:

1. `tests/db/migration-003.test.mjs`, test "003 keeps every ship, voyage and verdict of a schema-2 database":
   - `expected` also maps the planets: every planet row of `before` with `tasks_from: null` (spread the row and overwrite the key, so the key keeps its position): `planets: before.planets.map((p) => ({ ...p, tasks_from: null }))`.
   - The line `const events = w.g.db.raw.prepare("SELECT * FROM events ORDER BY id").all();` is removed. The old file is built first (`const file = oldSchemaFile(2, (raw) => copyRowsDown(w.g.db.raw, raw));`), `events` is read from a `DatabaseSync` handle on that file with the same query, the handle is closed, and then `const db = openDb(file);`.
   - Every assertion of the test stays as it is, in the same order, with the same messages.
2. `tests/db/migration-004.test.mjs`, test "004 keeps every row of a schema-3 database and fills a planet's cargo from the log":
   - After `before` is taken, `const expected = { ...before, planets: before.planets.map((p) => ({ ...p, tasks_from: null })) };`. The two `JSON.stringify(before, null, 1)` comparisons (after the migration, and after the rebuild) compare against `expected` instead. Every other use of `before` stays.
   - `events` is read from the old file as in item 1 (built with `oldSchemaFile(3, (raw) => copyRowsDown(w.g.db.raw, raw, 3))`), instead of from `w.g.db.raw`.
   - Every assertion of the test stays as it is, in the same order, with the same messages.

## Constraints
- Change only the two tests named, and only as Interfaces describes. No assertion is deleted or loosened: the row comparison stays a byte-for-byte `JSON.stringify` comparison of the whole dump, and "the log is untouched" stays a `deepEqual` of every event row.
- If either test still fails after these changes, STOP and report BLOCKED with the difference it prints; do not adjust further and do not change `src/` or the fixture.
- Tests import from `dist/`; `npm test` builds first. No new dependencies. No real provider is called.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/db/*.test.mjs" "tests/e2e/scheduler.test.mjs" "tests/http/commands.test.mjs" "tests/server/territory.test.mjs" "tests/server/assign.test.mjs"
```
It is red now: two failures, the two tests named above.

**Behavioral criteria**:
1. "003 keeps every ship, voyage and verdict of a schema-2 database" passes: the migrated database equals today's rows with ships as legacy rows, voyages without cargo and planets with `tasks_from` NULL, and its log equals the old file's log row for row.
2. "004 keeps every row of a schema-3 database and fills a planet's cargo from the log" passes: the migrated database, and the same database after a rebuild, equal today's rows with planets' `tasks_from` NULL, and its log equals the old file's log row for row.
3. Every other test of `tests/db/` still passes.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- No source change, no new test, no migration, no fixture change.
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
