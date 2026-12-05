# TASK: map-http-commands-cli-and-snapshot

## Meta
- **Task ID**: V1-MAP.10
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: V1-MAP.07, V1-MAP.08, V1-MAP.09
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The owner can draw, redraw, show, approve and discard a system's map over HTTP and from the `nexus` command line, and every read (the snapshot, `nexus system show`, `nexus status`) carries the map, what can be done with it and what Fleet HQ is doing.

## Context
A system's **map** is the cut of its brief into streams. The orchestrator at Fleet HQ **draws** it (a voyage of role `map` for the system, no ship); the owner **approves** it (one planet is then assigned per stream), has it **redrawn** with a note, or **discards** it. The commands (`src/server/commands/map.ts`), the read model (`map-state.ts`, `showSystem` and `mapActions` in `system.ts`) and the scheduler's part are landed; nothing outside tests calls the commands yet. This task wires them to the two front doors the way a planet's survey is wired: read `survey.send` in `src/server/http/commands.ts`, the `survey send` case and `surveyLines` in `src/cli/run.ts`, and their tests (`tests/http/survey-commands.test.mjs`, `tests/cli/survey.test.mjs`) first, and follow them. The Bridge page is the next task, not this one. "Affected workflow IDs" is none because the project has no `review_suite` block.

Decisions already made (do not reopen):
- Fleet HQ's state line is the field `hq_line` beside `hq` (not inside it), because existing tests deep-equal `hq`.
- `snapshot.roles.map` already exists; do not add it again.
- A waiting map's fuel wait is read live from the limiter, as a moon's is (`fuelFields` in `query.ts`), not from the event log.

Vocabulary (review enforces it; `tests/wording.test.mjs` enforces `freighter` / `carrier`): the orchestrator **draws** the map; the owner **approves**, has it **redrawn**, **discards**; a drawing **fails**. In any text a person reads never say survey, chart, adrift, planned, hold or pause of a map or of Fleet HQ. A drawing waiting for fuel reads `waiting on <provider> fuel`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/map-commands.test.mjs` | create | criteria 1–9 |
| `tests/cli/map.test.mjs` | create | criteria 10–16 |
| `src/server/http/commands.ts` | modify | five `map.*` commands; `system.create` `byHand`; `planet.assign` `provides`; `config.roles` accepts `map`; the 202 branch |
| `src/server/commands/query.ts` | modify | each snapshot system's `map`, `map_actions`, `hq_line`, `waiting_on_fuel`; `snapshot.planning` |
| `src/cli/run.ts` | modify | usage text, options, the `map …` cases, `--by-hand` on `system create`, `--provides` on `planet assign`, `decision answer` for a system's question |
| `src/cli/format.ts` | modify | `waterfallLines` prints Fleet HQ's line and a waiting map's streams |

### Do NOT touch
- `src/server/commands/map.ts`, `map-state.ts`, `system.ts`, `assign.ts`, `answer.ts`, `survey.ts`, `traffic.ts`, `config.ts` — landed (tasks 07–09); read only
- `src/server/scheduler/**`, `src/server/limiter/**`, `src/providers/**`, `src/config/**`, `src/db/**` — landed; the statements that exist are enough, add none
- `web/**`, `tests/http/page-*.test.mjs` — task 11
- `tests/fixtures/**`, `tests/http/helpers.mjs` — read only
- Other existing tests. They must keep passing unchanged. If an existing test run by the acceptance commands fails, STOP and report BLOCKED naming the file and line; do not edit it.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Consumed (current code)

```ts
// src/server/commands/map.ts
export type MapResult =
  | { outcome: "drawn"; voyageId: string; streams: number; notes: string[]; decisionId: number; flew?: true }   // flew absent: a stored reply was recorded, nothing flew
  | { outcome: "rejected"; voyageId: string; kind: "check" | "questions"; findings: string[]; decision: boolean }
  | { outcome: "failed" | "recalled" | "out_of_fuel"; voyageId: string; reason: string }
  | { outcome: "tree_question"; voyageId: string; decisionId: number };
type DrawInput = { systemId: string; provider?: string; override?: boolean;
  onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; onLaunched?: (voyageId: string) => void };
export function drawMap(g: Galaxy, input: DrawInput): Promise<MapResult>;                       // rejects with a Refusal when refused before launch
export function redrawMap(g: Galaxy, input: DrawInput & { note: string }): Promise<MapResult>;  // an empty note is a Refusal
/** With `text`: the edited map in the reply form; a Refusal whose `details.findings` is a string[] when it does not pass the check. */
export function approveMap(g: Galaxy, input: { systemId: string; text?: string }): { systemId: string; streams: string[]; assigned: string[]; edited: boolean; finished: boolean };
export function discardMap(g: Galaxy, input: { systemId: string }): { systemId: string };
/** The waiting or approved map in the reply form; a Refusal when there is none. */
export function showMap(g: Galaxy, systemId: string): string;

