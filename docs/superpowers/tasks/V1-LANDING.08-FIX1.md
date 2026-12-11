# TASK: shakedown-read-model-proof

## Meta
- **Task ID**: V1-LANDING.08-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.08 (the uncommitted work in the same worktree; build on it, do not redo it)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Two defects in the work of V1-LANDING.08.
(1) Refusal rule 8 of `shakedownView` is skipped when git cannot answer the ancestor question: with `g.git.isAncestor` throwing, `refusal` is `null` and the shakedown is offered. Only a galaxy ref that does not resolve may skip the rule.
(2) `tests/server/shakedown-state.test.mjs` does not prove what the read model exists for. No test fails if `land` or `land_anyway` is offered for a landed system, a system awaiting a merge, or a system under a ground stop. The stale rule is tested with both heads moved at once. Several criteria are asserted only through a line of text or not at all.

After this task rule 8 refuses in that case and the tests named below exist and pass.

## Context
`src/server/commands/shakedown-state.ts` decides whether the owner is offered "land" for a system. The first review probed the code and found it correct on every path except rule 8's catch. This task is therefore almost all tests: do not rewrite the read model, and do not change `system.ts` at all. If a test named below fails against the present code for any reason other than rule 8, STOP and report BLOCKED with the test and its output: that would be a defect the review did not find, and it is not yours to patch silently.

Rule 8 today (`shakedown-state.ts`, in `refusal`): one `try` holds both `g.git.revParse(ref)` and `g.git.isAncestor(...)`, so a throw from either skips the rule. Today's `Git.isAncestor` returns false on any git failure and never throws, so the real-git behaviour is already right. The fix makes the read model stop depending on that.

