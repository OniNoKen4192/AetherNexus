# TASK: expeditions-fix1

## Meta
- **Task ID**: FRONTIER-EXPEDITIONS.05-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-10-frontier-expeditions.md
- **Depends on**: FRONTIER-EXPEDITIONS.05 (its six files are committed in this worktree as round 0)
- **Estimated scope**: S
- **Model hint**: sol

## Objective
`tests/server/expedition.test.mjs` does not assert several behaviors the original spec's criteria require. The code already has every one of them (the reviewer ran each scenario below against the built code and got exactly the values written here); only the tests are missing. Add seven tests.

## Context
The original contract is `docs/superpowers/tasks/FRONTIER-EXPEDITIONS.05.md`. Read it; do not edit it. Everything not named here passed review: do not change it.

- No source file changes. If a test below fails against the code as it stands, STOP and report BLOCKED with the test's title and the value you got; do not edit `src/`.
- The test file already has the helpers `events`, `last`, `finish`, `refused`, `systemCreated`, `open(w, prospectId, systemId = w.systemId)` and `landed`. Use them. `open` appends `prospect.opened` for the world's system.
- `worldWithStreams` creates its system with the title `Waterfall`; `deliveredWorld` and a map world use the same title. That is where the strings below come from.
- Vocabulary, in any casing, never: `saga`, `epic`, `sprint`, `backlog`. `freighter` and `carrier` only as catalogue data.
- Do not run the full `npm test`. It takes the whole machine, and the controller runs it once.
- Inside a sandbox the build's last step (vite) may fail with EPERM writing under the main tree's `node_modules`; that is the sandbox, not your change. Say so in the report; the dispatcher reruns the acceptance commands outside it.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/expedition.test.mjs` | modify | add the seven tests under Acceptance, and the imports they need |

### Do NOT touch
- `src/**` — every source file passed review
- `tests/fixtures/**` (including `tests/fixtures/frontier.mjs`), `tests/helpers.mjs`, every other test
- Any file not listed under Touch. If the fix seems to need one, STOP and report BLOCKED with the reason.
- Do not remove, rename or weaken any of the ten existing tests or any assertion in them.
- Do not commit: leave your changes uncommitted.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces
Nothing is produced or changed. Consumed by the new tests, all existing:

```js
// tests/fixtures/map.mjs
mapStream(id, { deps = [] } = {})            // one stream block's text
mapReply({ streams = [] } = {})              // the reply text; status defaults to DRAWN
scriptMap(w, systemId, reply)                // writes the fake provider's map script for that system
// tests/fixtures/shakedown.mjs
deliveredWorld()                             // every stream delivered; roles on fake; a green suite
finding(n)                                   // one blocking finding's text
shakedownReply({ status, findings })         // the reply text
scriptShakedown(w, systemId, reply)          // writes the fake provider's shakedown script
// tests/fixtures/waterfall.mjs
worldWithStreams([], { map: true })          // one system the orchestrator maps, no planet
worldWithStreams([{ id: "a", moons: [{ id: "a.01" }] }])   // one planet (w.planetOf("a")) with one task, a.01
// dist/server/commands/map.js
drawMap(g, { systemId })                     // async; resolves { outcome: "drawn", … } and opens the decision approve_map
// dist/server/commands/shakedown.js  (already imported by the test file)
runShakedown(g, { systemId, recallPollMs: 20 })   // async; resolves { outcome: "passed" | "problems" | … }
// a decision appended by a test:
// { kind: "decision.opened", system_id: w.systemId, payload: { kind, target_kind, target_id, reasoning: "" } }
//   target_kind "system" → target_id = the system id; "planet" → the planet id; "moon" → the task id
```

## Constraints
- Tests import from `dist/`, pass no config patch (every role is already on the `fake` provider in these worlds), and end each world with `finish(w)`.
- Use exactly the seven test titles given below. The check command looks for them.
- Exact-string and `deepEqual` assertions only for the values written below; no regular expressions in place of them.

## Acceptance

### Test command
Both must exit 0; the first exits 1 today.
```
node -e "const s=require('node:fs').readFileSync('tests/server/expedition.test.mjs','utf8');const need=['setting out with no via records the command','a prospect put back after opening is not counted while the expedition is out','waiting: a drawn map asks for approval and is not counted as a question','waiting: a map with questions or rejected twice asks the owner to look at it','waiting: a passed shakedown asks the owner to land','waiting: a shakedown that found problems asks the owner to look at it','waiting: questions are counted on the system and its planets and its tasks'];const miss=need.filter((t)=>!s.includes(t));if(miss.length){console.error('missing tests:\n'+miss.join('\n'));process.exit(1)}console.log('all seven tests are present')"
```
```
npm test -- "tests/server/expedition.test.mjs" "tests/server/landing*.test.mjs" "tests/server/land-request.test.mjs"
```
The second command must report 52 tests, 52 pass.

### Behavioral criteria
One test each, with exactly this title.
1. **`setting out with no via records the command`**: on `worldWithStreams([])`, sight `p1` and `p2` (`p2` builds on `p1`), then `setOutExpedition(w.g, { prospects: ["p1", "p2"] })` with no `via`.
   - The result deep-equals `{ id: "E-1", prospects: ["p1", "p2"] }`.
   - The log grew by exactly 1; the last event's `kind` is `expedition.set_out`.
   - Its payload deep-equals `{ id: "E-1", prospects: ["p1", "p2"], via: "command" }`.
2. **`a prospect put back after opening is not counted while the expedition is out`**: on `sentWorld(["p1", "p2", "p3"])`, `open(w, "p1")`.
   - Before the put back, `expeditionView(w.g).line` is `expedition E-1: 0 of 3 landed`.
   - `putBackProspect(w.g, { id: "p1", note: "  not this time  " })` deep-equals `{ id: "p1", expeditionId: "E-1", returned: false }`.
   - Then `expeditionView(w.g).line` is `expedition E-1: 0 of 2 landed` and `landed` is 0.
   - `prospects[0]` deep-equals `{ id: "p1", title: "Title p1", state: "opened", system_id: w.systemId, put_back: "not this time", waits_for: [] }`.
   - `p1` is not in `frontierView(w.g).frontier`, and the system's row (`systems.byId`) deep-equals what it was before the put back.
3. **`waiting: a drawn map asks for approval and is not counted as a question`**: built with the real command.
   - Setup: `worldWithStreams([], { map: true })`; `scriptMap(w, w.systemId, mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] }))`; sight `m`, set out with `["m"]`, `open(w, "m")`.
   - `(await drawMap(w.g, { systemId: w.systemId })).outcome` is `drawn`.
   - The kinds of `decisions.pendingByTarget` for the system deep-equal `["approve_map"]`.
   - `waiting_on_owner` deep-equals `["approve the map of Waterfall"]`.
   - `line` is `expedition E-1: 0 of 1 landed; waiting for you: approve the map of Waterfall`.
4. **`waiting: a map with questions or rejected twice asks the owner to look at it`**: two worlds, each `sentWorld(["m"])` with `open(w, "m")`, built with appended events.
   - First world: append `{ kind: "map.rejected", system_id: w.systemId, payload: { voyage_id: "v", kind: "questions", findings: ["which?"] } }`. `waiting_on_owner` deep-equals `["look at the map of Waterfall"]`. Append a decision of kind `map_questions` on the system: it still deep-equals `["look at the map of Waterfall"]`.
   - Second world: append the same event with `kind: "check"` and `findings: ["bad"]`. `waiting_on_owner` deep-equals `[]`. Append a decision of kind `map_rejected` on the system: it deep-equals `["look at the map of Waterfall"]`.
5. **`waiting: a passed shakedown asks the owner to land`**: built with the real command.
   - Setup: `deliveredWorld()`; sight `s`, set out with `["s"]`, `open(w, "s")`.
   - `(await runShakedown(w.g, { systemId: w.systemId, recallPollMs: 20 })).outcome` is `passed`.
   - `waiting_on_owner` deep-equals `["land Waterfall"]`.
   - `line` is `expedition E-1: 0 of 1 landed; waiting for you: land Waterfall`.
6. **`waiting: a shakedown that found problems asks the owner to look at it`**: as 5, with `scriptShakedown(w, w.systemId, shakedownReply({ status: "PROBLEMS", findings: [finding(1)] }))` before the run.
   - The outcome is `problems`.
   - `waiting_on_owner` deep-equals `["look at the shakedown of Waterfall"]`.
7. **`waiting: questions are counted on the system and its planets and its tasks`**: on `worldWithStreams([{ id: "a", moons: [{ id: "a.01" }] }])`, sight `p`, set out with `["p"]`, `open(w, "p")`. Append decisions one at a time, checking `waiting_on_owner` after each:
   - kind `main_tree_changed`, target the system → `["answer 1 question in Waterfall"]`
   - kind `survey_rejected`, target_kind `planet`, target_id `w.planetOf("a")` → `["answer 2 questions in Waterfall"]`
   - kind `adrift`, target_kind `moon`, target_id `"a.01"` → `["answer 3 questions in Waterfall"]`
   - then `line` is `expedition E-1: 0 of 1 landed; waiting for you: answer 3 questions in Waterfall`
8. The ten existing tests in the file, the landing tests and `tests/server/land-request.test.mjs` pass unchanged.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- No change to any source file, fixture, refusal message or event shape.
- Do not restructure, merge or split the tests that already pass.
- No test for the pull-request landing path, the `failed` map status or a stale shakedown: noted for the final review, not this fix.
- Do not update documentation.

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
