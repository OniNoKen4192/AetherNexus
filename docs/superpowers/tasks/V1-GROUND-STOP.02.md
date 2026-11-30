# TASK: traffic-issue-lift-cover

## Meta
- **Task ID**: V1-GROUND-STOP.02
- **Parent plan**: docs/superpowers/plans/2026-11-29-v1-ground-stop.md
- **Depends on**: V1-GROUND-STOP.01
- **Estimated scope**: M
- **Model hint**: sol

## Objective
A person can issue a ground stop on a moon, a planet, a system or all traffic and lift it again; any code can ask which standing stop covers a place and refuse on it; cancelling a moon's delivery lifts that moon's own stop.

## Context
A ground stop is how the owner stops an effort that has gone wrong without spending more on it (design `docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md`, read §3 to §5). This task is the one module that knows what a stop covers; every later task calls it and none repeats its rules. It recalls no ship: recalling is `src/server/dispatch.ts`'s job in a later task, so here `stopTraffic` only counts the ships in flight that the new stop covers. Storage already exists (task .01): the events `traffic.stopped` / `traffic.resumed`, their reducers, the table `ground_stops` and three statements. A stop covers downward: a system's stop covers its planets and moons, the galaxy's covers everything. The nearest stop wins when several cover a place. Only a person issues or lifts a stop; the one automatic lift is the moon's own stop when its delivery is cancelled, because the moon's task is then gone. Affected workflow IDs is "none": the project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/traffic.test.mjs` | create | see Acceptance |
| `src/server/commands/traffic.ts` | create | the module below |
| `src/server/commands/park.ts` | modify | `cancelDelivery` only: lift the moon's own stop in the same transaction as `moon.cleared` |

### Do NOT touch
- `src/db/**`, `src/core/transitions.ts` — owned by task .01; if a statement or reducer is missing or wrong, STOP and report BLOCKED
- `src/server/dispatch.ts` — owned by task .03 (and security-routed). `traffic.ts` must not import it: dispatch will import `traffic.ts`
- `src/server/commands/delivery.ts`, `customs.ts`, `dock.ts`, `transfer.ts` — task .04
- `src/server/commands/planets.ts`, `query.ts`, `system.ts` — task .05
- `src/server/scheduler/**`, `src/server/cargo-lore.ts` — task .06
- `src/server/http/**`, `src/cli/**` — task .07
- `web/**` — tasks .08 and .09
- In `park.ts`: `releaseMoonVoyages`, `SUPERSEDABLE` and every function other than `cancelDelivery` — task .03 changes them
- `tests/fixtures/**`, `tests/helpers.mjs`, every existing test file
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Consumed, as they exist after task .01:

```ts
// src/db/statements.ts
"stops.insert"    // @target_kind, @target_id, @task_id, @note, @since_ts, @stop_event_id   (written by the traffic.stopped reducer; do not call it directly)
"stops.standing"  // every row with lifted_event_id IS NULL, ORDER BY id
"stops.lift"      // (written by the traffic.resumed reducer; do not call it directly)
"systems.byId"    // SELECT * FROM systems WHERE id = @id
"planets.byId"    // SELECT * FROM planets WHERE id = @id      (columns include system_id, name, stream_id)
"moons.byId"      // SELECT * FROM moons WHERE id = @id
"moons.byTask"    // SELECT * FROM moons WHERE task_id = @task_id
"voyages.inFlight" // status IN ('launched','working') AND role <> 'carry'
"events.maxId"

// ground_stops columns: id, target_kind ('galaxy'|'system'|'planet'|'moon'), target_id, task_id, note, since_ts, stop_event_id, lifted_event_id
// target_id is the system id, the planet id, the MOON id (never the task id), or '' for the galaxy. task_id is set only for a moon.
// A unique index allows one standing row per (target_kind, target_id): a second traffic.stopped for the same target throws inside its reducer.

// Event payloads the reducers expect
{ kind: "traffic.stopped", payload: { target_kind, target_id, task_id?, note } }
{ kind: "traffic.resumed", payload: { target_kind, target_id, because? } }   // its reducer throws when nothing stands

// src/db/events.ts
export type NexusEvent = { kind: string; ts?: string; system_id?: string | null; planet_id?: string | null; moon_id?: string | null;
  voyage_id?: string | null; ship_id?: string | null; task_id?: string | null;
  assignment_id?: number | null; provider?: string | null; payload: Record<string, unknown> };
export function appendAll(db: NexusDb, build: () => NexusEvent[]): EventRow[];      // one transaction; build runs inside it
export function append(db: NexusDb, ev: NexusEvent, precheck?: () => void): EventRow; // precheck runs inside the transaction

// src/server/errors.ts
export class Refusal extends Error { constructor(message: string, public readonly details?: Record<string, unknown>) }

// src/server/commands/park.ts (today)
export function cancelDelivery(g: Galaxy, input: { taskId: string }): { moonId: string };
```

Ids: a planet id is `<system-id>/<planet-name>`, a moon id is `<system-id>/<planet-name>/<moon-name>`.