Vocabulary for anything a person reads (messages, test names, comments): Fleet HQ **runs** a shakedown; it **passes**, **finds problems** or **fails**; the owner **lands** a system. Never say review, inspect, audit, customs or clear for a shakedown. `freighter` and `carrier` do not appear.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/shakedown-state.test.mjs` | modify | the tests named under Acceptance |
| `src/server/commands/shakedown-state.ts` | modify | refusal rule 8 only (the `try` around `revParse` / `isAncestor`) |

### Do NOT touch
- `src/server/commands/system.ts`, `src/core/words.ts`, `web/src/labels.ts`: correct as they are
- Anything else in `shakedown-state.ts`: every other rule, the views, the lines, `clearShakedownTrouble`
- `tests/fixtures/**`, `tests/helpers.mjs`, every other test file
- `src/db/statements.ts`, `src/db/reducers/**`, `src/server/commands/map-state.ts`, `planets.ts`, `traffic.ts`, `decision.ts`, `survey-state.ts`, `query.ts`, `src/server/http/**`, `src/cli/**`, `src/server/scheduler/**`, `prompts/**`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json`: no dependency changes

## Interfaces

No signature changes. One behaviour changes, in `refusal` inside `src/server/commands/shakedown-state.ts`:

```ts
// Rule 8, after rules 1–7 did not refuse:
//   const ref = galaxyRef(g);
//   head = g.git.revParse(ref)            -- a throw here (the ref does not resolve) means the rule does not refuse
//   when head resolved: the rule refuses unless g.git.isAncestor(system.base_sha, head) returns true.
//   A throw from isAncestor is caught and REFUSES, with the same words:
//   `system <id> was cut from a commit the galaxy (<ref>) does not hold: merge that branch into <ref> first`
// shakedownView still never throws because of git.
```

Consumed as it is (already in the tree):

```ts
// src/server/commands/system.ts
export function createSystem(g, input: { slug: string; title: string; brief: string; seed?: number; byHand?: boolean }): { systemId: string; baseSha: string; … };  // base_sha is the main tree's HEAD at the call
export function showSystem(g, systemId): { …; shakedown: ShakedownView; landing: LandingView; system_actions: SystemAction[]; hq_line: string };
export function systemActions(g, systemId): SystemAction[];
// src/server/commands/assign.ts
export function assignPlanet(g, input: { systemId: string; streamId: string; mission: string; territory: string[]; dependsOn: string[]; byHand: boolean }): { planetId: string };
// src/server/commands/traffic.ts
export function stopTraffic(g, input: { target: "galaxy" | "system" | "planet" | "moon"; id?: string; note?: string });
export function stopCovering(g, place: { systemId?: string | null }): StopView | null;
export function stopMessage(g, stop: StopView): string;
// tests/helpers.mjs: w.git(...args) runs git in the fixture's main tree and returns its trimmed stdout as a string
```

## Constraints
- Node ≥ 22.13, TypeScript strict, ES modules; tests are `node --test` `.mjs` files importing from `dist/`. `npm test` builds first.
- No test may assign to `w.g.db.*` or `w.g.git.*`, with one exception: test `2.8b` replaces `w.g.git.isAncestor` with a function that throws, and restores it in a `finally`.
- Use the exact test titles given under Acceptance (the first command checks them).
- Do not remove or weaken an existing assertion. Only the present tests `2.8` and `7.` are replaced, by `2.8` and `7a`–`7d` below.
- Every world that appended events ends with the file's `stable(w)` rebuild check, as now.
- Every config patch keeps the roles on the `fake` provider (`worldWithStreams` pins them before applying a patch).
- Fleet HQ's branch is `system/<system-id>/integration`; the galaxy's branch in a default world is `main`, checked out in the fixture's main tree.
- To move Fleet HQ's branch alone:
```js
const before = w.g.git.revParse(hq);
const next = w.git("commit-tree", "-m", "hq moves", "-p", before, `${before}^{tree}`);
w.git("branch", "-f", hq, next);
```
- To move the galaxy alone, commit a new file in the main tree.
- Run only the commands in this spec. Never run `npm test` with no argument, and never two `npm test` commands at once.

## Acceptance

**Test commands (both must exit 0; run the first, then the second):**
```bash
node -e "const s=require('fs').readFileSync('tests/server/shakedown-state.test.mjs','utf8');const need=['2.8 refusal rule 8: a system cut from a branch the galaxy does not hold is refused','2.8b refusal rule 8: git failing to answer refuses','2.10 refusal rule 10: a shakedown under way refuses','6b. one blocking finding reads 1 blocking problem','7a. a recorded pass is not stale while both heads are where it recorded them','7b. a new commit on the Fleet HQ branch alone makes a recorded pass stale','7c. a new commit on the galaxy branch alone makes a recorded pass stale','7d. a recorded pass is stale when the galaxy cannot be resolved','8b. one conflicting file reads 1 file','17. nothing is offered for a passed system that is awaiting a merge, has landed or is under a ground stop'];const miss=need.filter(t=>s.indexOf(t)<0);if(miss.length){console.error('missing tests: '+miss.join('; '));process.exit(1)}"
```
```bash
npm test -- "tests/server/shakedown-state.test.mjs" "tests/words-parity.test.mjs" "tests/server/map-state.test.mjs" "tests/server/survey-state.test.mjs" "tests/server/transfer.test.mjs" "tests/server/assign.test.mjs" "tests/server/traffic-reads*.test.mjs" "tests/http/transfer-commands.test.mjs"
```
The first command fails today (run at review: exit 1, all ten titles missing). Test `2.8b` fails against today's code (the refusal is `null`) and passes once rule 8 is fixed.

**Behavioral criteria** (each covered by the named test in `tests/server/shakedown-state.test.mjs`; "the actions" means both `systemActions(g, id)` and `showSystem(g, id).system_actions`, asserted separately):

1. **`2.8 refusal rule 8: a system cut from a branch the galaxy does not hold is refused`** (replaces the present 2.8; real git, no stubs).
 - Build: from `worldWithStreams([])`, switch the main tree to a new branch `outside` and commit a file. Call `createSystem(w.g, { slug: "outside", title: "Outside", brief: "fixture", seed: 2, byHand: true })`. Assign one planet by hand (`streamId: "o"`). Append its `planet.delivered`. Switch back to `main`.
 - Assert `w.g.git.isAncestor(baseSha, w.g.git.revParse("main"))` is `false`.
 - Assert the view's `refusal` is exactly `system <id> was cut from a commit the galaxy (main) does not hold: merge that branch into main first`.
 - Assert `status` is `none` and the actions are `[]`.
2. **`2.8b refusal rule 8: git failing to answer refuses`**: in a delivered world, with `w.g.git.isAncestor` replaced by a function that throws, `shakedownView` does not throw. Its `refusal` is the same rule 8 sentence with `main`, `status` is `none`, and `systemActions` is `[]`.
3. **Test `3.`** (existing, strengthened): also asserts `galaxyRef(w.g) === "origin/missing"` in the pull-request world, that `w.g.git.revParse(galaxyRef(w.g))` throws there, and that `galaxyRef` of a default world is `"main"`.
4. **Tests `2.1`–`2.7`, `2.9`, `2.11`** (existing, strengthened): each also asserts the view's `status` is `"none"` and that `systemActions` does not include `"shakedown"`.
 - `2.7` also asserts that a pending `approve_map` decision on the system refuses with exactly `a decision is open on system <id> (map awaiting approval): answer it first`.
 - `2.7` also asserts that pending `shakedown_rejected` and `rate_limited` decisions on the system do not refuse (as `shakedown_failed` and `galaxy_conflict` already do not).
 - `2.9` asserts the refusal is exactly `stopMessage(w.g, stopCovering(w.g, { systemId }))`, not a pattern.
5. **`2.10 refusal rule 10: a shakedown under way refuses`**: an open round owned by `process.pid` refuses with `a shakedown of system <id> is under way`; `status` is `taking_in`; the actions are `[]`. (Test `4.` stays.)
6. **Test `5.`** (strengthened):
 - After `shakedown.started`: `hq_sha` is the event's, `galaxy_sha` is `null`, `suite` is `null`.
 - After `suite.ran` and before any voyage is launched: `provider` and `voyage_id` are `null` and the line is exactly `shakedown: the orchestrator is reading`.
 - After the voyage is launched: `provider` is `fake`, `voyage_id` is `shake-1`, and `view.suite` deep-equals `{ passed: true, exit_code: 0, duration_ms: 12, timed_out: false, command: "npm test", tail: "tail" }`.
7. **Test `6.`** (strengthened): for each of the three results, `view.findings` deep-equals the findings appended and `view.suite` deep-equals the whole `SuiteView` (for `suite_failed`: `passed: false`, `exit_code: 1`). `view.stale` is `false`, and `showSystem(...).system_actions` deep-equals the expected actions.
8. **`6b. one blocking finding reads 1 blocking problem`**: a `problems` result with one blocking finding and one note has the line `shakedown found 1 blocking problem` and actions `["shakedown","land_anyway"]`.
9. **`7a. a recorded pass is not stale while both heads are where it recorded them`**: `stale === false`, the line is exactly `shakedown passed: ready to land`, the actions are `["shakedown","land"]`.
10. **`7b. a new commit on the Fleet HQ branch alone makes a recorded pass stale`**: Fleet HQ's branch moves; the test asserts the galaxy's head still equals the recorded `galaxy_sha`. Then `stale === true`, the line is exactly `shakedown passed: ready to land (stale: run the shakedown again)`, the actions are `["shakedown"]`.
11. **`7c. a new commit on the galaxy branch alone makes a recorded pass stale`**: the galaxy's branch moves; the test asserts Fleet HQ's head still equals the recorded `hq_sha`. The same three assertions follow.
12. **`7d. a recorded pass is stale when the galaxy cannot be resolved`**: in a world with `landing: { via: "pull_request", branch: "missing", remote: "origin" }`, append a `system.reviewed` with result `passed` whose `hq_sha` is Fleet HQ's head and any `galaxy_sha`. It reads `stale: true` with actions `["shakedown"]`. (The present test `7.` is removed; 7a–7d replace it.)
13. **Test `8.`** (strengthened): asserts `view.conflict` deep-equals the two files, `view.reason === "boom"`, and `view.check_findings` deep-equals `["first","second"]`. Adds two cases: `shakedown.stopped` kind `error` with no reason has the line `the shakedown failed: unknown` and `reason: null`; `shakedown.rejected` with `findings: []` has the line `shakedown rejected`.
14. **`8b. one conflicting file reads 1 file`**: `the galaxy conflicts with Fleet HQ: 1 file`, with `conflict` of length 1.
15. **Test `11.`** (strengthened): the three landing views are compared whole with `deepEqual`.
  - `none`: `{ status: "none", via: null, url: null, number: null, landed_ts: null, overruled: [], note: null }`.
  - Awaiting: `{ status: "awaiting_merge", via: "pull_request", url: "https://example/9", number: 9, landed_ts: null, overruled: [finding(1)], note: "note" }`.
  - Landed: `{ status: "landed", via: "pull_request", url: "https://example/9", number: null, landed_ts: <the event's ts>, overruled: [finding(2)], note: "done" }`.
16. **Test `12.`** (strengthened): also asserts `showSystem(...).system_actions` is `[]`.
17. **Test `14.`** (strengthened): also opens a `rate_limited` decision on a planet (`target_kind: "planet"`, `target_id` the planet's id, appended with `planet_id`). The returned list is compared whole with `deepEqual`: one `{ kind: "voyage.superseded", system_id, voyage_id: "shake", payload: {} }`, then one `{ kind: "decision.resolved", system_id, payload: { decision_id, outcome: "again" } }` for each of the four system decisions. The ids are read from `decisions.pendingByTarget`, in id order. Nothing is returned for the planet's decision or for `main_tree_changed`.
18. **`17. nothing is offered for a passed system that is awaiting a merge, has landed or is under a ground stop`**: for each recorded result of `passed` and of `problems` (one blocking finding), in a fresh world each time, first assert the actions are `["shakedown","land"]` (or `["shakedown","land_anyway"]`). Then check three situations:
  - After `landing.opened`, the actions are `[]`.
  - After `system.landed`, the actions are `[]`.
  - After `stopTraffic` on the system, the actions are `[]` and `hq_line` is `ground stop`.

**Affected workflow IDs**: none

**Regression guard (task level, the implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not change `system.ts`, the lines, the other refusal rules, the views or the shown words.
- Do not add a test for `system <id> is not open`: no event gives a system a status other than `open` or `landed`, and stubbing the row is not allowed.
- Do not change whether `land` is offered while a shakedown is refused for another reason (a pending decision, cargo held). That is the spec's rule, and the planner's to revisit.
- Do not reduce the number of git calls or event reads, and do not refactor the read model.
- Do not add statements, reducers, migrations, config options or dependencies; do not update documentation.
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

## Amendments

### A1 — 2026-12-10 — accepted deviation
- **Original sha256**: 63cf9bdff8f2f0fb1ddcf15c9b7290060b7d5b4e11dc29f0840c519a976cf2a6
- **Verdict ref**: FIX verdict on V1-LANDING.08-FIX1, lanes-reviewer, review after fix round 1
- **Deviation**: the delegate's sandbox could not run `npm test` (EPERM on `node_modules\.vite-temp`); the acceptance commands and the wording guard were run by the implementer agent outside the sandbox.
- **Reason accepted**: neutral necessity; the reviewer reran every command in the worktree and they pass.
- **Affected paths**: none
- **Acceptance criteria**: unchanged
