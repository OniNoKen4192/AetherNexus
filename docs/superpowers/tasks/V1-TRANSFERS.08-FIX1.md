# TASK: transfer-commands-cli-and-planet-reads-fix1

## Meta
- **Task ID**: V1-TRANSFERS.08-FIX1
- **Parent plan**: docs/superpowers/plans/2026-11-28-v1-transfers.md
- **Depends on**: V1-TRANSFERS.08 (round 0, committed in this worktree; keep all of it)
- **Estimated scope**: S
- **Model hint**: terra

## Objective
Three things are wrong after round 0 of V1-TRANSFERS.08:
1. **F1.** The test `8-9: CLI errors, JSON, system show and status retain old output and append waterfall reads` checks the output of `nexus system show` and `nexus status` only with unanchored patterns. It still passes when the stage lines are printed before the existing lines, when the per-planet lines are reworded or removed, and when the lines under `status` are in the wrong order. Criterion 9 of the original spec ("still prints its existing lines and then the stage lines…") is therefore not asserted.
2. **F2.** Two tests match a refusal against `/no cargo|nothing to transfer|needs no/`. That accepts the refusal of the supplies command and a phrase the code never prints. The criterion is "the command's own message".
3. **F3.** `showSystem` counts Fleet HQ's streams with its own filter on `body_status` (including `settled`, which no planet ever has) instead of counting the planets that got a stage entry from `systemStages`. One function then holds two definitions of "assigned planet".

After this round the two outputs are asserted exactly, the refusal is asserted exactly, and `hq` is counted from the planets that carry a stage entry.

## Context
- The reviewer verified the CLI, the HTTP commands and the snapshot by reading and by running them; they are correct. F1 and F2 change tests only. F3 changes one statement and no behaviour.
- The reviewer ran the assertions of F1 and F2 against round 0 and they pass with the values given below.
- "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/cli/transfer.test.mjs` | modify | F1 and F2, both inside the test titled `8-9: …`. The tests `7: …` and `10: …` stay exactly as they are. |
| `tests/http/transfer-commands.test.mjs` | modify | F2: one assertion in the test titled `1-2: …`. Nothing else changes. |
| `src/server/commands/system.ts` | modify | F3: the one statement that picks the planets counted for `hq`. Nothing else changes. |

### Do NOT touch
- `src/cli/run.ts`, `src/cli/format.ts`, `src/server/commands/query.ts`, `src/server/http/commands.ts` — accepted as they are
- `src/server/commands/planets.ts`, `transfer.ts`, `reconcile.ts`, `delivery.ts`, `dock.ts`, `assign.ts`, `deps.ts`, `src/server/scheduler/**`, `src/db/**`, `src/core/**`, `src/validate/**`, `web/**`
- `tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`, `tests/cli/cli.test.mjs`, every other test file — read and import only
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave every change uncommitted.

## Interfaces
Consumed unchanged:
```text
nexus system show <system-id> --json
  prints { system, hq, planets }; every planet has id, name and moons (an array), in orbit order;
  an assigned planet also has stage, blocked, state, actions.

nexus system show <system-id>            (human output, exact)
  line 1:            `${system id}  ${system title}`
  one line per planet, in the order of the JSON:   two spaces, then `${id}  ${name}  moons: ${moons.length}`
  then the waterfall lines: one per assigned planet, then the Fleet HQ line
  The whole output ends with one newline.

nexus status                             (human output)
  the table: one header line, then one line per assigned moon
  then, per system: an empty line, the system id, the same waterfall lines
  The whole output ends with one newline.

A transfer for a planet that holds no cargo is refused with exactly:  planet <planet name> holds no cargo
  CLI: that text and a newline on stderr, nothing on stdout, exit 2.
  HTTP: errorResponse(error).body.error is that text.
```

Produced (F3), in `src/server/commands/system.ts`:
```ts
// hq.streams   = the number of planets of the shown system that carry a stage entry (planet.stage !== undefined)
// hq.delivered = of those, the ones whose delivered_event_id !== null
// showSystem's signature, PlanetView and HqView do not change.
```

