# TASK: roles-map-and-max-streams-fix1

## Meta
- **Task ID**: V1-MAP.03-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
The snapshot's `roles` carries `map` beside `implement`, `review` and `plan`, the snapshot's pools list a provider that only `roles.map` names, and the one existing test that pins the whole roles object after a `config.roles` command expects `map`. After this round the full suite's two failures are gone:
- `tests/http/reads.test.mjs:28` compares the snapshot's `roles` with the whole `config.roles` (now four keys; the snapshot gives three).
- `tests/http/survey-commands.test.mjs:131` pins the command's `result.roles` to three keys (it now has four).

## Context
This is fix round 1 of V1-MAP.03. Round 0 is committed in this worktree and is correct: `src/config/schema.ts`, `src/server/limiter/limiter.ts` and the round-0 tests must not change. The controller's full-suite run found the two failures above; both come from the parent spec, which left the snapshot at three roles and did not name these tests. The `config.roles` command itself still accepts only `implement`, `review` and `plan` (a later task adds `map` there): do not change it. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/survey-commands.test.mjs` | modify | repair one test, add one test |
| `src/server/commands/query.ts` | modify | the snapshot's `roles` type and value, and the provider list of `pools` |

### Do NOT touch
- `src/config/schema.ts`, `src/server/limiter/**`, `tests/config/**`, `tests/server/**`, `tests/http/commands.test.mjs` — round 0, reviewed by the controller's run.
- `tests/http/reads.test.mjs` — it must pass **unchanged** after this round.
- `src/server/http/**`, `src/server/commands/config.ts`, `src/cli/**`, `web/**` — a later task.
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces

Current code in `src/server/commands/query.ts` (three places):

```ts
// in the Snapshot type
roles: { implement: string[]; review: string[]; plan: string[] };
// in pools(g)
const providers = [...new Set([...g.config.roles.implement, ...g.config.roles.review, ...g.config.roles.plan])];
// in the snapshot's value
roles: { implement: g.config.roles.implement, review: g.config.roles.review, plan: g.config.roles.plan },
```

Produced:

```ts
roles: { implement: string[]; review: string[]; plan: string[]; map: string[] };
const providers = [...new Set([...g.config.roles.implement, ...g.config.roles.review, ...g.config.roles.plan, ...g.config.roles.map])];
roles: { implement: g.config.roles.implement, review: g.config.roles.review, plan: g.config.roles.plan, map: g.config.roles.map },
```

Key order is `implement, review, plan, map`. Nothing else in the file changes.

In `tests/http/survey-commands.test.mjs`:

1. Repair `"config.roles writes a new plan order to a file whose roles block names no plan"` (title unchanged). Today one object `roles` is compared three times. After the repair:
   - `response.json.result.roles` deep-equals `{ implement: ["fake"], review: ["fake", "planner"], plan: ["planner", "fake"], map: ["fake", "planner"] }` (a file that names no `map` gets a copy of its review order);
   - the snapshot's `roles` deep-equals that same four-key object;
   - `JSON.parse(fs.readFileSync(file, "utf8")).roles` still deep-equals the three-key `{ implement: ["fake"], review: ["fake", "planner"], plan: ["planner", "fake"] }` (the command writes only the order it was given).
   Every other assertion of the test stays.
2. Add `"snapshot.roles has map and pools lists a provider only roles.map names"`, modelled on the existing `"snapshot.roles has plan and pools lists a provider only roles.plan names"` next to it:
   - World: `startStreams([], (config) => { config.providers.drawer = structuredClone(config.providers.fake); config.roles = { implement: ["fake"], review: ["fake"], plan: ["fake"], map: ["drawer"] }; })`.
   - The snapshot's `roles.map` deep-equals `["drawer"]`, and `snapshot.pools.map((pool) => pool.provider)` deep-equals `["fake", "drawer"]`.

## Constraints
- Node ≥ 22.13; `node --test` `.mjs` files importing from `dist/`; `npm test` builds first. No new dependencies, no real provider.
- The new test closes its world in `finally` (`await x.close()`), as the other tests of the file do.
- No other existing assertion is removed or weakened.
- The words `freighter` and `carrier` must not appear.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/http/survey-commands.test.mjs" "tests/http/reads.test.mjs" "tests/config/roles-map.test.mjs"
```
It fails today (the controller ran the full suite: `not ok … snapshot contains the complete fresh galaxy and only unassigned valid and invalid specs` and `not ok … config.roles writes a new plan order to a file whose roles block names no plan`).

**Behavioral criteria:**
1. `tests/http/reads.test.mjs` passes unchanged: the snapshot's `roles` deep-equals the whole `config.roles`.
2. Items 1 and 2 under Interfaces, each in the named test.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree. Do not run a bare `npm test`: the controller runs the full suite once, at review.

## Out of Scope
- `map` in the `config.roles` command, the CLI or the page (a later task).
- Any change to round 0's files.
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