// src/server/commands/system.ts
export function createSystem(g, input: { slug; title; brief; kind?; seed?; byHand?: boolean }): { systemId: string; … };
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "discard_map";
export function showSystem(g: Galaxy, systemId: string): { system; hq: HqView; planets: PlanetView[]; map: MapView; map_actions: MapAction[]; hq_line: string };
//   hq_line: "ground stop" under a stop; the map's line (`mapLine`) while no planet is assigned or the map is half assigned; else "<delivered> of <streams> streams delivered"

// src/server/commands/map-state.ts — MapView: { status: "none" | "drawing" | "ready" | "rejected" | "questions" | "failed" | "approved";
//   voyage_id; provider; streams: { id; mission; territory: string[]; dependsOn: string[]; provides: string | null; stage: number }[]; overview; findings: string[];
//   notes: string[]; note; edited; assigned; map_from; … }

// src/server/commands/assign.ts — assignPlanet's input accepts `provides?: string`
// src/server/commands/answer.ts
export function answerQuestion(g, input: { decisionId: number; answer: "mine" | "not_mine" }): { moonStatus; parked; survey?: SurveyResult; map?: MapResult };
// src/server/limiter/limiter.ts
export function chooseProvider(g: Galaxy, p: { role: Role | "plan" | "map"; tier: string | null; mayRefuel: boolean }): Choice;   // { kind: "held"; provider; reason: "dry" | "low"; until? } | { kind: "fly"; … } | { kind: "none"; … }
// src/server/errors.ts — class Refusal extends Error { details?: Record<string, unknown> }; the HTTP layer answers a Refusal 409 with `{ error, details }`
```

### Produced: HTTP (`src/server/http/commands.ts`)

| Command | Fields | Answer |
|---|---|---|
| `map.draw` | `systemId`, `provider?`, `override?` | through `runner.start(systemId, …)` exactly as `survey.send` uses the planet id: 202 `{ voyageId }` once a drawing is launched; 200 `{ result }` (a `MapResult`) when nothing flies (a stored reply was recorded) |
| `map.redraw` | `systemId`, `note`, `provider?`, `override?` | the same |
| `map.approve` | `systemId`, `text?` | 200 `{ result }` |
| `map.discard` | `systemId` | 200 `{ result }` |
| `map.show` | `systemId` | 200 `{ result: { text } }` |

`runCommand`'s branch that turns a launch into a 202 covers `map.draw` and `map.redraw` too. `system.create` accepts `byHand` (boolean, optional); `planet.assign` accepts `provides` (string, optional); `config.roles` accepts the role `map`. `decision.answer` needs no change (it already returns `map` for a system's question).

### Produced: snapshot (`src/server/commands/query.ts`)

Each entry of `snapshot.systems` gains, beside what it has:
```ts
map: MapView; map_actions: MapAction[]; hq_line: string;
waiting_on_fuel: { provider: string; reason: "dry" | "low"; until?: string } | null;
```
`waiting_on_fuel` is non-null only when `map_actions` includes `draw_map` and `chooseProvider(g, { role: "map", tier: null, mayRefuel: false })` answers `held` (no capacity is passed, so nothing is taken). When it is non-null and no ground stop covers the system, the snapshot's `hq_line` for that system is `waiting on <provider> fuel` instead of `showSystem`'s line. The snapshot also gains `planning: { max_streams: number }` (from `g.config.planning.max_streams`). The exported snapshot type is extended to match. Map voyages stay out of `snapshot.voyages` (they have no moon and no ship), as today.

### Produced: CLI (`src/cli/run.ts`, `src/cli/format.ts`)

Usage text gains these lines (beside `survey send`), and the `config set trust` line reads `<manual|verdicts|roundabout|highways>`:
```
  system create <slug> --title <t> (--brief <file> | --brief-text <text>) [--kind feature|bug] [--seed <n>] [--by-hand]
  planet assign <system-id> --stream <id> [--mission <m>] [--territory <glob>]... [--depends-on <stream>]... [--provides <text>] [--planet <name>] [--by-hand]
  map draw <system-id> [--provider <p>] [--override] [--quiet]
  map redraw <system-id> --note <text> [--provider <p>] [--override] [--quiet]
  map show <system-id> [--out <path>]
  map approve <system-id> [--file <path>]
  map discard <system-id>
