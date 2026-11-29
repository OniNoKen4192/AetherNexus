# TASK: bridge-page-waterfall

## Meta
- **Task ID**: V1-TRANSFERS.09
- **Parent plan**: docs/superpowers/plans/2026-11-28-v1-transfers.md
- **Depends on**: V1-TRANSFERS.08
- **Estimated scope**: L
- **Model hint**: terra

## Objective
The Bridge page shows a system as a waterfall: its assigned planets grouped by stage, each with its stream, its state in words and a button for each action on offer, how many streams are at Fleet HQ, Fleet HQ's own ships in the fleet panel, and a planet's decision that opens the right system instead of a moon that does not exist.

## Context
Nexus now carries each planet's finished work to Fleet HQ and supplies the planets that depend on other streams; at the upper rungs the server does it by itself, at `manual` the owner presses a button. The owner's requirement (design `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` §7): see at a glance which planets run now, which wait, and on what. Task .08 put everything the page needs into the snapshot: the page computes nothing about stages, states or actions; it shows what the server sent. Decisions already made: the two buttons are labelled `Send transfer` and `Send supplies` and post `transfer.send` / `supplies.send` with `{ planetId }`; they are shown whenever the server offers the action, at every rung; Fleet HQ's fleet is called `hq` in the data and `Fleet HQ` on the page, and has no fuel gauge because it is not a provider.

Two things on today's page are wrong once planets have decisions and streams have dependencies, and this task fixes them: the decisions panel opens every decision as a moon (a decision whose `target_kind` is `planet` has a planet id as its target, and no moon has that task id), and a moon's wait reads "waiting on planet X" where X is a stream id.

The page never imports from `src/`: shapes are re-declared in `web/src/types.ts`. Rows may come from an older server, so every reader tolerates a missing or malformed field and the page must never print `undefined`.

"Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/page-planets.test.mjs` | create | all behavioral criteria except 12 |
| `web/src/planets.ts` | create | the pure functions below; no JSX, no imports except types |
| `web/src/components/PlanetActions.tsx` | create | the buttons |
| `web/src/types.ts` | modify | the shapes below; change nothing that exists |
| `web/src/components/SystemView.tsx` | modify | stages, state line, buttons, Fleet HQ line, the moon wording and the voyage guard |
| `web/src/components/Fleet.tsx` | modify | the heading of the `hq` fleet only |
| `web/src/components/Decisions.tsx` | modify | a planet's decision |
| `web/src/components/MoonDetail.tsx` | modify | the one wording change (`waiting on stream`) |
| `web/src/style.css` | modify | only rules for the new elements |
| `tests/http/page-waiting.test.mjs` | modify | the one assertion on the changed wording |

