# TASK: page-traffic-helpers

## Meta
- **Task ID**: V1-GROUND-STOP.08B
- **Parent plan**: docs/superpowers/plans/2026-11-29-v1-ground-stop.md
- **Depends on**: V1-GROUND-STOP.07
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The Bridge page has the pure helpers it needs to show ground stops: it can read a stop and a place's traffic actions out of the server's JSON, word the banner and the marker, build the two commands, and word a `recalled` voyage.

## Context
The server now sends standing ground stops and, for each place, whether a person can issue or lift one there (design `docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md` §6). The page is split the way it was for planets: this task writes the pure, testable helpers and the types; the next task (KEEP, not yours) places the components. The page computes nothing about what a stop covers: it shows what the server sent. Decisions made: the buttons are labelled `Ground stop` and `Lift`; the commands are `traffic.stop` and `traffic.resume`; for a moon the id in a command body is the task id, never the moon id; the stop actions arrive in `traffic_actions`, a list separate from `actions`. The page never imports from `src/`: types are re-declared in `web/src/types.ts`. This spec replaces V1-GROUND-STOP.08, which was blocked by a contradiction: it required `asPlanetState` to always fill `stopped` and also forbade editing `tests/http/page-planets.test.mjs`, whose test "planet state reader accepts full and minimal states" compares the reader's output key for key. That test is now in Touch, for exactly the two expected objects. Affected workflow IDs is "none": the project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-traffic.test.mjs` | create | see Acceptance |
| `web/src/traffic.ts` | create | the helpers below; pure, type-only imports |
| `web/src/types.ts` | modify | `Stop`, `TrafficAction`, the new fields |
| `web/src/labels.ts` | modify | `statusText` words `recalled` |
| `web/src/planets.ts` | modify | `asPlanetState` keeps `stopped` |
| `tests/http/page-planets.test.mjs` | modify | only in the test "planet state reader accepts full and minimal states": the two expected values gain `stopped: null` (the `full` input may gain `stopped: null`, or the expectation may be `{ ...full, stopped: null }`); nothing else in the file |

### Do NOT touch
- `src/**` — the server is finished for this piece; if a field the page needs is missing, STOP and report BLOCKED
- `web/src/components/**`, `web/src/style.css` — task .09
- `web/src/store.ts`, `web/src/api.ts`, `web/src/ships.ts`, `web/src/gauge.ts`
- In `web/src/planets.ts` and `web/src/labels.ts`: every function other than `asPlanetState` and `statusText`
- In `tests/http/page-planets.test.mjs`: every test, import and helper other than the two expected values named under Touch
- Every other `tests/http/page-*.test.mjs` — they must keep passing unchanged; if one fails, report the test and the assertion instead of editing it
- `tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

What the server sends (task .05), to be re-declared in `web/src/types.ts`:

```ts
export type Stop = { target_kind: "galaxy" | "system" | "planet" | "moon"; target_id: string; task_id: string | null; note: string; since: string };
export type TrafficAction = "stop_traffic" | "resume_traffic";
// Snapshot gains:            stops: Stop[]; traffic_actions: TrafficAction[]            (the galaxy's)
// each system row gains:     stopped?: Stop | null; traffic_actions?: TrafficAction[]
// each assigned planet gains: traffic_actions?: TrafficAction[]                          (its stop is state.stopped)
// PlanetState gains:         stopped: Stop | null
// each assigned moon row gains: stopped, traffic_actions                                 (moon rows are `Row`: read them with the helpers below)
// MoonDetail gains:          stopped: Stop | null; traffic_actions: TrafficAction[]
// target_id is the system id, the planet id, the moon id, or "" for the galaxy; task_id is set only for a moon.
```

Today's code this task extends:

```ts
// web/src/types.ts
export type Row = Record<string, unknown>;
export type PlanetState = { planetId: string; streamId: string; moons: { assigned: number; settled: number };
  holdsCargo: boolean; cargoUnits: number; cargoReady: boolean; delivered: boolean;
  waitingOn: { stream: string; reason: string }[]; supplyDue: boolean;
  reconciling: { taskId: string; files: number } | null;
  adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null; line: string };
