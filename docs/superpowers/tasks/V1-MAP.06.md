# TASK: stream-provides-and-map-from

## Meta
- **Task ID**: V1-MAP.06
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: sol

## Objective
A planet can be assigned with what its stream **provides** to the streams that build on it, and a survey of a planet is told both what its own stream must provide and what the streams it builds on provide. A new system records who draws its map: the orchestrator (the default) or the owner by hand.

## Context
Nexus is gaining the map (design: `docs/superpowers/specs/2026-12-04-v1-map-design.md` §3, §6.3, §8): the orchestrator at Fleet HQ cuts a brief into streams, and each stream becomes a planet whose tasks a survey ship then charts. Two streams that depend on each other must agree on the seam between them, so the map says what each stream provides, and that text has to reach the surveys. Migration 007 (landed) already stores both facts: `planets.provides` is filled by the `planet.assigned` reducer from `payload.provides`, and `systems.map_from` by the `system.created` reducer from `payload.map_from` (absent → NULL, which every reader treats as `hand`). This task makes the two commands write those payload keys and makes the survey prompt read the planet rows. Nothing draws a map yet, and no CLI flag or HTTP field is added here (task 10). The test fixture must keep every existing world out of the orchestrator's hands, so that a later task that draws maps unasked at the `highways` rung never draws one for a test world that did not ask for it. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary: a stream **provides**; the orchestrator **draws** a map; a ship **surveys** a planet and **charts** its moons. The words `freighter` and `carrier` may appear only as hull or formation names of the existing catalogue entries (`tests/wording.test.mjs` covers `src/` and `prompts/`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/provides.test.mjs` | create | criteria 1–7 |
| `src/server/commands/assign.ts` | modify | `assignPlanet` takes `provides` |
| `src/server/commands/system.ts` | modify | `createSystem` takes `byHand`; nothing else in this file |
| `src/server/commands/survey.ts` | modify | `surveyPrompt` only: two prompt variables |
| `prompts/plan.md` | modify | a `{{provides}}` section; the depends-on wording |
| `tests/fixtures/waterfall.mjs` | modify | `worldWithStreams` / `startStreams` options; a stream's `provides` |

