# TASK: survey-http-cli-snapshot

## Meta
- **Task ID**: V1-SURVEYS.11
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: V1-SURVEYS.08, V1-SURVEYS.09
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The owner can send a survey, amend a planet and answer a planet's main-tree question over HTTP and from the CLI, and the snapshot reports each planet's survey, the `plan` role and the survey voyages.

## Context
Surveys exist as server functions (design: `docs/superpowers/specs/2026-11-29-v1-planning-design.md`): `sendSurvey` flies a survey ship for a planet and records what it charted; `amendPlanet` changes a planet's mission, territory and where its tasks come from; `answerQuestion` answers any main-tree question (a planet's goes to the survey, every other to `answerDecision` unchanged); `showSystem` already carries each planet's `survey` and its `actions` may hold `"survey"`. None of this is reachable from outside the process yet: this task wires it into the HTTP command table, the CLI and the snapshot, changing no behaviour underneath. Command names follow the project rule "named after what moves": `survey.send`, never "plan the planet". "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary: a survey ship **surveys** a planet and **charts** its moons. The words `freighter` and `carrier` must not appear in anything this task adds (`tests/wording.test.mjs`).

Work in short steps. While iterating run only the two new test files; run the full acceptance command once at the end.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/survey-commands.test.mjs` | create | HTTP and snapshot criteria |
| `tests/cli/survey.test.mjs` | create | CLI criteria |
| `src/server/http/commands.ts` | modify | the command table, `strings`, the 202 rule |
| `src/cli/run.ts` | modify | usage, `survey send`, `planet amend`, flags, `decision answer` |
| `src/server/commands/query.ts` | modify | snapshot: `roles.plan`, `pools`, `plan` voyages |
| `src/server/commands/config.ts` | modify | `setRoleOrder` accepts `plan` |
| `tests/http/reads.test.mjs` | modify | one assertion, see Constraints |
| `tests/http/commands.test.mjs` | modify | repair only, if it fails |
| `tests/http/commands-automation.test.mjs` | modify | repair only, if it fails |
| `tests/http/transfer-commands.test.mjs` | modify | repair only, if it fails |
| `tests/http/reads-ships.test.mjs` | modify | repair only, if it fails |
| `tests/cli/cli.test.mjs` | modify | repair only, if it fails |
| `tests/server/query-fuel.test.mjs` | modify | repair only, if it fails |

### Do NOT touch
- `src/server/commands/survey.ts`, `src/server/commands/answer.ts`, `src/server/commands/assign.ts`, `src/server/commands/planets.ts`, `src/server/commands/system.ts`, `src/server/commands/survey-state.ts`, `src/server/commands/decision.ts` — landed; read them, do not change them
- `src/server/scheduler/**` — task V1-SURVEYS.10 (in flight)
- `src/server/http/server.ts`, `src/server/http/runner.ts`, `src/server/http/auth.ts` — not needed; `auth.ts` is security-routed
- `src/cli/format.ts`, `src/cli/main.ts` — not needed
- `web/**`, `tests/http/page-*.test.mjs` — task 12
- `src/config/**`, `src/db/**`, `src/providers/**`, `src/server/limiter/**` — landed tasks
- `tests/fixtures/**`, `tests/http/helpers.mjs` — shared; import from them, do not edit them
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces

Existing, consumed unchanged:

```ts
// src/server/commands/survey.ts
export type SurveyResult =
  | { outcome: "charted"; voyageId: string; tasks: string[]; overviewPath: string; flew: boolean }
  | { outcome: "rejected"; voyageId: string; kind: "check" | "concerns"; findings: string[]; decision: boolean }
  | { outcome: "tree_question"; voyageId: string; decisionId: number }
  | { outcome: "out_of_fuel" | "recalled" | "adrift"; voyageId: string; reason: string };
export async function sendSurvey(g: Galaxy, input: {
  planetId: string; provider?: string; override?: boolean; surveyScript?: string;
  onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; onLaunched?: (voyageId: string) => void;
  timeoutMs?: number; recallPollMs?: number;
}): Promise<SurveyResult>;
// throws Refusal (before any launch) when no survey can be sent; a fuel hold is a Refusal whose details are { provider, reason, until, can_refuel: null }

// src/server/commands/answer.ts
export function answerQuestion(g: Galaxy, input: { decisionId: number; answer: "mine" | "not_mine" }): { moonStatus: MoonStatus | null; parked: boolean; survey?: SurveyResult };
// a planet's question: moonStatus null, parked false, survey set; every other: exactly what answerDecision returns

// src/server/commands/assign.ts
export function assignPlanet(g: Galaxy, input: { systemId: string; streamId: string; mission: string; territory: string[]; dependsOn?: string[]; planetName?: string; byHand?: boolean }): { planetId: string; branch: string; /* … */ };
export function amendPlanet(g: Galaxy, input: { planetId: string; mission?: string; territory?: string[]; tasksFrom?: "survey" | "hand" }): { planetId: string; mission: string; territory: string[]; tasksFrom: "survey" | "hand" };