## Constraints
- Same as the original spec: `node --test` `.mjs` files importing from `dist/`; the CLI runs in a child process with `{ ...process.env, NEXUS_FAKE_SCRIPTS }`; no real provider.
- Compare whole outputs with `assert.equal` or `assert.deepEqual` after replacing `"\r\n"` with `"\n"`. Do not use a pattern for a line that this spec gives exactly.
- Vocabulary of the original spec applies (no "freighter", no "carrier"; a planet is never "finished", "closed" or "adrift").
- `npm test` builds first; never run two `npm test` at once in one tree.

## Acceptance

**Test commands (both must exit 0; run them separately, in this order):**
```bash
node -e "const fs=require('node:fs');const cli=fs.readFileSync('tests/cli/transfer.test.mjs','utf8');const http=fs.readFileSync('tests/http/transfer-commands.test.mjs','utf8');const sys=fs.readFileSync('src/server/commands/system.ts','utf8');const bad=[];if(cli.includes('assert.match(shown.out'))bad.push('system show output is still checked by pattern');if(cli.includes('assert.match(status.out'))bad.push('status output is still checked by pattern');if(!cli.includes('waiting for supplies from Fleet HQ'))bad.push('the line of planet C is not asserted');if(cli.includes('nothing to transfer')||http.includes('nothing to transfer'))bad.push('a refusal is still matched against a list of guesses');if(sys.includes('settled'))bad.push('system.ts still counts streams by body_status');if(bad.length){console.error(bad.join('; '));process.exit(1)}"
```
```bash
npm test -- "tests/http/transfer-commands.test.mjs" "tests/cli/transfer.test.mjs"
```
The first command exits 1 now. The reviewer will re-run four mutations on a scratch copy; the test `8-9: …` must fail under each:
- the waterfall lines printed before the existing lines of `system show`;
- the per-planet line of `system show` reworded;
- the per-planet lines of `system show` removed;
- the waterfall lines under `status` reversed.

**Behavioral criteria:**

- **F1 (criterion 9).** In the test `8-9: …` of `tests/cli/transfer.test.mjs`, keep the flow as it is: refusal, usage, then `delivery send`, `customs send`, `cargo dock` for T1, then `transfer send <A> --json`. Replace the pattern checks of the two outputs with:
  - Read the planets once with `nexus system show <system-id> --json` (names and moon counts do not change during the test).
  - `existing` = [`${systemId}  Demo`, then for every planet of that JSON, in order, two spaces + `${id}  ${name}  moons: ${moons.length}`].
  - `waterfall` = [`Stage 1  ${A's name}  A  delivered to Fleet HQ`, `Stage 2  ${C's name}  C  waiting for supplies from Fleet HQ`, `Fleet HQ: 1 of 2 streams delivered`].
  - The stdout of `nexus system show <system-id>` equals `[...existing, ...waterfall].join("\n") + "\n"`.
  - Split the stdout of `nexus status` on `"\n"`:
    - line 0 matches `/^task\s+body\s+status\s+round\s+latest voyage$/`;
    - line 1 matches `/^T1\s+\S+\s+merged\s+1\s+docked \(.+\)$/`;
    - the remaining lines deep-equal `["", systemId, ...waterfall, ""]`.

- **F2 (criteria 2 and 8).**
  - `tests/cli/transfer.test.mjs`, test `8-9: …`: the stderr of `transfer send <C's planet id>` equals `planet ${C's name} holds no cargo\n`. Keep the exit code 2 and the empty stdout.
  - `tests/http/transfer-commands.test.mjs`, test `1-2: …`: `mapped.body.error` equals `planet ${C's name} holds no cargo`. C's name is on the row `showSystem(w.g, w.systemId).planets.find((planet) => planet.id === w.planetOf("C"))`. Keep status 409.

- **F3.** In `showSystem`, the planets counted for `hq` are those with `stage !== undefined`. `src/server/commands/system.ts` no longer contains the word `settled`. Every existing assertion on `hq` stays and passes: `{ delivered: 1, streams: 3 }`, `{ delivered: 0, streams: 1 }`, `Fleet HQ: 1 of 3 streams delivered`, `Fleet HQ: 0 of 1 streams delivered`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not change any other source file, fixture or test file, or any other test in the two test files.
- Do not change `waterfallLines`, the CLI's output or the snapshot.
- Do not add helpers to `tests/helpers.mjs` or `tests/fixtures/**`; inline what the test needs.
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
