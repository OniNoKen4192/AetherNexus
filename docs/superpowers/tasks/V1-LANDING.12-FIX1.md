# TASK: scheduler-shakedown-proof

## Meta
- **Task ID**: V1-LANDING.12-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.12 (the uncommitted work in the same worktree; build on it, do not redo it)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
`tests/server/scheduler-shakedown.test.mjs` does not prove eight of the twelve criteria of V1-LANDING.12. No test fails if the scheduler sends a delivery, a survey or a transfer into a system whose pull request is open, runs two shakedowns at once, plans a shakedown ahead of other work, or stops asking after a pull request that could not be read. After this task the eighteen tests named under Acceptance exist and pass.

## Context
The review read `src/server/scheduler/plan.ts` and `loop.ts` against every rule and ran each case below against the present code: all hold. This task is tests only. If a test named below fails against the present code, STOP and report BLOCKED with the test and its output; that would be a defect the review did not find, and it is not yours to patch.

A **shakedown** is the trial of a whole system once every stream has delivered. `planWithHolds(g, ctx)` decides and writes nothing; `createScheduler` acts. The rules under test:
- A landed system plans nothing but `finish_landing`.
- A system awaiting a merge (`landing.opened` on record) plans `check_landing` from `verdicts`, also under a ground stop, and no `send`, `resend`, `survey`, `transfer` or shakedown action.
- At `highways`, one `shakedown` per pass over all systems, the first eligible in `systems.all` order, planned last. None is planned while any system has a round with a live owner or while a suite is running.
- A round whose owner is dead, from `verdicts`:
  - `finish_shakedown` when a reading came back (also under a stop; not while a `main_tree_changed` decision is pending);
  - `recall_stale_shakedown` under a stop;
  - `fail_stale_shakedown` for a reading that was flying;
  - `finish_shakedown` when it died in the suite (this one follows the one-at-a-time limit and needs a flight slot).
- The loop asks after a pull request at most once per `landingSettings(g.config).pollMs` per system by `g.now()`. It writes `scheduler.acted` only for a `landed` or `closed` answer, and a failed ask is reported once per unchanged message and asked again at the next poll.

