# The brief and the split on the map — Implementation Plan (frontier part 2, piece 1 of 2)

> **For agentic workers:** this plan is lane-tagged for Lanes (`.lanes/config.json`). Run it with `/lanes-run`: DELEGATE tasks are emitted as specs and dispatched; KEEP tasks use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a system opened from a prospect gets a brief written by the orchestrator in the same reply as its map and approved with it, and a waiting map can be split by one answer into the streams that stay and a new prospect for the rest.

**Architecture:** No new flight, role, table or migration. The map's text format gains three blocks (`BRIEF`, `SPLIT`, `PROSPECT`), read and checked by the existing pure module. `map.drawn` and `map.approved` carry the brief; the systems reducer copies an approved brief into `systems.brief`. A split is a redraw recorded as `map.set_aside` with outcome `split`; every drawing since then is a split drawing, read from the log. The new prospect is sighted in the approval's transaction and nowhere earlier.

**Tech Stack:** Node ≥ 22.13, TypeScript, `node:sqlite`, git; Preact + Vite for the page; tests with `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-11-frontier-flights-design.md`, §6 (read §1–§4 and §11 too). Piece 2 (the course, §7) has its own plan after this one lands.

## Global Constraints

- **Vocabulary.** The orchestrator writes the **brief**; the owner **splits** a map; the rest becomes a **prospect** that is **sighted**. A map is still drawn, redrawn, approved, discarded. Never in `src/`, `web/src/` or `prompts/`: `saga`, `epic`, `sprint`, `backlog` (already enforced).
- **Names are fixed.** Command `map.split` / `splitMap` / `nexus map split <system-id> --keep <stream>... [--note <text>]`. Map action `split_map`. `map.set_aside` outcome `split` (the stored key is `outcome`). New payload fields: `map.drawn { brief?, suggested?, prospect? }`, `map.approved { brief?, split? }`, `map.set_aside { outcome: "split", kept, patterns, note? }`, `prospect.sighted { split_from? }`.
- **Only a system opened from a prospect** (`systems.prospect_id` not null) has a brief block asked of it and can be split. Every other system's map behaves exactly as today: its tests pass unchanged.
- **Nothing takes effect before the approval:** a split sights no prospect and changes no brief until `map.approved` is written, and all of it is one transaction.
- **No rung splits.** The scheduler gets no new action. It keeps drawing as today, and a drawing it sends after a split is a split drawing because the split is read from the log.
- **A split map cannot be split again.** Discarding the map is the way back to the whole prospect.
- Every state change is an appended event with a reducer; after any test scenario `rebuild` must leave `dumpProjections` byte-equal. A reducer never reads the config, git, the disk or the clock. An event without the new fields replays as before.
- SQL lives only in `src/db/statements.ts` (`tests/db/registry.test.mjs`).
- `map-state.ts` imports none of `map.ts`, `system.ts`, `dispatch.ts`, `frontier.ts` or `expedition.ts`. It may read the `prospects` and `systems` rows through statements.
- A person never reads a stored identifier (`src/core/words.ts`, `web/src/labels.ts`, `tests/words-parity.test.mjs`).
- No new dependencies. No test calls a real provider; a config patch pins `c.roles` to fake providers.
- **Security-routed files are edited only in the KEEP task that names them:** `src/validate/map-check.ts` (Task 1). No other task touches `src/validate/**`, `src/core/git.ts`, `src/server/dispatch.ts`, `src/server/lock.ts`, `src/server/http/auth.ts`, `src/db/migrations/**`.
- Tests import from `dist/`; `npm test` builds first. One area: `npm test -- "tests/<dir>/<file>.test.mjs"`. Never two `npm test` at once on the machine. A task runs its own tests and `npm test -- "tests/wording.test.mjs"`; the full suite runs once, at the final review.
- Each task lands as one commit on branch `feat/frontier-flights` (it exists and holds the design). End commit messages with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

**Before the run:** set `pipeline.ledger` in `.lanes/config.json` to `.superpowers/sdd/2026-12-11-frontier-flights-1/progress.md`.

## Review Focus

Inputs the spec implies and a person will meet; each has its test in the task named.

1. **A split answered from a stale page or a mistyped list:** a stream id that is not in the waiting map, an id given twice, every stream kept, a kept stream that depends on one left out. Each is refused by name and nothing is written (Task 3).
2. **A split drawing that never comes back** (wall hit, recall, failure, a check rejection). The next drawing, whoever sends it and by whichever command, is still a split drawing with the same kept streams (Task 3).
3. **The new prospect's id taken between the drawing and the approval** (the owner sighted one by hand). The approval is refused, says which id, and writes nothing; `map approve --file` with another id is the way on (Task 4).
4. **A file for `map approve --file` with a block missing:** no `BRIEF` on a prospect's map, no `PROSPECT` on a split map. Refused with the map check's finding; nothing approved (Tasks 2 and 4).
5. **A map of a hand-made system that carries a `BRIEF` or `SPLIT` block anyway** (the orchestrator repeats a habit). Both are ignored: the map is recorded and approved as today and `systems.brief` keeps the owner's text (Tasks 1 and 2).
6. **An older log:** `map.approved` without `brief` leaves `systems.brief` alone on replay (Task 2).

