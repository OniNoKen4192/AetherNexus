# TASK: traffic-http-and-cli

## Meta
- **Task ID**: V1-GROUND-STOP.07
- **Parent plan**: docs/superpowers/plans/2026-11-29-v1-ground-stop.md
- **Depends on**: V1-GROUND-STOP.03, V1-GROUND-STOP.05
- **Estimated scope**: M
- **Model hint**: terra

## Objective
A person can issue and lift a ground stop over HTTP (`traffic.stop`, `traffic.resume`) and from the command line (`nexus traffic stop`, `nexus traffic resume`); `nexus status` and `nexus system show` print the standing stops first; and a `delivery send` or `customs send` whose ship was recalled says so.

## Context
The ground stop already works inside the server: `stopTraffic` / `resumeTraffic` (task .02), the recall of ships in flight (task .03), the refusals (task .04) and the reads (task .05). This task only exposes it; it adds no rule. Names are fixed by the design (`docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md` §5) and must not vary: commands `traffic.stop` / `traffic.resume`, CLI `nexus traffic stop|resume`. For a moon the id a person types is the task id, everywhere. The commands are plain synchronous commands like `transfer.send`: they do not go through the voyage runner. A recalled voyage is not a failure and not a park: its status is `recalled`, the delivery's moon is `awaiting_pickup`, a customs voyage's moon is back to `audited`. `sendDelivery` / `sendCustoms` return normally in that case, so the CLI recognises a recall by reading the returned voyage's status. Affected workflow IDs is "none": the project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/traffic-commands.test.mjs` | create | see Acceptance |
| `tests/cli/traffic.test.mjs` | create | see Acceptance |
| `src/server/http/commands.ts` | modify | two entries in `COMMANDS` |
| `src/cli/run.ts` | modify | `traffic stop`, `traffic resume`, stops in `status` and `system show`, the recalled line, usage |

### Do NOT touch
- `src/server/commands/**` — tasks .02 to .05, finished; import from them. If something is missing, STOP and report BLOCKED
- `src/server/http/runner.ts`, `src/server/http/auth.ts` and every other file under `src/server/http/`
- `src/server/scheduler/**`, `src/server/cargo-lore.ts` — task .06
- `web/**` — tasks .08 and .09
- `tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`, every existing test file — they must keep passing unchanged
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Consumed:

```ts
// src/server/commands/traffic.ts (task .02)
export type StopKind = "galaxy" | "system" | "planet" | "moon";
export type StopView = { target_kind: StopKind; target_id: string; task_id: string | null; note: string; since: string };
export function standingStops(g: Galaxy): StopView[];
export function stopCovering(g: Galaxy, place: { systemId?: string | null; planetId?: string | null; moonId?: string | null }): StopView | null;
export function stopMessage(g: Galaxy, stop: StopView): string;   // "ground stop on system 'S-x' since <ISO>: <note>"; target named `all traffic`, `system '<id>'`, `planet '<name>'`, `moon <task-id>`
export function stopTraffic(g: Galaxy, input: { target: StopKind; id?: string; note?: string }): { stop: StopView; inFlight: number };   // moon: id is the task id; throws Refusal
export function resumeTraffic(g: Galaxy, input: { target: StopKind; id?: string }): { lifted: StopView };                                 // throws Refusal when nothing stands

// src/server/commands/query.ts / system.ts (task .05)
status(g, systemId?)   // now also returns stops: StopView[]
showSystem(g, id)      // system and planets carry `stopped` / `traffic_actions`
snapshot(g, ctx)       // now also returns stops: StopView[] and traffic_actions

// src/server/http/commands.ts (today)
type Field = { type: "string" | "integer" | "strings" | "boolean"; optional?: true; values?: readonly string[] };
const s = (optional = false, values?: readonly string[]): Field
export class BadRequest extends Error {}
// Pattern to follow:
"transfer.send": { fields: { planetId: s() }, run: (g, _r, i) => sendTransfer(g, i as Parameters<typeof sendTransfer>[1]) },
// A Refusal thrown by run() already becomes 409 { error, details } through errorResponse; a BadRequest becomes 400.

// src/cli/run.ts (today): the pattern of the "transfer send" case, `need(value, "<name>")`, `out(result, () => text)`, and the accepted-first-words list that already holds "transfer" and "supplies".
// Statements: "systems.byId", "planets.byId", "moons.byTask" (@task_id), "voyages.byId".
```

