# TASK: map-split-surface

## Meta
- **Task ID**: FRONTIER-FLIGHTS-PIECE-1.05
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-flights-piece-1.md
- **Depends on**: FRONTIER-FLIGHTS-PIECE-1.03 (`splitMap`, `MapView.split_choices`, `.split`), .04 (`approveMap(...).sighted`)
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The split is reachable from outside the process: `map.split` over HTTP and `nexus map split` in the terminal, and the terminal's reads say when a waiting map could be split or was split.

## Context
Design: `docs/superpowers/specs/2026-12-11-frontier-flights-design.md` §6.2. The commands exist as functions; this task only exposes them, following the lines `map.redraw` and `map redraw` already draw. A split is a flight (a drawing), so over HTTP it goes through the runner exactly like `map.redraw`: it answers 202 with a voyage id when it launched.

Decisions the code cannot tell you:
- `map.split`'s fields: `systemId`, `keep` (a list of non-empty strings, required), `note` (optional), `provider` (optional), `override` (optional). The validator already accepts `via` on every command.
- No shown word is added: `split_map` is an action name (the page turns actions into button labels itself), and the stored outcome `split` is never shown. `src/core/words.ts` and `web/src/labels.ts` are not touched. (This departs from the plan's file list, which named them; nothing in them needs to change.)
- `--keep` takes one or more stream ids, like `--territory` on `planet assign` takes several globs.

Vocabulary for anything a person reads: the owner **splits** a map; streams are **kept**; the rest becomes a **prospect** that is **sighted**. Never, in any casing: `saga`, `epic`, `sprint`, `backlog`.

Affected workflow IDs are `none`: the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/map-commands.test.mjs` | modify | add the `map.split` tests; change no existing test |
| `tests/cli/map.test.mjs` | modify | add the CLI tests; change no existing test |
| `src/server/http/commands.ts` | modify | the `map.split` entry; add it to the list of flight commands in `runCommand` |
| `src/cli/run.ts` | modify | usage line, `map split`, the extra line of `map approve` |
| `src/cli/format.ts` | modify | `waterfallLines`: the split lines under a waiting map |

### Do NOT touch
- `src/server/commands/**`, `src/validate/**`, `src/db/**` — consumed only. If a function does not do what this spec says it does, STOP and report BLOCKED.
- `src/core/words.ts`, `web/**`, `src/server/scheduler/**`, `tests/fixtures/**`, `tests/helpers.mjs`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the reason.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

### Existing (current code), consumed as it is

```ts
// src/server/commands/map.ts
export async function splitMap(g: Galaxy, input: DrawInput & { keep: string[] }): Promise<MapResult>;
//   DrawInput = { via?; systemId: string; provider?: string; override?: boolean; note?: string; onEvent?; signal?; onLaunched?; … }
//   MapResult as for redrawMap: { outcome: "drawn", voyageId, streams, notes, decisionId, flew? } | { outcome: "rejected", … } | { outcome: "failed" | "recalled" | "out_of_fuel", … } | { outcome: "tree_question", … }
export function approveMap(g, input): { systemId; streams: string[]; assigned: string[]; edited: boolean; finished: boolean; sighted?: string };   // `sighted` is a plain key, present only when the approval sighted a prospect

// src/server/commands/map-state.ts
export type SplitChoice = { keep: string[]; why: "group" | "suggested"; reason: string | null };
export type MapView = { /* … */ split_choices: SplitChoice[]; split: { kept: string[]; note: string | null; prospect: MapProspect | null } | null };
//   MapProspect = { id: string; title: string; purpose: string; buildsOnThis: boolean }

// src/server/http/commands.ts (today)
"map.redraw": { fields: { systemId: s(), note: s(), provider: s(true), override: boolean(true) },
  run: (g, runner, i) => runner.start(i["systemId"] as string, ({ signal, onLaunched }) => redrawMap(g, { ...(i as {…}), signal, onLaunched })) },
// strings(optional?) is the field type for a list of non-empty strings (see "planet.assign": territory: strings()).
// runCommand: the names listed in its `if (name === "delivery.send" || … || name === "map.redraw" || …)` answer 202 { voyageId } when launched.