## Builder's calls, decided here

- **Three modes of the map check**, chosen by the server from the system and the log, never by the caller: `plain` (no `prospect_id`), `prospect` (opened from a prospect, no split standing), `split` (a `map.set_aside` with outcome `split` since the last discard).
- **Where the split stands** is read by `mapHistory`: the newest `map.set_aside` with outcome `split` after the newest discard. It stores `kept` and `patterns` (every territory pattern of the kept streams in the map that was split), so the territory rule needs no older event.
- **`=== SPLIT ===` in a `plain` map is ignored; in a `split` map it is a finding. `=== PROSPECT … ===` anywhere but a `split` map is a finding** (it would otherwise be dropped silently).
- **The new prospect at approval:** `sector_id` is the original's unless that sector is closed (then none); `builds_on` is the original's list, plus the original's id when the block says `this`; `split_from` is the original's id. It is placed first by a `frontier.ordered` event in the same transaction.
- **The prompt** keeps one file, `prompts/map.md`, with new placeholders filled per mode (empty for `plain`, so a plain prompt reads as today).
- **Not built here:** `prospect amend` refusing a closed sector (piece 2, with the shared rules); any change to the scheduler's plan.

## Task/Lane Map

| task | lane | tier | depends-on |
|---|---|---|---|
| 1 The map's text: brief, split and prospect blocks | KEEP | — | — |
| 2 The brief: asked, recorded, approved | DELEGATE | sol | 1 |
| 3 The split: the answer and the drawing | DELEGATE | sol | 2 |
| 4 Approving a split map | DELEGATE | sol | 3 |
| 5 HTTP, CLI and words | DELEGATE | terra | 4 |
| 6 The page | DELEGATE | terra | 5 |
| 7 End to end, the scheduler's check, docs | KEEP | — | 6 |

Security-routed (`.lanes/config.json`): Task 1 touches `src/validate/**`. It needs the owner's go before the run starts; it is built by the controller with a fresh reviewer.

## File map

| File | Responsibility | Task |
|---|---|---|
| `src/validate/map-check.ts` | parse, check and render the three new blocks; `streamGroups`, `keepRefusal` | 1 |
| `tests/fixtures/map.mjs` | `mapReply` takes `brief`, `split`, `prospect` | 1 |
| `prompts/map.md`, `src/server/commands/map.ts` | the prompt per mode; record, show, approve with the brief | 2 |
| `src/server/commands/map-state.ts` | `MapView.brief`, `.split_choices`, `.split`; `mapHistory`; `mapLine`; `setMapAside` | 2, 3 |
| `src/db/reducers/systems.ts`, `src/db/statements.ts` | an approved brief becomes `systems.brief` | 2 |
| `src/server/commands/map.ts`, `system.ts` | `splitMap`; `split_map` in `mapActions` | 3 |
| `src/server/commands/map.ts`, `frontier-state.ts` | the approval's transaction; the waiting list's wording | 4 |
| `src/server/http/commands.ts`, `src/cli/run.ts`, `src/cli/format.ts`, `src/core/words.ts`, `web/src/labels.ts` | surface | 5 |
| `web/src/types.ts`, `web/src/map.ts`, `web/src/components/SystemMap.tsx` | the page | 6 |
| `tests/e2e/map-split.test.mjs` (new), `tests/server/scheduler-map.test.mjs`, `docs/FRONTIER.md`, `CLAUDE.md` | end to end, docs | 7 |

---

### Task 1: The map's text: brief, split and prospect blocks

**Lane:** KEEP (security-routed)

**Files:**
- Modify: `src/validate/map-check.ts`
- Modify: `tests/fixtures/map.mjs`
- Test: `tests/validate/map-check.test.mjs`

**Interfaces:**
- Consumes: nothing new.
- Produces (all exported from `map-check.ts`):