### Do NOT touch
- `src/**` — the server is finished for this piece; if a field the page needs is missing from the snapshot, STOP and report BLOCKED
- `web/src/store.ts`, `web/src/api.ts`, `web/src/labels.ts`, `web/src/ships.ts`, `web/src/gauge.ts`, `web/src/components/ActionBar.tsx` (import `useCommand` from it), `Header.tsx`, `Routing.tsx`, `Assign.tsx`, `NewSystem.tsx`
- Every other `tests/http/page-*.test.mjs` — they must keep passing unchanged; if one fails, report the test and the assertion instead of editing it
- `tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

What the server sends (task .08; re-declare in `web/src/types.ts`, do not import):

```ts
// snapshot.systems[n]: Row & { hq: { delivered: number; streams: number }; planets: PlanetRow[] }
// a planet row always has: id (`${systemId}/${name}`), name, body_status ("barren" | "assigned"), moons: Row[]
// an ASSIGNED planet row also has:
//   stream_id: string
//   stage: number | null          // null when blocked
//   blocked: string | null        // e.g. "unknown stream 'billing'", "dependency cycle: a → b → a"
//   state: PlanetState
//   actions: PlanetAction[]
// a BARREN planet row has none of stage, blocked, state, actions.
export type PlanetAction = "transfer" | "supply";
export type PlanetState = {
  planetId: string; streamId: string; moons: { assigned: number; settled: number };
  holdsCargo: boolean; cargoUnits: number; cargoReady: boolean; delivered: boolean;
  waitingOn: { stream: string; reason: string }[]; supplyDue: boolean;
  reconciling: { taskId: string; files: number } | null;
  adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null;
  line: string;   // the one state line, already in words, e.g. "cargo ready for transfer", "waiting on stream pricing"
};
// snapshot.voyages[n] gains direction: "hq" | "planet" | null. A carry voyage has role "carry", task_id null and assignment_id null.
// snapshot.fleet[n].fleet === "hq" for Fleet HQ's own ships; snapshot.pools never has provider "hq".
// snapshot.decisions[n]: { id, kind, target_kind: "moon" | "planet" | ..., target_id, reasoning, ... }
//   target_kind "planet": target_id is a planet id; kind is "adrift".
```

Existing page code, consumed unchanged:

```ts
// web/src/components/ActionBar.tsx
export function useCommand(b: Bridge): { busy: boolean; error: string | null; send(name: string, body: object): Promise<boolean>; clear(): void };
// web/src/store.ts — Bridge has: snapshot, systemId, taskId, selectSystem(id: string), openMoon(taskId: string), run(name, body)
```

Produced:

```ts
// web/src/types.ts — added
export type PlanetAction = "transfer" | "supply";
export type PlanetState = { /* as above */ };
export type HqView = { delivered: number; streams: number };
export type PlanetRow = Row & { moons: Row[]; stage?: number | null; blocked?: string | null; state?: PlanetState; actions?: PlanetAction[] };
// Snapshot["systems"] becomes (Row & { hq?: HqView; planets: PlanetRow[] })[]; VoyageView gains direction?: "hq" | "planet" | null.

// web/src/planets.ts — pure; every reader returns null or [] for a malformed value and never throws
export function asPlanetState(value: unknown): PlanetState | null;        // needs at least a string `line`; other fields default (false, 0, [], null)
export function planetActionsOf(planet: PlanetRow): PlanetAction[];        // only "transfer" and "supply", in the order sent; [] when absent or malformed
export function groupByStage(planets: PlanetRow[]): { label: string; planets: PlanetRow[] }[];
//   one group per distinct stage number, ascending, labelled `Stage ${n}`; then a group labelled "Blocked" for planets
//   that have a state but stage === null; a group is omitted when empty; within a group the given order is kept;
//   planets with no state (barren, or from an older server) are in no group.
export function unstaged(planets: PlanetRow[]): PlanetRow[];               // the planets groupByStage left out, in the given order
export function planetCommand(action: PlanetAction, planetId: string):
  | { name: "transfer.send"; body: { planetId: string }; label: "Send transfer" }
  | { name: "supplies.send"; body: { planetId: string }; label: "Send supplies" };
export function hqText(hq: unknown): string | null;                        // "Fleet HQ: 2 of 4 streams delivered"; null unless both are finite numbers
export function fleetHeading(fleet: string): string;                       // "hq" -> "Fleet HQ"; anything else unchanged
export function decisionTarget(decision: Row):
  | { kind: "planet"; planetId: string; systemId: string }                 // target_kind "planet"; systemId = target_id up to its last "/"
  | { kind: "moon"; taskId: string };                                      // everything else, as today
export function voyagesOfMoon(voyages: Row[], moon: Row): Row[];
//   voyages whose assignment_id equals the moon's, only when the moon's assignment_id is a number; [] otherwise.
//   (A carry voyage has assignment_id null and must never be listed under a moon.)

