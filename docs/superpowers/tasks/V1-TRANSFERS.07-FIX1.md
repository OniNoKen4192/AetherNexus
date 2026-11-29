# TASK: scheduler-runs-the-waterfall-fix1-tests-only

## Meta
- **Task ID**: V1-TRANSFERS.07-FIX1
- **Parent plan**: docs/superpowers/plans/2026-11-28-v1-transfers.md
- **Depends on**: V1-TRANSFERS.07 (round 0, committed in this worktree; keep all of it)
- **Estimated scope**: S
- **Model hint**: sol

## Objective
Three acceptance criteria of V1-TRANSFERS.07 are not really asserted by `tests/server/scheduler-transfers.test.mjs`:
1. No test fails when the rule "a reconciliation moon skips both planet conditions" is removed from `plan.ts`.
2. The test "new upstream cargo supplies a dependent planet while its delivery remains in flight" commits to the main tree mid-flight, which always opens a `main_tree_changed` decision, and then answers it.
3. The test "a collision is reconciled and delivered unattended without a decision" only checks that no decision is pending at the end.

After this round each is asserted by a test that can fail. The source code is correct and does not change.

## Context
- The reviewer verified `src/server/scheduler/plan.ts` and `loop.ts`; do not edit them.
- `addMoon` (tests/fixtures/waterfall.mjs) writes a spec and runs `git commit` in the fixture repo's main tree. A commit there while any delivery is in flight moves HEAD, and `runVoyage` then opens a `main_tree_changed` decision on the flying moon. That is intended product behaviour and is why the round-0 test needed a `decision.answer`.
- `assignMoon` (dist/server/commands/assign.js) only writes to the database.
- The reviewer ran the exact flow of item F2 and it passes with no decision opened; the exact arrangement of F1 gives the plan stated there.
- "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-transfers.test.mjs` | modify | F1 adds one test; F2 rewrites one test; F3 adds one assertion. Every other test stays exactly as it is. |

### Do NOT touch
- `src/**` — all of it, including `src/server/scheduler/plan.ts` and `loop.ts`
- `tests/fixtures/waterfall.mjs`, `tests/e2e/scheduler.test.mjs`, `tests/server/scheduler-loop.test.mjs` — accepted as they are
- `tests/helpers.mjs`, `tests/http/helpers.mjs`, `tests/fixtures/world.mjs`, `tests/server/reconcile.test.mjs`, `tests/fixtures/scripts/**` — read and import only
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave every change uncommitted.

## Interfaces
Consumed unchanged:
```js
// tests/helpers.mjs
export function writeSpec(dir, taskId, body); // writes .nexus/specs/<taskId>.md from the plain fixture spec, returns its repo-relative path.
// With no body the spec names no fake script, so the fake provider runs `happy`
// (writes src/lib/thing.js and src/lib/thing.test.js, both in that spec's Touch).

// dist/server/commands/assign.js
export function assignMoon(g, { planetId, specPath }); // database only

// dist/server/commands/planets.js
export function planetState(g, planetId); // .supplyDue
```

## Constraints
- Same as the original spec: `node --test` `.mjs`, imports from `dist/`, no real provider, every test ends with the `stable` rebuild check (after `await x.srv.close()` for server tests).
- No test in the file may post `decision.answer` or otherwise resolve a decision.
- Vocabulary rules of the original spec apply (no "freighter", no "carrier"; a planet is never "adrift").

## Acceptance

**Test commands (both must exit 0; run them separately, in this order):**
```bash
node -e "const s=require('node:fs').readFileSync('tests/server/scheduler-transfers.test.mjs','utf8');const bad=[];if(!s.includes('a reconciliation moon on a planet that is due supplies still gets its first delivery'))bad.push('missing test: a reconciliation moon on a planet that is due supplies still gets its first delivery');if(s.includes('decision.answer'))bad.push('a test still answers a decision');if(s.split('decision.opened').length-1<2)bad.push('fewer than two checks of the log for decision.opened');if(bad.length){console.error(bad.join('; '));process.exit(1)}"
```
```bash
npm test -- "tests/server/scheduler-transfers.test.mjs" "tests/e2e/scheduler.test.mjs"
```
The first command exits 1 now. The reviewer will also re-run a mutation: with `reconciliation ||` disabled in a scratch copy of `plan.js`, the F1 test must fail.

**Behavioral criteria:**

- **F1 (criterion 5, added arrangement).** New test titled exactly `a reconciliation moon on a planet that is due supplies still gets its first delivery`. Keep the existing test "a reconciliation moon gets its first delivery while its planet gets no action" unchanged.
  - Plan only, built as the test "a conflict on a supply run is reconciled at the dependent planet, whose own first delivery waits" in `tests/server/reconcile.test.mjs` builds it.
  - Streams: A (territory `src/shared/**`, moon A1 writing `src/shared/x.js`) and C (`dependsOn: ["A"]`, territory `["src/shared/**", "src/C/**"]`, no moons).
  - Steps: land A1; `sendTransfer` A; `sendSupplies` C (docked); `addMoon` C a moon C1 writing a different `src/shared/x.js`, land it; `addMoon` A a moon A2 writing a third version, land it; `sendTransfer` A; `addMoon(w, "C", { id: "C2" })`; `r = sendSupplies(w.g, { planetId: C })`.
  - Assert:
    - `r.outcome === "turned_back"`.
    - `planetState(w.g, C).supplyDue === true`.
    - `plan(w.g, ctx("roundabout"))` contains `{ action: "send", taskId: r.taskId, first: true }`.
    - The plan contains no action whose `taskId` is `"C2"`.
    - The plan contains no action whose `planetId` is C.
  - The reviewer's run gave exactly `[{ action: "send", taskId: "C-RECONCILE-1", first: true }]`.

- **F2 (criterion 11, replaced).** Rewrite the test `new upstream cargo supplies a dependent planet while its delivery remains in flight` (keep the title) so that nothing is committed to the main tree while C1 flies.
  - `startStreams` with A (A1) and C (`dependsOn: ["A"]`, C1) at `manual`.
  - While still at `manual`: overwrite `w-C1.json` with the slow script; then `const a2 = writeSpec(x.w.dir, "A2")`, `x.w.git("add", "-A")`, `x.w.git("commit", "-qm", "spec A2")`.
  - Post `config.automation { level: "roundabout" }`. This is the only command the test posts.
  - After C1's first `voyage.launched` with role `implement`: `assignMoon(x.w.g, { planetId: x.w.planetOf("A"), specPath: a2 })`.
  - Assert:
    - A second `planet.supplied` is written for C.
    - C1's newest voyage is `launched` or `working` at that point.
    - A has exactly two `planet.delivered`, and the second supply's id is greater than the second one's id.
    - C1 then reaches `merged` and C gets a `planet.delivered`, with no further command.
    - C's planet branch contains `src/lib/thing.test.js` (A2's work) and `src/C/C1.js`.
    - The whole log contains no event of kind `decision.opened`.

- **F3 (criterion 12).** In `a collision is reconciled and delivered unattended without a decision`, add an assertion that the whole log contains no event of kind `decision.opened`. Keep the existing assertions and the manual-then-`config.automation` start.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not change any source file, fixture or other test file.
- Do not change the other nine tests in the file, their titles or their timeouts.
- Do not add helpers to `tests/fixtures/waterfall.mjs`; inline what the test needs.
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
