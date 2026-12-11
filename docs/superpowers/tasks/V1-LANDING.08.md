# TASK: shakedown-read-model

## Meta
- **Task ID**: V1-LANDING.08
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.01, V1-LANDING.03, V1-LANDING.04
- **Estimated scope**: L
- **Model hint**: sol

## Objective
A read model, `src/server/commands/shakedown-state.ts`, that tells from the event log and the system's row what state a system's shakedown and landing are in, why a shakedown may not run now, and what Fleet HQ's state line says about it; plus, in `system.ts`, what the owner may do (`systemActions`), the one refusal for a landed system (`refuseIfLanded`), and Fleet HQ's line taking the shakedown into account. Shown words for the new stored words. Nothing here runs a shakedown or lands anything.

## Context
Design: `docs/superpowers/specs/2026-12-10-v1-landing-design.md` §4 (words), §5 (when a shakedown may run), §5.4 (results, stale), §10 (reads). A **shakedown** is the trial of a whole system once every stream has delivered: Fleet HQ takes in the galaxy (stage 1), the server runs the suite (stage 2), the orchestrator reads the system (stage 3). Each stage writes an event; the events and their reducers exist already (V1-LANDING.01). Later tasks write those events (09, 10, 11); this task only reads them, so its tests append the events themselves.

Decisions the code cannot tell you:
- The read model follows `src/server/commands/map-state.ts` in kind: pure reads of the log and rows, no writes, and it must not import `./shakedown.js`, `./landing.js`, `./system.js` or `../dispatch.js` (none of the first two exist yet; a test checks the built file's text, as `tests/server/map-state.test.mjs` does for the map's).
- A snapshot calls this for every system on every read, and each git call is a process. Ask git only where the rules below say so.
- The system's row keeps `shakedown_event_id` (the newest `system.reviewed`) and `landing_event_id` (an open `landing.opened`, or the `system.landed`); the view may use them or read the events.
- A voyage's `system_id` column is set only for voyages scoped to a system (`map`, `shakedown`). A moon's or a planet's voyage is found through its `planet_id` and the planet's `system_id`.

Vocabulary for anything a person reads (messages, lines, test names, comments): Fleet HQ **runs** a shakedown; it **passes**, **finds problems** or **fails**; Fleet HQ **takes in the galaxy**; the owner **lands** a system. Never say review, inspect, audit, customs or clear for a shakedown (the stored event name `system.reviewed` is given and stays). `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/shakedown-state.test.mjs` | create | criteria 1–16 |
| `src/server/commands/shakedown-state.ts` | create | the read model |
| `src/server/commands/system.ts` | modify | `SystemAction`, `systemActions`, `refuseIfLanded`; `showSystem` returns `shakedown`, `landing`, `system_actions` and the new `hq_line` |
| `src/core/words.ts` | modify | the new shown words |
| `web/src/labels.ts` | modify | the same words, kept in step (`tests/words-parity.test.mjs`) |

### Do NOT touch
- `src/server/dispatch.ts`, `src/core/git.ts`, `src/validate/**`, `src/db/migrations/**`, `src/server/lock.ts` — security-routed; consume them
- `src/db/statements.ts`, `src/db/reducers/**` — landed with V1-LANDING.01. If a read you need has no statement, STOP and report BLOCKED naming the read (SQL lives only in `statements.ts`)
- `src/server/commands/map-state.ts`, `planets.ts`, `traffic.ts`, `decision.ts`, `survey-state.ts` — consume them as they are
- `src/server/commands/query.ts`, `src/server/http/**`, `src/cli/**` — V1-LANDING.13 puts these reads in the snapshot and the CLI
- `src/server/scheduler/**`, `src/server/suite.ts`, `web/src/**` other than `labels.ts`, `prompts/**` — other tasks
- `tests/words-parity.test.mjs` and every other existing test. They must keep passing unchanged. If an existing test deep-compares the whole result of `showSystem` and fails on the new keys, STOP and report BLOCKED naming the file and line.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/db/events.ts
export type NexusEvent = { kind: string; system_id?: string | null; planet_id?: string | null; moon_id?: string | null; voyage_id?: string | null; /* … */ payload: Record<string, unknown> };
export function rowToEvent(row: Row): NexusEvent & { id: number; ts: string };
export function append(db: NexusDb, ev: NexusEvent): Row;