```ts
export type MapSplit = { keep: string[]; reason: string };
export type MapProspect = { id: string; title: string; purpose: string; buildsOnThis: boolean };
export type ParsedMap = { /* as today, plus: */ brief: string; split: MapSplit | null; prospect: MapProspect | null;
  /** what the brief and split blocks' own shape got wrong; counted in every mode but "plain" */ blockFindings: string[] };
export type MapCheckInput = { /* as today, plus: */
  mode: "plain" | "prospect" | "split";
  /** mode "split": the streams that stay and every territory pattern they had in the map that was split */
  splitFrom?: { kept: string[]; patterns: string[] };
  /** mode "split": whether a prospect already holds this id */
  prospectTaken?: (id: string) => boolean;
};
/** Connected groups of streams by Depends on, direction ignored; each group in map order, groups in order of their first stream. */
export function streamGroups(streams: MapStream[]): string[][];
/** Why `keep` cannot be the kept side of a split of `streams`; null when it can. */
export function keepRefusal(streams: MapStream[], keep: string[]): string | null;
export function renderMap(m: { status: "DRAWN" | "QUESTIONS"; overview: string; streams: MapStream[]; questions: string; brief?: string; split?: MapSplit | null; prospect?: MapProspect | null }): string;
```

  `mode` is required: every existing caller and test passes `mode: "plain"` (Task 2 changes the callers in `map.ts`; in this task add it to the test helper that builds a `MapCheckInput`, and to the two `checkInput`/`mapCheck` call sites in `map.ts` as `"plain"` so the tree builds).

**The text.** Each marker alone on its line, like the others; `BRIEF` sits before `OVERVIEW`, `SPLIT` and `PROSPECT` after the streams:

```
=== BRIEF ===
(free text until the next marker)

=== SPLIT ===
Keep: <stream id>, <stream id>
Reason: <text, may run over lines>

=== PROSPECT <id> ===
Title: <one line>
Purpose:
<text>
Builds on: this | none
=== END PROSPECT ===
```

`NEAR_MARKER` learns `BRIEF`, `SPLIT`, `PROSPECT` and `END PROSPECT`. A status line inside a prospect block decides nothing (as inside a stream block). Parser findings, exact text: `the text has two prospect blocks`, `prospect block <id> has no end marker (the text was cut short)`, `prospect <id>: 'Builds on' must be 'this' or 'none'`. (A split block that names no stream is rule 10's finding `the split block names no stream to keep`, not the parser's, so a plain map ignores it.)

**`keepRefusal` messages, exact:** `a split keeps at least one stream`; `stream '<id>' is named more than once`; `'<id>' is not a stream of this map`; `a split that keeps every stream is no split`; `<a> depends on <b>, which is not kept`.

**New check rules, appended after rule 8 in this order:**
- 9 (modes `prospect`, `split`): `the map has no brief` when `brief` is empty.
- 10 (mode `prospect`, a split block present): `split: ` + `keepRefusal(...)` when it refuses.
- 11 (not mode `split`): `a prospect block belongs only to a split map` when `prospect` is set.
- 12 (mode `split`): `a split map names the prospect for the rest: the prospect block is missing`; `prospect '<id>': not a valid id` (`SAFE_ID`); `prospect '<id>': no title` / `no purpose`; `prospect '<id>': a prospect already holds that id`; `'<stream>': not one of the kept streams (<kept, comma-separated>)`; `'<id>': a kept stream is missing from the split map`; `<stream>: territory '<glob>' was not in the kept streams' territory` (compared as rule 6 spells globs); `a split map cannot suggest another split`.
- In mode `plain` a brief and a split block change nothing.

- [ ] **Step 1: Write the failing tests** in `tests/validate/map-check.test.mjs`, one `test` per line:
  - `parseMap reads a brief, a split suggestion and a prospect block`: brief text, `split` deep-equals `{ keep: ["a", "b"], reason: "…" }`, `prospect` deep-equals `{ id: "rest", title: "The rest", purpose: "two\nlines", buildsOnThis: true }`, `findings` empty.
  - `parseMap(renderMap(m))` gives back `brief`, `split` and `prospect` unchanged; `renderMap` of a map with none of the three equals today's output byte for byte.
  - each parser finding above, from a text built with the fixture.
  - `streamGroups`: `a`, `b←a`, `c`, `d←c` gives `[["a","b"],["c","d"]]`; one chain gives one group.
  - `keepRefusal`: one case per message; a closed set returns `null`.
  - `mapCheck` mode `prospect`: no brief → rule 9; a suggestion keeping a stream whose dependency is left out → rule 10 with `split: b depends on a, which is not kept`; a prospect block → rule 11.
  - `mapCheck` mode `split`: one case per rule 12 finding; a passing split map has no findings.
  - `mapCheck` mode `plain`: a text with brief and split blocks has exactly the findings it has without them (Review Focus 5).
