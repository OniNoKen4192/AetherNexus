# TASK: bridge-map-keyed-by-system (delta)

## Meta
- **Task ID**: V1-MAP.11-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: terra

## Objective
The map section's local state (an open redraw note box, the typed note, a refusal message and its findings, the busy flag) belongs to one system. Today it carries over when the owner selects another system, so a note typed for system A is sent as `map.redraw` to system B. After this task, selecting another system gives a fresh map section. The test file also pins three clauses it leaves loose today.

## Context
This is fix round 1 of V1-MAP.11, written by the reviewer. Round 0 is committed in this worktree. `SystemView` renders `<SystemMap b={b} system={selected} map={systemMap} />` with no `key`, so Preact reuses the instance for every selected system, and `SystemMap` builds its command from the system on screen at send time. The page's convention for a control tied to a selected thing is a `key` of that thing's id (`ActionBar.tsx`, ``key={`${b.taskId}-${action}`}``). Use that; do not add an effect that resets state by hand. Nothing else in V1-MAP.11 is wrong: do not rework it. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-map.test.mjs` | modify | one new test and added assertions in two existing tests; no existing assertion is removed or changed |
| `web/src/components/SystemView.tsx` | modify | one attribute: `key={systemId}` on `<SystemMap …>` |

### Do NOT touch
- `web/src/components/SystemMap.tsx`, `web/src/map.ts`, `web/src/types.ts`, `web/src/style.css`, `Header.tsx`, `NewSystem.tsx`, `Assign.tsx`, `Decisions.tsx`, `web/src/planets.ts` — they passed review as they are.
- The `<GroundStop …>` line and every other line of `SystemView.tsx`.
- `src/**`, every other test, every file not listed under Touch. If the fix seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
```tsx
// web/src/components/SystemView.tsx — the one changed line; `systemId` is the const already declared above it
{systemMap !== null ? <SystemMap key={systemId} b={b} system={selected} map={systemMap} /> : headquarters !== null && <div className="system-hq">{headquarters}</div>}
```
No signature changes. `SystemMap`'s props stay `{ b, system, map }`.

## Constraints
- TypeScript, Preact; no new dependencies.
- One statement per line in the tests; `node --test` `.mjs`.
- Never run two `npm test` commands at the same time. Do not run the full suite.

## Acceptance

**Test commands (each must exit 0; run them one after the other):**
```bash
node -e "const s=require('node:fs').readFileSync('web/src/components/SystemView.tsx','utf8'); if(!/<SystemMap\b[^>]*\bkey=\{systemId\}/.test(s)){console.error('SystemMap is not keyed by the system id');process.exit(1)}"
```
```bash
npm test -- "tests/http/page-map.test.mjs"
```
```bash
npm test -- "tests/http/page-*.test.mjs"
```
The first command exits 1 today (confirmed by the reviewer).

**Behavioral criteria** (each an assertion in `tests/http/page-map.test.mjs`):
1. New test `the map section is keyed by the system on show`: the source of `web/src/components/SystemView.tsx` matches `/<SystemMap\b[^>]*\bkey=\{systemId\}/`.
2. In `attention and trouble describe every map outcome`: `mapTrouble` is null for `none`, `drawing` and `approved` as well as `ready`.
3. In `the system tree question and refusal findings are selected precisely`, with rows added **before** the system's tree question in the list:
   - a `main_tree_changed` row with `target_kind: "moon"` and `target_id: "S1"` is ignored;
   - a `main_tree_changed` row with `target_kind: "planet"` and `target_id: "S1"` is ignored;
   - a row with `kind: "map_rejected"`, `target_kind: "system"`, `target_id: "S1"` is ignored;
   - `mapTreeQuestion(decisions, "S1")` still returns the tree question's id, and a list holding only those three rows gives null.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Closing the note box when `redraw_map` stops being offered, clearing a stale refusal message, or an unmount guard in `SystemMap`'s `send`: noted as minors, not this round.
- The system-level `GroundStop` control's own carry-over (existing behaviour, not this task).
- Do not update documentation. Do not fix unrelated failing tests — report them.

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