Vocabulary for test names and comments: Fleet HQ **runs** a shakedown; the owner **lands** a system; a ground stop is **issued** and **lifted**; a ship is **recalled**. Never review, inspect, audit, hold, pause or freeze. `freighter` and `carrier` do not appear.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/scheduler-shakedown.test.mjs` | modify | add the eighteen tests named under Acceptance |

### Do NOT touch
- `src/server/scheduler/plan.ts`, `src/server/scheduler/loop.ts`: correct as they are
- `tests/fixtures/**`, `tests/helpers.mjs`, every other test file (import from the fixtures; do not change them)
- Everything under `src/`, `web/`, `prompts/`, `docs/`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json`: no dependency changes

## Interfaces
No signature changes. Consumed as they are (all exist):

```ts
// tests/fixtures/shakedown.mjs
deliveredWorld(streams?, patch?)                 // default: streams a and b, one docked task each, both transferred; roles pinned to fake
scriptShakedown(w, systemId, reply); shakedownReply({ status?, overview?, findings? }); finding(n, opts?)   // finding(1) is blocking
GREEN_SUITE; RED_SUITE                           // config.shakedown.suite_command values
// tests/fixtures/waterfall.mjs
worldWithStreams(streams, patch); landMoon(w, taskId)
addMoon(w, streamId, { id })                     // writes a spec and its fake script, commits to main, assigns to w.planetOf(streamId)
// dist/server/commands/*
runShakedown(g, { systemId, onStarted? })        // onStarted(round) runs once the round is claimed, before the galaxy is taken in
landSystem(g, { systemId })                      // landing.js
stopTraffic(g, { target: "system", id }); resumeTraffic(g, { target: "system", id })   // traffic.js
createSystem(g, { slug, title, brief, seed, byHand }) -> { systemId }                   // system.js
assignPlanet(g, { systemId, streamId, mission, territory, dependsOn, byHand }) -> { planetId }   // assign.js
sendTransfer(g, { planetId })                    // transfer.js
// w.g.paths.stateDir, w.g.paths.worktrees, w.g.now (replaceable), w.g.hosting (replaceable), w.g.config.scheduler.max_concurrent_ships
// w.git(...args) runs git in the fixture's main tree and returns trimmed stdout; w.write(path, text) writes a file there
```

Recipes (each was run at review):
- **A pull request open on a system**: as the file's tests 2 and 11 do, append `landing.opened { number: 7, url: "https://example.test/pull/7", remote: "origin", branch: "main", head: "system/<id>/integration", head_sha: <Fleet HQ's head>, overruled: [] }`. No remote is needed.
- **A second system**: `createSystem(w.g, { slug: "second", title: "Second", brief: "fixture", seed: 2, byHand: true })`, then `assignPlanet(w.g, { systemId, streamId: "c", mission: "c", territory: [], dependsOn: [], byHand: true })`. Delivered: append `planet.delivered` with `system_id`, `planet_id` and payload `{ planet_sha: w.g.git.revParse("system/<second id>/integration") }`. `systems.all` lists the world's own system first. Read the order from `w.g.db.all("systems.all")`; do not assume ids.
- **A task on the second system**: `addMoon({ ...w, planetOf: () => planetId }, "c", { id: "c.01" })`.
- **Move Fleet HQ's branch alone**: `const next = w.git("commit-tree", "-m", "hq moves", "-p", hq, hq + "^{tree}"); w.git("update-ref", "refs/heads/system/<id>/integration", next);`. Use `update-ref`, not `branch -f`: the branch is checked out in Fleet HQ's worktree.
- **A suite reported as running**: `fs.mkdirSync(w.g.paths.stateDir, { recursive: true })`, then write `path.join(w.g.paths.stateDir, "suite.json")` with `JSON.stringify({ pid: process.pid, system_id: "elsewhere", started: new Date().toISOString() })`. Remove the file before the assertions that follow.
- **A low pool**: world patch `(c) => { c.providers.fake.pool = { kind: "window", reserve_floor: 0.2 }; }`, then append `{ kind: "fuel.reading", provider: "fake", payload: { window: "window", used: 0.95, resets_at: "2099-01-01T00:00:00.000Z", source: "reported" } }`.
- **A hosting stand-in**: `w.g.hosting = { available: () => null, findPullRequest: () => null, openPullRequest: () => ({ number: 7, url: "https://example.test/pull/7" }), pullRequest: () => { calls.push(1); … } }`, where `pullRequest` returns `{ state: "open" | "merged" | "closed", mergeCommit }` or throws.
- **A landing on record whose branch has not moved**: run a real shakedown to `passed` (it takes the galaxy in, so Fleet HQ's head is a fast-forward of `main`). Then append `system.landed { via: "merge", branch: "main", hq_sha: <hq head>, head_before: <main head>, head_after: <hq head>, overruled: [], removed: [] }`.
- **The file's own `openedRound(w, stage, owner)`** takes one system. For a round on another system append the same events with that system's `system_id` (a local helper in the test file is fine).

## Constraints
- Use the exact test titles given under Acceptance (the first command checks them).
- Do not remove, rename or weaken any of the twelve existing tests or their assertions. Only add.
- Every world is cleaned up in a `finally`; every scheduler is stopped with the file's `close(run)`.
- Roles stay on the `fake` provider. `deliveredWorld` pins implement, review and shakedown; a `worldWithStreams` world in this file must pin `c.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], shakedown: ["fake"] }` itself.
- A scheduler is started after the scripts and events are written, with the rung set by `setAutomationLevel` just before.
- Never sleep for a clock. For a poll test pin the clock before the scheduler's first pass (`const T = w.g.now(); w.g.now = () => T;`) and move it by assigning `w.g.now` again. The real clock moves between a captured `now` and the first ask, so a margin of a few milliseconds fails.
- Waiting for a pass is `run.scheduler.wake(); await run.scheduler.settled()`. Waiting for an asynchronous shakedown's `system.reviewed` is the file's `until`, then `settled()`.
- A plan assertion that says "exactly" compares with `assert.deepEqual` against the whole list, not `includes` or `[0]`.
- Run only the commands in this spec. Never run `npm test` with no argument, and never two `npm test` commands at once.

## Acceptance

**Test commands (both must exit 0; run the first, then the second):**
```bash
node -e "const s=require('fs').readFileSync('tests/server/scheduler-shakedown.test.mjs','utf8');const need=['2b a landed system plans nothing at any rung','2c a system awaiting a merge sends no delivery to a newly assigned task','2d a system awaiting a merge surveys no planet','2e a system awaiting a merge sends no transfer for a planet with cargo','3b every recorded result waits until one branch alone moves','5b a round recalled by a ground stop runs again after the stop is lifted','5c a round that ran out of fuel runs again after the reset','6b two delivered systems get one shakedown at a time','6c a round left in the suite is finished one at a time and a returned reading at once','7b a delivery takes the one free slot and the shakedown comes last','8b a low shakedown pool gives one fuel wait that names the system','9b a dead round plans nothing at manual and a live round plans nothing','9c a returned reading is finished under a ground stop and not while a main-tree question is open','9d the loop finishes, ends and recalls dead rounds','11b a pull request is asked after under a ground stop and never at manual','11c a merged pull request lands the system and a closed one opens it again','11d a pull request that cannot be read is reported once and asked after again at the next poll','11e a landing on record is finished by the loop and never at manual'];const miss=need.filter(t=>s.indexOf(t)<0);if(miss.length){console.error('missing tests ('+miss.length+'): '+miss.join('; '));process.exit(1)}"
```
```bash
npm test -- "tests/server/scheduler-shakedown.test.mjs"
```
The first command fails today (run at review: exit 1, all eighteen titles missing). The reviewer reruns `npm test -- "tests/server/scheduler*.test.mjs"` afterwards.

**Behavioral criteria** ("the system's actions" means `planWithHolds(...).actions` filtered to that `systemId`; `S` is the planned form `{ action, taskId: "", first: false, systemId }`):

1. **`2b a landed system plans nothing at any rung`**: delivered world, a scripted `passed` shakedown run with `runShakedown`, then `landSystem` returns outcome `landed`. At `verdicts`, `roundabout` and `highways` the whole plan deep-equals `{ actions: [], holds: [] }`.
2. **`2c a system awaiting a merge sends no delivery to a newly assigned task`**: delivered world, `addMoon(w, "a", { id: "a.02" })`. Control: at `roundabout` the plan has a `send` for `a.02`. After `landing.opened`, at `verdicts`, `roundabout` and `highways`, the whole `actions` list deep-equals `[S check_landing]` and `holds` is `[]`.
3. **`2d a system awaiting a merge surveys no planet`**: `worldWithStreams([{ id: "a", moons: [{ id: "a.01" }] }, { id: "c", survey: true, moons: [] }], <roles pinned>)`; `landMoon(w, "a.01")`; `sendTransfer` for a. Control: at `roundabout` a `survey` for planet c is planned. After `landing.opened`, at each of the three rungs the action names deep-equal `["check_landing"]`.
4. **`2e a system awaiting a merge sends no transfer for a planet with cargo`**: `worldWithStreams` with streams a and b, one task each; both tasks landed with `landMoon`; `sendTransfer` for a only. Control: at `verdicts` a `transfer` for planet b is planned. After `landing.opened`, at each of the three rungs the action names deep-equal `["check_landing"]`.
5. **`3b every recorded result waits until one branch alone moves`**: three worlds.
   - `problems` (reply with `status: "PROBLEMS"` and `findings: [finding(1)]`, green suite), then Fleet HQ's branch moves alone.
   - `suite_failed` (patch `c.shakedown = { suite_command: RED_SUITE }`, a `PASSED` reply), then the galaxy moves alone (commit a file to main).
   - `passed`, then Fleet HQ's branch moves alone.
   - In each: `runShakedown` returns that outcome; the system's actions at `highways` are `[]`; after the move the other head is asserted unchanged; the system's actions deep-equal `[S shakedown]`; at `roundabout` they are `[]`.
6. **`5b a round recalled by a ground stop runs again after the stop is lifted`**: `runShakedown(w.g, { systemId, onStarted: () => { stopTraffic(w.g, { target: "system", id }); } })` returns outcome `recalled`. The system's actions at `highways` are `[]` while the stop stands. After `resumeTraffic` they deep-equal `[S shakedown]`.
7. **`5c a round that ran out of fuel runs again after the reset`**: capture `now = w.g.now()`. Run `runShakedown` with an `onStarted` that appends `{ kind: "fuel.exhausted", provider: "fake", payload: { until: <now + 60 s as ISO>, voyage_id: "dry" } }`; it returns outcome `out_of_fuel`. The plan at `highways` then has no action and one fuel wait with `role: "shakedown"`, `systemId`, `reason: "dry"`. After `w.g.now = () => now + 3_600_000` the system's actions deep-equal `[S shakedown]` and `holds` is `[]`.
8. **`6b two delivered systems get one shakedown at a time`**: delivered world plus a delivered second system. Let `first`, `second` be the ids in `systems.all` order. "The shakedowns" are all planned `shakedown` actions at `highways`.
   - At the start they deep-equal `[S shakedown for first]`.
   - With a round open on `second` owned by `process.pid` (`shakedown.started { round: 1, hq_sha, owner_pid: process.pid }`): `[]`. After `shakedown.stopped { round: 1, kind: "recalled", reason: "x" }` on it: one, for `first`.
   - The same with the live round on `first`: `[]`, then one for `first` after it is stopped.
   - With the suite reported as running: `[]` and `holds` is `[]`. After the file is removed: one, for `first`.
   - After a real `runShakedown` of `first` returns `passed`: they deep-equal `[S shakedown for second]`.
9. **`6c a round left in the suite is finished one at a time and a returned reading at once`**: two worlds, each with a second delivered system.
   - World 1: a dead round on `first` that reached `galaxy.taken_in` and no `suite.ran`.
     - The planned shakedown-kind actions at `highways` and at `verdicts` deep-equal `[finish_shakedown for first]` (none for `second`).
     - With a live round on `second`: `[]`; then stop that round.
     - With the suite reported as running: `[]`; then remove the file.
     - With `max_concurrent_ships = 0`: `[]` at `verdicts`.
   - World 2: a dead round on `first` whose reading came back (the file's `returned` stage), and a live round on `second`.
     - At `verdicts` the shakedown-kind actions deep-equal `[finish_shakedown for first]`.
     - The same with `max_concurrent_ships = 0`.
10. **`7b a delivery takes the one free slot and the shakedown comes last`**: delivered world, a second system that is not delivered with task `c.01` on it. At `highways` the plan's `actions` include `{ action: "send", taskId: "c.01", … }`, has at least two entries, and its last entry deep-equals `S shakedown` for the delivered system. With `max_concurrent_ships = 1` the action names deep-equal `["send"]` and `holds` is `[]`.
11. **`8b a low shakedown pool gives one fuel wait that names the system`**: low pool as in the recipe.
    - The plan at `highways` has `actions` `[]` and `holds` deep-equal to `[{ taskId: "", role: "shakedown", systemId, provider: "fake", reason: "low", until: "2099-01-01T00:00:00.000Z" }]`.
    - After three loop passes at `highways` there is exactly one `limiter.held` event.
    - Its `system_id` is the system, and its payload deep-equals `{ system_id, role: "shakedown", provider: "fake", reason: "low", until: "2099-01-01T00:00:00.000Z" }`.
    - No `scheduler.acted` with action `shakedown` was written.
12. **`9b a dead round plans nothing at manual and a live round plans nothing`**:
    - For the dead stages `returned`, `reading` and `suite` (one world each), the plan at `manual` deep-equals `{ actions: [], holds: [] }`.
    - For a round owned by `process.pid` at stages `reading` and `returned` (one world each), the system's actions are `[]` at `verdicts` and at `highways`.
13. **`9c a returned reading is finished under a ground stop and not while a main-tree question is open`**:
    - Dead `returned` round plus `stopTraffic` on the system: the system's actions at `verdicts` deep-equal `[S finish_shakedown]`.
    - Dead `returned` round plus a pending `decision.opened { kind: "main_tree_changed", target_kind: "system", target_id, reasoning: "{}" }`: `[]` at `verdicts` and at `highways`.
    - Dead `reading` round plus a stop: action names `["recall_stale_shakedown"]`.
14. **`9d the loop finishes, ends and recalls dead rounds`**: four worlds, each with a scheduler at `verdicts`.
    - Dead `returned` round: `system.reviewed` is written; one `scheduler.acted` with action `finish_shakedown`, still one after another pass; the system's actions are then `[]`.
    - Dead `reading` round: one `scheduler.acted` with action `fail_stale_shakedown`; a `shakedown.stopped` with `kind: "error"`; exactly one pending decision on the system; the system's actions are then `[]` at `verdicts` and at `highways`.
    - Dead `suite`-stage round under a stop: one `scheduler.acted` with action `recall_stale_shakedown`, still one after another pass; a `shakedown.stopped` with `kind: "recalled"`.
    - Dead `suite`-stage round with a scripted `PASSED` reply: `system.reviewed` is written; one `scheduler.acted` with action `finish_shakedown` and none with action `shakedown`.
15. **`11b a pull request is asked after under a ground stop and never at manual`**: `landing.opened` plus a stop on the system. The whole `actions` list at `verdicts` deep-equals `[S check_landing]`; the plan at `manual` deep-equals `{ actions: [], holds: [] }`.
16. **`11c a merged pull request lands the system and a closed one opens it again`**: two worlds, each with a patch `c.landing = { via: "pull_request", poll_minutes: 1 }`, `landing.opened`, a ground stop on the system, and a scheduler at `verdicts`.
    - Merged (`{ state: "merged", mergeCommit: "a".repeat(40) }`): the stand-in was asked once; the system row's status is `landed`; one `system.landed`; one `scheduler.acted` with action `check_landing`.
    - Closed (`{ state: "closed", mergeCommit: null }`): asked once; status `open` with `landing_event_id` null; one `landing.closed`; one `scheduler.acted` with action `check_landing`.
    - In both, after the clock moves ten minutes and another pass, the stand-in was still asked once.
17. **`11d a pull request that cannot be read is reported once and asked after again at the next poll`**: `poll_minutes: 1`, clock pinned at `T` before the first pass, a stand-in that throws `new Error("gh: not logged in")`, and the runner's reports collected as the file's `startScheduler(w, reports)` does.
    - After the first pass: asked once, one report; its `taskId` is the system id and its message starts with `the scheduler could not ask after the pull request of <id>: `.
    - Another pass at `T`: still asked once, one report.
    - At `T + 59_999`: still asked once.
    - At `T + 60_000`: asked twice, still one report.
    - Stand-in now answers open, at `T + 120_000`: asked three times, one report.
    - Stand-in throws again, at `T + 180_000`: asked four times, two reports.
    - No `scheduler.acted` with action `check_landing` at any point, and the system's status is `open`.
18. **`11e a landing on record is finished by the loop and never at manual`**: a landing on record as in the recipe (assert Fleet HQ's head differs from main's first).
    - The plan at `manual` deep-equals `{ actions: [], holds: [] }`.
    - At `verdicts`, `roundabout` and `highways` its `actions` deep-equal `[S finish_landing]`.
    - After a scheduler pass at `verdicts`: `w.g.git.revParse("main")` equals Fleet HQ's head; one `scheduler.acted` with action `finish_landing`, still one after another pass; the plan at `highways` deep-equals `{ actions: [], holds: [] }`; exactly one `system.landed` event exists.

**Affected workflow IDs**: none

**Regression guard (task level, the implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not change `plan.ts`, `loop.ts` or any other source file, and do not "fix" a rule a test seems to contradict: report BLOCKED instead.
- Do not add fixtures or helpers outside the test file, and do not import from another test file.
- Do not add tests for behaviour not listed here (for example which system goes first when the first one is refused, or a second pull request after a closed one): those are open questions for the planner.
- Do not add configuration options, statements, dependencies or documentation.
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

### A1–A5 — 2026-12-10 — accepted deviations
- **Original sha256**: 5f9a4de34f7e0b2704dc9199165d8b75803f2c4c2b999e4602275f88726a8da8
- **Verdict ref**: APPROVE verdict on V1-LANDING.12-FIX1, lanes-reviewer, review after fix round 1
- **Deviations**: (A1) test `7b` builds its second system as delivered and then adds task `c.01`; (A2) in `9d` the two "dead suite-stage round" worlds are a round that reached `galaxy.taken_in` and has no `suite.ran`; (A3) in `9d`, second world, one `decision.opened` event is counted instead of one pending decision; (A4) the controls of `2d` and `2e` do not name the planet, and `5c` asserts the fuel wait by role, systemId, reason and count; (A5) one fix reply after a version that did not load, the backend ran the file with `node --test`, and the tests are long lines with several worlds each.
- **Reason accepted**: neutral or an improvement in each case (A2 is the better reading of criterion 14); the reviewer reran the spec's commands.
- **Affected paths**: `tests/server/scheduler-shakedown.test.mjs`
- **Acceptance criteria**: unchanged, except criterion 14's third and fourth worlds: "a dead round that reached `galaxy.taken_in` and has no `suite.ran`".
