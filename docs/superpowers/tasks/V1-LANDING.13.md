# TASK: shakedown-commands

## Meta
- **Task ID**: V1-LANDING.13
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.08, V1-LANDING.09, V1-LANDING.10, V1-LANDING.11
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The owner can run and read a shakedown and land a system from the terminal and over HTTP, and the snapshot carries what the page will need: three HTTP commands, three CLI commands with their printed lines and exit codes, and the new snapshot fields.

## Context
Design: `docs/superpowers/specs/2026-12-10-v1-landing-design.md` §7 (commands), §10 (reads). A **shakedown** is the trial of a whole system once every stream has delivered; the owner then **lands** the system in the galaxy (by merge, or by a pull request that is merged elsewhere). The server functions exist (`runShakedown`, `showShakedown`, `landSystem`); this task only exposes them. `showSystem` already returns `shakedown`, `landing`, `system_actions` and the right `hq_line`.

Decisions the code cannot tell you:
- A shakedown takes minutes (the suite). Over HTTP it answers as a drawing does: `202 { voyageId }` once the round has started, `200 { result }` when the run ended without starting one (it only recorded a reading that had come back, or it failed before the round began). `runShakedown` reports the start through `onStarted(round)`; the id handed to the runner is the label `` `${systemId}/shakedown/${round}` ``.
- A person never reads a stored identifier: every reason printed goes through `reasonWord` from `src/core/words.ts`. `--json` prints the result object unchanged.
- The snapshot is read on every page refresh. Add no git call and no process to it beyond what `showSystem` already does.

Vocabulary for anything a person reads: Fleet HQ **runs** a shakedown; it **passes**, **finds problems** or **fails**; the owner **lands** a system and may **overrule** findings with a note. Never review, inspect, audit, customs, clear, hold, pause or freeze. `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs`).

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/shakedown-commands.test.mjs` | create | criteria 1–5 |
| `tests/cli/shakedown.test.mjs` | create | criteria 6–11 |
| `src/server/http/commands.ts` | modify | the three commands |
| `src/cli/run.ts` | modify | the three commands, the usage text |
| `src/cli/format.ts` | modify | the printed lines, if you keep them out of `run.ts` |
| `src/server/commands/query.ts` | modify | the snapshot fields |

### Do NOT touch
- `src/server/commands/**` other than `query.ts`, `src/server/hosting.ts`, `src/server/suite.ts`, `src/server/scheduler/**` — consume them as they are. If a read or a field you need is missing, STOP and report BLOCKED naming it.
- `src/server/dispatch.ts`, `src/core/git.ts`, `src/validate/**`, `src/db/migrations/**`, `src/server/lock.ts`, `src/server/http/auth.ts` — security-routed
- `src/db/statements.ts`, `src/db/reducers/**`, `src/core/words.ts`
- `web/**` — V1-LANDING.14
- Every existing test, `tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`. They must keep passing unchanged. If an existing test deep-compares a snapshot system and fails on the new keys, STOP and report BLOCKED naming the file and line.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/server/commands/shakedown.ts
export type ShakedownResult =
  | { outcome: "passed" | "problems" | "suite_failed"; round: number; voyageId: string; suite: SuiteView; overview: string; findings: Finding[] }
  | { outcome: "galaxy_conflict"; round: number; files: { path: string; kind: string }[]; decisionId: number }
  | { outcome: "rejected"; round: number; voyageId: string; findings: string[]; decision: boolean }
  | { outcome: "failed" | "recalled" | "out_of_fuel"; round: number; reason: string }      // reason: a sentence, or a stored identifier (word it with reasonWord)
  | { outcome: "tree_question"; round: number; voyageId: string; decisionId: number };
export type ShakedownInput = { systemId: string; provider?: string; override?: boolean; signal?: AbortSignal;
  onEvent?: (e: AgentEvent) => void; onStarted?: (round: number) => void; /* … */ };
export async function runShakedown(g: Galaxy, input: ShakedownInput): Promise<ShakedownResult>;
export function showShakedown(g: Galaxy, systemId: string): string;    // the newest recorded shakedown as text; throws Refusal when there is none

// src/server/commands/shakedown-state.ts
export type SuiteView = { passed: boolean; exit_code: number | null; duration_ms: number; timed_out: boolean; command: string; tail: string };
export type ShakedownView = { status: ShakedownStatus; stale: boolean; round: number; suite: SuiteView | null; findings: Finding[]; refusal: string | null; /* … */ };
export type LandingView = { status: "none" | "awaiting_merge" | "landed"; via: "merge" | "pull_request" | null; url: string | null; number: number | null; landed_ts: string | null; overruled: Finding[]; note: string | null };

// src/validate/shakedown-check.ts
export type Finding = { n: number; severity: "blocking" | "note" | null; title: string; where: string[]; what: string; implications: string; waysForward: string[]; recommended: string };