// src/db/statements.ts (names to use with g.db.get / g.db.all)
"events.shakedownBySystem"   // { system_id } -> every event of kind shakedown.started, galaxy.taken_in, suite.ran, shakedown.stopped,
                             //   shakedown.rejected, system.reviewed, landing.opened, landing.closed, system.landed for the system, in id order
"voyages.shakedownBySystem"  // { system_id } -> the system's voyages of role shakedown, oldest first (id, provider, status, report, …)
"voyages.inFlight"           // every voyage with status launched or working, role other than carry (columns include role, planet_id, moon_id, system_id)
"voyages.carryByPlanet"      // { planet_id } -> the planet's transfer and supply voyages
"systems.byId"               // { id } -> id, title, status ('open' | 'landed' | 'dropped'), base_sha, integration_branch, landed_ts,
                             //   shakedown_event_id, landing_event_id, …
"planets.bySystem"           // { system_id } -> planets; an assigned one has body_status 'assigned', stream_id, delivered_event_id
"decisions.pendingByTarget"  // { target_id } -> pending decisions (id, kind, target_kind, target_id, reasoning)

// The events' payloads (written by later tasks; tests append them with `append`, each with `system_id`):
//   shakedown.started  { round, hq_sha, owner_pid }
//   galaxy.taken_in    { round, galaxy_ref, galaxy_sha, hq_sha, merged, commits }
//   suite.ran          { round, command, exit_code, duration_ms, timed_out, passed, tail, hq_sha }
//   shakedown.stopped  { round, kind: "galaxy_conflict" | "recalled" | "error", reason?, files?: { path: string; kind: string }[] }
//   shakedown.rejected { round, voyage_id, kind: "check", findings: string[] }
//   system.reviewed    { round, voyage_id, hq_sha, galaxy_sha, suite_passed, status: "PASSED" | "PROBLEMS",
//                        result: "passed" | "problems" | "suite_failed", overview, findings: Finding[] }
//   landing.opened     { number, url, remote, branch, head_sha, overruled: Finding[], note }
//   landing.closed     { number, url }
//   system.landed      { via: "merge" | "pull_request", branch, hq_sha, head_before, head_after, overruled: Finding[], note?, url?, merge_commit?, removed? }

// src/validate/shakedown-check.ts
export type Finding = { n: number; severity: "blocking" | "note" | null; title: string; where: string[]; what: string; implications: string; waysForward: string[]; recommended: string };

// src/config/schema.ts
export function landingSettings(config: NexusConfig): { via: "merge" | "pull_request"; branch: string; remote: string; pollMs: number };

// src/core/git.ts (g.git) — read-only calls only
revParse(ref: string): string;                       // throws when the ref does not exist
isAncestor(ancestor: string, descendant: string): boolean;

// src/server/commands/planets.ts
export type PlanetState = { planetId: string; streamId: string; holdsCargo: boolean; delivered: boolean; /* … */ };
export function planetState(g: Galaxy, planetId: string): PlanetState;

// src/server/commands/traffic.ts
export function stopCovering(g: Galaxy, place: { systemId?: string | null; planetId?: string | null; moonId?: string | null }): StopView | null;
export function stopMessage(g: Galaxy, stop: StopView): string;      // "ground stop on system '<id>' since …"

// src/server/lock.ts
export function pidAlive(pid: number, since?: string | number | null): boolean;

// src/core/words.ts
export const reasonWord: (reason: unknown) => string;                 // the shown word of a decision kind