Produced, HTTP (in `COMMANDS`):
- `"traffic.stop"`: fields `{ target: s(false, ["galaxy", "system", "planet", "moon"]), id: s(true), note: s(true) }` → `stopTraffic`; answers 200 `{ result: { stop, inFlight } }`.
- `"traffic.resume"`: fields `{ target: s(false, ["galaxy", "system", "planet", "moon"]), id: s(true) }` → `resumeTraffic`; answers 200 `{ result: { lifted } }`.
- A missing `id` for a non-galaxy target is a `BadRequest` (400), decided here before `stopTraffic` is called. An `id` sent with `galaxy` is ignored.

Produced, CLI:
- `nexus traffic stop <id> [--note <text>]`, `nexus traffic stop --all [--note <text>]`, `nexus traffic resume <id>`, `nexus traffic resume --all`.
- `<id>` is resolved in this order: a system id, a planet id, a task id; none → a refusal `nothing called '<id>' to stop` (for resume: `nothing called '<id>' to lift a stop on`). Neither `<id>` nor `--all` → the usual missing-argument error.
- Output of stop, where `<target>` is the target as `stopMessage` names it: `ground stop issued on <target> — <n> ships in flight are being recalled`; with one ship `— 1 ship in flight is being recalled`; with none `— no ship in flight`. Output of resume: `ground stop on <target> lifted`. `--json` prints the result object as every other command does.
- `nexus status` and `nexus system show <id>` print the standing stops first, one line each (`stopMessage`), and nothing extra when there are none.
- `nexus delivery send` / `nexus customs send`: when the returned voyage's status is `recalled`, print `recalled: <stopMessage of the stop now covering the moon> — cargo awaits pickup` (customs: `— the moon is audited again`) and exit 2; when no stop covers the moon any more, print `recalled — cargo awaits pickup` (customs: `recalled — the moon is audited again`). Every other outcome prints what it prints today.
- Usage text gains two lines under the existing command list, in its style; `traffic` is added to the accepted first words.

