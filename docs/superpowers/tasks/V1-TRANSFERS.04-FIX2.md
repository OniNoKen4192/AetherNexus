# TASK: planet-state-fix2-criteria-really-asserted

## Meta
- **Task ID**: V1-TRANSFERS.04-FIX2
- **Parent plan**: docs/superpowers/plans/2026-11-28-v1-transfers.md
- **Depends on**: V1-TRANSFERS.04 (round 0) and V1-TRANSFERS.04-FIX1, both present in this worktree
- **Estimated scope**: S
- **Model hint**: terra

## Objective
Three behavioral criteria of V1-TRANSFERS.04 are asserted by tests that can actually fail, the accepted null-direction rule is pinned by a test, and the waterfall fixture labels a Touch row `modify` when the file exists in the fixture repo.

## Context
Review found the source code of V1-TRANSFERS.04 correct; do not change it. The gaps are in the tests and one line of the fixture.
- The "two moons, one landed" assertions run after the cargo was delivered, so `cargoReady === false` cannot fail.
- The reconciling test has no action to suppress, so `planetActions` is `[]` either way.
- The fixture test never lands a moon and checks "exactly its writes" only against the other moon's file.
- `specBody` in the fixture decides `modify`/`create` with `fs.existsSync(write.path)`, which resolves against the test process's working directory instead of the fixture repo.
- An adrift carry voyage with a null direction gives `adrift: null`; this was accepted in review and needs a test.

"Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/planet-state.test.mjs` | modify | add the five tests below; change none of the existing 12 |
| `tests/fixtures/waterfall.mjs` | modify | the Action label in `specBody` only |

### Do NOT touch
- Everything under `src/`: the implementation is approved as it stands
- `tests/server/deps.test.mjs`, `tests/fixtures/world.mjs`, `tests/helpers.mjs`, `tests/fixtures/scripts/**`, `tests/fixtures/specs/**`
- The existing 12 tests and the helpers `stable`, `delivered`, `supplied`, `carry` in `tests/server/planet-state.test.mjs` (use them; do not edit them)
- The exported signatures and all other behaviour of `worldWithStreams`, `addMoon`, `landMoon`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

```text
// tests/fixtures/waterfall.mjs — the only behaviour change
// A moon's Touch row is `modify` when path.join(<fixture repo dir, w.dir>, write.path) exists at the moment
// the spec is written, otherwise `create`. The fixture repo's baseline has src/lib/thing.js, src/auth.ts, README.md.

// tests/server/planet-state.test.mjs — helpers that already exist
// stable(w); delivered(w, stream, sha?); supplied(w, stream); carry(w, stream, to = "hq") -> { voyageId, shipId, planetId }
// carry(w, stream, null) launches a carry voyage whose direction is NULL (the reducer stores `to ?? null`).

// A reconciling moon is appended by hand, as the existing test "reconciliation and a main-tree decision suppress actions" does:
// append(w.g.db, { kind: "moon.assigned", system_id, planet_id, moon_id: <a barren moon of the planet>, task_id,
//   payload: { task_id, spec_path, spec_sha, touch, depends_on: [], tier: "", reconciles: { voyage_id, hq_sha, files: [{ path, kind }, ...] } } })

// A planet's branch: w.g.db.get("planets.byId", { id: w.planetOf(stream) }).branch
// A moon's worktree after sendDelivery: path.join(w.g.paths.worktrees, <task id>)
```

The five tests to add, with exactly these titles:

```text
"two moons, one landed, nothing delivered: cargo is held but not ready"
"a reconciling moon suppresses a due supply"
"two moons on different planets land with only their own files"
"a Touch row is modify when the fixture repo has the file"
"an adrift carry voyage with no direction is not reported"
```

## Constraints
- Node ≥ 22.13; tests are `node --test` `.mjs` files importing from `dist/`. `npm test` builds first; never run two `npm test` at once in one tree.
- Add tests only; do not weaken, rename or reorder an existing test.
- Every test that appends events ends with `stable(w)`.
- No test may reach a real provider (the fixture pins roles to `fake`).
- Do not use the words `freighter` or `carrier`.
- No new dependencies.

## Acceptance