Produced, in `src/server/commands/traffic.ts`:

```ts
export type StopKind = "galaxy" | "system" | "planet" | "moon";
export type StopView = { target_kind: StopKind; target_id: string; task_id: string | null; note: string; since: string };
export type Place = { systemId?: string | null; planetId?: string | null; moonId?: string | null };
export type TrafficAction = "stop_traffic" | "resume_traffic";

export function standingStops(g: Galaxy): StopView[];
/** The nearest standing stop that covers the place: its moon's, else its planet's, else its system's, else the galaxy's. */
export function stopCovering(g: Galaxy, place: Place): StopView | null;
/** "ground stop on system 'S-x' since <ISO time>: <note>" — no colon and no note when the note is empty. */
export function stopMessage(g: Galaxy, stop: StopView): string;
/** Throws Refusal(stopMessage(g, stop), { stop }) when a stop covers the place. */
export function refuseIfStopped(g: Galaxy, place: Place): void;
/** For a place's own card: ["stop_traffic"] when nothing covers it, ["resume_traffic"] when it carries a stop itself, [] when only a stop above covers it. */
export function trafficActions(g: Galaxy, kind: StopKind, id: string): TrafficAction[];   // id: system id, planet id or moon id; "" for the galaxy
export function stopTraffic(g: Galaxy, input: { target: StopKind; id?: string; note?: string }): { stop: StopView; inFlight: number };
export function resumeTraffic(g: Galaxy, input: { target: StopKind; id?: string }): { lifted: StopView };
/** Events that lift the moon's own stop, or [] when it carries none. For a caller's own transaction. */
export function liftMoonStop(g: Galaxy, moonId: string, because: string): NexusEvent[];
```

- A `Place` may carry any subset: a caller that knows only `planetId` gets the planet's, the system's or the galaxy's stop (derive the system from the planet row; derive planet and system from the moon row when only `moonId` is given).
- `stopTraffic` / `resumeTraffic` input: `id` is the system id, the planet id, or for `moon` the **task id**; absent for `galaxy`. The stored `target_id` for a moon is the moon id, with `task_id` beside it.
- `stopMessage` names the target as `all traffic`, `system '<id>'`, `planet '<name>'` or `moon <task-id>`. `since` is the row's `since_ts` unchanged.
- `stopTraffic` refuses with `Refusal`: an unknown system, planet or task; a missing `id` for a non-galaxy target; a planet with no stream assigned (`stream_id` null); a target that already carries a standing stop — that check runs inside the append's transaction (the `precheck` of `append`), so two callers cannot both succeed. `inFlight` is the number of `voyages.inFlight` rows whose moon the new stop covers.
- The note is trimmed, every run of whitespace (line breaks included) folded to one space, cut at 500 characters; absent → `""`.
- `resumeTraffic` refuses when the target carries no standing stop (`no ground stop on <target>`), and for an unknown id.
- Events carry the target's scope columns (`system_id`, `planet_id`, `moon_id`, `task_id`) where they exist.
- `cancelDelivery` in `park.ts`: `moon.cleared` and `liftMoonStop(g, moon.id, "delivery_cancelled")` are appended in one `appendAll`; a planet's or system's stop is left standing.