### Do NOT touch
- `src/db/**`, `src/core/transitions.ts`, `tests/fixtures/old-schema.mjs`, `tests/db/**` — landed with task 01 (the reducers and the columns exist; read them)
- `src/validate/**`, `tests/fixtures/map.mjs` — landed with task 04
- `src/providers/**` — task V1-MAP.02; `src/config/schema.ts`, `src/server/limiter/**` — task V1-MAP.03
- `src/server/dispatch.ts` — security-routed, task 05
- `src/server/commands/planets.ts`, `survey-state.ts`, `territory.ts`, `answer.ts`, `decision.ts`, `query.ts`, `config.ts` — read only (task 07 adds the map's read model to `system.ts` after this task; task 08 changes `assign.ts` again)
- `src/server/http/**`, `src/cli/**`, `src/server/scheduler/**`, `web/**` — tasks 09–11
- In `survey.ts`: everything except the body of `surveyPrompt` and the `PlanetRow` type it reads (add `provides: string | null`)
- Existing tests. They must keep passing. If an existing test run by the acceptance command fails only because a `system.created` payload or a `systems` row now carries `map_from`, repair that one expectation and list the edit in the report; for any other failure STOP and report BLOCKED.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing (current code):

```ts
// src/server/commands/assign.ts
export function assignPlanet(g: Galaxy, input: { systemId: string; streamId: string; mission: string; territory: string[]; dependsOn?: string[]; planetName?: string; byHand?: boolean }): { planetId: string; branch: string; worktree: string; discovered: boolean };
//   appends: { kind: "planet.assigned", system_id, planet_id, payload: { stream_id, mission, territory, depends_on, branch, worktree, tasks_from } }

// src/server/commands/system.ts
export function createSystem(g: Galaxy, input: { slug: string; kind?: "feature" | "bug"; title: string; brief: string; seed?: number }): { systemId: string; baseSha: string; planets: number; moons: number };
//   appends: { kind: "system.created", system_id, payload: { kind, title, brief, base_sha, integration_branch, seed, theme, planets } }

// src/server/commands/survey.ts
function surveyPrompt(g: Galaxy, planet: PlanetRow & { stream_id: string }, previous: string[]): string;
//   depends_on: one line per stream the planet builds on: `- ${stream}: ${upstream?.mission || "(no mission recorded)"}`, or "none"
//   rendered with renderPrompt(promptPath("plan.md"), { stream_id, mission, territory, depends_on, max_tasks, tiers, exclusions, spec_template, previous_findings })

// src/db/statements.ts (landed): planets.provides TEXT (NULL when nothing was said); systems.map_from 'orchestrator' | 'hand' | NULL
// src/db/reducers: planet.assigned stores payload.provides ?? null; system.created stores payload.map_from ?? null

// tests/fixtures/waterfall.mjs
export async function worldWithStreams(streams, patch);            // patch: (config) => void
export async function startStreams(streams, patchConfig, opts = {});
//   each stream: { id, moons?, territory?, survey?, dependsOn? }; the system is created with createSystem(w.g, { slug: "waterfall", title: "Waterfall", brief: "fixture", seed: 1 })
```

Produced:

```ts
// assign.ts
export function assignPlanet(g: Galaxy, input: { systemId: string; streamId: string; mission: string; territory: string[]; dependsOn?: string[]; planetName?: string; byHand?: boolean; provides?: string }): { … unchanged … };
// system.ts
export function createSystem(g: Galaxy, input: { slug: string; kind?: "feature" | "bug"; title: string; brief: string; seed?: number; byHand?: boolean }): { … unchanged … };
```
- `assignPlanet`: when `input.provides` is a string that is not empty after trimming, the `planet.assigned` payload carries `provides: <the trimmed text>` (line breaks inside it are kept). Otherwise the payload has **no** `provides` key (not `null`, not `""`).
- `createSystem`: the `system.created` payload always carries `map_from`: `"hand"` when `input.byHand === true`, else `"orchestrator"`. Put the key last in the payload.
- `surveyPrompt` gives `renderPrompt` two more things, both read from the planet rows:
  - a new variable `provides`: the planet's own `provides` text, or the exact words `nothing was specified` when the column is NULL;
  - `depends_on`: each stream the planet builds on keeps its line `- <stream>: <mission>` as today; when that stream's planet has a `provides` text, the line is followed by a line `  Provides:` and then the text, every one of its lines indented by four spaces. A stream with no `provides` text has just its one line. With no dependency the value is still `none`.
- `prompts/plan.md`:
  - a new short section in "## The stream", after the "Streams this one builds on" block and before "Never to be touched": the line `What this stream must provide to the streams that build on it:` followed by `{{provides}}` on its own line;
  - the "Streams this one builds on" sentence says that what each of them provides is listed under it and can be relied on;
  - one new rule under "## Rules for the cut": what this stream must provide is part of the mission — some task of the survey has to build it, with the names given, and a spec's Interfaces section repeats them exactly.
  - Change nothing else in the file; its first line stays `SURVEY OF STREAM: {{stream_id}}`.
- `tests/fixtures/waterfall.mjs`:
  - `worldWithStreams(streams, patchOrOptions)`: the second argument is either a function (the config patch, as today) or an object `{ patch?: (config) => void, map?: boolean }`. The system is created with `byHand: true` unless `map === true`.
  - `startStreams(streams, patchConfig, opts)` hands its second argument to `worldWithStreams` unchanged, so it accepts the same two forms.
  - a stream entry may carry `provides`, passed to `assignPlanet`.
  - Everything else the fixture returns and does is unchanged.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first.
- Follow `tests/server/survey.test.mjs` for how a test captures a survey's prompt (its test "the prompt carries the mission, territory, dependencies with their missions, the cap, the tiers, the exclusions and the template" replaces `w.g.adapters.fake` with an adapter that records the job) and `tests/server/assign.test.mjs` for assign tests. Survey worlds are `worldWithStreams([{ id: "a", survey: true, moons: [] }])`.
- Every new test ends by checking that a rebuild leaves the projections byte-equal: `const before = dumpProjections(db); rebuild(db); assert.equal(dumpProjections(db), before)` (`dist/db/rebuild.js`).
- No placeholder may be left in a rendered prompt (`/\{\{\w+\}\}/` must not match), and `renderPrompt` throws on an unknown variable: add the variable and the template text together.
- No new dependencies. No real provider is called by any test (worlds pin `roles` to the fake provider).
- Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/provides.test.mjs" "tests/server/survey*.test.mjs" "tests/server/assign.test.mjs" "tests/server/territory.test.mjs" "tests/db/*.test.mjs"
```
The first Touch entry creates the new test file; the command also runs the existing survey, assign, territory and database tests.

**Behavioral criteria** (each covered by a named test in `tests/server/provides.test.mjs`):
1. `assignPlanet` with `provides: "  src/core/index.js exports parse(text)\nand ParseError  "` stores exactly `src/core/index.js exports parse(text)\nand ParseError` in `planets.provides`, and the `planet.assigned` event's payload carries the same text.
2. `assignPlanet` with no `provides`, with `""` and with `"   \n "` stores NULL, and the `planet.assigned` payload has no `provides` key.
3. A survey of a planet assigned with `provides` is told it: the prompt contains the line `What this stream must provide to the streams that build on it:` followed by that text.
4. A survey of a planet with no `provides` reads `nothing was specified` in that place.
5. A survey of a planet that builds on two streams, one with a `provides` text of two lines and one without, lists both under "Streams this one builds on": the first as its `- <stream>: <mission>` line, then `  Provides:`, then both lines of the text indented by four spaces; the second as its one line only. No `{{…}}` placeholder is left in the prompt, and its first line is still `SURVEY OF STREAM: <id>`.
6. `createSystem` stores `map_from` `orchestrator` by default and `hand` with `byHand: true`, on the `systems` row and in the `system.created` payload.
7. The fixture: `worldWithStreams([])` and `worldWithStreams([], (c) => {…})` create a system whose `map_from` is `hand`; `worldWithStreams([], { map: true })` creates one whose `map_from` is `orchestrator`; `worldWithStreams([], { patch, map: true })` applies the patch as well (assert a config value the patch set); a stream entry's `provides` reaches the planet row.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- No CLI flag (`--provides`, `--by-hand` on `system create`), no HTTP field, no snapshot field, no page change (tasks 10, 11).
- Do not read or write `provides` anywhere but `assignPlanet` and `surveyPrompt`; `planet amend` does not change it.
- Do not draw, record or approve a map; do not add a `map` field to `showSystem`.
- Do not change what `tasks_from` a planet gets.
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