```
New options: `--provides <text>`, `--out <path>`, `--file <path>` (`--note`, `--by-hand`, `--provider`, `--override`, `--quiet` exist). With `--json` every case prints its result object, as the other cases do.

- `map draw`, `map redraw` (run through `interruptible`, events printed unless `--quiet`, as `survey send`). `--refuel` is refused: `a drawing never refuels`. `map redraw` without `--note` is the usage error the other cases give for a missing flag (`need`). Lines by outcome, and the exit code:

  | Outcome | Lines | Exit |
  |---|---|---|
  | `drawn`, `flew` | `map drawn: <n> streams — waiting for approval (nexus map show <system-id>)` | 0 |
  | `drawn`, no `flew` | `record finished, nothing flew: map drawn: <n> streams — waiting for approval (nexus map show <system-id>)` | 0 |
  | … with notes | then `the orchestrator also noted:` and one `  - <note>` per note | |
  | `rejected`, kind `check` | `map rejected:` then `  - <finding>` each; then `a decision is open on the system` when `decision` | 2 |
  | `rejected`, kind `questions` | `the orchestrator has questions:` then `  - <question>` each; then the decision line when `decision` | 2 |
  | `tree_question` | `the drawing is back; answer the main-tree question first: nexus decision answer <id> --mine \| --not-mine` | 2 |
  | `out_of_fuel` | `out of fuel: <reason> — draw it again after the reset` | 2 |
  | `recalled` | `recalled: <reason>` | 2 |
  | `failed` | `the drawing failed: <reason>` | 1 |

  One function `mapLines(systemId, result)` builds these; `decision answer` on a system's question prints `resolved; <first line of mapLines>` (as it does with `surveyLines` for a planet's).
- `map show <system-id>`: prints `showMap`'s text; with `--out <path>` writes it to the path (UTF-8) and prints `map written to <path>`. With `--json`: `{ text }`, or `{ path }`.
- `map approve <system-id> [--file <path>]`: with `--file`, reads the file as UTF-8 and passes it as `text` (a missing file is a Refusal `cannot read <path>`). Prints `map approved: <stream ids joined ", ">` (`map approved as edited: …` when `edited`; `assigning finished: …` when `finished`), then one line `  planet assigned for stream <id>` per entry of `assigned`. A Refusal whose `details.findings` is an array: its message and then each finding as `  - <finding>` on stderr, exit 2, nothing assigned.
- `map discard <system-id>`: prints `map of <system-id> discarded`.
- `system create … --by-hand` passes `byHand: true`; `planet assign … --provides <text>` passes `provides`.
- `waterfallLines(shown)` (`format.ts`) accepts the optional `hq_line` and `map` that `showSystem` returns. Its last line becomes `Fleet HQ: <hq_line>` when `hq_line` is given (unchanged otherwise, so a caller that passes only `hq` and `planets` prints what it prints today). When `map.status` is `ready`, one line per stream follows, in the order given: `  <id>  stage <n>  <territory joined ", ">  depends on <deps joined ", " | nothing>`. `nexus system show` and `nexus status` pass what `showSystem` returns, so both print it.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first.
- HTTP tests: `startStreams([], { map: true })` from `tests/fixtures/waterfall.mjs` starts a server on a world with one system (`x.w.systemId`, title `Waterfall`) whose map the orchestrator draws, no planet, roles on the `fake` provider, rung `manual`; `x.api(path, { method, body })` and `x.close()` as in `tests/http/survey-commands.test.mjs`. If `startStreams` does not pass its second argument on to `worldWithStreams`, STOP and report BLOCKED (do not edit the fixture). A map reply for the fake provider: `scriptMap(x.w, x.w.systemId, mapReply({ streams: [mapStream("a"), mapStream("b", { deps: ["a"] })] }))` from `tests/fixtures/map.mjs`; two streams with the same territory fail the map check. `tests/server/map.test.mjs` shows every outcome.
- CLI tests: child `nexus` processes with `NEXUS_FAKE_SCRIPTS`, set up the way `tests/cli/survey.test.mjs` does it (including how it keeps the child on the fake provider). The map script file is `map-<system-id>.json`, shape `{ name, role: "map", steps: [{ done: { map: <reply text> } }] }`.
- `tests/guard.mjs` makes every real adapter throw: no test may reach a real provider.
- SQL lives only in `src/db/statements.ts`; add none.
- No new dependencies.
- Every clause of every behavioural criterion is an assertion in the named test file: before reporting, walk the criteria one by one against the tests, and list any clause left unasserted under DEVIATIONS. One statement per line in the tests.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test commands (each must exit 0; run them one after the other):**
```bash
npm test -- "tests/http/map-commands.test.mjs" "tests/cli/map.test.mjs"
```
```bash
npm test -- "tests/http/*commands*.test.mjs" "tests/http/reads*.test.mjs" "tests/cli/*.test.mjs"
```
The first two Touch entries create the new test files.

**Behavioral criteria** (each covered by a named test; 1–9 in `tests/http/map-commands.test.mjs`, 10–16 in `tests/cli/map.test.mjs`):
1. `map.draw` answers 202 with a voyage id; the snapshot's system then reads `map.status` `ready` with its streams and stages, `map_actions` `["approve_map", "redraw_map", "discard_map"]` (compare as sets if the order differs from `mapActions`' own) and `hq_line` `map ready for approval`. Before the draw: status `none`, `map_actions` `["draw_map"]`, `hq_line` `no map yet`.
2. `map.approve` answers 200 with the streams and the assigned list, and the snapshot shows one planet per stream and `map.status` `approved`.
3. `map.approve` with a `text` whose two streams share a territory answers 409 with `details.findings` (non-empty) and changes nothing (no planet, the map still `ready`).
4. `map.redraw` without `note` is a 400 (a missing field); with a note it answers 202 and the map is drawn again.
5. `map.discard` answers 200 and the snapshot reads status `none` with `map_actions` `["draw_map"]`.
6. `map.show` returns `{ text }` that `map.approve` accepts back as `text` unchanged; with no map it is a 409.
7. `system.create` with `byHand: true` gives a system whose `map.map_from` is `hand` and whose `map_actions` are empty; `planet.assign` with `provides` stores it (the snapshot's planet row carries `provides`).
8. The snapshot carries `planning.max_streams` (6 by default) and each system's `map`, `map_actions`, `hq_line` and `waiting_on_fuel` (null on a free pool). `config.roles` accepts the role `map`.
9. A drawing refused before launch (a second `map.draw` while a map is waiting) is a 409 with the plain reason.
10. `nexus map draw <id>` prints `map drawn: 2 streams — waiting for approval (nexus map show <id>)` and exits 0; a reply with questions prints `the orchestrator has questions:` with them and exits 2.
11. `nexus map show <id> --out <path>` writes a file that `nexus map approve <id> --file <path>` reads back: it prints `map approved: a, b` and one line per planet, exit 0.
12. `nexus map approve --file` with two streams on one territory prints the findings on stderr, exits 2, and assigns nothing.
13. `nexus map redraw <id>` without `--note` exits non-zero and draws nothing; with `--note` it draws again.
14. `nexus map discard <id>` prints `map of <id> discarded`; `nexus system show <id>` then prints `Fleet HQ: no map yet`.
15. `nexus system show <id>` and `nexus status` print `Fleet HQ: map ready for approval` and under it one line per stream of the waiting map (id, stage, territory, depends on).
16. `nexus system create … --by-hand --json` creates a hand system (`nexus map draw` on it is refused, exit 2); `nexus planet assign … --provides <text> --json` stores it.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- The Bridge page and `web/**` (task 11).
- Any change to what the map commands, the read model or the scheduler do.
- A fuel line for Fleet HQ in the CLI (`system show` and `status` print `showSystem`'s line).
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

### A1 — 2026-12-05 — accepted deviation
- **Original sha256**: 2cbf4079daf84b429af6a6b33b56f7a1236cabd51fee2b74d1f40f0a8544ca37
- **Verdict ref**: APPROVE, V1-MAP.10 with fix round 1 (V1-MAP.10-FIX1), lanes-reviewer
- **Deviation**: (1) Criteria 7 and 16 were wrong: a system created by hand offers `draw_map` and `map draw` on it draws; `map_from` only tells the scheduler whether it may draw unasked. (2) The existing test `tests/cli/config-trust.test.mjs` ("incomplete config commands print usage") was repaired to pin `<manual|verdicts|roundabout|highways>`; it was not in Touch. (3) `main` in `src/cli/run.ts` prints a Refusal's `details.findings` on stderr for every command, not only for `map approve`. (4) The snapshot's `waiting_on_fuel` is typed with the existing `FuelWait` (`reason: string`), not `"dry" | "low"`; the values are only `dry` and `low`. (5) Criterion 11 holds because `approveMap` reports `edited: false` for a text equal to the waiting map (controller commit 015d310, KEEP lane, `src/server/commands/map.ts`); the CLI always passes the file's text.
- **Reason accepted**: (1) design `docs/superpowers/specs/2026-12-04-v1-map-design.md` §6.6; (2) the usage line was changed by this spec and the test pinned the old one; (3) only `approveMap`'s two refusals carry `findings`, so no other command's output changes; (4) the same type a moon's `waiting_on_fuel` uses, with no runtime difference; (5) the rule belongs in the command, not in one of its two front doors.
- **Affected paths**: `src/cli/run.ts`, `src/server/commands/query.ts`, `src/server/commands/map.ts`, `tests/cli/config-trust.test.mjs`, `tests/cli/map.test.mjs`, `tests/http/map-commands.test.mjs`, `tests/server/map.test.mjs`
- **Acceptance criteria**: 7 — `system.create` with `byHand: true` gives a system whose `map.map_from` is `hand` and whose `map_actions` are `["draw_map"]`; one created without it reads `orchestrator`; `planet.assign` with `provides` stores it. 16 — `nexus system create … --by-hand --json` creates a system whose `system show --json` reads `map.map_from` `hand`; `nexus map draw` on it draws (exit 0); `nexus planet assign … --provides <text> --json` stores it. The rest unchanged, plus V1-MAP.10-FIX1's added assertions 1–6 and tests 17–23.