export type PlanetRow = Row & { moons: Row[]; stage?: number | null; blocked?: string | null; state?: PlanetState; actions?: PlanetAction[]; cargo_lore?: … };

// web/src/planets.ts
export function asPlanetState(value: unknown): PlanetState | null;
export function planetCommand(action: PlanetAction, planetId: string): …   // the pattern trafficCommand follows

// web/src/labels.ts
export function statusText(status: string): string;
```

Produced, in `web/src/traffic.ts`:

```ts
export function asStop(value: unknown): Stop | null;
export function trafficActionsOf(row: Record<string, unknown>): TrafficAction[];
/** "Ground stop: system 'S-x' (since 14:02) — wrong auth model"; no dash without a note. */
export function stopBanner(stop: Stop, formatTime: (iso: string) => string): string;
/** "ground stop" on the place that carries it; otherwise "ground stop on the system" / "on the planet" / "on all traffic". */
export function stopMarker(stop: Stop, ownKind: Stop["target_kind"], ownId: string): string;
export function trafficCommand(action: TrafficAction, target: Stop["target_kind"], id: string | null, note?: string):
  | { name: "traffic.stop"; body: { target: string; id?: string; note?: string }; label: "Ground stop" }
  | { name: "traffic.resume"; body: { target: string; id?: string }; label: "Lift" };
```

- `asStop`: an object with a valid `target_kind`, string `target_id`, `note` and `since`, and `task_id` a string or null (missing → null); anything else → `null`.
- `trafficActionsOf`: reads `row["traffic_actions"]`, keeps the two known strings in order, drops everything else; missing or non-array → `[]`.
- `stopBanner` names the target as `all traffic`, `system '<target_id>'`, `planet '<name>'` (the part of `target_id` after the first `/`) or `moon <task_id>`.
- `stopMarker`: `ownKind` / `ownId` describe the place the marker is drawn on (for a moon `ownId` is the moon id); the stop sits on that place when kind and id both match.
- `trafficCommand`: the body has no `id` key for `galaxy`; `note` is included only for `stop_traffic` and only when it is non-empty after trimming. For a moon, `id` is the task id (when lifting from the banner, the caller passes `stop.task_id`).
- `PlanetState` gains `stopped: Stop | null`; `asPlanetState` parses it with `asStop` (missing or malformed → `null`), so an older server's state still parses.
- `statusText("recalled")` is `recalled`, listed explicitly beside `out_of_fuel`.

## Constraints
- TypeScript; `web/src/traffic.ts` is pure and self-contained (type-only imports), so the test can compile it alone, the way `tests/http/page-planets.test.mjs` compiles `web/src/planets.ts`. No new dependencies.
- Tolerate older servers: a snapshot without `stops`, a row without `stopped` or `traffic_actions` must yield `null` / `[]`, never `undefined` in text.
- New fields in `web/src/types.ts` are optional wherever an older server may omit them (`Snapshot.stops?`, `Snapshot.traffic_actions?`, the row fields); `PlanetState.stopped` is required and filled by `asPlanetState`.
- Vocabulary on the page and in code: a ground stop is **issued** and **lifted**; never "paused", "frozen", "closed", "held" or "adrift" for it. Do not use the words `freighter` or `carrier` in any file this task touches (existing tests enforce it for the page).
- Tests are `node --test` `.mjs` files. `npm test` builds first (including the page); never run two `npm test` at once in one tree.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/http/page-traffic.test.mjs" "tests/http/page-planets.test.mjs" "tests/http/page-moon.test.mjs"
```
The first Touch entry creates the first file; the others exist and are green now. `tests/http/page-planets.test.mjs` goes red once `asPlanetState` fills `stopped`, until its two expected values are updated as Touch allows. `npm test` runs `npm run build:web` first, so a clean page build is part of this command.

