# TASK: map-http-commands-cli-and-snapshot-fix1

## Meta
- **Task ID**: V1-MAP.10-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
The three places where the parent spec contradicted the landed code or an existing test are settled, the two workarounds round 0 wrote around them are gone, and the two new test files assert every clause of the parent's criteria and the produced CLI behaviour the criteria did not name.

## Context
This is fix round 1 of V1-MAP.10. Round 0 is committed in this worktree, and so is one change by the controller: `approveMap` (in `src/server/commands/map.ts`) now reports `edited: false` when the given text says exactly what the waiting map says, so a file written by `map show --out` and approved untouched is not an edit. Round 0 was reported BLOCKED because the parent spec was wrong in three places; the rulings:

1. **Usage line.** The usage text keeps `config set trust <manual|verdicts|roundabout|highways>`, and the existing test that pins the old text is repaired (it is now under Touch).
2. **An unchanged `--file`.** `map approve --file` always passes the file's text; the CLI does not compare it with `showMap` itself. With the controller's change the result's `edited` is already right.
3. **A hand system.** The owner may run `map draw` on any system with a brief and no assigned planet, also one created `--by-hand` (`map_from` only tells the scheduler whether it may draw unasked). The parent's criteria 7 and 16 were wrong to expect empty actions and a refusal. The CLI's own refusal (`the map of <id> is by hand and cannot be drawn`) is removed.

Round 0's choice to print a Refusal's `details.findings` on stderr for every command (in `main`) is accepted and stays. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `src/cli/run.ts` | modify | remove the two workarounds (rulings 2 and 3); nothing else |
| `tests/cli/config-trust.test.mjs` | modify | repair only: the pinned usage text in "incomplete config commands print usage" becomes `<manual\|verdicts\|roundabout\|highways>` |
| `tests/cli/map.test.mjs` | modify | corrected criterion 16; added assertions and cases (below) |
| `tests/http/map-commands.test.mjs` | modify | corrected criterion 7; added assertions (below) |

### Do NOT touch
- `src/server/**`, `src/cli/format.ts` — no change
- Every other test file, `tests/fixtures/**`, `web/**`, `prompts/**`, `docs/**`
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
No interface changes beyond the two removals in `src/cli/run.ts`:
- `case "map approve"`: with `--file`, the file's text is always passed as `text` to `approveMap`.
- `case "map draw"`: no check of `map_from`.

Corrected criteria (replace the parent's wording):
- **7 (HTTP).** `system.create` with `byHand: true` gives a system whose `map.map_from` is `hand` and whose `map_actions` are `["draw_map"]`; a system created without it reads `orchestrator`. `planet.assign` with `provides` stores it.
- **16 (CLI).** `nexus system create … --by-hand --json` creates a system whose `nexus system show <id> --json` reads `map.map_from` `hand`; `nexus map draw` on it draws (exit 0, `map drawn: …`). `nexus planet assign … --provides <text> --json` stores it.

Added assertions, by the parent's criterion:
1. **Criterion 1.** For the ready map, each stream's `mission`, `territory` and `dependsOn` as the script gave them, beside id and stage.
2. **Criterion 2.** The planets' `stream_id`s are exactly `a` and `b`.
3. **Criterion 4.** The 400's error text names the missing field `note`.
4. **Criterion 8.** The values, not only the keys: on a new system `map.status` `none`, `map_actions` `["draw_map"]`, `hq_line` `no map yet`, `waiting_on_fuel` null.
5. **Criterion 11.** After `map show --out` and `map approve --file` of the untouched file the line is `map approved: a, b` (not `as edited`). A second case: the file edited (a stream's mission changed) prints `map approved as edited: a, b`.
6. **Criterion 15.** The stream lines come after the `Fleet HQ: map ready for approval` line (compare line indexes), in both `system show` and `status`.

Produced behaviour that had no test (add to `tests/cli/map.test.mjs` unless noted; one test each, titles starting `17`, `18`, …):
- 17. A drawn map with notes prints `the orchestrator also noted:` and `  - <note>` lines (a reply whose questions section carries text while the status is DRAWN; see how `tests/server/map.test.mjs` scripts notes).
- 18. A check rejection (two streams on one territory) prints `map rejected:` with the findings and exits 2; the second in a row also prints `a decision is open on the system`.
- 19. `map draw --refuel` is refused with `a drawing never refuels`, exit 2, and nothing is launched.
- 20. `map show <id>` without `--out` prints the text (it contains the stream ids); `map show <id> --json` prints `{ "text": … }`; `map show` with no map exits 2.
- 21. `map approve --file <missing path>` exits 2 with `cannot read <path>` and assigns nothing.
- 22. A drawing that fails (script `{ name: "boom", role: "map", steps: [{ error: { classification: "unknown", message: "boom" } }] }`, or the form `tests/server/map.test.mjs` uses for a failed drawing) prints `the drawing failed:` and exits 1.
- 23. In `tests/http/map-commands.test.mjs`: with the fake provider's pool dry (see `tests/http/commands-fuel.test.mjs` or `tests/server/query-fuel.test.mjs` for how a test makes a pool dry), the snapshot's system reads `waiting_on_fuel` with `provider` and `reason` `dry`, and `hq_line` `waiting on fake fuel`. If no fixture can make the map role's pool dry without touching a fixture, report that clause under DEVIATIONS and skip it.

## Constraints
- Node ≥ 22.13; `node --test` `.mjs` files importing from `dist/`; `npm test` builds first. No new dependencies, no real provider.
- No existing assertion is removed or weakened, except the two the corrected criteria 7 and 16 replace and the repair in `config-trust.test.mjs`.
- One statement per line in what you add.
- Every clause of every item above is an assertion: before reporting, walk the items one by one against the tests, and list any clause left unasserted under DEVIATIONS.
- The words `freighter` and `carrier` must not appear; never say survey, chart, adrift, planned, hold or pause of a map in a test title.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test commands (each must exit 0; run them one after the other):**
```bash
node -e "const fs=require('node:fs');const r=fs.readFileSync('src/cli/run.ts','utf8');if(r.includes('is by hand and cannot be drawn')||r.includes('=== showMap(')){console.error('workaround still there');process.exit(1)}const t=fs.readFileSync('tests/cli/map.test.mjs','utf8');for(const x of ['map approved as edited','a drawing never refuels','cannot read'])if(!t.includes(x)){console.error('missing: '+x);process.exit(1)}"
```
```bash
npm test -- "tests/http/*commands*.test.mjs" "tests/http/reads*.test.mjs" "tests/cli/*.test.mjs"
```

**Behavioral criteria:** the corrected criteria 7 and 16, added assertions 1–6 and tests 17–23, each asserted in the named file; the whole second command passes.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree. Do not run a bare `npm test`: the controller runs the full suite once, at review.

## Out of Scope
- Any change under `src/server/`; any change to what the commands do.
- Refactoring or reformatting the existing tests.
- Documentation.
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