// src/cli/run.ts (today): case "map draw" / "map redraw" builds `input`, calls interruptible(...), prints mapLines(systemId, r.value), sets exit code 1 for "failed", 2 for anything else but "drawn".
//   case "map approve" prints `${…"map approved"}: ${streams}` + one "\n  planet assigned for stream <id>" per assigned stream.
// src/cli/format.ts (today): waterfallLines(shown: { hq; planets; hq_line?; map?: MapView }) — under a waiting map (status "ready") one line per stream.

// tests: tests/http/map-commands.test.mjs and tests/cli/map.test.mjs show the harnesses. A prospect's system through the CLI:
//   nexus prospect sight one --title One --purpose "p"; nexus expedition set-out one; nexus prospect open one --json  → { systemId, … }
//   map scripts are written by system id (writeMap in tests/cli/map.test.mjs); tests/fixtures/map.mjs mapReply({ brief, split, prospect }).
```

### Produced

```ts
// src/server/http/commands.ts
"map.split": { fields: { systemId: s(), keep: strings(), note: s(true), provider: s(true), override: boolean(true) }, run: /* through runner.start, as map.redraw */ }
// and "map.split" joins the flight names in runCommand (202 { voyageId } when launched, else 200 { result }).
```

**CLI.**
- Usage text gains, after the `map redraw` line: `  map split <system-id> --keep <stream>... [--note <text>] [--provider <p>] [--override] [--quiet]`.
- `nexus map split <system-id> --keep a b [--note …]`: `--keep` is required (`need`), `--refuel` is refused as for a drawing (`a drawing never refuels`). It prints what `map redraw` prints for the outcome (`mapLines`), and for `drawn` one more line: `the rest would become prospect <id>: approve the map to sight it` (the id from `mapView(g, systemId).split?.prospect?.id`). Exit codes as `map redraw`. With `--json` the result object is printed as for `map redraw`.
- `nexus map approve`: when the result has `sighted` the human output gains a last line `  prospect <id> sighted, first on the frontier`.

**`waterfallLines`** (used by `nexus system show` and `nexus status`), after the waiting map's stream lines:
- when `map.split_choices` is not empty: one line per choice, `  could be split: keep <ids joined by ", "> (a group of its own)` for `why: "group"` or `  could be split: keep <ids> (suggested: <reason>)` for `why: "suggested"`; then one line `  nexus map split <system-id> --keep <stream>...` — the function gets no system id today: add an optional `systemId?: string` to its `shown` parameter and print this line only when it is given; pass it from both callers in `src/cli/run.ts` if they have it at hand, else leave the line out there.
- when `map.split?.prospect` is set and the map is `ready`: `  split: keeps <kept ids joined by ", ">; the rest becomes prospect <id> (<title>)`.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules with `.js` import suffixes. No new dependency.
- The HTTP layer adds no rule of its own: every refusal comes from `splitMap` and reaches the client as the existing refusal response does.
- Existing tests in the two test files are not changed.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command
```
npm test -- "tests/http/map-commands.test.mjs" "tests/cli/map.test.mjs" "tests/words-parity.test.mjs"
```
Runnable now and red only after the new tests are added: adding them is this task's first step. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the command outside it.

### Behavioral criteria
1. HTTP: `POST /api/commands/map.split` without `keep` is a 400 naming the field; with an unknown stream it is the refusal response (the status and shape `map.redraw`'s refusals have in this file) whose message contains `'zz' is not a stream of this map`; with a good `keep` on a prospect's waiting four-stream map it answers 202 with a `voyageId`, and afterwards the snapshot's system has `map.split.kept` equal to the list sent.
2. HTTP: a body with `via: "page"` stores `via: "page"` on the `decision.resolved` event that the split wrote for the `approve_map` decision.
3. CLI: `nexus map split <id> --keep a b --note "ship ab first"` on a prospect's waiting map exits 0 and prints a line `the rest would become prospect one-rest: approve the map to sight it`; without `--keep` it exits non-zero naming `--keep`; with `--refuel` it is refused.
4. CLI: `nexus map approve <id>` on that split map prints `  prospect one-rest sighted, first on the frontier`; on an ordinary map it prints no such line (the existing approve tests pass unchanged).
5. CLI: `nexus system show <id>` with the four-stream map of two groups waiting prints `  could be split: keep a, b (a group of its own)` and `  could be split: keep c, d (a group of its own)`; with a suggestion it prints `(suggested: <reason>)`; with the split map waiting it prints `  split: keeps a, b; the rest becomes prospect one-rest (The rest)`.
6. `nexus map show <id>` on the split map prints the brief and the `=== PROSPECT one-rest ===` block (no code change expected: it proves the read end to end).
7. The usage text contains the `map split` line.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- The page (task .06), the scheduler, documentation (task .07).
- New words in `src/core/words.ts` / `web/src/labels.ts`.
- Any change to what `splitMap` or `approveMap` do.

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

### A1 — 2026-12-11 — accepted deviation
- **Original sha256**: 977bcf2b2ba2534f400f414d9a750e70f5ced47737618548a16246c7ded5122f
- **Verdict ref**: APPROVE, FRONTIER-FLIGHTS-PIECE-1.05, lanes-reviewer (round 0)
- **Deviation**: `nexus map split` prints `the rest would become prospect <id>: approve the map to sight it` for a `drawn` outcome only when `mapView(g, systemId).split?.prospect` exists.
- **Reason accepted**: a split map that passes the map check always names a prospect (rule 12), so the condition only keeps the line from printing `undefined`.
- **Affected paths**: `src/cli/run.ts`
- **Acceptance criteria**: unchanged

### A2 — 2026-12-11 — accepted deviation
- **Original sha256**: 977bcf2b2ba2534f400f414d9a750e70f5ced47737618548a16246c7ded5122f
- **Verdict ref**: APPROVE, FRONTIER-FLIGHTS-PIECE-1.05, lanes-reviewer (round 0)
- **Deviation**: `--keep` is a repeatable option, and every positional after the system id is also a kept stream (`--keep a b`, `--keep a --keep b` and `<id> b --keep a` all keep a and b; the flag's values come first).
- **Reason accepted**: the spec's own command `--keep a b` needs it, because `parseArgs` gives a repeatable option one value per flag. It matches how `frontier order <id>...` and `expedition set-out <prospect-id>...` take their lists, and it also accepts the repeated-flag form of `--territory` and `--depends-on`. A word that is not a stream of the map is refused by `splitMap`.
- **Affected paths**: `src/cli/run.ts`
- **Acceptance criteria**: unchanged

### A3 — 2026-12-11 — accepted deviation (correction to the Context)
- **Original sha256**: 977bcf2b2ba2534f400f414d9a750e70f5ced47737618548a16246c7ded5122f
- **Verdict ref**: APPROVE, FRONTIER-FLIGHTS-PIECE-1.05, lanes-reviewer (round 0)
- **Deviation**: the Context calls the stored outcome `split`. That is the outcome of `map.set_aside`; the `approve_map` decision the split answers is resolved `redrawn` (task .03, by design). Criterion 2's test finds the `decision.resolved` event by outcome `redrawn` and the system id and asserts `via: "page"`; it does not assert the decision's kind.
- **Reason accepted**: the code is as designed and the Context sentence was loose. The test's world holds exactly one such event on that system, so the assertion is not ambiguous.
- **Affected paths**: `tests/http/map-commands.test.mjs`
- **Acceptance criteria**: criterion 2 reads: a body with `via: "page"` stores `via: "page"` on the `decision.resolved` event (outcome `redrawn`) that the split wrote for the `approve_map` decision.

### A4 — 2026-12-11 — accepted deviation
- **Original sha256**: 977bcf2b2ba2534f400f414d9a750e70f5ced47737618548a16246c7ded5122f
- **Verdict ref**: APPROVE, FRONTIER-FLIGHTS-PIECE-1.05, lanes-reviewer (round 0)
- **Deviation**: the suggested-choice test uses a two-stream map, and the `nexus status` path of `waterfallLines` gets `systemId` and has no test.
- **Reason accepted**: criterion 5 names `nexus system show` only. The reviewer's probe showed `nexus status` printing the same lines. Recorded as a minor for the final review.
- **Affected paths**: `tests/cli/map.test.mjs`, `src/cli/run.ts`
- **Acceptance criteria**: unchanged

### A5 — 2026-12-11 — accepted deviation
- **Original sha256**: 977bcf2b2ba2534f400f414d9a750e70f5ced47737618548a16246c7ded5122f
- **Verdict ref**: APPROVE, FRONTIER-FLIGHTS-PIECE-1.05, lanes-reviewer (round 0)
- **Deviation**: the new CLI tests are numbered 24 to 26; the last existing one is 22.
- **Reason accepted**: cosmetic; test titles are unique.
- **Affected paths**: `tests/cli/map.test.mjs`
- **Acceptance criteria**: unchanged
