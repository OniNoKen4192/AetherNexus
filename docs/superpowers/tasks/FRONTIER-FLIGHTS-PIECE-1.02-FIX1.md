# TASK: map-brief-fix1

## Meta
- **Task ID**: FRONTIER-FLIGHTS-PIECE-1.02-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-flights-piece-1.md
- **Depends on**: FRONTIER-FLIGHTS-PIECE-1.02, round 0 — committed in this worktree; keep all of it
- **Estimated scope**: S
- **Model hint**: sol

## Objective
Three things in the round-0 work of FRONTIER-FLIGHTS-PIECE-1.02 are wrong and are put right:
1. `mapHistory(g, systemId).lastMap.brief` is a hidden property (`Object.defineProperty(..., enumerable: false)`): `Object.keys(lastMap)` is `["overview", "streams"]`, and `JSON.stringify` or a spread loses the brief.
2. In the prompt of a prospect's system, the paragraph "A stream is one line of work …" sits under the heading `## Rules for the brief`, so it reads as a rule about the brief.
3. The test "an older approval without a brief replays without changing the system brief" ends with `w.cleanup()` and never checks that `rebuild` leaves `dumpProjections` byte-equal.

## Context
Everything else in round 0 passed review; change nothing else. The original spec asked for `lastMap.brief: string | null` and also for the existing test `tests/server/map-state.test.mjs` (which deep-equals `lastMap` with no `brief` key) to pass unchanged. The spec's author has ruled (amendment A1 of the parent spec): the key is optional and present only when there is a brief. A prompt of a hand-made system must stay byte-for-byte what it is today.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/map-brief.test.mjs` | modify | add the two tests named under Acceptance; end the "older approval" test with `finish(w)` |
| `src/server/commands/map-state.ts` | modify | `mapHistory` only |
| `src/server/commands/map.ts` | modify | `historyText`, the `brief_rules` value in `mapPrompt`, and the comment above `modeOf`; nothing else |
| `prompts/map.md` | modify | only where `{{brief_rules}}` stands |

### Do NOT touch
- `src/db/reducers/systems.ts`, `src/db/statements.ts` — correct as they are.
- `src/validate/**`, `tests/fixtures/**`, `tests/helpers.mjs`, every existing test file other than `tests/server/map-brief.test.mjs`.
- In `map.ts`: `modeOf`'s body, `checkInput`, `recordMap`, `approveMap`, `showMap`. In `map-state.ts`: `mapView` and `MapView`.
- Any file not listed under Touch. If the fix seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces
```ts
// src/server/commands/map-state.ts
export function mapHistory(g: Galaxy, systemId: string): {
  lastMap: { overview: string; streams: MapStream[]; brief?: string } | null;
  note: string | null; findings: string[]; questions: string[] };
// `brief` is an ordinary own key (enumerable, in Object.keys and in JSON), present only when the newest
// map.drawn event's payload.brief is a string. Otherwise the key is absent: not null, not undefined.
// No Object.defineProperty. Build the object so the key is left out (a conditional spread).
```
- `historyText` (`map.ts`) passes `brief` to `renderMap` only when `lastMap` has it.
- **The prompt.** Take `{{brief_rules}}` off the line of step 3 in `prompts/map.md` and put it where its text forms a section of its own, for example directly before `## Rules for the cut` as `{{brief_rules}}## Rules for the cut`.
  - Mode `prospect`: the value is the heading `## Rules for the brief`, a blank line, the same rule paragraph as now (unchanged wording), and a blank line.
  - Mode `plain`: the empty string; the rendered prompt is byte-for-byte what it is today.
  - Result in a prospect prompt: `## What to do` holds its three steps and the paragraph "A stream is one line of work …"; `## Rules for the brief` holds only the rule about the brief and is followed directly by another `## ` heading.
- **Comment.** "What the map check is told about this system as it stands now." documents `checkInput`. Put it back directly above `checkInput` and give `modeOf` a one-line comment of its own.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency.
- Every existing test passes unchanged, including `tests/server/map-state.test.mjs` and the prompt test in `tests/server/map.test.mjs`.
- `map-state.ts` imports none of `map.ts`, `system.ts`, `dispatch.ts`, `frontier.ts`, `expedition.ts`.
- Every test in `tests/server/map-brief.test.mjs` ends through the file's `finish(w)` (the byte-equal check, then cleanup); `w.cleanup()` is called nowhere else in the file.
- Vocabulary: the orchestrator writes the brief and draws the map; never `saga`, `epic`, `sprint`, `backlog`.
- Leave the work uncommitted. Do not run the full suite.

## Acceptance

### Test command
Both lines must exit 0; run from the repository root of the worktree.
```
node -e "const fs=require('fs');const s=fs.readFileSync('src/server/commands/map-state.ts','utf8');const t=fs.readFileSync('tests/server/map-brief.test.mjs','utf8');const bad=[];if(s.includes('defineProperty'))bad.push('map-state.ts: lastMap.brief is still set with defineProperty');for(const title of ['the drawing history carries the brief as a plain key, and only when the map was drawn with one','in a prospect prompt the rules for the brief are a section of their own'])t.includes(title)||bad.push('map-brief.test.mjs has no test titled: '+title);if(t.split('.cleanup()').length-1>1)bad.push('map-brief.test.mjs: a test ends with cleanup() instead of finish(w)');if(bad.length){console.error(bad.join('\n'));process.exit(1)}console.log('delta check ok')"
npm test -- "tests/server/map-brief.test.mjs" "tests/server/map.test.mjs" "tests/server/map-state.test.mjs" "tests/server/map-recovery.test.mjs" "tests/db/*.test.mjs"
```
The first line exits 1 today, printing four lines. If the build cannot run in your sandbox, say so; the implementer agent reruns both lines outside it.

### Behavioral criteria
Each covered by a test in `tests/server/map-brief.test.mjs`.
1. Test titled exactly `the drawing history carries the brief as a plain key, and only when the map was drawn with one`:
   - After a prospect's map is drawn with the brief `Build one.`, `Object.keys(mapHistory(g, systemId).lastMap).sort()` deep-equals `["brief", "overview", "streams"]`, `lastMap.brief === "Build one."`, and `JSON.parse(JSON.stringify(lastMap)).brief === "Build one."`.
   - After a hand-made system (`worldWithStreams([], { map: true })`) draws a reply that has a brief block, `Object.hasOwn(mapHistory(g, systemId).lastMap, "brief") === false`.
2. Test titled exactly `in a prospect prompt the rules for the brief are a section of their own`. Take a section as the text from its `## <heading>` line to the next line that starts with `## `. In the captured prompt of a prospect's system:
   - the section `What to do` contains `A stream is one line of work`;
   - the section `Rules for the brief` contains `=== BRIEF ===` and does not contain `A stream is one line of work`.
3. The test `an older approval without a brief replays without changing the system brief` keeps its assertions and ends with `finish(w)`.
4. Unchanged and still passing: the nine tests already in the file (the redraw test proves `historyText` still passes the brief on).

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Changing the wording of the rule about the brief, or any other part of the prompt.
- `tests/fixtures/**`, `tests/server/prospect-open.test.mjs`, `tests/e2e/frontier.test.mjs`: the controller repaired the fixture they use; do not touch them.
- Anything about a split, HTTP, the CLI, the page, the scheduler, documentation.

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