## Constraints
- TypeScript, Node ≥ 22.13, ES modules with `.js` import suffixes as the neighbouring files use. No new dependencies.
- SQL lives only in `src/db/statements.ts` (`tests/db/registry.test.mjs`); this task adds none. If a query seems to be missing, report BLOCKED.
- Every state change is an appended event; this module writes no table directly. After every test scenario a rebuild must leave the projections byte-equal (use the check `tests/server/dispatch-fuel.test.mjs` uses).
- No code path here appends `traffic.stopped` by itself: only `stopTraffic`, called by a person's command.
- Vocabulary: a ground stop is **issued** and **lifted**; a ship is **recalled**. Never "hold", "held", "pause", "freeze" or "close" in identifiers, messages or comments. `tests/wording.test.mjs` must pass.
- Follow `src/server/commands/planets.ts` for style (small pure readers over `g.db`).
- Tests are `node --test` `.mjs` files importing from `dist/`; `npm test` builds first; never run two `npm test` at once in one tree. Worlds come from `tests/fixtures/world.mjs` and `tests/fixtures/waterfall.mjs`; a config patch must pin `c.roles` to fake providers.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/traffic.test.mjs" "tests/server/park*.test.mjs"
```
The first Touch entry creates the first file; the `park*` tests exist and are green now.

**Behavioral criteria** (each a named test in `tests/server/traffic.test.mjs`; each ends with the rebuild byte-equality check):
1. `"a stop on a system covers its planets and moons and nothing else"`: two systems; `stopCovering` for a moon of the stopped system returns the system stop; for the other system `null`.
2. `"the nearest stop wins"`: stops on a system and on one of its moons; `stopCovering({ moonId })` has `target_kind: "moon"`; after `resumeTraffic({ target: "moon", id: taskId })` it has `target_kind: "system"`.
3. `"a galaxy stop covers everything"`.
4. `"a second stop on the same target is refused, and two callers cannot both succeed"`: two galaxy handles on one repository; exactly one `stopTraffic` returns, the other throws `Refusal`; one standing row.
5. `"lifting a stop that is not there is refused"`.
6. `"an unknown id, a barren planet and an unknown task are refused and append nothing"`: `events.maxId` unchanged.
7. `"the note is folded, trimmed and cut at 500 characters"`: input `"  a\n\nb  "` stores `"a b"`; a 600-character note stores 500; no note stores `""`.
8. `"the message has no dangling colon without a note"`: `stopMessage` equals `ground stop on system '<id>' since <since>`; with note `"x"` it ends `: x`; a moon stop reads `moon <task-id>`, the galaxy `all traffic`.
9. `"refuseIfStopped throws with the stop in its details"`: `Refusal`, `details.stop.target_kind` set; no throw when nothing covers the place.
10. `"trafficActions: stop when free, resume on the carrier, nothing under a stop from above"`.
11. `"inFlight counts only the ships the stop covers"`: a `slow` delivery in flight in each of two systems; stopping one system reports `1`. Assert only the count (the voyage itself keeps flying in this task).
12. `"cancelling a delivery lifts that moon's own stop and leaves a planet stop standing"`: `traffic.resumed` with `because: "delivery_cancelled"` has the event id next to `moon.cleared`; with no moon stop, `cancelDelivery` appends no `traffic.resumed`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not recall, abort or park any voyage; do not make any command refuse (tasks .03 and .04).
- Do not add the stop to any read, snapshot, HTTP command or CLI command (tasks .05 and .07).
- Do not add a way for the scheduler or any automatic path to issue a stop.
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

### A1 — 2026-11-30 — accepted deviation
- **Original sha256**: 152dc98ad6b6919d2b19710b23a14793c78bd3bcfd9bfa35dc0d9e5906f39ad8
- **Verdict ref**: FIX (review round 1), V1-GROUND-STOP.02, lanes-reviewer
- **Deviation**: criterion 11's test does not fly a `slow` delivery in each of two systems; it appends `moon.gated` and `voyage.launched` by hand (scope from `moonScope`, ship from `idleShip`) for one moon in each system.
- **Reason accepted**: the voyages rows are written by the real reducers and counted by the real `voyages.inFlight` statement; the test is deterministic, leaves no live flight racing the rebuild check, and stays valid once task .03 recalls ships in flight.
- **Affected paths**: tests/server/traffic.test.mjs
- **Acceptance criteria**: criterion 11 becomes: two voyages in status `launched`, appended through `moon.gated` + `voyage.launched`, one in each of two systems; stopping one system reports `inFlight: 1`.

### A2 — 2026-11-30 — accepted deviation
- **Original sha256**: 152dc98ad6b6919d2b19710b23a14793c78bd3bcfd9bfa35dc0d9e5906f39ad8
- **Verdict ref**: FIX (review round 1), V1-GROUND-STOP.02, lanes-reviewer
- **Deviation**: the refusals `a ground stop already stands on <target>` and `no ground stop on <target>` name a planet by its id (`planet '<system-id>/<planet-name>'`), not by its name. `stopMessage` names it by name, as specified.
- **Reason accepted**: the id is what the caller passed and is unique across systems; a planet name is not. No later task depends on the wording.
- **Affected paths**: src/server/commands/traffic.ts
- **Acceptance criteria**: unchanged

### A3 — 2026-11-30 — accepted deviation
- **Original sha256**: 152dc98ad6b6919d2b19710b23a14793c78bd3bcfd9bfa35dc0d9e5906f39ad8
- **Verdict ref**: FIX (review round 1), V1-GROUND-STOP.02, lanes-reviewer
- **Deviation**: criterion 4's two callers (two galaxy handles on one repository) call `stopTraffic` one after the other, not at the same moment.
- **Reason accepted**: the API is synchronous; the guarantee that two processes cannot both succeed comes from the already-standing check running in `append`'s precheck inside `BEGIN IMMEDIATE`, with the unique index behind it.
- **Affected paths**: tests/server/traffic.test.mjs, src/server/commands/traffic.ts
- **Acceptance criteria**: unchanged

### A4 — 2026-11-30 — accepted deviation
- **Original sha256**: 152dc98ad6b6919d2b19710b23a14793c78bd3bcfd9bfa35dc0d9e5906f39ad8
- **Verdict ref**: FIX (review round 1), V1-GROUND-STOP.02, lanes-reviewer
- **Deviation**: criterion 10's test asserts "stop when free" and "resume on the carrier" for a system only, and "nothing under a stop from above" for a planet and a moon; the galaxy is not asserted.
- **Reason accepted**: the reviewer probed the unasserted cells against the built module and found them correct; task .05's criterion 4 asserts all four kinds through the snapshot.
- **Affected paths**: tests/server/traffic.test.mjs
- **Acceptance criteria**: unchanged
