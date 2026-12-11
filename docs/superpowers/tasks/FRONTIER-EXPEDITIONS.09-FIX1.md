# TASK: frontier-page-fix1

## Meta
- **Task ID**: FRONTIER-EXPEDITIONS.09-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-10-frontier-expeditions.md
- **Depends on**: FRONTIER-EXPEDITIONS.09 (round 0 is committed in this worktree)
- **Estimated scope**: S
- **Model hint**: terra

## Objective
On the Bridge page's frontier component, three things a person has checked or opened outlive the snapshot they were chosen from, and are then sent or shown wrongly:
1. `Send expedition` is enabled when no row on screen is checked, and sends `expedition.set_out` with `prospects: []`. After an expedition was sent from the page, a prospect that comes back to the frontier is already checked and goes into the next expedition unasked.
2. The put-back note box and its `Put back` button stay on screen for a row whose actions no longer include `put_back`.
3. `Sight` sends in `buildsOn` the id of a prospect that is no longer listed (its checkbox is gone and cannot be unticked).

After this task none of the three happens.

## Context
`web/src/components/Frontier.tsx` keeps `selected` (the rows checked for an expedition), `putBackId` (the row whose note box is open) and `buildsOn` (the "builds on" ticks) in component state. The snapshot changes under the component after every command and every feed event, and the component is never unmounted, so that state must be read against the current snapshot each time it is used. The page's pattern is pure helpers in `web/src/frontier.ts`, tested by compiling them alone, and a thin component that calls them: add the helper below and use it. The page is temporary: function only, no layout or styling work. Vocabulary as in round 0: never, in any casing, `saga`, `epic`, `sprint`, `backlog`; `freighter` and `carrier` nowhere.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-frontier.test.mjs` | modify | add one test for `checkedIn`; the four existing tests stay exactly as they are |
| `web/src/frontier.ts` | modify | add `checkedIn`; nothing else changes |
| `web/src/components/Frontier.tsx` | modify | the three rules below; nothing else changes |

### Do NOT touch
- `web/src/types.ts`, `web/src/App.tsx`, `web/src/store.ts`, `web/src/labels.ts`, `web/src/api.ts`, `web/src/style.css`, every other file under `web/src/`
- `src/**`, every other test, `tests/fixtures/**`, `tests/helpers.mjs`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Produced
```ts
// web/src/frontier.ts — pure; still imports only "./types" and "./labels"
export function checkedIn(listed: string[], checked: string[]): string[];
```
- **`checkedIn`**: the ids of `listed` that are also in `checked`, in `listed`'s order, each as often as it appears in `listed`. Always a new array; mutates neither argument.

**The component** (`web/src/components/Frontier.tsx`; the signature and everything not named here stay as they are):
1. **Send expedition.** Let `sending = checkedIn(<the frontier's ids in order>, selected)`. The button is disabled while a command is being sent or `sending` is empty. It sends `expedition.set_out` with `{ prospects: sending }`. When that command succeeds, the selection is emptied, so no row is checked afterwards. A refusal leaves the selection as it is.
2. **Put back.** The note box and its `Put back` button are rendered only for the row whose `Put back…` was pressed and only while that row's actions include `put_back`.
3. **Sight.** The body's `buildsOn` is `checkedIn(<the ids of frontier then elsewhere>, buildsOn)`, and is omitted when that list is empty.

## Constraints
- Preact with hooks and TypeScript, as the file is now; no new dependency.
- `web/src/frontier.ts` keeps no Preact or DOM import.
- `npm run build:web` must succeed (it runs inside `npm test`'s build).
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/http/page-*.test.mjs" "tests/words-parity.test.mjs"
```
The new test in `tests/http/page-frontier.test.mjs` is the first Touch entry; add it first and see it fail before writing `checkedIn`. The worktree has a `node_modules` link to the main tree's; do not remove it and do not run any install. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
Each has an assertion in one new test in `tests/http/page-frontier.test.mjs`, using the helpers that file already compiles:
1. `checkedIn(["a","b","c"], ["c","gone","a","a"])` deep-equals `["a","c"]`.
2. `checkedIn(["a","b","c"], ["gone"])`, `checkedIn(["a","b","c"], [])` and `checkedIn([], ["a"])` each deep-equal `[]`.
3. `checkedIn(listed, listed)` deep-equals `listed` and is a different array object; after all calls both arguments still deep-equal their starting values.
4. The build succeeds, and every existing test of the command passes unchanged (120 before this task).

The three component rules are checked at review by running the component against a recording `b.run`, as in round 0; write them exactly as stated.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- No other change to the component: no new buttons, no Cancel for the note box, no disabling of `Add sector`, no trimming of inputs, no handling of a closed sector in the select.
- No layout, styling or cosmetic work; no server change; no documentation.
- Do not change the four existing tests or the other helpers.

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