## Constraints
- TypeScript, ES modules with `.js` import suffixes. No new dependencies. No SQL outside `src/db/statements.ts`; this task adds none.
- No rule about what a stop covers or refuses is written here: call the functions above.
- The HTTP commands run synchronously in `run` (no `runner.start`).
- Exit codes: a refusal exits 2 as every refusal does; a successful stop or lift exits 0.
- Vocabulary in output, usage and code: a ground stop is **issued** and **lifted**, a ship is **recalled**; never "hold", "held", "pause", "freeze", "close", "interrupted" or "adrift" for these. `tests/wording.test.mjs` must pass.
- Tests are `node --test` `.mjs` files; `npm test` builds first; never run two `npm test` at once in one tree. Follow `tests/http/transfer-commands.test.mjs` and `tests/http/commands.test.mjs` (waiting on the feed) for HTTP, `tests/cli/transfer.test.mjs` for the CLI; a child `nexus` process needs `NEXUS_FAKE_SCRIPTS`; a config patch must pin `c.roles` to fake providers.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/http/traffic-commands.test.mjs" "tests/cli/traffic.test.mjs" "tests/http/commands*.test.mjs" "tests/cli/*.test.mjs"
```
The first two Touch entries create the first two files; the others exist and are green now.

**Behavioral criteria**

In `tests/http/traffic-commands.test.mjs`:
1. `"traffic.stop answers 200 with the stop and the ships in flight"`.
2. `"a second traffic.stop on the same target is 409"`.
3. `"traffic.stop without an id for a system is 400"`.
4. `"an unknown target value is 400"`.
5. `"traffic.resume answers 200, and 409 when nothing stands"`.
6. `"delivery.send to a stopped moon is 409 with the stop in details"`.
7. `"a slow delivery started through the server is recalled by traffic.stop and the moon is awaiting_pickup"`: the voyage's status is `recalled`, no decision is pending.
8. `"the snapshot read carries stops"`.

In `tests/cli/traffic.test.mjs`:
9. `"traffic stop resolves a system id, a planet id and a task id"`: each prints `ground stop issued on` with the right target wording.
10. `"traffic stop --all then traffic resume --all"`: `all traffic` in both lines.
11. `"an unknown id is refused"`: exit 2, `nothing called 'nope' to stop`.
12. `"status prints standing stops first"`, and `system show` does too; with none standing the output is what it was.
13. `"--note is stored and shown"`: the note is in the `status` line.
14. `"--json prints the result object"`.
15. `"a recalled delivery send says so and exits 2"`: a child `nexus delivery send` on a slow fake script, a stop issued from the test's own galaxy handle; the child prints a line starting `recalled:` and ending `cargo awaits pickup`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not add authentication, a new HTTP route or a new feed message: the commands use the existing command route.
- Do not add `traffic` subcommands other than `stop` and `resume` (no `list`: `status` shows the stops).
- Do not change the page (tasks .08 and .09) or any file under `src/server/commands/`.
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
- **Original sha256**: 495df7fe1e32b28da6ed1b03f6e3b92fae1d6305c8279d757e2860d7a287a7a1
- **Verdict ref**: APPROVE, V1-GROUND-STOP.07, lanes-reviewer, first pass
- **Deviation**: the test for criterion 12 is titled "status prints standing stops first, and system show does too; with none standing the output is what it was" instead of "status prints standing stops first".
- **Reason accepted**: the title begins with the quoted name and one test covers the whole criterion (first line of `status`, first line of `system show`, output unchanged after the lift); nothing depends on the title.
- **Affected paths**: `tests/cli/traffic.test.mjs`
- **Acceptance criteria**: criterion 12 is covered by the test of that longer title; otherwise unchanged.

### A2 — 2026-11-30 — accepted deviation
- **Original sha256**: 495df7fe1e32b28da6ed1b03f6e3b92fae1d6305c8279d757e2860d7a287a7a1
- **Verdict ref**: APPROVE, V1-GROUND-STOP.07, lanes-reviewer, first pass
- **Deviation**: the CLI gets the target wording for `ground stop issued on <target>` and `ground stop on <target> lifted` by cutting the `stopMessage` string (`stopTarget` in `src/cli/run.ts`: drops the leading `ground stop on `, keeps what precedes the first ` since `).
- **Reason accepted**: `src/server/commands/traffic.ts` exports no function for the target name alone and was off limits. The cut is wrong only for a name containing ` since `; planet names and task ids become git branch segments and cannot hold a space. If `stopMessage`'s wording ever changes, `stopTarget` must change with it.
- **Affected paths**: `src/cli/run.ts`
- **Acceptance criteria**: unchanged.

### A3 — 2026-11-30 — accepted deviation
- **Original sha256**: 495df7fe1e32b28da6ed1b03f6e3b92fae1d6305c8279d757e2860d7a287a7a1
- **Verdict ref**: APPROVE, V1-GROUND-STOP.07, lanes-reviewer, first pass
- **Deviation**: `nexus system show <id>` prints its stop lines from `status(g, <system-id>).stops`, not from the `showSystem` result.
- **Reason accepted**: the spec named no source; this prints the same stops as `nexus status <system-id>` (the galaxy's, the system's, and those on its planets and moons), which `showSystem`'s per-place `stopped` (nearest covering stop only) cannot list in full. `system show --json` still prints the `showSystem` object unchanged.
- **Affected paths**: `src/cli/run.ts`
- **Acceptance criteria**: unchanged.