**Test command (must exit 0):**
```bash
node -e "const s=require('node:fs').readFileSync('tests/server/planet-state.test.mjs','utf8');const miss=['two moons, one landed, nothing delivered: cargo is held but not ready','a reconciling moon suppresses a due supply','two moons on different planets land with only their own files','a Touch row is modify when the fixture repo has the file','an adrift carry voyage with no direction is not reported'].filter(t=>s.indexOf(t)<0);if(miss.length){console.error('missing tests: '+miss.join(' | '));process.exit(1)}" && npm test -- "tests/server/planet-state.test.mjs"
```
This command is runnable now and red (exit 1, five missing tests).

**Behavioral criteria** (each covered by the test of the matching title):
1. One planet with two moons assigned from the start; land one; append no `planet.delivered`. Then `holdsCargo === true`, `cargoUnits === 1`, `cargoReady === false`, `moons` is `{ assigned: 2, settled: 1 }`, `line === "1 of 2 moons settled"`, `planetActions` is `[]`.
2. An upstream planet lands its moon and a `planet.delivered` is appended; the dependent planet (no moons) has `planetActions` `["supply"]`. After a reconciling moon with two files is appended on the dependent planet: `supplyDue === true`, `reconciling` is `{ taskId: <its id>, files: 2 }`, `line === "reconciling with Fleet HQ (task <its id>, 2 files)"`, `planetActions` is `[]`.
3. Two moons on different planets with default `writes`. After `sendDelivery` for one, the paths under `src/` that are untracked in its worktree or differ from its planet's branch are exactly its `writes` paths (`git -C <worktree> ls-files --others --exclude-standard` and `git -C <worktree> diff --name-only <planet branch>`). After both moons have landed (customs and dock), `git ls-tree -r --name-only <planet branch>` filtered to the two streams' `src/<stream>/` directories lists exactly that planet's own moon's file, for each planet.
4. A moon whose `writes` are `src/lib/thing.js` and `src/<stream>/new.js`: its spec file `.nexus/specs/<task id>.md` in the fixture repo has the row for `src/lib/thing.js` with Action `modify` and the row for `src/<stream>/new.js` with Action `create`. This test fails before the fixture change.
5. A landed moon, then `carry(w, <stream>, null)` and a hand-appended `voyage.adrift` for it: `planetState(...).adrift === null`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not change any file under `src/`, and do not change what `planetState` returns for a null direction.
- Do not refactor the fixture beyond the Action label (no cleanup changes, no new exports).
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

## Amendments

### A1 — 2026-11-29 — accepted deviation
- **Original sha256**: 627d719f0f95d641af80055d7f89f589c5cd683f3fb8aae241dc5794282d2025
- **Verdict ref**: APPROVE verdict, V1-TRANSFERS.04 (round 0 + FIX1 + FIX2), lanes-reviewer
- **Deviation**: the test "two moons on different planets land with only their own files" passes explicit `writes` (`src/A/A1.js`, `src/B/B1.js`) instead of relying on the fixture's default `writes`.
- **Reason accepted**: the paths are the default paths and the assertions are the ones the criterion asks for; a reviewer probe ran the same checks with default `writes` and they pass. The default branch of the fixture is exercised by every other test that lands a moon.
- **Affected paths**: `tests/server/planet-state.test.mjs`
- **Acceptance criteria**: criterion 3 reads "Two moons on different planets, each writing `src/<stream>/<id>.js`"; otherwise unchanged.

### A2 — 2026-11-29 — accepted deviation
- **Original sha256**: 627d719f0f95d641af80055d7f89f589c5cd683f3fb8aae241dc5794282d2025
- **Verdict ref**: APPROVE verdict, V1-TRANSFERS.04 (round 0 + FIX1 + FIX2), lanes-reviewer
- **Deviation**: besides the Action label, the non-exported `specBody` takes the fixture repo dir as a new first parameter and its one call site in `writeMoon` passes `w.dir`.
- **Reason accepted**: the Interfaces section requires the label to be decided against the fixture repo dir, which `specBody` did not have. No exported signature and no other behaviour changed.
- **Affected paths**: `tests/fixtures/waterfall.mjs`
- **Acceptance criteria**: unchanged
