# TASK: transfer-commands-cli-and-planet-reads

## Meta
- **Task ID**: V1-TRANSFERS.08
- **Parent plan**: docs/superpowers/plans/2026-11-28-v1-transfers.md
- **Depends on**: V1-TRANSFERS.04, V1-TRANSFERS.05, V1-TRANSFERS.06, V1-TRANSFERS.07
- **Estimated scope**: L
- **Model hint**: terra

## Objective
A transfer and a supply run can be sent over HTTP and from the CLI, `nexus planet assign` can state a stream's dependencies, and every read (the Bridge snapshot, `nexus system show`, `nexus status`) reports each planet's stage in the waterfall, its state in words and the actions on offer, plus how much of the system's work is at Fleet HQ.

## Context
Nexus now carries a planet's finished work to Fleet HQ (`sendTransfer`) and supplies a dependent planet from Fleet HQ (`sendSupplies`); the scheduler does both by itself at the rungs `verdicts` and `roundabout`. At `manual` the owner does every step, so the two commands must be reachable by hand, and at every rung the owner must be able to see the waterfall: which planets run now, which wait, and on what (design `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` §5, §7). All the decisions are already computed by `src/server/commands/planets.ts`; this task only exposes them. The page (task .09) will read the new snapshot fields and computes nothing itself, so the snapshot must carry everything.

Decisions already made, not to be relitigated: command names are fixed (`transfer.send`, `supplies.send`); a transfer ship belongs to Fleet HQ's own fleet `hq`, which is not a provider, so it has no pool and must not appear in `snapshot.pools`; both commands are synchronous like `cargo.dock` (HTTP 200 with the result, never 202). The CLI today cannot state a stream's dependencies at all (`assignPlanet` accepts `dependsOn`, the HTTP command passes it, the CLI does not): this task adds the flag.

"Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/transfer-commands.test.mjs` | create | criteria 1 to 6 |
| `tests/cli/transfer.test.mjs` | create | criteria 7 to 10 |
| `src/server/http/commands.ts` | modify | the two commands |
| `src/cli/run.ts` | modify | two commands, `--depends-on`, usage text, `system show` and `status` output |
| `src/cli/format.ts` | modify | add `waterfallLines`; change nothing that exists |
| `src/server/commands/query.ts` | modify | snapshot fields and types |
| `src/server/commands/system.ts` | modify | `showSystem` returns the same per-planet fields and `hq` |

### Do NOT touch
- `src/server/commands/planets.ts`, `transfer.ts`, `reconcile.ts`, `delivery.ts`, `dock.ts`, `assign.ts`, `deps.ts` — owned by tasks V1-TRANSFERS.04, .05, .06 (merged); read and call them
- `src/server/scheduler/**` — owned by task V1-TRANSFERS.07 (merged)
- `src/db/**`, `src/core/**`, `src/validate/**` — owned by tasks .01, .02, .03
- `web/**`, `tests/http/page-*.test.mjs` — owned by task V1-TRANSFERS.09
- `tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`, `tests/cli/cli.test.mjs` — read and import; if an existing test fails because of a new snapshot field or output line, STOP and report it instead of editing the test
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, consumed unchanged:

```ts
// src/server/commands/planets.ts
export type PlanetAction = "transfer" | "supply";
export type PlanetWait = { stream: string; reason: "unknown_stream" | "nothing_delivered" | "work_outstanding" | "cargo_waiting" };
export type PlanetState = {
  planetId: string; streamId: string; moons: { assigned: number; settled: number };
  holdsCargo: boolean; cargoUnits: number; cargoReady: boolean; delivered: boolean;
  waitingOn: PlanetWait[]; supplyDue: boolean;
  reconciling: { taskId: string; files: number } | null;
  adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null;
  line: string;
};
export function planetState(g: Galaxy, planetId: string): PlanetState;      // throws Refusal for an unknown or a barren planet
export function planetActions(g: Galaxy, planetId: string): PlanetAction[];
export function systemStages(g: Galaxy, systemId: string): { planetId: string; stage: number | null; blocked: string | null }[]; // assigned planets only, orbit order

// src/server/commands/transfer.ts — synchronous
export type TransferResult =
  | { outcome: "docked"; voyageId: string; mergeSha: string }
  | { outcome: "already"; voyageId: null }
  | { outcome: "turned_back"; voyageId: string; taskId: string }
  | { outcome: "adrift"; voyageId: string; reason: string };
export function sendTransfer(g: Galaxy, input: { planetId: string }): TransferResult;  // throws Refusal when not on offer
export function sendSupplies(g: Galaxy, input: { planetId: string }): TransferResult;

// src/server/commands/assign.ts
export function assignPlanet(g: Galaxy, input: { systemId: string; streamId: string; mission: string; territory: string[]; dependsOn?: string[]; planetName?: string }): { planetId: string; branch: string; worktree: string; discovered: boolean };

// src/server/commands/system.ts (today)
export function showSystem(g: Galaxy, systemId: string): { system: Row; planets: (Row & { moons: Row[] })[] };

// src/server/http/commands.ts — the table entry pattern, e.g.
// "cargo.dock": { fields: { taskId: s() }, run: (g, _r, i) => dockCargo(g, i as Parameters<typeof dockCargo>[1]) },
// runCommand answers 200 { result } for every command except delivery.send and customs.send; errorResponse maps Refusal to 409.

// src/server/commands/query.ts (today): snapshot(), Snapshot, VoyageView, voyageRows(voyages, assignmentEvents, ctx, ships)
// statements (existing): "voyages.carryByPlanet" (every carry voyage of a planet, oldest first), "events.byVoyage"
// a planet row has: id, name, stream_id, body_status ('barren'|'assigned'|'settled'), delivered_event_id, ...
```

Produced:

```ts
// src/server/http/commands.ts — two entries
"transfer.send": { fields: { planetId: s() }, ... }   // -> sendTransfer
"supplies.send": { fields: { planetId: s() }, ... }   // -> sendSupplies

// src/server/commands/system.ts
export type PlanetView = Row & { moons: Row[] } & (
  | { stage: number | null; blocked: string | null; state: PlanetState; actions: PlanetAction[] }   // an assigned planet
  | { stage?: undefined }                                                                            // a barren planet: none of the four keys
);
export type HqView = { delivered: number; streams: number };  // streams: assigned planets; delivered: of those, delivered_event_id !== null
export function showSystem(g: Galaxy, systemId: string): { system: Row; hq: HqView; planets: PlanetView[] };

// src/server/commands/query.ts
// Snapshot["systems"][n] gains `hq: HqView`; its planets are PlanetView (so each assigned planet carries stage, blocked, state, actions).
// VoyageView gains `direction: "hq" | "planet" | null` (the row's column; null for every voyage that is not a carry voyage).
// snapshot.voyages additionally lists every carry voyage of every assigned planet (after that planet's moons' voyages),
//   each with owner: null, refuel_for: null, cargo parsed, ship filled from the fleet as for any voyage.

// src/cli/format.ts
/** One line per assigned planet of a shown system, then the Fleet HQ line; barren planets are not listed. */
export function waterfallLines(shown: { hq: HqView; planets: PlanetView[] }): string[];
// "Stage 1  Hyperion  cart-api  delivered to Fleet HQ"         -> `Stage ${stage}  ${name}  ${stream_id}  ${state.line}`
// "Blocked  Themis  reports  unknown stream 'billing'"         -> `Blocked  ${name}  ${stream_id}  ${blocked}`   (stage === null)
// "Fleet HQ: 2 of 4 streams delivered"                          -> last line, always present
// Planets in the order given (orbit order); two spaces between columns; no padding.
```

CLI (`src/cli/run.ts`):