- [ ] **Step 2: Extend the fixture.** `mapReply({ …, brief, split, prospect })`: `brief` a string placed before the overview; `split` `{ keep: string[], reason: string }`; `prospect` `{ id, title = "The rest", purpose = "what is left", buildsOn = "none" }`. Omitted options write nothing, so every existing caller's text is unchanged.
- [ ] **Step 3: Run** `npm test -- "tests/validate/map-check.test.mjs"`. Expected: the new tests fail (`streamGroups is not a function`, missing fields).
- [ ] **Step 4: Implement** in `src/validate/map-check.ts`. `streamGroups` is a union-find or a flood fill over `dependsOn` both ways, ids outside the map ignored.
- [ ] **Step 5: Run** the same command, then `npm test -- "tests/server/map.test.mjs"` and `npm test -- "tests/wording.test.mjs"`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(map): the map's text reads a brief, a split suggestion and a prospect block`.

---

### Task 2: The brief: asked, recorded, approved

**Lane:** DELEGATE (sol)

**Files:**
- Modify: `prompts/map.md`, `src/server/commands/map.ts`, `src/server/commands/map-state.ts`, `src/db/reducers/systems.ts`, `src/db/statements.ts`
- Test: `tests/server/map-brief.test.mjs` (new), `tests/db/` (the existing replay test file for systems, or `tests/server/map-brief.test.mjs` with `rebuild`)

