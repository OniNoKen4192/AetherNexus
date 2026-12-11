# TASK: shakedown-read-model-proof-2

## Meta
- **Task ID**: V1-LANDING.08-FIX2
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.08-FIX1 (the uncommitted work in the same worktree; build on it, do not redo it)
- **Estimated scope**: S
- **Model hint**: luna

## Objective
`tests/server/shakedown-state.test.mjs` leaves three things unproven:
1. Seven tests assert what the owner is offered only through `systemActions(g, id)`, never through `showSystem(g, id).system_actions`, which is what the page will read. No test fails if a stale pass still offers `land` there.
2. Test `14.` no longer fails if `clearShakedownTrouble` and the test both see fewer than four system decisions: the expected ids come from the same read and nothing pins their number.
3. Test `5.` no longer asserts the view's status after the shakedown voyage is launched.

After this task those assertions exist and pass.

## Context
The code is correct: the review ran every assertion below against the present build and each one holds. This task adds assertions to one test file and changes nothing else. If an assertion named below fails, STOP and report BLOCKED with the test and its output; do not change the read model or `system.ts`.

Vocabulary for anything a person reads: Fleet HQ **runs** a shakedown; it **passes**, **finds problems** or **fails**; the owner **lands** a system. Never say review, inspect, audit, customs or clear for a shakedown. `freighter` and `carrier` do not appear.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/shakedown-state.test.mjs` | modify | add the assertions named under Acceptance; nothing else |

### Do NOT touch
- `src/server/commands/shakedown-state.ts`, `src/server/commands/system.ts`, `src/core/words.ts`, `web/src/labels.ts`: correct as they are
- `tests/fixtures/**`, `tests/helpers.mjs`, every other test file
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json`: no dependency changes

## Interfaces
No code changes. Consumed as it is:

```ts
// src/server/commands/system.ts
export function systemActions(g, systemId): SystemAction[];
export function showSystem(g, systemId): { …; system_actions: SystemAction[]; hq_line: string };
// src/server/commands/shakedown-state.ts
export function clearShakedownTrouble(g, systemId, outcome): NexusEvent[];
```

## Constraints
- Add assertions only. Do not remove, reorder or reword any existing assertion, test or title, and do not add or rename tests.
- No test may assign to `w.g.db.*` or `w.g.git.*` (the existing stub in `2.8b` stays as it is).
- Tests are `node --test` `.mjs` files importing from `dist/`. `npm test` builds first.
- Run only the commands in this spec. Never run `npm test` with no argument, and never two `npm test` commands at once.

## Acceptance

**Test commands (both must exit 0; run the first, then the second):**
```bash
node -e "const s=require('fs').readFileSync('tests/server/shakedown-state.test.mjs','utf8');const body=t=>{const i=s.indexOf('test(\x22'+t);if(i<0)return '';const j=s.indexOf('\ntest(\x22',i+1);return s.slice(i,j<0?s.length:j)};const both=['2.8 refusal rule 8: a system cut','2.10 refusal rule 10:','6b. one blocking finding','7a. a recorded pass','7b. a new commit','7c. a new commit','7d. a recorded pass'];const bad=both.filter(t=>body(t).indexOf('.system_actions')<0);const t14=body('14. clearShakedownTrouble');if(t14.indexOf('assert.equal(ids.length, 4)')<0)bad.push('14: ids.length is not pinned to 4');if(t14.indexOf('events.map((item) => item.kind)')<0)bad.push('14: the list of kinds is not asserted');if(body('5. an open round').indexOf('assert.equal(view.status, \x22reading\x22)')<0)bad.push('5: status after the launch is not asserted');if(bad.length){console.error('not fixed: '+bad.join('; '));process.exit(1)}"
```
```bash
npm test -- "tests/server/shakedown-state.test.mjs" "tests/words-parity.test.mjs" "tests/server/map-state.test.mjs" "tests/server/survey-state.test.mjs" "tests/server/transfer.test.mjs" "tests/server/assign.test.mjs" "tests/server/traffic-reads*.test.mjs" "tests/http/transfer-commands.test.mjs"
```
The first command fails today (run at review: exit 1, every item listed). The second passes today (103 of 103) and must still pass, with the same number of tests.

**Behavioral criteria** (each is an assertion added to the named existing test):
1. **`2.8`**: after the existing `systemActions` assertion, `assert.deepEqual(showSystem(w.g, systemId).system_actions, [])`. Here `systemId` is the system `createSystem` returned, not `w.systemId`.
2. **`2.10`**: `assert.deepEqual(showSystem(w.g, w.systemId).system_actions, [])`.
3. **`6b.`**: `assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown", "land_anyway"])`.
4. **`7a.`**: `assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown", "land"])`.
5. **`7b.`**, **`7c.`**, **`7d.`**: each `assert.deepEqual(showSystem(w.g, w.systemId).system_actions, ["shakedown"])`, placed after the head has moved (7b, 7c) or after the `system.reviewed` event (7d).
6. **`14.`**: two assertions, both after `ids` is computed and before the existing whole-list `deepEqual`, which stays:
   - `assert.equal(ids.length, 4);`
   - the line the last round removed, restored verbatim: `assert.deepEqual(events.map((item) => item.kind), ["voyage.superseded", "decision.resolved", "decision.resolved", "decision.resolved", "decision.resolved"]);`
7. **`5.`**: after the `voyage.launched` append and the `view = shakedownView(...)` that follows it, `assert.equal(view.status, "reading");`. The existing assertions on provider, voyage id, suite and line stay.

**Affected workflow IDs**: none

**Regression guard (task level, the implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not change any source file, any fixture or any other test.
- Do not add tests, rename tests or restructure the file (the duplicate import line from `system.js` stays as it is).
- Do not change `7d`'s recorded `galaxy_sha`.
- Do not update documentation.
- Do not fix unrelated failing tests or lint warnings; report them instead.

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