// src/server/commands/system.ts — each assigned planet of showSystem(...).planets already has
//   state: PlanetState (with survey, tasksFrom, territory), actions: PlanetAction[] (may hold "survey"),
//   survey: SurveyView & { overview: string | null }

// src/db/statements.ts
"voyages.planByPlanet": "SELECT * FROM voyages WHERE planet_id = @planet_id AND role = 'plan' ORDER BY rowid"
"events.byVoyage" (@voyage_id)
```

Existing, in `src/server/http/commands.ts` (current code, abridged):

```ts
type Field = { type: "string" | "integer" | "strings" | "boolean"; optional?: true; values?: readonly string[] };
const s = (optional = false, values?: readonly string[]): Field
const strings = (optional = false): Field      // validate(): an array of non-empty strings; an empty array passes today
const boolean = (optional = false): Field
"planet.assign": { fields: { systemId: s(), streamId: s(), mission: s(), territory: strings(), dependsOn: strings(true), planetName: s(true) }, run: (g, _r, i) => assignPlanet(g, …) },
"delivery.send": { fields: { taskId: s(), provider: s(true), override: boolean(true), refuel: boolean(true) }, run: (g, runner, i) => runner.start(i["taskId"], ({ signal, onLaunched }) => sendDelivery(g, { …i, signal, onLaunched })) },
"config.roles": { fields: { role: s(false, ["implement", "review"]), order: strings() }, run: … setRoleOrder … },
"decision.answer": { fields: { decisionId: { type: "integer" }, answer: s(false, ["mine", "not_mine"]) }, run: … answerDecision … },
// runCommand: for "delivery.send" and "customs.send" a launched run answers 202 { voyageId }, a run that launched nothing 200 { result }
```

Produced, in `src/server/http/commands.ts`:
- `"survey.send": { fields: { planetId: s(), provider: s(true), override: boolean(true) } }`, run through `runner.start(planetId, ({ signal, onLaunched }) => sendSurvey(g, { planetId, provider?, override?, signal, onLaunched }))`. It joins the 202 rule: 202 `{ voyageId }` once launched, 200 `{ result }` when nothing flew (a finished record).
- `"planet.amend": { fields: { planetId: s(), mission: s(true), territory: strings(true), tasksFrom: s(true, ["survey", "hand"]) } }` → `amendPlanet`. `territory: []` is accepted and empties the territory (check what `validate` does with an empty array today; if it already passes, add nothing).
- `"planet.assign"` gains `byHand: boolean(true)`.
- `"config.roles"` accepts `role: "plan"`.
- `"decision.answer"` runs `answerQuestion` instead of `answerDecision`.

Produced, in `src/server/commands/config.ts`: `setRoleOrder(g, input: { role: "implement" | "review" | "plan"; order: string[] })`. Everything it does for the other two roles it does for `plan`. When the file on disk has a `roles` block without `plan`, the current order it compares against is the normalised one (`g.config.roles.plan`), and the written file gains `roles.plan`.

Produced, in `src/server/commands/query.ts`:
- `Snapshot.roles` is `{ implement: string[]; review: string[]; plan: string[] }`.
- `pools` covers the providers of all three roles (each provider once, in first-seen order: implement, review, plan).
- `snapshot.voyages` also lists every `plan` voyage of each assigned planet, after that planet's carry voyages: built like the other rows (`ship` from the fleet, `owner` from its `voyage.launched` as for a moon's voyage — the launch event is found with `events.byVoyage`), with `cargo: null`, `direction: null`, `refuel_for: null`.
- Nothing else changes: each planet's `survey`, `state` and `actions` already arrive through `showSystem`.

Produced, in `src/cli/run.ts`:
- Usage text gains `survey send <planet-id> [--provider <p>] [--override] [--quiet]` and `planet amend <planet-id> [--mission <m>] [--territory <glob>]... [--by-survey | --by-hand]`, and `[--by-hand]` on the `planet assign` line. `survey` joins the known first words. New boolean flags `by-hand` and `by-survey`.
- `planet assign … --by-hand` passes `byHand: true`.
- `planet amend`: `--by-survey` with `--by-hand` is refused (`give at most one of --by-survey or --by-hand`, exit 2). `--territory` given at least once replaces the territory; `--by-hand` / `--by-survey` set `tasksFrom`. Prints `amended planet <id>: tasks by <survey|hand>, territory <globs joined ", " or (none)>`.
- `survey send <planet-id>`: `--refuel` is refused with `a survey never refuels` (exit 2) before anything runs. It runs `sendSurvey` through `interruptible` with `provider`, `override` and (unless `--quiet`) `onEvent`, as `delivery send` does. With `--json` it prints the `SurveyResult`. Otherwise, by outcome:
  - `charted` → `charted <n> tasks for <planet name>: <ids joined ", "> — overview <path>`, prefixed `record finished, no ship flew: ` when `flew` is false — exit 0
  - `rejected`, kind `check` → `survey rejected:` then one `  - <finding>` per line; kind `concerns` → `survey raised concerns:` likewise; a last line `a decision is open on the planet` when `decision` is true — exit 2
  - `tree_question` → `the survey is back; answer the main-tree question first: nexus decision answer <id> --mine | --not-mine` — exit 2
  - `out_of_fuel` → `survey ship out of fuel — it is sent again after the reset`; `recalled` → `recalled: <reason>`; `adrift` → `survey ship adrift: <reason>` — exit 2
  (Exit 2 with printed lines the way the existing `recalledExit` / `interruptedExit` helpers end a `delivery send`: read them and follow the same mechanism.)
- `decision answer` uses `answerQuestion`. For a moon's question it prints exactly what it prints today. For a planet's it prints `resolved; ` followed by the first line the survey outcome would print under `survey send` (for example `resolved; charted 2 tasks for <name>: a.01, a.02 — overview <path>`), and exits 0.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` importing from `dist/`. `npm test` builds first. No new dependencies. No real provider is called.
- Patterns to follow: `tests/http/transfer-commands.test.mjs` and `tests/http/commands-fuel.test.mjs` (a served world, `x.api(...)`, posting a command, reading `/api/snapshot`); `tests/cli/transfer.test.mjs` (the CLI as a child process; `NEXUS_FAKE_SCRIPTS` pointing at a scripts folder); `tests/server/survey.test.mjs` (survey worlds: `worldWithStreams([{ id: "a", survey: true, moons: [] }], patch)`; `chart(w, "a", tasks)` / `scriptSurvey` from `tests/fixtures/survey.mjs` script the fake provider's reply; how a pool is made dry; how a main-tree question on a planet arises).
- HTTP tests wait for a launched survey to finish by polling the snapshot (or the event log) with a deadline, never with a fixed sleep alone.
- **Editing existing tests** (only in the files listed under Touch, only these kinds; list each in the report):
  1. `tests/http/reads.test.mjs`, the assertion on `r.json.roles` (it compares `implement` and `review` only today): it becomes `assert.deepEqual(r.json.roles, x.w.g.config.roles)`, the full three-role comparison.
  2. A test in a repair-only file that deep-equals the snapshot's `roles`, the list of `pools`, the list of command names, or the CLI usage text, and now sees the additions of this task: add them to the expectation. Do not change what else the test asserts.
  If an existing test fails for any other reason, STOP and report BLOCKED naming it and the difference it prints.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/http/survey-commands.test.mjs" "tests/cli/survey.test.mjs" "tests/http/reads*.test.mjs" "tests/http/commands*.test.mjs" "tests/http/transfer-commands.test.mjs" "tests/http/traffic-commands.test.mjs" "tests/cli/*.test.mjs" "tests/server/query-fuel.test.mjs" "tests/server/config-*.test.mjs"
```
The first two Touch entries create the new test files.

**Behavioral criteria** — HTTP, each covered by a named test in `tests/http/survey-commands.test.mjs`:
1. "survey.send launches a survey and the snapshot shows what it charted": 202 with a `voyageId`; afterwards the snapshot's planet has `survey.status === "charted"`, its `tasks`, the `overview` text, and `snapshot.voyages` holds the `plan` voyage with a `ship`, `cargo: null`, `direction: null`; the fleet holds a ship of job `survey`.
2. "a survey that cannot be sent is a 409 with the plain reason": `survey.send` on a planet with no territory → 409 and the refusal text; an unknown field → 400; a missing `planetId` → 400.
3. "a fuel hold is a 409 with details.provider": with the plan provider's pool dry.
4. "survey.send answers 200 with the result when nothing flew": an unrecorded survey (built as `tests/server/survey-recovery.test.mjs` does, or by appending the returned voyage by hand) → 200 `{ result: { outcome: "charted", flew: false, … } }`.
5. "planet.amend changes the territory and where tasks come from": 200 with the amended values; the snapshot's planet state shows the new `territory` and `tasksFrom`; `territory: []` is accepted and the planet then reads `tasksFrom: "hand"`; an invalid `tasksFrom` → 400.
6. "planet.assign with byHand assigns a hand planet": `state.tasksFrom === "hand"` in the snapshot although it has a territory.
7. "config.roles reorders plan": 200; `snapshot.roles.plan` is the new order; an order naming an unknown provider is refused as for the other roles.
8. "decision.answer with mine on a planet's tree question records the survey": the planet is then `charted`; "decision.answer still answers a moon's question" (same response shape as before).
9. "a planet ready for survey has actions ['survey'] in the snapshot".
10. "snapshot.roles has plan and pools lists a provider only roles.plan names": a config whose `roles.plan` names a fake provider no other role names.

**Behavioral criteria** — CLI, each covered by a named test in `tests/cli/survey.test.mjs`:
11. "planet assign with a territory, then survey send, charts the planet": `survey send` prints the `charted <n> tasks for …` line and exits 0; `system show` then prints `0 of <n> moons settled` for the planet.
12. "a rejected survey prints its findings and exits 2".
13. "survey send on a surveyed planet exits 2 with the reason on stderr".
14. "planet amend prints its line; --by-survey with --by-hand exits 2": `planet amend <id> --by-hand` prints `amended planet <id>: tasks by hand, territory …`.
15. "survey send --refuel exits 2 with 'a survey never refuels'" (nothing is launched: no `voyage.launched` in the log).
16. "--json prints the SurveyResult".
17. "planet assign --by-hand assigns a hand planet" (`system show --json` shows `tasksFrom: "hand"`).
18. "decision answer --mine on a planet's question prints resolved and the charted line".

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- No page change (`web/**`): task 12 declares the new snapshot fields for the page.
- Do not change `sendSurvey`, `amendPlanet`, `answerQuestion`, `showSystem` or the scheduler.
- Do not add `--refuel` to surveys, a `survey` subcommand other than `send`, or a `nexus status` column.
- Do not update documentation or `templates/config.example.json` (task 13).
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

### A1 — 2026-12-02 — accepted deviation
- **Original sha256**: 64d17cb14b22fb1cbdb0c39e5766ec619fba60b3e09224d2c6be547c898c70e2
- **Verdict ref**: FIX (round 0 + CONT1), V1-SURVEYS.11, lanes-reviewer
- **Deviation**: `nexus decision answer` on a planet's question prints `resolved; ` followed by the survey's first line without the `record finished, no ship flew: ` prefix, although the recorded result has `flew: false` and `survey send` would print that prefix for it.
- **Reason accepted**: the spec's rule ("the first line the survey outcome would print under `survey send`") and its example (`resolved; charted 2 tasks for <name>: …`) disagree; the example and criterion 18 are followed. The prefix would also read wrongly here: a ship did fly, and the answer only releases what it brought back.
- **Affected paths**: src/cli/run.ts, tests/cli/survey.test.mjs
- **Acceptance criteria**: criterion 18 unchanged; the line matches `^resolved; charted <n> tasks for <name>: <ids> — overview <path>`.

### A2 — 2026-12-02 — accepted deviation
- **Original sha256**: 64d17cb14b22fb1cbdb0c39e5766ec619fba60b3e09224d2c6be547c898c70e2
- **Verdict ref**: FIX (round 0 + CONT1), V1-SURVEYS.11, lanes-reviewer
- **Deviation**: criterion 8's two named tests are one test, titled "decision.answer with mine on a planet's tree question records the survey; decision.answer still answers a moon's question".
- **Reason accepted**: neutral; both halves run in one served world and both titles are in the name. The moon half's missing assertion is fixed in V1-SURVEYS.11-FIX1.
- **Affected paths**: tests/http/survey-commands.test.mjs
- **Acceptance criteria**: unchanged; `tests/http/survey-commands.test.mjs` holds 10 tests for criteria 1–10 (12 after FIX1).