**Behavioral criteria** (each a named test in `tests/http/page-traffic.test.mjs`, same compile-and-import harness as `tests/http/page-planets.test.mjs`, compiling `traffic.ts`, `planets.ts`, `labels.ts` and `types.ts`):
1. `"asStop accepts a stop and rejects anything else"`: a full stop round-trips; a stop without `task_id` gets `task_id: null`; `null`, a string, `{}`, an unknown `target_kind` and a numeric `note` give `null`.
2. `"the banner names the target, the time and the note, and has no dash without a note"`: with `formatTime = () => "14:02"`, a system stop with note `wrong auth model` gives `Ground stop: system 'S-x' (since 14:02) — wrong auth model`; with note `""` it ends `(since 14:02)`; a planet stop on `S-x/Hyperion` reads `planet 'Hyperion'`; a moon stop reads `moon <task-id>`; a galaxy stop reads `all traffic`.
3. `"the marker says where the stop sits"`: on its own place → `ground stop`; a system stop seen from a planet or a moon → `ground stop on the system`; a planet stop seen from a moon → `ground stop on the planet`; a galaxy stop seen from anywhere else → `ground stop on all traffic`.
4. `"the commands carry target, id and note"`: `("stop_traffic", "planet", "S-x/Hyperion", " why ")` gives `{ name: "traffic.stop", body: { target: "planet", id: "S-x/Hyperion", note: "why" }, label: "Ground stop" }`; with no note or a blank note there is no `note` key; `("stop_traffic", "galaxy", null)` has no `id` key; `("resume_traffic", "moon", "T1")` gives `{ name: "traffic.resume", body: { target: "moon", id: "T1" }, label: "Lift" }`.
5. `"trafficActionsOf ignores anything that is not a traffic action"`: `["resume_traffic", "send", 3]` gives `["resume_traffic"]`; a missing or non-array value gives `[]`.
6. `"asPlanetState keeps stopped"`: a state with a stop keeps it; a state without the key and one with a malformed stop give `stopped: null`. In `tests/http/page-planets.test.mjs` the existing test "planet state reader accepts full and minimal states" still passes, with `stopped: null` in both expected values and no other change.
7. `"statusText words recalled"`: `statusText("recalled") === "recalled"`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not create or change any component or CSS, and do not render anything (task .09).
- Do not change anything under `src/`, the store or the API client.
- Do not derive what a stop covers on the page: no walking from a system's stop down to its moons.
- Do not update documentation (task .10).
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

All three: **Original sha256** 6b0fb6efa632af7b120e34be82e062799661039c272e161a75b8ae9f94144bf6; **Verdict ref** FIX (round 1) then APPROVE, V1-GROUND-STOP.08B, lanes-reviewer; 2026-11-30, accepted deviation. The fix round is `V1-GROUND-STOP.08B-FIX1.md`.

### A1
- **Deviation**: `asPlanetState` does not call `asStop` from `web/src/traffic.ts`; it carries its own copy of the same reader as a closure.
- **Reason accepted**: `tests/http/page-planets.test.mjs` compiles `planets.ts` with `types.ts` only, and a value import of `./traffic` fails there with ERR_MODULE_NOT_FOUND (reviewer reproduced it). That harness is outside Touch. The two copies are statement-for-statement the same.
- **Affected paths**: `web/src/planets.ts`, `web/src/traffic.ts`. **Acceptance criteria**: added — the named test "asPlanetState reads a stop exactly as asStop does" proves the two readers agree. Collapse to one reader if the planets harness ever compiles `traffic.ts`.

### A2
- **Deviation**: the type import on line 1 of `web/src/planets.ts` gains `Stop`, outside `asPlanetState`.
- **Reason accepted**: type-only and erased on compile; needed to type the stop reader of A1.
- **Affected paths**: `web/src/planets.ts`. **Acceptance criteria**: unchanged.

### A3
- **Deviation**: three choices the spec left open. (a) `stopMarker` returns `ground stop on the moon` for a moon stop seen from another place. (b) `stopBanner` names a moon stop with `task_id: null` by its `target_id`. (c) `stopBanner` omits the dash only for the empty note `""`.
- **Reason accepted**: (a) keeps the function total, and the server never sends that pairing. (b) matches the server's `stopMessage` and never prints "null". (c) the server collapses whitespace and trims every note before storing it.
- **Affected paths**: `web/src/traffic.ts`. **Acceptance criteria**: added — (a) and (b) are pinned by the tests "the marker reads the same from a planet and from a moon" and "a moon stop without a task id is named by its moon id". (c) unchanged.