```text
planet assign <system-id> --stream <id> [--mission <m>] [--territory <glob>]... [--depends-on <stream>]... [--planet <name>]
transfer send <planet-id>                carry the planet's cargo to Fleet HQ
supplies send <planet-id>                carry what the planet depends on from Fleet HQ to it

--depends-on may be repeated; its values are passed to assignPlanet as dependsOn.

Human output of both send commands, by outcome (with --json the TransferResult is printed, as for every command):
  docked, transfer   ->  transfer <voyage-id> docked at Fleet HQ
  docked, supplies   ->  supplies <voyage-id> arrived at <planet name>
  already, transfer  ->  nothing left to carry: already at Fleet HQ
  already, supplies  ->  nothing left to carry: <planet name> already holds it
  turned_back        ->  turned back: conflict — reconciliation task <task-id> assigned
  adrift             ->  transfer ship adrift: <reason>
All four outcomes exit 0. A Refusal exits 2 with its message, as for every command.

system show <system-id>   prints, after the existing lines, the waterfallLines of the system.
status [<system-id>]      prints, after the existing table, for each system shown: a blank line, the system id, then its waterfallLines.
The existing lines of both commands stay exactly as they are. "transfer" and "supplies" join the list of known first words.
```

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` `.mjs` files importing from `dist/`. `npm test` builds first; never run two `npm test` at once in one tree.
- The snapshot and `showSystem` compute nothing themselves: stage, state and actions come from `systemStages`, `planetState` and `planetActions`. No git in any read.
- `snapshot.pools` is built from the configured providers and must stay that way: no `hq` entry.
- No SQL outside `src/db/statements.ts`; this task needs no new statement.
- Existing snapshot fields, their order and the existing human output stay unchanged; only additions.
- A CLI test runs `nexus` in a child process (see `tests/cli/cli.test.mjs`): the child reads the fake provider's scripts from `NEXUS_FAKE_SCRIPTS`, and the environment the test runner sets (`NEXUS_NO_REAL_ADAPTERS`) must be passed on (`{ ...process.env, ... }`). Pass `--provider fake` to `delivery send` and `customs send` as that file does.
- Vocabulary: a planet is never "finished", "closed" or "adrift" (the ship is adrift). Do not use the words `freighter` or `carrier`.
- No new dependencies.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/http/transfer-commands.test.mjs" "tests/cli/transfer.test.mjs"
```
The first two Touch entries create these tests. Before the change the command must fail: confirm the two files do not exist yet (a path that matches no file does not fail `node --test`).

