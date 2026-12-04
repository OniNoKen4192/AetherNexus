# TASK: page-send-survey-and-survey-section

## Meta
- **Task ID**: V1-SURVEYS.12
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: V1-SURVEYS.11
- **Estimated scope**: M
- **Model hint**: terra

## Objective
On the Bridge page a planet that can be surveyed shows a `Send survey` button, a surveyed planet shows what was charted (task ids and the overview), and a planet whose survey was rejected shows why.

## Context
The snapshot now carries, for each assigned planet: `state.survey`, `state.tasksFrom`, `state.territory`, a `survey` object with the overview text, and `actions` that may hold `"survey"`; `snapshot.roles` has `plan`; the command `survey.send { planetId }` sends a survey. The page (`web/`, Preact + Vite) computes no state: it reads the server's answers through defensive readers in `web/src/planets.ts` and never imports from `src/`, so the new fields are re-declared in `web/src/types.ts`. Page tests compile the pure helper modules by themselves and check the components by their source text and the built bundle (`tests/http/page-planets.test.mjs` is the harness to copy), so everything a test must prove lives in pure functions of `web/src/planets.ts`, and the component only renders what they return. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary: a survey ship **surveys** a planet and **charts** its moons; never "plan the planet". The words `freighter` and `carrier` must not appear in anything this task adds (`tests/wording.test.mjs` scans `web/src/`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-survey.test.mjs` | create | all behavioral criteria |
| `web/src/types.ts` | modify | the new snapshot fields |
| `web/src/planets.ts` | modify | readers and the survey helpers |
| `web/src/components/PlanetSurvey.tsx` | create | the Survey section |
| `web/src/components/SystemView.tsx` | modify | render `PlanetSurvey`; the attention class |
| `web/src/style.css` | modify | styles for the section |
| `tests/http/page-planets.test.mjs` | modify | repair only, if it fails |
| `tests/http/page-traffic.test.mjs` | modify | repair only, if it fails (the stop reader's parity test) |

### Do NOT touch
- `web/src/components/PlanetActions.tsx` — it already renders whatever `planetActionsOf` and `planetCommand` return; it needs no change
- `web/src/traffic.ts`, `web/src/store.ts`, `web/src/ships.ts`, every other component under `web/src/components/`
- `src/**` — the server side is landed (tasks 7, 8, 11)
- Every other `tests/http/page-*.test.mjs`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces

What the server sends (declared server-side in `src/server/commands/survey-state.ts`; re-declare it in `web/src/types.ts`, do not import it):

```ts
export type SurveyView = {
  status: "none" | "in_flight" | "charted" | "rejected" | "adrift";
  voyage_id: string | null;
  tasks: string[];                 // charted only, else []
  overview_path: string | null;    // charted only
  findings: string[];              // rejected only, else []
  kind: "check" | "concerns" | null;   // rejected only
  reason: string | null;           // adrift only
  ship: string | null;             // in_flight only
  stale: boolean; unrecorded: boolean; rejectionsInARow: number;
};
// planet.state gains:  survey: SurveyView; tasksFrom: "survey" | "hand"; territory: string[]
// planet gains:        survey: SurveyView & { overview: string | null }   (overview: the overview file's text, null when the file is gone)
// planet.actions may hold "survey";  snapshot.roles gains plan: string[]
```

Existing, in `web/src/types.ts` and `web/src/planets.ts` (current code, abridged):

```ts
export type PlanetAction = "transfer" | "supply";
export type PlanetState = { planetId: string; streamId: string; moons: {…}; /* … */ stopped: Stop | null; line: string };
export type PlanetRow = Row & { moons: Row[]; stage?: number | null; blocked?: string | null; state?: PlanetState; actions?: PlanetAction[]; traffic_actions?: TrafficAction[]; cargo_lore?: {…} };
// Snapshot: roles: { implement: string[]; review: string[] }

export function asPlanetState(value: unknown): PlanetState | null;          // defensive reader; null unless `line` is a string
export function planetActionsOf(planet: PlanetRow): PlanetAction[];         // keeps only "transfer" and "supply" today
export function planetCommand(action: PlanetAction, planetId: string):
  | { name: "transfer.send"; body: { planetId: string }; label: "Send transfer" }
  | { name: "supplies.send"; body: { planetId: string }; label: "Send supplies" };
```

Existing, in `web/src/components/SystemView.tsx`, component `Planet`: `const state = staged ? asPlanetState(planet.state) : null;` and
`const stateClass = state?.stopped ? " stop-label" : state?.adrift ? " attention-label" : state?.reconciling ? " waiting-label" : "";`, then the planet line with `<PlanetActions b={b} planet={planet} />`, then the cargo lines.

Produced, in `web/src/types.ts`:
- `SurveyView` as above; `PlanetSurvey = SurveyView & { overview: string | null }`.
- `PlanetAction = "transfer" | "supply" | "survey"`.
- `PlanetState` gains `survey: SurveyView; tasksFrom: "survey" | "hand"; territory: string[]`.
- `PlanetRow` gains `survey?: PlanetSurvey`. `Snapshot.roles` gains `plan: string[]`.

Produced, in `web/src/planets.ts`:

```ts
/** A defensive reader for a planet's survey: null unless `status` is one of the five. Missing or malformed optional fields read as their empty value ([] / null / false / 0). */
export function asSurvey(value: unknown): PlanetSurvey | null;
/** `Survey ▸ a.01 · a.02 · a.03 (3)` for a charted survey; null for every other status. */
export function surveySummary(survey: PlanetSurvey | SurveyView): string | null;
/** What the Survey section shows; null when it shows nothing (status none, in_flight, adrift). */
export function surveySection(survey: PlanetSurvey):
  | { kind: "charted"; summary: string; tasks: string[]; overview: string }                                   // overview: the text, or "(the overview file is gone)" when null
  | { kind: "rejected"; heading: "Survey rejected" | "Survey raised concerns"; findings: string[] }           // heading by survey.kind: "concerns" → raised concerns, else rejected
  | null;
/** true when the planet's state line needs the owner's eye because of its survey: status adrift or rejected. */
export function surveyNeedsAttention(state: PlanetState): boolean;
```
- `asPlanetState` also reads `survey` (through the same reading as `asSurvey`, without `overview`; a missing or malformed one reads as a `none` survey with empty fields), `tasksFrom` (`"survey"` only when the value is exactly that, else `"hand"`) and `territory` (the string entries of the list, else `[]`). A state without the three new fields is still read (not null).
- `planetActionsOf` keeps `"survey"` too, in the order the server sent.
- `planetCommand("survey", planetId)` → `{ name: "survey.send", body: { planetId }, label: "Send survey" }`; its return type gains that member.
- `web/src/planets.ts` keeps its own copy of the stop reader (a parity test in `tests/http/page-traffic.test.mjs` compares it with `web/src/traffic.ts`): do not change that reader.

Produced, `web/src/components/PlanetSurvey.tsx`: `export function PlanetSurvey({ survey }: { survey: PlanetSurvey | null }): JSX.Element | null`. It calls `surveySection` and renders nothing for null. `charted`: a collapsed `<details className="planet-survey">` whose `<summary>` is the summary text and whose body is the overview in a `<pre>` and the task ids as a list. `rejected`: an open `<details className="planet-survey attention" open>` whose `<summary>` is the heading and whose body is one `<li>` per finding.

Produced, in `web/src/components/SystemView.tsx`, component `Planet`: for a staged planet, `<PlanetSurvey survey={asSurvey(planet.survey)} />` directly under the planet line (before the cargo lines); and `stateClass` gives `" attention-label"` also when `surveyNeedsAttention(state)` (after the stop and the transfer-adrift checks, before reconciling).

Produced, in `web/src/style.css`: rules for `.planet-survey` (and its `summary`, `pre`, list) in the look of the neighbouring planet rows: the existing variables (`var(--border)`, `var(--muted)`, `var(--warn)`), no new colours, the `<pre>` wraps long lines (`white-space: pre-wrap`) and is capped in height with its own scroll.

## Constraints
- Preact + TypeScript as the rest of `web/src`; no new dependencies; the page never imports from `src/`.
- The harness: `tests/http/page-planets.test.mjs` shows how `web/src/planets.ts` and `types.ts` are compiled into a temp folder and imported, how a component is checked by its source text, and how the built bundle under `dist/web/assets` is checked. `tests/http/page-survey.test.mjs` uses the same harness (its own temp folder, removed in a `finally`). `npm test` builds the page first.
- `web/src/planets.ts` must still compile by itself with only `types.ts` beside it (that is how the tests load it): no new import there.
- Text shown to the owner is exactly as given here: `Send survey`, `Survey ▸ `, `Survey rejected`, `Survey raised concerns`, `(the overview file is gone)`. The separator in the summary is ` · ` and the count is in brackets.
- **Editing existing tests** (only `tests/http/page-planets.test.mjs` and `tests/http/page-traffic.test.mjs`, only this kind; list each in the report): an assertion that pins the exact list `planetActionsOf` keeps, or the exact shape `asPlanetState` returns, and now sees `"survey"` or the three new fields: add them to the expectation. If an existing test fails for any other reason, STOP and report BLOCKED naming it.

## Acceptance

**Test commands (run both, in this order; both must exit 0):**
```bash
npm test -- "tests/http/page-*.test.mjs"
```
```bash
npm run build:web
```
The first Touch entry creates the new test file.

**Behavioral criteria** (each covered by a named test in `tests/http/page-survey.test.mjs`):
1. "a planet ready for survey keeps its Send survey action": `planetActionsOf({ actions: ["survey"] })` is `["survey"]`; `planetActionsOf({ actions: ["transfer", "survey", "unknown", 3] })` is `["transfer", "survey"]`.
2. "the button sends survey.send with the planet id": `planetCommand("survey", "S/P")` deep-equals `{ name: "survey.send", body: { planetId: "S/P" }, label: "Send survey" }`; the transfer and supply commands are unchanged.
3. "a planet with no survey action has no such button": `planetActionsOf({ actions: ["transfer"] })` and `planetActionsOf({})` hold no `"survey"`.
4. "a charted planet shows the Survey summary with its task ids and count, and the overview inside": for a charted survey with tasks `a.01`, `a.02`, `a.03` and an overview text, `surveySummary` is `Survey ▸ a.01 · a.02 · a.03 (3)` and `surveySection` deep-equals `{ kind: "charted", summary: <that>, tasks: [...], overview: <the text> }`.
5. "a missing overview file is said so": `overview: null` → `surveySection(...).overview === "(the overview file is gone)"`.
6. "a rejected survey lists every finding; concerns are headed as concerns": kind `check` → heading `Survey rejected` with all findings in order; kind `concerns` → heading `Survey raised concerns`.
7. "nothing is shown for a survey that is none, in flight or adrift": `surveySection` is null for each; `surveySummary` is null for every status but `charted`.
8. "asSurvey rejects a malformed value and tolerates missing optional fields": null for `null`, a string, an array, `{}` and `{ status: "planned" }`; `{ status: "charted" }` reads with `tasks: []`, `overview: null`, `findings: []`, `kind: null`, `stale: false`, `unrecorded: false`, `rejectionsInARow: 0`; non-string entries of `tasks` and `findings` are dropped.
9. "asPlanetState still reads a state without the new fields": `{ line: "x" }` reads with a `none` survey, `tasksFrom: "hand"`, `territory: []`; a full state reads its `survey`, `tasksFrom: "survey"` and `territory`.
10. "a planet whose survey is adrift or rejected needs attention": `surveyNeedsAttention` is true for those two statuses and false for the other three.
11. "the page renders the survey section through the helpers": the source of `PlanetSurvey.tsx` uses `surveySection`, a `<details` and a `<pre`; the source of `SystemView.tsx` uses `PlanetSurvey`, `asSurvey` and `surveyNeedsAttention`; `PlanetActions.tsx` is unchanged in what it imports (`planetActionsOf`, `planetCommand`).
12. "the built page contains the survey wording and styles": the built bundle holds `Send survey`, `Survey rejected`, `Survey raised concerns` and `(the overview file is gone)`; the built CSS holds `planet-survey`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- No server change, no new command, no change to how the snapshot is fetched or stored.
- No control to amend a planet, to answer a decision, or to reorder `roles.plan` on the page.
- No change to the fleet panel or the feed: a survey ship's job is already shown in words.
- Do not restyle existing rows.
- Do not update documentation (task 13).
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
- **Original sha256**: e37c4479fb2939f83c542aa57eb2adb2bc18ad7e46aaa09a4eebbad0857a576f
- **Verdict ref**: APPROVE, V1-SURVEYS.12, lanes-reviewer (first review; no implementer report, the backend was cut off by the client timeout and the leftover work was reviewed on the controller's instruction)
- **Deviation**: in `tests/http/page-planets.test.mjs`, the test "planet action reader keeps only actions on offer" was edited although it did not fail against the new code. Its first assertion now feeds `["transfer", "unknown", 3, "survey", "supply"]` and expects `["transfer", "survey", "supply"]` (was `["transfer", "unknown", 3, "supply"]` → `["transfer", "supply"]`). The Touch list allows that file "repair only, if it fails". The other edit in the file, the two expectations of "planet state reader accepts full and minimal states" gaining `survey`, `tasksFrom` and `territory`, was a required repair and is not a deviation.
- **Reason accepted**: the edit is the kind the Constraints permit (an assertion pinning the exact list `planetActionsOf` keeps gains `"survey"`), and the new assertion proves everything the old one did plus that `"survey"` is kept in the order sent. The reviewer confirmed the base version of the test passes unedited on the new code, so nothing was bent to fit.
- **Affected paths**: `tests/http/page-planets.test.mjs`
- **Acceptance criteria**: unchanged