// src/server/commands/system.ts — showSystem today
export function showSystem(g: Galaxy, systemId: string): { system: …; hq: HqView; planets: PlanetView[]; map: MapView; map_actions: MapAction[]; hq_line: string };
//   hq_line: stopped ? "ground stop" : assigned.length === 0 || halfAssigned ? mapLine(map) : `${hq.delivered} of ${hq.streams} streams delivered`
```

### Produced, in `src/server/commands/shakedown-state.ts`

```ts
export type ShakedownStatus = "none" | "ready" | "taking_in" | "suite" | "reading" | "passed" | "problems" | "suite_failed" | "galaxy_conflict" | "rejected" | "failed";
export type SuiteView = { passed: boolean; exit_code: number | null; duration_ms: number; timed_out: boolean; command: string; tail: string };
export type ShakedownView = {
  status: ShakedownStatus; stale: boolean; round: number; hq_sha: string | null; galaxy_sha: string | null;
  suite: SuiteView | null; overview: string; findings: Finding[]; check_findings: string[]; conflict: { path: string; kind: string }[];
  reason: string | null; provider: string | null; voyage_id: string | null; owner_pid: number | null; started_ts: string | null;
  /** why a shakedown cannot run now, in the owner's words; null when it can */ refusal: string | null;
};
export type LandingView = { status: "none" | "awaiting_merge" | "landed"; via: "merge" | "pull_request" | null; url: string | null; number: number | null; landed_ts: string | null; overruled: Finding[]; note: string | null };
/** The galaxy as git names it: `<branch>` when landing.via is "merge", `<remote>/<branch>` when it is "pull_request". */
export function galaxyRef(g: Galaxy): string;
export function shakedownView(g: Galaxy, systemId: string): ShakedownView;   // throws Refusal(`system '<id>' does not exist`) for an unknown system
export function landingView(g: Galaxy, systemId: string): LandingView;       // the same throw
export function shakedownLine(view: ShakedownView, landing: LandingView): string | null;   // null: the existing hq_line stands
export const SHAKEDOWN_DECISIONS: ReadonlySet<string>;                        // galaxy_conflict, shakedown_rejected, shakedown_failed, rate_limited
/** Events that set aside what a new round replies to, for the caller's transaction: `voyage.superseded` for each of the
 *  system's shakedown voyages whose status is adrift, and `decision.resolved { decision_id, outcome }` for each pending
 *  decision on the system (target_kind "system") whose kind is in SHAKEDOWN_DECISIONS. The twin of clearMapTrouble. */