// web/src/components/PlanetActions.tsx
export function PlanetActions({ b, planet }: { b: Bridge; planet: PlanetRow }): JSX.Element | null;
//   one button per planetActionsOf(planet), labelled and wired by planetCommand; disabled while busy; the command's error
//   shown beneath as other action groups do (class "msg-error"); null when there is no action.
//   A click must not select or open anything else (stop the click from reaching a parent row).
```

Layout of `SystemView` for the selected system:

```text
Fleet HQ: 2 of 4 streams delivered                       <- hqText(system.hq); omitted when null
Stage 1                                                   <- one heading per group of groupByStage
  Hyperion   cart-api      delivered to Fleet HQ          <- name, stream id, state.line
    (the planet's moons, exactly as today)
  Phoebe     emails        cargo ready for transfer   [Send transfer]
    ...
Stage 2
  Hestia     checkout-ui   waiting on stream pricing
Blocked
  Themis     reports       unknown stream 'billing'       <- the planet's `blocked` text in place of state.line
(then the planets of unstaged(...), exactly as planets are shown today, barren ones with their "barren" tag and assign control)
```
- A planet whose `state.adrift` is set shows its state line with the class `attention-label` (as a parked moon's reason is shown today); a planet with `state.reconciling` shows the line with the class `waiting-label`.
- On a moon row and in the moon detail, `waiting on planet <ids>` becomes `waiting on stream <ids>`.
- A moon row lists in-flight voyages with `voyagesOfMoon`.

`Fleet`: the group heading is `fleetHeading(provider.name)`. Nothing else changes: the gauge is already shown only for a fleet that has a pool.

`Decisions`: a row whose `decisionTarget` is a planet shows the badge (its kind), then the planet's name (the part of the planet id after the last `/`) and the word `transfer`; its title is the reasoning as today; a click calls `b.selectSystem(systemId)` and does not call `b.openMoon`. Rows for moons are unchanged.

## Constraints
- Preact with hooks, TypeScript; the page is built by `npm run build:web` (`tsc -p web/tsconfig.json --noEmit` then Vite). No new dependencies.
- `web/src/planets.ts` is pure and self-contained (type-only imports), so the test can compile it alone, as `tests/http/page-ships.test.mjs` compiles `web/src/ships.ts`.
- The page computes no stage, state or action: it never derives them from moons, voyages or events.
- Tolerate older servers: a system without `hq`, a planet without `state`, a voyage without `direction` must render as today with no error and no `undefined` on the page.
- Follow the existing components: `text(...)` / `strings(...)` readers, class names in kebab case, the `badge` / `btn` / `msg-error` classes.
- New CSS only for new elements (suggested classes: `system-hq`, `system-stage`, `planet-line`, `planet-stream`, `planet-state`, `planet-actions`); do not restyle existing ones.
- Vocabulary on the page and in code: a planet is never "finished", "closed" or "adrift" (the ship is adrift; the page shows the server's line, which says "transfer adrift: …"). Do not use the words `freighter` or `carrier` in any file this task touches (existing tests enforce it for the page).
- Tests are `node --test` `.mjs` files. `npm test` builds first (including the page); never run two `npm test` at once in one tree.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/http/page-planets.test.mjs" "tests/http/page-waiting.test.mjs"
```
The first Touch entry creates the first file. Before the change confirm it does not exist (a path that matches no file does not fail `node --test`); `tests/http/page-waiting.test.mjs` exists and is green now.

**Behavioral criteria** (1 to 11 in `tests/http/page-planets.test.mjs`; `web/src/planets.ts` compiled and imported the way `tests/http/page-ships.test.mjs` does it for `ships.ts`):
1. `groupByStage`: planets with stages 2, 1, null (with a state), 1, and one with no state give groups labelled `Stage 1` (two planets, given order kept), `Stage 2`, `Blocked`; the stateless planet is in none, and `unstaged` returns exactly it. With no blocked planet there is no `Blocked` group; with an empty list the result is `[]`.
2. `planetCommand`: `("transfer", "S/P")` is `{ name: "transfer.send", body: { planetId: "S/P" }, label: "Send transfer" }`; `("supply", "S/P")` is `{ name: "supplies.send", body: { planetId: "S/P" }, label: "Send supplies" }`.
3. `planetActionsOf`: `["transfer", "supply"]` kept in order; unknown strings and non-strings dropped; a missing or non-array `actions` gives `[]`.
4. `asPlanetState`: a full state round-trips; `{ line: "x" }` gives a state with `line: "x"`, `waitingOn: []`, `reconciling: null`, `adrift: null` and false / 0 for the rest; `null`, a string, `{}` and `{ line: 3 }` give `null`.
5. `hqText`: `{ delivered: 2, streams: 4 }` gives `Fleet HQ: 2 of 4 streams delivered`; `{ delivered: 1, streams: 1 }` gives `Fleet HQ: 1 of 1 streams delivered`; `undefined`, `{}` and `{ delivered: "2", streams: 4 }` give `null`.
6. `fleetHeading`: `"hq"` gives `Fleet HQ`; `"codex"` and `""` come back unchanged.
7. `decisionTarget`: `{ target_kind: "planet", target_id: "S-20261129-demo/Hyperion" }` gives `{ kind: "planet", planetId: "S-20261129-demo/Hyperion", systemId: "S-20261129-demo" }`; `{ target_kind: "moon", target_id: "T1" }` and a row with no `target_kind` give `{ kind: "moon", taskId: <target_id as a string> }`.
8. `voyagesOfMoon`: returns the voyages whose `assignment_id` equals the moon's number; for a moon whose `assignment_id` is `null` or `undefined` it returns `[]` even when the list holds a carry voyage with `assignment_id: null`.
9. Source checks: `SystemView.tsx` uses `groupByStage`, `unstaged`, `hqText`, `voyagesOfMoon` and `PlanetActions`, and contains neither `"waiting on planet"` nor a comparison of `assignment_id` values of its own; `PlanetActions.tsx` uses `planetCommand`, `planetActionsOf` and `useCommand`; `Fleet.tsx` uses `fleetHeading`; `Decisions.tsx` uses `decisionTarget` and calls `b.selectSystem`; `MoonDetail.tsx` contains `waiting on stream` and not `waiting on planet`.
10. Built page (`dist/web/assets`, as `tests/http/page-ships.test.mjs` reads it): the bundle contains `Send transfer`, `Send supplies`, `streams delivered`, `Fleet HQ`, `waiting on stream ` and not `waiting on planet `; the CSS contains the class used for the state line.
11. Wording: none of the files this task creates or modifies under `web/src/`, nor the built assets, matches `/freighter|carrier/i` outside what was already there before this task (check the two new files and the changed lines; `web/src/planets.ts` and `PlanetActions.tsx` must not match at all), and none contains `planet is adrift` or `planet adrift`.
12. `tests/http/page-waiting.test.mjs`: its assertion that the bundle includes `waiting on planet ` now asserts `waiting on stream `; nothing else in that file changes.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not change anything under `src/`, the store, the API client or any command.
- Do not add a 3D scene, images, icons or animation; do not redesign the page beyond the layout above.
- Do not add a control to answer a planet's decision: sending the transfer or the supplies again is the reply, and the button is already there.
- Do not show carry voyages under moons or add a voyage list for planets.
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
- **Original sha256**: 4164c222236ce726e8c16024513aaaa0543d0f9a7955eb10b6af4f3f91b50849
- **Verdict ref**: APPROVE (round 0), V1-TRANSFERS.09, lanes-reviewer
- **Deviation**: in `Decisions.tsx` a moon decision's badge is `text(decision["kind"])` (was `String(...)`), its key is `String(decision["id"] ?? "")`, and its title also guards `undefined`.
- **Reason accepted**: identical for every row a server sends (render comparison against the baseline); a malformed row now prints nothing where it printed `undefined`, which the spec's Context requires.
- **Affected paths**: web/src/components/Decisions.tsx
- **Acceptance criteria**: unchanged

### A2 — 2026-11-29 — accepted deviation
- **Original sha256**: 4164c222236ce726e8c16024513aaaa0543d0f9a7955eb10b6af4f3f91b50849
- **Verdict ref**: APPROVE (round 0), V1-TRANSFERS.09, lanes-reviewer
- **Deviation**: `decisionTarget` returns `taskId: ""` for a moon decision whose `target_id` is not a string; the old page used `String(target_id)`.
- **Reason accepted**: `decisions.target_id` is `TEXT NOT NULL` (migration 001), so no server row is affected; it follows the module's rule that a malformed value reads as empty and never prints `undefined`.
- **Affected paths**: web/src/planets.ts
- **Acceptance criteria**: criterion 7's "<target_id as a string>" means the string `target_id`, or `""` when it is not a string.

### A3 — 2026-11-29 — accepted deviation
- **Original sha256**: 4164c222236ce726e8c16024513aaaa0543d0f9a7955eb10b6af4f3f91b50849
- **Verdict ref**: APPROVE (round 0), V1-TRANSFERS.09, lanes-reviewer
- **Deviation**: every planet's `<h3>`, including barren planets and planets from an older server, sits inside a new `div.planet-line` (flex), and `.planet-line h3 { min-width: 100px }` applies to them; the spec said unstaged planets are shown exactly as today.
- **Reason accepted**: one rendering path for all planets; the rendered markup of an older-server page equals the baseline apart from that wrapper. The visual change is a few pixels of spacing (inferred from the CSS, not seen in a browser).
- **Affected paths**: web/src/components/SystemView.tsx, web/src/style.css
- **Acceptance criteria**: unchanged

### A4 — 2026-11-29 — accepted deviation
- **Original sha256**: 4164c222236ce726e8c16024513aaaa0543d0f9a7955eb10b6af4f3f91b50849
- **Verdict ref**: APPROVE (round 0), V1-TRANSFERS.09, lanes-reviewer
- **Deviation**: `SystemView.tsx` was restructured into the sub-components `MoonRows` and `Planet`, not edited in place.
- **Reason accepted**: each planet's moon subtree renders identically to the baseline (elements, badges, order, classes, click) on a new-server and an older-server snapshot, apart from the two changes the spec orders (`waiting on stream`, `voyagesOfMoon`).
- **Affected paths**: web/src/components/SystemView.tsx
- **Acceptance criteria**: unchanged

### A5 — 2026-11-29 — accepted deviation
- **Original sha256**: 4164c222236ce726e8c16024513aaaa0543d0f9a7955eb10b6af4f3f91b50849
- **Verdict ref**: APPROVE (round 0), V1-TRANSFERS.09, lanes-reviewer
- **Deviation**: in `tests/http/page-waiting.test.mjs` the changed assertion's failure message was reworded too ("waiting-on-stream copy"), on the same line.
- **Reason accepted**: the old message would name the wrong copy; the file's diff is still that one line.
- **Affected paths**: tests/http/page-waiting.test.mjs
- **Acceptance criteria**: unchanged

### A6 — 2026-11-29 — accepted deviation
- **Original sha256**: 4164c222236ce726e8c16024513aaaa0543d0f9a7955eb10b6af4f3f91b50849
- **Verdict ref**: APPROVE (round 0), V1-TRANSFERS.09, lanes-reviewer
- **Deviation**: criterion 11's test forbids `freighter` and `carrier` anywhere in the eight touched `web/src` files and in the built assets, not only on changed lines.
- **Reason accepted**: stricter than asked and consistent with `tests/wording.test.mjs`, which already forbids both words across `web/src/`.
- **Affected paths**: tests/http/page-planets.test.mjs
- **Acceptance criteria**: criterion 11 reads "none of the eight touched files under `web/src/` and none of the built assets matches `/freighter|carrier/i`, `planet is adrift` or `planet adrift`".

### A7 — 2026-11-29 — accepted deviation
- **Original sha256**: 4164c222236ce726e8c16024513aaaa0543d0f9a7955eb10b6af4f3f91b50849
- **Verdict ref**: APPROVE (round 0), V1-TRANSFERS.09, lanes-reviewer
- **Deviation**: behaviour for rows the spec does not describe: a planet with a state but no `stage` key is shown as an unstaged planet with no state line and no buttons; a planet decision whose `target_id` has no `/` gives `systemId: ""` and its click calls `selectSystem("")`; `PlanetActions` posts `planetId: ""` for a row with no string id; stage headings and planet names are both `<h3>`.
- **Reason accepted**: none is reachable with the .08 server (an assigned planet always has `id`, `stage` and `state`; a planet id always has a `/`); all render with no error and no `undefined`.
- **Affected paths**: web/src/planets.ts, web/src/components/SystemView.tsx, web/src/components/PlanetActions.tsx, web/src/components/Decisions.tsx
- **Acceptance criteria**: unchanged