// src/server/commands/landing.ts
export type LandResult =
  | { outcome: "landed"; systemId: string; via: "merge" | "pull_request"; branch: string; sha: string; overruled: number; removed: string[]; pull?: string[] }
  | { outcome: "awaiting_merge"; systemId: string; url: string; number: number }
  | { outcome: "closed"; systemId: string; url: string };
export async function landSystem(g: Galaxy, input: { systemId: string; overrule?: boolean; note?: string }): Promise<LandResult>;

// src/server/commands/system.ts
export type SystemAction = "shakedown" | "land" | "land_anyway" | "check_landing";
export function showSystem(g: Galaxy, systemId: string): { system: …; hq: HqView; planets: PlanetView[]; map: MapView; map_actions: MapAction[];
  shakedown: ShakedownView; landing: LandingView; system_actions: SystemAction[]; hq_line: string };

// src/config/schema.ts
export function landingSettings(config: NexusConfig): { via: "merge" | "pull_request"; branch: string; remote: string; pollMs: number };

// src/core/words.ts
export const reasonWord: (reason: unknown) => string;

// src/server/http/commands.ts today — a drawing, the model for shakedown.run:
//   "map.draw": { fields: { systemId: s(), provider: s(true), override: boolean(true) },
//     run: (g, runner, i) => runner.start(i["systemId"] as string, ({ signal, onLaunched }) => drawMap(g, { …, signal, onLaunched })) },
//   and runCommand turns a launched answer into 202 { voyageId } for the names listed there, else 200 { result }.
// src/cli/run.ts today — "map draw" (interruptible, lines, exit code), "map show" (--out) are the models.
// src/server/commands/query.ts today — each snapshot system is
//   { ...shown.system, hq, planets, map, map_actions, hq_line, waiting_on_fuel }
//   and `waiting_on_fuel` asks the limiter for the role "map" only when a drawing is on offer.
```

### Produced

**HTTP** (`COMMANDS` in `src/server/http/commands.ts`):
- `shakedown.run { systemId, provider?, override? }` → started through the runner with `onStarted: (round) => onLaunched(`${systemId}/shakedown/${round}`)`; `202 { voyageId }` when a round started, `200 { result: ShakedownResult }` otherwise.
- `shakedown.show { systemId }` → `200 { result: { text } }`.
- `system.land { systemId, overrule?, note? }` → `200 { result: LandResult }`. `overrule` is a boolean, `note` a string; `overrule: true` without a non-empty `note` is the server function's own refusal (409).
- A `Refusal` is 409 with its message (and `details` when it has them), as for every command.

**CLI** (`src/cli/run.ts`; add the three lines to the usage text beside the map's; `shakedown` joins the list of known first words):
- `nexus shakedown run <system-id> [--provider <p>] [--override] [--quiet]` — interruptible like `map draw`; `--refuel` is refused with `a shakedown never refuels`. Exit 0 on `passed`, 1 on `failed`, 2 on every other outcome. Lines (`<system>` is the system id):
  - `passed`: `shakedown passed for <system>: suite green in <n> s, <k> notes` (`<n>` = the suite's `duration_ms` rounded to whole seconds, at least 1; `<k>` = findings whose severity is not `blocking`), then one `  - [note] <title> (<where joined by ", ">)` line per finding (no parentheses when `where` is empty);
  - `problems`: `shakedown found <n> blocking problems for <system>:` (`1 blocking problem`), then one `  - [blocking] <title> (<where>)` line per blocking finding, then the notes as above;
  - `suite_failed`: `shakedown: the suite failed for <system> (exit <code>)` (`(timed out)` when `timed_out`; `(no exit code)` when the code is null), then the last 20 lines of the suite's `tail`;
  - `galaxy_conflict`: `the galaxy conflicts with Fleet HQ: <n> files` (`1 file`), one `  - <path> (<kind>)` line each, then `a decision is open on the system`;
  - `rejected`: `shakedown rejected:`, one `  - <finding>` line each, and `a decision is open on the system` when `decision` is true;
  - `failed`: `the shakedown failed: <reasonWord(reason)>`;
  - `recalled`: `recalled: <reasonWord(reason)>`;
  - `out_of_fuel`: `out of fuel: the shakedown carries on after the reset`;
  - `tree_question`: `the reading is back, but the main tree changed: nexus decision answer <decisionId> --mine | --not-mine`.
- `nexus shakedown show <system-id> [--out <path>]` — prints `showShakedown`'s text. With `--out` it writes the text to the path and prints `shakedown written to <path>`; when the path is inside the repository (`g.repoRoot`), it first appends `{ kind: "tree.written", payload: { paths: [<the path relative to the repository, forward slashes>] } }` so that a voyage in flight does not ask about the file.
- `nexus system land <system-id> [--overrule --note <text>]` — `--overrule` without `--note` (or with an empty one) exits 2 with `give --note with --overrule`, before the server is asked. Lines and exit codes:
  - `landed` by merge: `landed <system-id> in <branch> at <sha7>`, exit 0;
  - `landed` by pull request: `landed <system-id> in <branch> at <sha7>: the pull request was merged`, then, when `pull` is not empty, `remove these before pulling:` and one `  <path>` line each; exit 0;
  - `awaiting_merge`: `opened <url>: awaiting merge`, exit 0;
  - `closed`: `the pull request was closed without a merge (<url>): system <system-id> is open again`, exit 2.
  `--overrule` is a new boolean option.

**Snapshot** (`src/server/commands/query.ts`):
- each system also carries `shakedown: ShakedownView`, `landing: LandingView`, `system_actions: SystemAction[]`, taken from `showSystem`; the `Snapshot` type says so;
- `snapshot.landing: { via, branch, remote }` from `landingSettings(g.config)`;
- `waiting_on_fuel` (and with it the `waiting on <provider> fuel` line): unchanged for a drawing; in addition, when no drawing is on offer, the rung is `highways` (`effectiveRung(g.config.automation.level)` from `src/server/scheduler/plan.ts`), `shown.shakedown.status === "ready"` and `shown.system_actions` includes `"shakedown"`, ask `chooseProvider(g, { role: "shakedown", tier: null, mayRefuel: false })` the same way.
- `snapshot.roles.shakedown` exists already; a test pins it.

## Constraints
- No new dependency. No SQL outside `src/db/statements.ts`.
- The CLI's lines are built by pure functions (given a result, return lines), as `mapLines` is, so they can be tested without a process.
- `--json` prints the result object and nothing else on stdout, as for every command.
- HTTP field validation uses the helpers the file already has (`s()`, `boolean()`); no hand-rolled checks.
- Tests pin `c.roles` to fake providers (`deliveredWorld` from `tests/fixtures/shakedown.mjs` does) and use `scriptShakedown` / `shakedownReply` / `finding` / `GREEN_SUITE` / `RED_SUITE` from that fixture. A child `nexus` process needs `NEXUS_FAKE_SCRIPTS` (see `tests/cli/map.test.mjs`).
- A pull request in a test: an in-process test sets `w.g.hosting` to a stand-in `{ available, findPullRequest, openPullRequest, pullRequest }` with a local bare repository as `origin`, as `tests/server/landing-pr.test.mjs` does (copy what you need; do not import from another test). A child process cannot be given a stand-in, so the CLI's pull-request lines are tested through the pure line functions only.

## Acceptance

### Test command
```
npm test -- "tests/http/shakedown-commands.test.mjs" "tests/cli/shakedown.test.mjs"
```
`tests/http/shakedown-commands.test.mjs` is the first Touch entry and is created by this task.

### Behavioral criteria
1. `POST shakedown.run` on a delivered system answers 202 with a `voyageId` of the form `<system-id>/shakedown/1`, and the round ends recorded (`system.reviewed` in the log) without another request; on a system whose streams have not delivered it answers 409 with the refusal's message; an unknown field or a missing `systemId` answers 400.
2. `POST shakedown.show` answers 200 with the text after a recorded shakedown and 409 before one.
3. `POST system.land` on a passed system answers 200 with `outcome: "landed"`, and the galaxy's branch is at Fleet HQ's head; on a system with blocking findings it answers 409 without `overrule`, 409 with `overrule: true` and no note, and 200 with both; a second landing answers 409.
4. The snapshot's system carries `shakedown`, `landing` and `system_actions` equal to `showSystem`'s, for a system that is ready, one that passed, one awaiting a merge and one that has landed; `snapshot.landing` equals `{ via, branch, remote }` of the config; `snapshot.roles.shakedown` is the configured order.
5. `waiting_on_fuel` names the shakedown's provider, and `hq_line` reads `waiting on <provider> fuel`, for a ready system at `highways` whose pool is low; it is null at `roundabout`, and null for a system that passed.
6. `nexus shakedown run <id>` on a delivered system prints the `passed` line and exits 0; with a script that finds one blocking problem it prints the `problems` lines and exits 2; with a red suite it prints the `suite_failed` line and the tail and exits 2; on a refused system it prints the refusal and exits 2; `--refuel` exits 2 with `a shakedown never refuels`.
7. The line function gives the exact lines above for each of the nine outcomes, including singular and plural, a null exit code, a timed-out suite, a finding with no `where`, and a `failed` reason that is a stored identifier (`backend_failure` prints without an underscore).
8. `nexus shakedown show <id>` prints the text; `--out <path>` inside the repository writes the file, prints `shakedown written to <path>` and leaves one `tree.written` naming the relative path; `--out` to a path outside the repository writes the file and no event.
9. `nexus system land <id>` on a passed system prints `landed <id> in main at <sha7>` and exits 0; `--overrule` without `--note` exits 2 with `give --note with --overrule` and writes nothing; with both, on a system with blocking findings, it lands.
10. The line function for a landing gives the exact lines above for a merge, a merged pull request with and without `pull` files, `awaiting_merge` and `closed`.
11. `--json` on `shakedown run` and on `system land` prints exactly the result object.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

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