**Behavioral criteria** (1 to 6 in `tests/http/transfer-commands.test.mjs`, using `worldWithStreams` / `landMoon` from `tests/fixtures/waterfall.mjs` and `runCommand` / `errorResponse` from `dist/server/http/commands.js`; 7 to 10 in `tests/cli/transfer.test.mjs`):
1. `runCommand(w.g, {}, "transfer.send", { planetId })` for a planet with ready cargo answers `{ status: 200, body: { result: { outcome: "docked", voyageId, mergeSha } } }`; `supplies.send` for a dependent planet whose dependencies have arrived answers 200 with `outcome: "docked"`.
2. A body with an unknown field, and one without `planetId`, throw `BadRequest`; `transfer.send` for a planet with no cargo throws a Refusal that `errorResponse` maps to status 409 with the command's own message.
3. Snapshot, world A, B, C (C depends on A and B), one moon each, A's moon landed and transferred: the three planets carry `stage` 1, 1, 2 and `blocked: null`; A's `state.line` is `delivered to Fleet HQ` and `actions` is `[]`; after B's moon lands, B's `actions` is `["transfer"]` and `state.cargoReady` is true; C's `state.waitingOn` names stream B. The system's `hq` is `{ delivered: 1, streams: 3 }`.
4. Snapshot: a barren planet has none of the keys `stage`, `blocked`, `state`, `actions`; a planet depending on a stream no planet carries has `stage: null` and `blocked: "unknown stream '<id>'"`.
5. Snapshot: the carry voyage of A's transfer is in `snapshot.voyages` with `direction: "hq"`, `status: "docked"`, `owner: null`, a `cargo` label object and `ship.faction === "hq"`; every delivery voyage in it has `direction: null`; `snapshot.fleet` contains a ship with `fleet: "hq"`; `snapshot.pools` has no entry whose `provider` is `"hq"`.
6. `showSystem` returns the same `hq` and the same per-planet `stage`, `blocked`, `state` and `actions` as the snapshot does for that system; `waterfallLines` on it gives, for the world of criterion 3 after B's moon landed, exactly `Stage 1  <A's planet name>  A  delivered to Fleet HQ`, `Stage 1  <B's planet name>  B  cargo ready for transfer`, `Stage 2  <C's planet name>  C  waiting on stream B`, `Fleet HQ: 1 of 3 streams delivered`; and a `Blocked  …` line for a planet with an unknown dependency.
7. CLI, built entirely through `nexus` in a fresh repo as the first test of `tests/cli/cli.test.mjs` does: `planet assign … --stream A`, `planet assign … --stream C --depends-on A` (the JSON result's planet then shows `depends_on` `["A"]` in `system show --json`); after A's moon is landed with `delivery send`, `customs send`, `cargo dock`: `transfer send <A's planet id>` exits 0 and prints `transfer <voyage-id> docked at Fleet HQ`; `supplies send <C's planet id>` exits 0 and prints `supplies <voyage-id> arrived at <C's planet name>`.
8. CLI: `transfer send` for a planet with no cargo exits 2 with the refusal on stderr and nothing on stdout; `transfer send` with no planet id is a usage error (exit 1); `transfer send <id> --json` prints the `TransferResult` as JSON.
9. CLI: `system show <system-id>` still prints its existing lines and then the stage lines and the `Fleet HQ: … streams delivered` line; `status` prints its existing table and then, per system, the system id and the same lines.
10. CLI: `nexus --help` lists `transfer send <planet-id>`, `supplies send <planet-id>` and `--depends-on`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not change the page (`web/**`) or its types; task .09 does that.
- Do not add a command to answer or resolve a planet's decision: sending again is the reply.
- Do not change `planetState`, `planetActions`, `systemStages`, `sendTransfer` or `sendSupplies`.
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

### A1 — 2026-11-29 — accepted deviation
- **Original sha256**: a3e9847ee599a57899fd10afc96466d06e2a54653e2d046970c7acae2921b920
- **Verdict ref**: FIX (round 0), V1-TRANSFERS.08, lanes-reviewer
- **Deviation**: `VoyageView` in `src/server/commands/query.ts` was module-private and is now exported.
- **Reason accepted**: additive; the spec names the type as a produced interface and nothing else changes.
- **Affected paths**: src/server/commands/query.ts
- **Acceptance criteria**: unchanged

### A2 — 2026-11-29 — accepted deviation
- **Original sha256**: a3e9847ee599a57899fd10afc96466d06e2a54653e2d046970c7acae2921b920
- **Verdict ref**: FIX (round 0), V1-TRANSFERS.08, lanes-reviewer
- **Deviation**: `VoyageView.direction` is set from the row's column only when `role === "carry"` (and the value is `hq` or `planet`); otherwise null.
- **Reason accepted**: this is the spec's own wording ("null for every voyage that is not a carry voyage"); for every row it equals the raw column.
- **Affected paths**: src/server/commands/query.ts
- **Acceptance criteria**: unchanged

### A3 — 2026-11-29 — accepted deviation
- **Original sha256**: a3e9847ee599a57899fd10afc96466d06e2a54653e2d046970c7acae2921b920
- **Verdict ref**: FIX (round 0), V1-TRANSFERS.08, lanes-reviewer
- **Deviation**: (a) criterion 8's `--json` case asserts that stdout parses as JSON with `outcome: "docked"`, not the whole `TransferResult`; (b) criterion 3 asserts C's `state.waitingOn` (stream B) before B's moon lands, and after it lands asserts C's line `waiting on stream B` plus equality of `state` between `showSystem` and the snapshot.
- **Reason accepted**: both assertions fail under mutation (`--json` ignored; `waitingOn` emptied). Criterion 3's sentence does not fix the moment for C, and C waits on B at both moments.
- **Affected paths**: tests/cli/transfer.test.mjs, tests/http/transfer-commands.test.mjs
- **Acceptance criteria**: unchanged