**Interfaces:**
- Consumes: Task 1's `ParsedMap.brief`, `MapCheckInput.mode`, `renderMap({ brief })`.
- Produces:
  - `MapView.brief: string | null` (the waiting or approved map's brief; null for a plain map).
  - `mapHistory(...)` returns `lastMap: { overview, streams, brief: string | null } | null`.
  - `map.drawn.payload.brief`, `map.approved.payload.brief` (strings, present only for a system with a `prospect_id`).
  - Statement `"systems.setBrief": "UPDATE systems SET brief = @brief WHERE id = @id"`.
  - In `map.ts`, a module-private `modeOf(g, systemId): "plain" | "prospect" | "split"` that Task 3 extends; in this task it returns `plain` or `prospect`.

**What changes**
- `mapPrompt`: for a prospect's system the work shown is the prospect's own title and purpose (read from `prospects.bySystem`, not `systems.brief`), under the label `Purpose:`; and the prompt asks for the brief. `prompts/map.md` gets placeholders `{{work_label}}` (`Brief` or `Purpose`), `{{brief_rules}}` and `{{brief_shape}}` (both empty for `plain`). `{{brief_rules}}` must say: write a `=== BRIEF ===` block before the overview; it states what is to be built and why, what the code holds today (real paths and names), what is in and what is out, and what "done" means for someone who later reads the whole system; about a page; it is approved by the owner together with the map. `historyText` passes the last map's brief to `renderMap`.
- `checkInput` passes `mode: modeOf(g, systemId)`.
- `recordMap`: `map.drawn` carries `brief` when the mode is not `plain`.
- `showMap` renders the brief. `approveMap`: with a file, the brief is the file's (and a different brief makes `edited` true); without, the view's; the re-check of the stored map passes the brief through; `map.approved` carries `brief` when the mode is not `plain`.
- Reducer `map.approved`: when `payload.brief` is a non-empty string, also run `systems.setBrief`.

- [ ] **Step 1: Write the failing tests** in `tests/server/map-brief.test.mjs`. World: `await sentWorld(["one"])` from `tests/fixtures/frontier.mjs`, `openProspect(w.g, { id: "one" })`, `const systemId = systemIdFor("one")`, map scripts with `scriptMap(w, systemId, mapReply({ brief: "Build one.", streams: [mapStream("a")] }))` (see `tests/server/prospect-open.test.mjs` for the opening).
  - `the prompt of a prospect's system shows the purpose and asks for a brief`: capture the prompt as `tests/server/map.test.mjs` does; it contains `Purpose:`, the prospect's purpose and `=== BRIEF ===`. A hand-made system's prompt (`worldWithStreams([], { map: true })`) contains neither `Purpose:` nor `=== BRIEF ===`.
  - `a drawn map keeps its brief`: `drawMap` → `outcome: "drawn"`; `mapView(...).brief === "Build one."`; `showMap` output contains `=== BRIEF ===\nBuild one.`.
  - `a map without a brief is turned away`: reply without `brief` → `outcome: "rejected"`, `kind: "check"`, findings include `the map has no brief`.
  - `approving sets the system's brief`: after `approveMap`, `systems.byId` row `brief === "Build one."`; the prospect row's `purpose` is unchanged; `rebuild` leaves `dumpProjections` byte-equal.
  - `an edited brief is an edit`: `approveMap({ text })` with the shown text and the brief line changed → `edited: true`, and `systems.brief` is the changed text.
  - `a file without a brief is refused` (Review Focus 4): the shown text minus its `BRIEF` block → `Refusal` whose message contains `the map has no brief`; no `map.approved` event.
  - `a hand-made system ignores a brief block` (Review Focus 5): `worldWithStreams([], { map: true })`, reply with `brief` → drawn; `mapView(...).brief === null`; after approval `systems.brief` is the owner's original text.
  - `an older approval replays without touching the brief` (Review Focus 6): append `map.approved` with no `brief` (as `tests/server/map-state.test.mjs` builds events), `rebuild`; `systems.brief` unchanged.
- [ ] **Step 2: Run** `npm test -- "tests/server/map-brief.test.mjs"`. Expected: FAIL.
- [ ] **Step 3: Implement** the changes above.
- [ ] **Step 4: Run** `npm test -- "tests/server/map-brief.test.mjs"`, `npm test -- "tests/server/map*.test.mjs"`, `npm test -- "tests/db/*.test.mjs"`, `npm test -- "tests/wording.test.mjs"`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(map): a prospect's map carries the brief, approved with it`.

---

### Task 3: The split: the answer and the drawing

**Lane:** DELEGATE (sol)

**Files:**
- Modify: `src/server/commands/map.ts`, `src/server/commands/map-state.ts`, `src/server/commands/system.ts`, `prompts/map.md`
- Test: `tests/server/map-split.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's `streamGroups`, `keepRefusal`, `MapSplit`, `MapProspect`, `MapCheckInput.splitFrom` / `prospectTaken`; Task 2's `modeOf`, `MapView.brief`.
- Produces:

```ts
// map-state.ts
export type SplitChoice = { keep: string[]; why: "group" | "suggested"; reason: string | null };
export type MapView = { /* …plus: */
  split_choices: SplitChoice[];
  /** the split that stands since the last discard; `prospect` once a map drawn under it waits or is approved */
  split: { kept: string[]; note: string | null; prospect: MapProspect | null } | null;
};
export function mapHistory(...): { /* …plus: */ split: { kept: string[]; patterns: string[]; note: string | null } | null };
export function setMapAside(g, systemId, outcome: "redrawn" | "discarded" | "by_hand" | "split", via, note?, split?: { kept: string[]; patterns: string[] }): NexusEvent[];
// system.ts
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "split_map" | "discard_map";   // offered in this order
// map.ts
export async function splitMap(g: Galaxy, input: DrawInput & { keep: string[] }): Promise<MapResult>;
```

**Rules**
- `split_choices` is filled only when the status is `ready`, the system has a `prospect_id`, no split stands and the map has two or more streams: one `group` choice per group when `streamGroups` gives more than one (reason null), then the `suggested` choice from `map.drawn.payload.suggested` when the map carried a valid one. Otherwise empty.
- `split_map` is offered when the status is `ready`, the system has a `prospect_id`, no split stands, the map has two or more streams, no stop covers the system and no main-tree question is pending.
- `recordMap`: mode `prospect` stores a parsed split block as `suggested`; mode `split` passes `splitFrom` and `prospectTaken` (a `prospects.byId` lookup) to the check and stores `prospect` on `map.drawn`.
- `modeOf` returns `split` when `mapHistory(...).split` is not null.
- `splitMap` refuses, in this order and with these words, before any fuel is spent:
  - `system <name> was not opened from a prospect — only a prospect's map can be split`
  - `the map of <name> is already split — discard it to start again from the whole prospect`
  - `no map of <name> is waiting — a split is the answer to a waiting map`
  - `keepRefusal(view.streams, input.keep)`
  then calls `draw` as a redraw whose `beforeLaunch` writes `setMapAside(g, systemId, "split", via, note, { kept, patterns })` (the `approve_map` decision is resolved `redrawn`, as a redraw resolves it). A reply left unrecorded is recorded first, as `redrawMap` does.
- `historyText` gains a part whenever a split stands: `### The owner split this map`, the kept stream ids, that every other stream's work becomes a new prospect, and the note. `prompts/map.md` gets `{{split_rules}}` and `{{split_shape}}`: in mode `prospect` they describe the optional `=== SPLIT ===` suggestion (use it only when the kept streams are worth landing alone; `Keep:` must be closed under `Depends on`); in mode `split` they describe the required `=== PROSPECT <id> ===` block, that only the kept streams may be drawn, that territories may only use patterns those streams already had, that the brief covers only what stays, and that `Builds on: this` means the rest needs this work landed first. Empty in mode `plain`.
- `mapLine`: `ready` with choices → `map ready for approval (could be split)`; `ready` under a split → `map ready for approval (split: <prospect id> goes to the frontier)`.
- A redraw with a note, a plain `drawMap` after a rejection, a wall hit or a recall: all read the standing split from the log, so all are split drawings. A discard ends it (`mapHistory` already cuts at the last discard).

- [ ] **Step 1: Write the failing tests** in `tests/server/map-split.test.mjs`. World as in Task 2 with a first map of four streams `a`, `b` (deps `a`), `c`, `d` (deps `c`) and a brief; a helper `splitReply(kept, extra)` builds `mapReply({ brief, streams: kept…, prospect: { id: "one-rest" } })`.
  - `a waiting map of two groups offers the split`: `mapView(...).split_choices` deep-equals `[{ keep: ["a","b"], why: "group", reason: null }, { keep: ["c","d"], why: "group", reason: null }]`; `mapActions` includes `split_map`; `mapLine` is `map ready for approval (could be split)`.
  - `the orchestrator's suggestion is a choice`: a one-group map (`a`, `b` deps `a`) with `split: { keep: ["a"], reason: "a is useful alone" }` → one choice `{ keep: ["a"], why: "suggested", reason: "a is useful alone" }`.
  - `a one-stream map, a hand-made system and an approved map offer none`.
  - `splitting redraws with the kept streams`: script the second reply, `splitMap({ systemId, keep: ["a","b"], note: "ship ab first" })` → `outcome: "drawn"`; the log holds `map.set_aside` with `outcome: "split"`, `kept: ["a","b"]`, `patterns: ["src/a/**","src/b/**"]`, `note`; the first `approve_map` decision is resolved `redrawn`; the second drawing's prompt contains `The owner split this map` and `a, b`; `mapView(...).split` deep-equals `{ kept: ["a","b"], note: "ship ab first", prospect: { id: "one-rest", title: "The rest", purpose: "what is left", buildsOnThis: false } }`; no `prospects.byId` row `one-rest` exists; `split_choices` is empty and `mapActions` has no `split_map`.
  - Review Focus 1, one test each with its exact message: unknown id, an id twice, every stream kept, `b` without `a`; after each, no `map.set_aside` and the map still `ready`.
  - `a split drawing that draws a stream outside the kept ones is turned away`: reply with `a`, `b`, `c` → rejected, findings include `'c': not one of the kept streams (a, b)`.
  - `a split drawing without the prospect block is turned away`.
  - Review Focus 2: the split drawing's script ends out of fuel (as `tests/server/limiter-map.test.mjs` scripts a wall hit), then a plain `drawMap` with a passing split reply → drawn, and `mapView(...).split.kept` is still `["a","b"]`; the same after a first check rejection and after `redrawMap` with a note (both notes reach the prompt).
  - `a split map cannot be split again`: `splitMap` → refusal `…is already split — discard it…`.
  - `discarding ends the split`: `discardMap`, then `drawMap` with a four-stream reply → drawn, `split` null, choices offered again.
  - `rebuild` after the splitting scenario leaves `dumpProjections` byte-equal.
- [ ] **Step 2: Run** `npm test -- "tests/server/map-split.test.mjs"`. Expected: FAIL (`splitMap is not a function`).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -- "tests/server/map-split.test.mjs"`, `npm test -- "tests/server/map*.test.mjs"`, `npm test -- "tests/http/map-commands.test.mjs"`, `npm test -- "tests/wording.test.mjs"`. Expected: all pass (an existing test that lists `mapActions` for a prospect's two-stream map may need `split_map` added to its expectation; a hand-made system's lists are unchanged).
- [ ] **Step 5: Commit** `feat(map): a waiting map can be split into the streams that stay and a prospect for the rest`.

---

### Task 4: Approving a split map

**Lane:** DELEGATE (sol)

**Files:**
- Modify: `src/server/commands/map.ts`, `src/server/commands/frontier-state.ts`
- Test: `tests/server/map-split-approve.test.mjs` (new)

**Interfaces:**
- Consumes: Task 3's `MapView.split`, `split_choices`; `frontierView` (for the current order); statements `prospects.byId`, `prospects.bySystem`, `sectors.byId`.
- Produces: `approveMap` returns `{ systemId, streams, assigned, edited, finished, sighted: string | null }` (`sighted` is the new prospect's id, else null). `map.approved.payload.split = { kept: string[], prospect: { id, title, purpose, builds_on: string[], sector_id: string | null } }`.

**Rules**
- Approving a map drawn under a split writes, in the approval's one transaction and in this order: `map.approved` (with `brief` and `split`), the decision's resolution (as today), `prospect.sighted { id, title, purpose, sector_id, builds_on, split_from }`, `frontier.ordered { order: [<new id>, …the frontier as it stood] }`. Then the planets are assigned as today.
- Inside the transaction, asked again: `prospect '<id>' already exists — approve with a file that gives the rest another id (nexus map show --out, nexus map approve --file)`. Nothing is written.
- With a file: the prospect block is the file's; a file without one fails the map check (rule 12) and is refused; a changed block makes `edited` true.
- Finishing a half-assigned approval (the `approved` branch) sights nothing again.
- `ownerWaits` in `frontier-state.ts`: `approve or split the map of <title>` when the waiting map has `split_choices`; otherwise `approve the map of <title>` as today.

- [ ] **Step 1: Write the failing tests** in `tests/server/map-split-approve.test.mjs` (world of Task 3 after `splitMap`; before opening, `addSector(w.g, { id: "s1", … })` and `amendProspect(w.g, { id: "one", sectorId: "s1" })`, and `sight(w, "two")` so the frontier is not empty).
  - `nothing is sighted before the approval`: after the split map is `ready`, `frontierView(w.g).frontier` does not name `one-rest`.
  - `approving sights the rest first on the frontier`: `approveMap` → `sighted: "one-rest"`; `frontierView(...).frontier.map(p => p.id)` starts with `one-rest`; its row has `sector_id: "s1"`, `builds_on: "[]"`, `expedition_id: null`; the expedition's prospects are unchanged; planets are assigned for `a` and `b` only; `systems.brief` is the split map's brief; `rebuild` is byte-equal.
  - `Builds on: this adds the original`: the reply's prospect with `buildsOn: "this"` → `builds_on` is `["one"]`; and when `one` itself builds on a landed prospect `zero`, the list is `["zero","one"]`.
  - `a closed sector is left out`: `closeSector` before the approval → `sector_id` null, approval succeeds.
  - Review Focus 3: `sightProspect(w.g, { id: "one-rest", … })` by hand before approving → `Refusal` containing `prospect 'one-rest' already exists`; no `map.approved`; then `approveMap({ text })` with the id changed to `one-later` succeeds with `edited: true`.
  - Review Focus 4: the shown text minus its prospect block → `Refusal` containing `the prospect block is missing`.
  - `finishing an approval sights nothing twice`: make the second `assignPlanet` fail once (as `tests/server/map-recovery.test.mjs` does), approve again → exactly one `prospect.sighted` in the log.
  - `the waiting list says split`: with the first four-stream map waiting, `expeditionView(w.g).waiting_on_owner` includes `approve or split the map of <title>`; with the split map waiting it includes `approve the map of <title>`.
- [ ] **Step 2: Run** `npm test -- "tests/server/map-split-approve.test.mjs"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** that file, `npm test -- "tests/server/expedition.test.mjs"`, `npm test -- "tests/server/frontier.test.mjs"`, `npm test -- "tests/server/map*.test.mjs"`, `npm test -- "tests/wording.test.mjs"`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(map): approving a split map sights the rest at the front of the frontier`.

---

### Task 5: HTTP, CLI and words

**Lane:** DELEGATE (terra)

**Files:**
- Modify: `src/server/http/commands.ts`, `src/cli/run.ts`, `src/cli/format.ts`, `src/core/words.ts`, `web/src/labels.ts`
- Test: `tests/http/map-commands.test.mjs`, `tests/cli/map.test.mjs`, `tests/words-parity.test.mjs`

**Interfaces:**
- Consumes: `splitMap`, `MapView.split_choices`, `.split`, `.brief`, `approveMap(...).sighted`.
- Produces: HTTP `map.split { systemId, keep: string[], note?, provider?, override? }`, run through the runner exactly as `map.redraw` is (it is a flight: add it to the list at `commands.ts:138`); CLI `nexus map split <system-id> --keep <stream>... [--note <text>] [--provider <p>] [--override] [--quiet]`.

**Rules**
- Usage text gains the `map split` line after `map redraw`.
- `nexus map split` prints what `map redraw` prints for each outcome; on `drawn` it adds `the rest would become prospect <id>: approve the map to sight it`.
- `nexus map approve` appends `\n  prospect <id> sighted, first on the frontier` when `sighted` is set.
- `nexus system show` and `nexus status`, under a waiting map: when `split_choices` is not empty, one line per choice: `  could be split: keep <ids> ` + (`(a group of its own)` | `(suggested: <reason>)`) and, last, `  nexus map split <system-id> --keep <stream>...`; when a split map waits: `  split: keeps <ids>; the rest becomes prospect <id> (<title>)`.
- `src/core/words.ts` and `web/src/labels.ts`: the action `split_map` reads `split the map`; the set-aside outcome `split` needs no word (it is not shown). Keep the two files in step.

- [ ] **Step 1: Write the failing tests:** `map.split` over HTTP (unknown stream → 409 with the refusal; a good keep → the job starts and `map.drawn` follows; the body with `via: "page"` stores `page` on the resolved decision); the CLI lines above, each asserted as an exact substring; the parity test passes with the new word.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -- "tests/http/map-commands.test.mjs"`, `npm test -- "tests/cli/map.test.mjs"`, `npm test -- "tests/words-parity.test.mjs"`, `npm test -- "tests/wording.test.mjs"`. Expected: pass.
- [ ] **Step 5: Commit** `feat(map): map.split over HTTP and in the CLI`.

---

### Task 6: The page

**Lane:** DELEGATE (terra)

**Files:**
- Modify: `web/src/types.ts`, `web/src/map.ts`, `web/src/components/SystemMap.tsx`
- Test: `tests/http/page-map.test.mjs`

**Interfaces:**
- Consumes: the snapshot's `map.brief`, `map.split_choices`, `map.split`, `map_actions` with `split_map`; HTTP `map.split`.
- Produces (pure helpers in `web/src/map.ts`):

```ts
export function splitChoices(map: MapView): { label: string; keep: string[] }[];   // "Keep a, b (a group of its own)" | "Keep a (suggested: <reason>)"
export function splitCommand(systemId: string, keep: string[], note?: string): { name: "map.split"; body: Record<string, unknown> };
export function splitSummary(map: MapView): string | null;   // "Split: keeps a, b. The rest becomes prospect one-rest (The rest)." or null
```

**Rules**
- `asMap` reads the three new fields and tolerates their absence (an older server): `brief` null, `split_choices` `[]`, `split` null.
- `mapButtons` gives `split_map` the label `Split…` (no note required; the note is optional).
- `SystemMap.tsx`, function only (the page is temporary): the brief as text above the overview; under a waiting map with `split_map` offered, a `Split…` control that lists the streams as checkboxes, pre-checks a choice when its line is clicked, takes an optional note and sends `splitCommand` with `via: "page"` as the other buttons do; `splitSummary` as a line when it is not null.

- [ ] **Step 1: Write the failing tests** in `tests/http/page-map.test.mjs` for the three helpers and `asMap`'s tolerance (exact labels as above).
- [ ] **Step 2: Run** `npm test -- "tests/http/page-map.test.mjs"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** that file and `npm run build:web`. Expected: pass, build clean.
- [ ] **Step 5: Commit** `feat(bridge): the brief and the split on the map panel`.

---

### Task 7: End to end, the scheduler's check, docs

**Lane:** KEEP

**Files:**
- Create: `tests/e2e/map-split.test.mjs`
- Modify: `tests/server/scheduler-map.test.mjs`, `docs/FRONTIER.md`, `CLAUDE.md`

**Interfaces:**
- Consumes: everything above; `tests/e2e/map.test.mjs` and `tests/e2e/frontier.test.mjs` as the pattern (start the server at `manual`, write scripts, then act).

- [ ] **Step 1: Scheduler test** in `tests/server/scheduler-map.test.mjs`: `at highways a split drawing that hit the wall is drawn again as a split`: after `splitMap` ends `out_of_fuel`, move `g.now` past the reset, run one pass; the plan holds `draw_map` for the system and the recorded map's `split.kept` is the owner's list. And: `no pass ever plans a split` (a four-stream map waits at `highways`: the plan holds no action for that system).
- [ ] **Step 2: End-to-end test** `tests/e2e/map-split.test.mjs`, one scenario through the CLI against a running server: sight `one`, set out, open; the first map (four streams, two groups) waits; `nexus status` shows `approve or split the map of`; `nexus map split <id> --keep a b --note …`; `nexus map show` prints the brief and the prospect block; `nexus map approve`; `nexus frontier` lists `one-rest` first; the system's two planets are assigned.
- [ ] **Step 3: Run** both files. Expected: pass.
- [ ] **Step 4: Docs.** `docs/FRONTIER.md`: replace the "planned for part two" sentences about the brief and the split with how they work (the brief arrives with the map and is approved with it; `could be split`; `nexus map split`; the rest goes first on the frontier at approval; discard to go back), and keep the sentence about the course as planned. `CLAUDE.md`: a fork note "The frontier, part 2 piece 1 (date)" with the names, the three modes, where the split stands in the log, the approval's transaction, the departures from the parent design (design §13), and what is open; add `nexus map split` to Commands; a Gotchas line for the tests' helpers (`mapReply({ brief, split, prospect })`).
- [ ] **Step 5: The full suite, once:** `npm test`. Expected: all pass (the known load flake `tests/e2e/fuel.test.mjs:363` is rerun alone if it fails).
- [ ] **Step 6: Ask the owner** before the one live check (it spends a real pool): a split drawing on the Claude SDK provider, added as `tests/live/map-split.live.test.mjs` after the pattern of `tests/live/map.live.test.mjs`; record the one sample in `CLAUDE.md`.
- [ ] **Step 7: Commit** `test,docs: the brief and the split end to end; fork notes`.