export function clearShakedownTrouble(g: Galaxy, systemId: string, outcome: string): NexusEvent[];
```

**`landingView`**: `landed` when the system's status is `landed`: `via`, `url` (or null), `landed_ts` (the row's), `overruled` and `note` (or null) from the newest `system.landed`; `number` null. Else `awaiting_merge` when the row's `landing_event_id` is not null: `via: "pull_request"`, `url`, `number`, `overruled`, `note` from the newest `landing.opened`; `landed_ts` null. Else `none` with every other field null and `overruled: []`.

**`shakedownView`**, from the system's events in id order:
- **The open round.** The newest `shakedown.started` gives the newest round number (`round`; 0 when there is none). That round is *open* when no later event of the same `round` is `system.reviewed`, `shakedown.stopped` or `shakedown.rejected`. While it is open, `status` comes from the newest of its events: `shakedown.started` → `taking_in`; `galaxy.taken_in` → `suite`; `suite.ran` → `reading`. `owner_pid` and `started_ts` are the open round's `shakedown.started` payload pid and event `ts` (both null when no round is open). `hq_sha` and `galaxy_sha` are what the open round has recorded so far (`shakedown.started.hq_sha`, replaced by `galaxy.taken_in`'s two shas). While `reading`, `provider` and `voyage_id` are those of the system's newest shakedown voyage whose status is `launched` or `working` (null when none is flying).
- **Otherwise the newest closing event counts**, over all rounds, skipping every `shakedown.stopped` of kind `recalled` (a recalled round leaves what stood before it):
  - `system.reviewed` → `status` is its `result`; `round`, `hq_sha`, `galaxy_sha`, `overview`, `findings`, `voyage_id` from it;
  - `shakedown.stopped` kind `galaxy_conflict` → `galaxy_conflict`, `conflict` = its `files` (or `[]`), `round` its round;
  - `shakedown.stopped` kind `error` → `failed`, `reason` = its `reason` (or null);
  - `shakedown.rejected` → `rejected`, `check_findings` = its `findings`, `voyage_id` from it.
- **None of those:** `ready` when `refusal` is null, else `none`.
- `suite` is the newest `suite.ran` of the round the view shows (the open round, or the closing event's round), as a `SuiteView`; null when that round has none.
- Fields that do not apply are `null`, `""`, `[]` or `false`.
- **`stale`** is true only for `passed`, `problems` and `suite_failed` on a system whose status is `open`, when Fleet HQ's head (`g.git.revParse(<the row's integration_branch>)`) is not the recorded `hq_sha`, or the galaxy's head (`g.git.revParse(galaxyRef(g))`) is not the recorded `galaxy_sha`, or either cannot be resolved. For every other status, and for a system that is not open, it is false and git is not asked.
- **`refusal`**: the first of these that holds, with these exact words (`<id>` is the system id):
  1. the system's status is `landed`: `system <id> has landed`; any other status than `open`: `system <id> is not open`;
  2. no planet of the system is assigned: `system <id> has no planets yet`;
  3. a planet is assigned and has no `delivered_event_id`: `<n> of <m> streams delivered: every stream delivers before the shakedown` (n delivered, m assigned);
  4. a planet's `planetState(...).holdsCargo` is true: `<stream id> holds cargo that has not reached Fleet HQ` (the first such planet in `planets.bySystem` order);
  5. a planet has a carry voyage with status `launched` or `working`: `a transfer is under way at <stream id>`;
  6. a voyage of role `implement`, `review` or `plan` is in flight for a planet of this system: `a ship is in flight in system <id> (<voyage id>)`;
  7. a decision is pending on the system (target_kind `system`, target_id the system) whose kind is not in `SHAKEDOWN_DECISIONS`: for `main_tree_changed`, `a main-tree question is open on system <id>: answer it first`; for any other kind, `a decision is open on system <id> (<reasonWord(kind)>): answer it first`;
  8. the galaxy's head resolves and the system's `base_sha` is not an ancestor of it: `system <id> was cut from a commit the galaxy (<galaxyRef>) does not hold: merge that branch into <galaxyRef> first`. When the galaxy's ref does not resolve this rule does not refuse (the round itself fails with the reason, V1-LANDING.09). Git is asked only when rules 1–7 did not refuse;
  9. a ground stop covers the system: `stopMessage(g, stop)`;
  10. a round is open and `pidAlive(owner_pid, started_ts)` is true: `a shakedown of system <id> is under way`. An open round whose owner is dead does not refuse (the next run finishes it);
  11. the landing's status is `awaiting_merge`: `system <id> is awaiting a merge: <url>`.

**`shakedownLine(view, landing)`**, first match:
- landing `landed`: `landed <YYYY-MM-DD>` (the first ten characters of `landed_ts`);
- landing `awaiting_merge`: `awaiting merge: <url>`;
- `taking_in`: `shakedown: taking in the galaxy`; `suite`: `shakedown: running the suite`; `reading`: `shakedown: the orchestrator is reading (<provider>)`, or without the parenthesis when `provider` is null;
- `passed`: `shakedown passed: ready to land`; `problems`: `shakedown found <n> blocking problems` (`1 blocking problem` for one; n counts findings whose severity is `blocking`); `suite_failed`: `shakedown: the suite failed`; each of these three followed by ` (stale: run the shakedown again)` when `view.stale`;
- `galaxy_conflict`: `the galaxy conflicts with Fleet HQ: <n> files` (`1 file` for one);
- `rejected`: `shakedown rejected: <the first check finding>`, or `shakedown rejected` when there is none;
- `failed`: `the shakedown failed: <reason>`, with `unknown` for a null reason;
- `ready`: `ready for shakedown`; `none`: `null`.

### Produced, in `src/server/commands/system.ts`

```ts
export type SystemAction = "shakedown" | "land" | "land_anyway";
/** What the owner may do about the system's shakedown and landing now, in this order: shakedown, land, land_anyway. */
export function systemActions(g: Galaxy, systemId: string): SystemAction[];
/** Throws Refusal("system <id> has landed") when the system's status is landed; nothing otherwise (an unknown system too). */
export function refuseIfLanded(g: Galaxy, systemId: string): void;
// showSystem's result gains: shakedown: ShakedownView; landing: LandingView; system_actions: SystemAction[]
```
- `systemActions`: `[]` for an unknown system, a system that is not `open`, and under a ground stop covering it. Otherwise `shakedown` when the view's `refusal` is null; `land` when the status is `passed` and not stale; `land_anyway` when the status is `problems` and not stale. `suite_failed` never offers a landing. While awaiting a merge nothing is offered (rule 11 already refuses the shakedown; `land` and `land_anyway` are not offered either).
- `showSystem`'s `hq_line` becomes: the landing's line when the system has landed (`landed <date>`, also under a ground stop); else `ground stop` when a stop covers it; else `shakedownLine(view, landing)` when that is not null; else the line as it is computed today.

### Produced, shown words (`src/core/words.ts` and, identically, `web/src/labels.ts`)
- role `shakedown` → `shakedown`
- decision kinds: `galaxy_conflict` → `the galaxy conflicts with Fleet HQ`; `shakedown_rejected` → `shakedown rejected`; `shakedown_failed` → `shakedown failed`
- `voyageStatusWord("docked", "shakedown")` is `returned`, in both files (the page's twin of that function too)

## Constraints
- Node ≥ 22.13, TypeScript (strict, `noUncheckedIndexedAccess`), ES modules with `.js` import suffixes; tests are `node --test` `.mjs` files importing from `dist/`. `npm test` builds first.
- No SQL outside `src/db/statements.ts`; no writes in the read model (`clearShakedownTrouble` returns events and appends nothing).
- Payload fields are read defensively (a missing or mistyped field gives the neutral value, never a throw), as `map-state.ts` does with its `object(...)` helper.
- Test worlds: `worldWithStreams([{ id: "a", moons: [...] }, …])` and `landMoon` from `tests/fixtures/waterfall.mjs` build a system whose streams deliver (read the fixture and `tests/server/transfer.test.mjs` for how a planet's work reaches Fleet HQ with `sendTransfer`); `finding(n, {...})` from `tests/fixtures/shakedown.mjs` builds a `Finding`-shaped block for replies, and a `Finding` object for an event's payload can be written literally. Append the events of this piece with `append(g.db, { kind, system_id, payload })`. Every config patch must keep the roles on the `fake` provider.
- Every test world ends with the rebuild check the neighbouring tests use (`dumpProjections` equal after `rebuild`) where it appended events.
- No new dependencies. Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/server/shakedown-state.test.mjs" "tests/words-parity.test.mjs" "tests/server/map-state.test.mjs" "tests/server/survey-state.test.mjs" "tests/server/transfer.test.mjs" "tests/server/assign.test.mjs" "tests/server/traffic-reads*.test.mjs" "tests/http/transfer-commands.test.mjs"
```
The first Touch entry creates the new test file; the others prove `showSystem`'s readers still pass.

**Behavioral criteria** (each covered by a named test in `tests/server/shakedown-state.test.mjs`):
1. A system whose streams have all delivered, with nothing recorded, reads `ready`, `refusal: null`, `round: 0`, line `ready for shakedown`, actions `["shakedown"]`; `showSystem(...).hq_line` is `ready for shakedown` and carries `shakedown`, `landing`, `system_actions`.
2. One test per refusal 1–11 above: the exact words, status `none` (where nothing is recorded), no `shakedown` action. For rule 3 the line stays today's `<n> of <m> streams delivered`. For rule 7: a pending `main_tree_changed` on the system refuses; a pending `shakedown_failed` or `galaxy_conflict` does not.
3. Rule 8: a system whose `base_sha` is on a branch the galaxy does not hold is refused with the galaxy's ref in the words; with `landing.via: "pull_request"` and no such remote branch the rule does not refuse.
4. Rule 10: an open round owned by this process refuses; the same round with `owner_pid` of a process that does not exist does not.
5. The open round's stages: after `shakedown.started` the status is `taking_in`; after `galaxy.taken_in`, `suite` with both shas from it; after `suite.ran`, `reading` with the `SuiteView` filled; each with its line; `owner_pid` and `started_ts` are set; with a shakedown voyage in flight the `reading` line names its provider.
6. `system.reviewed` with result `passed`, `problems` (two blocking findings and one note → `shakedown found 2 blocking problems`; one → `1 blocking problem`) and `suite_failed`: status, overview, findings, suite, line, and the actions `["shakedown","land"]`, `["shakedown","land_anyway"]`, `["shakedown"]`.
7. Stale: after a new commit on Fleet HQ's branch, and separately after the galaxy's branch moves, a recorded `passed` reads `stale: true`, its line ends ` (stale: run the shakedown again)`, and the actions are `["shakedown"]` only. With the shas equal to the current heads it is not stale.
8. `shakedown.stopped` kind `galaxy_conflict` with two files reads `galaxy_conflict`, `conflict` of length 2, line `the galaxy conflicts with Fleet HQ: 2 files` (`1 file` for one); kind `error` reads `failed` with its reason and line `the shakedown failed: <reason>`; `shakedown.rejected` reads `rejected` with `check_findings` and line `shakedown rejected: <first>`.
9. A round ended `shakedown.stopped` kind `recalled` leaves what stood before: after a recorded `passed`, a recalled second round still reads `passed` with round 1's data; with nothing before it, `ready`.
10. A second round's result replaces the first; while the second round is open the status is the open stage, not the first round's result.
11. `landingView`: `none`; after `landing.opened`, `awaiting_merge` with url, number, overruled and note, line `awaiting merge: <url>`, no actions, refusal rule 11; after `landing.closed`, `none` again; after `system.landed`, `landed` with `via`, `landed_ts`, overruled and note, line `landed <date>` (also under a ground stop on the system), no actions, refusal rule 1.
12. Under a ground stop covering an open system: `hq_line` is `ground stop`, `systemActions` is `[]`, and the view's refusal is the stop's message when rules 1–8 pass.
13. `refuseIfLanded` throws `Refusal` with `system <id> has landed` for a landed system and returns for an open and for an unknown one.
14. `clearShakedownTrouble` returns `voyage.superseded` for an adrift shakedown voyage and `decision.resolved` with the given outcome for pending `shakedown_failed`, `galaxy_conflict`, `shakedown_rejected` and `rate_limited` decisions on the system, nothing for a pending `main_tree_changed` or for a decision on a planet, and appends nothing itself.
15. The built `dist/server/commands/shakedown-state.js` imports none of `./shakedown.js`, `./landing.js`, `./system.js`, `../dispatch.js`.
16. Shown words: `roleWord("shakedown")`, `reasonWord` of the three decision kinds, and `voyageStatusWord("docked", "shakedown") === "returned"`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not run, record or resume a shakedown; do not land; do not write `shakedown.ts` or `landing.ts`.
- Do not call `refuseIfLanded` from any command (V1-LANDING.10 places it).
- Do not add the reads to the snapshot, the HTTP commands or the CLI (V1-LANDING.13), or to the page (V1-LANDING.14).
- Do not add statements, reducers or migrations.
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

### A1 — 2026-12-10 — accepted deviation
- **Original sha256**: 5343ae8ea0849af23a160f8130f5dabcecd1e3b98dcfd7e20ea3b513f1a4cd08
- **Verdict ref**: FIX verdict on V1-LANDING.08, lanes-reviewer, first review
- **Deviation**: a `system.reviewed` whose `result` is missing or is not one of `passed`, `problems`, `suite_failed` reads as status `suite_failed`.
- **Reason accepted**: the spec asks for a neutral value and never a throw; `suite_failed` is the one recorded status that never offers a landing and still offers running the shakedown again.
- **Affected paths**: `src/server/commands/shakedown-state.ts`
- **Acceptance criteria**: unchanged

### A2 — 2026-12-10 — accepted deviation
- **Original sha256**: 5343ae8ea0849af23a160f8130f5dabcecd1e3b98dcfd7e20ea3b513f1a4cd08
- **Verdict ref**: FIX verdict on V1-LANDING.08, lanes-reviewer, first review
- **Deviation**: `shakedownView` calls `landingView`, so `events.shakedownBySystem` is read twice per view and three times per `showSystem`.
- **Reason accepted**: neutral; the reads are in-process and the spec limits only git calls. V1-LANDING.13 may pass the events in if the snapshot shows a cost.
- **Affected paths**: `src/server/commands/shakedown-state.ts`, `src/server/commands/system.ts`
- **Acceptance criteria**: unchanged
