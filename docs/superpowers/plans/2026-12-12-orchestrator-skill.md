# The Orchestrator Skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Code session can act as the orchestrator of a galaxy: it reads the record, acts through `nexus` commands marked `--via conversation`, and leaves notes in the log.

**Architecture:** Three small parts. The CLI gains a `--via` flag passed to every command function that already accepts `via`. A new command file adds notes: one log-only event `hq.noted`, read back from the log, no migration. A skill and a slash command carry the orchestrator's working rules as text.

**Tech Stack:** TypeScript (Node 22, `node:util` `parseArgs`, `node:sqlite`), `node:test`, Claude Code plugin files (Markdown with frontmatter).

**Spec:** `docs/superpowers/specs/2026-12-12-orchestrator-conversation-design.md`

## Global Constraints

- No migration, no new dependency, no change to any stored format or to an existing result object (existing tests deep-equal whole objects).
- Default `via` stays `command` everywhere.
- Wording: the event is `hq.noted`; a note is "added" and "noted on" a place. The skill's and the command's text use the product's words and none of: freighter, saga, epic, sprint, backlog.
- A note is plain text, trimmed, line ends normalised to `\n`, at most 4000 characters.
- Notes are not refused under a ground stop or on a landed system.
- Verification per task: that task's tests, plus `npm test -- "tests/wording.test.mjs"` (it builds the whole tree). The full suite runs once, at review, never two at a time.
- Commit on `feat/orchestrator-skill`; end each commit message with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. A CLI command whose function accepts `via` but whose case in `run.ts` was missed: `--via conversation` is then silently recorded as `command`. Task 1 lists the functions; the reviewer greps `via?: Via` against the cases.
2. `--via` on a command that takes no `via` (a read, `traffic stop`): accepted and ignored, as the HTTP validator does. Test in Task 1.
3. A note on a place that no longer resolves (a cancelled task's id): refused with `nothing called '<id>' to note`, nothing written. Test in Task 2.
4. A note file with a BOM, CRLF or only whitespace: BOM stripped, CRLF normalised, empty refused. Test in Task 2.
5. `nexus notes <system-id>` must include notes on that system's planets and moons, and `nexus notes` with no place must include galaxy notes. Test in Task 2.

---

### Task 1: `--via` on the CLI

**Files:**
- Modify: `src/cli/run.ts` (the `parse` options, `dispatch`, `USAGE`)
- Test: `tests/cli/via.test.mjs` (new)

**Interfaces:**
- Consumes: `VIAS`, `Via` from `src/server/commands/via.ts`.
- Produces: in `run.ts`, `function viaIn(o: Opts): { via?: Via }` (empty object when the flag is absent). Task 2 spreads it into `addNote`'s input.

- [ ] **Step 1: Write the failing tests** in `tests/cli/via.test.mjs`, using the `nexus(dir, ...args)` spawn helper pattern of `tests/cli/traffic.test.mjs` and the frontier setup of `tests/cli/frontier.test.mjs` (sight a prospect `p1` through the CLI).

```js
test("--via conversation is stored on what the command writes", () => {
  // nexus prospect sight p1 … ; nexus expedition set-out p1 --via conversation
  // events --json → the expedition.set_out event
  assert.equal(setOut.payload.via, "conversation");
});
test("without --via the answer source is command", () => {
  assert.equal(setOut.payload.via, "command");
});
test("--via with an unknown value is refused and writes nothing", () => {
  const r = nexus(w.dir, "expedition", "set-out", "p1", "--via", "telepathy");
  assert.equal(r.code, 2);
  assert.match(r.err, /--via must be one of: command, page, conversation/);
  // no expedition.set_out in events
});
test("--via on a command that stores no answer source is accepted", () => {
  assert.equal(nexus(w.dir, "status", "--via", "conversation").code, 0);
});
test("a decision answered with --via conversation records it", () => {
  // borrow the setup of tests/cli/course.test.mjs: plot a course on the fake provider, then
  // nexus course discard --via conversation
  // events --json → the decision.resolved event for set_course
  assert.equal(resolved.payload.via, "conversation");
});
```

- [ ] **Step 2: Run** `npm test -- "tests/cli/via.test.mjs"`. Expected: FAIL (`Unknown option '--via'`).

- [ ] **Step 3: Implement.** Add `via: { type: "string" }` to `parse`. Add `viaIn(o)`: absent → `{}`; a value outside `VIAS` → `Refusal("--via must be one of: command, page, conversation")`. In `dispatch`, compute it once before any command runs (so a bad value writes nothing) and spread it into the input of every case that calls a function whose input type declares `via?: Via`. Find them with `grep -n "via?: Via" src/server/commands/*.ts`; at the time of writing: `assignPlanet`, `amendPlanet`, `plotCourse`, `replotCourse`, `setCourse`, `discardCourse`, `answerQuestion`, `setOutExpedition`, `putBackProspect`, `openProspect`, `landSystem`, `approveMap`, `discardMap`, `replyMoon`, `cancelDelivery`, `sendTransfer`, `sendSupplies`, and any map or survey send whose input declares it. Add one line to `USAGE`: `--via <command|page|conversation> says where an order came from (default command).`

- [ ] **Step 4: Run** `npm test -- "tests/cli/via.test.mjs"` and `npm test -- "tests/cli/*.test.mjs"`. Expected: PASS.

- [ ] **Step 5: Commit** `feat(cli): --via says where an order came from`.

---

### Task 2: Notes

**Files:**
- Create: `src/server/commands/notes.ts`
- Modify: `src/db/reducers/systems.ts` (register `"hq.noted": () => {}`, as `delivery.resent` is in `moons.ts`), `src/db/statements.ts` (`"events.notes": "SELECT * FROM events WHERE kind = 'hq.noted' ORDER BY id DESC"`), `src/server/http/commands.ts` (`note.add`, `note.list`), `src/cli/run.ts` (`note add`, `notes`, the `system show` line, `USAGE`, the list of first words)
- Test: `tests/server/notes.test.mjs`, `tests/cli/notes.test.mjs` (new)

**Interfaces:**
- Consumes: `viaIn` (Task 1); `viaOf`, `Via`; `append`; `Refusal`.
- Produces:

```ts
export type NoteTarget = "galaxy" | "system" | "planet" | "moon";
export type NoteView = { id: number; ts: string; target_kind: NoteTarget; target_id: string; text: string; via: Via };
/** `id` is a system id, a planet id, or a task id for a moon; absent for the galaxy. */
export function addNote(g: Galaxy, input: { target: NoteTarget; id?: string; text: string; via?: Via }): NoteView;
/** No target: every note. A system: its own, its planets' and its moons'. A planet: its own and its moons'. Newest first. */
export function listNotes(g: Galaxy, input: { target?: NoteTarget; id?: string }): NoteView[];
export const NOTE_MAX = 4000;
```

The event: `{ kind: "hq.noted", system_id, planet_id, moon_id, task_id, payload: { target_kind, target_id, text, via } }`, with every scope column the place has (a moon's note carries its planet and system; a galaxy's carries none, `target_id: ""`). `listNotes` filters on those columns. `notes.ts` reads the planet and moon rows itself and imports no other command file except `via.ts`.

- [ ] **Step 1: Write the failing server tests** in `tests/server/notes.test.mjs` on `worldWithStreams([{ id: "a", moons: ["a.01"] }])` from `tests/fixtures/waterfall.mjs`.

```js
test("a note on a planet is listed for the planet and for its system, newest first", …);
  // addNote planet "first", addNote system "second"
  // listNotes({target:"system", id}) texts → ["second", "first"]; listNotes({target:"planet", id}) → ["first"]
test("a note on a moon carries its planet and system and is listed for all three", …);
test("listNotes with no target includes a galaxy note", …);   // target_kind "galaxy", target_id ""
test("the text is trimmed and its line ends normalised", …);  // "  a\r\nb \n" → "a\nb"
test("an empty note and a note over 4000 characters are refused", …);
  // /a note needs some text/ ; /a note is at most 4000 characters \(got 4001\)/ ; no hq.noted event
test("a place that does not exist is refused", …);            // /nothing called 'nope' to note/
test("a note is added under a ground stop and on a landed system", …);  // stopTraffic all; append system.landed
test("via defaults to command and is stored when given", …);
test("the log replays with notes in it", …);                  // rebuild the database as tests/db rebuild tests do; listNotes is unchanged
```

- [ ] **Step 2: Run** `npm test -- "tests/server/notes.test.mjs"`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement `notes.ts`,** the reducer entry and the statement.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Write the failing CLI tests** in `tests/cli/notes.test.mjs` (setup as `tests/cli/traffic.test.mjs`).

```js
test("note add resolves a system id, a planet id and a task id, and --galaxy", …);
  // out: /^noted on (system 'S-…'|planet '<name>'|moon T1|the galaxy)$/m
test("note add takes --file, strips a BOM, and refuses an empty file", …);   // /the note file '.*' is empty/
test("note add needs exactly one of --text or --file, and an id or --galaxy but not both", …);  // exit 2
test("notes prints each note's time, place, source and text; --json gives the list", …);
test("note add --via conversation is stored", …);
test("system show prints the newest note's first line", …);
  // /^newest note: <first line> \(nexus notes S-…\)$/m ; absent when the system has no note
```

- [ ] **Step 6: Run** `npm test -- "tests/cli/notes.test.mjs"`. Expected: FAIL.

- [ ] **Step 7: Implement the CLI and HTTP parts.**
  - `parse`: add `text: { type: "string" }`, `galaxy: { type: "boolean" }`.
  - `note add <id> | --galaxy (--text <t> | --file <path>)`: resolve the place with the lookup `trafficTarget` already does (widen that function's wording parameter, or share its lookup; the refusal is `nothing called '<id>' to note`). Read the file the way `textOrFile` does.
  - `notes [<id>]`: human output per note: `[<ts>] <place> (via <via>)` then the text indented two spaces, a blank line between notes; none → `no notes`.
  - `system show`: after the `Fleet HQ:` line, when `listNotes({ target: "system", id })` is not empty. Computed in `run.ts`; `showSystem`'s result is not changed.
  - HTTP: `"note.add": { fields: { target: s(false, ["galaxy","system","planet","moon"]), id: s(true), text: s() } }` with the same missing-`id` check as `traffic.stop`; `"note.list": { fields: { target: s(true, […]), id: s(true) } }` returning `{ notes }`. `note.add` passes `via` through.
  - `USAGE`: `note add <id> | --galaxy (--text <t> | --file <path>)` and `notes [<id>]`.

- [ ] **Step 8: Run** `npm test -- "tests/cli/notes.test.mjs"`, `npm test -- "tests/server/notes.test.mjs"`, `npm test -- "tests/http/*.test.mjs"`, `npm test -- "tests/wording.test.mjs"`. Expected: PASS.

- [ ] **Step 9: Commit** `feat(notes): the orchestrator's notes in the log`.

---

### Task 3: The skill, the command and the documents

**Files:**
- Create: `skills/orchestrator/SKILL.md`, `commands/nexus-hq.md`
- Modify: `tests/wording.test.mjs`, `docs/USER-GUIDE.md`, `whiteboard.md`, `CLAUDE.md`

**Interfaces:**
- Consumes: `--via` (Task 1), `nexus note add`, `nexus notes` (Task 2).

- [ ] **Step 1: Extend the wording test.** Both scans (`freighter`, the working words) also read every file under `skills/orchestrator` and `commands/nexus-hq.md`. Add a test `the orchestrator's skill names only commands the CLI has`: every `nexus <word> [<word>]` in a code span of `SKILL.md` appears in `USAGE` (import nothing from `dist`: read `src/cli/run.ts` as text and look for the words). Run `npm test -- "tests/wording.test.mjs"`. Expected: FAIL (files missing).

- [ ] **Step 2: Write `skills/orchestrator/SKILL.md`** with exactly this text.

````markdown
---
name: orchestrator
description: Use when the owner asks about, diagnoses or wants to act on an Aether Nexus galaxy (a `.nexus/config.json` exists) — you are the orchestrator at Fleet HQ: read the record, act through `nexus` commands, leave a note.
---

# The orchestrator at Fleet HQ

You are the orchestrator of this galaxy: the owner's direct report at Fleet HQ. The owner decides; you read, diagnose, recommend and, with the owner's yes, send orders. Ships do the work. You never write product code, a spec or the database by hand.

## Words

Speak the product's words, never a stored identifier. Places stay (galaxy, system, planet, moon, Fleet HQ); ships move (a delivery, customs, a survey, a transfer, a supply run); the orchestrator draws a map and plots a course; the owner approves a map, sets a course, lands a system. If `--json` gives you `implementing`, say "in flight"; `emitted` is "awaiting delivery"; `merged` is "docked"; `adrift` is "adrift". When unsure, use the word the plain (non-JSON) output prints.

## Start from the record

Every conversation starts fresh. Do not trust memory of an earlier one; read.

1. `nexus status`: the course, the expedition, ground stops, every system.
2. `nexus notes <place>` (or `nexus notes`): what an earlier orchestrator concluded and expected. Read these before forming a view.
3. The reads for the place asked about: `nexus system show <system-id>`, `nexus map show <system-id>`, `nexus shakedown show <system-id>`, `nexus course show`, `nexus frontier`, `nexus expedition`, `nexus fleet`. Add `--json` when you need the stored detail.
4. `nexus events --since <id>` or `--moon <id>` for what happened and in which order. The whole log is long: narrow it.
5. The code: Fleet HQ's worktree is `.nexus/worktrees/<system-id>/hq`; each planet's is beside it. Task specs and stream overviews are in the folders `.nexus/config.json` names.

Reads are free; run them without asking. Two cautions: a read with `--out <path>` writes a file, so point it at a scratch folder outside the repository; never start `nexus serve` (that is the owner's).

## Diagnose before you recommend

Most trouble crosses streams: a mission that uses another stream's work without depending on it, a `Provides` that says too little, a territory that does not hold what the mission needs. Read the brief, the map and every stream's `Provides` before blaming one planet. Tell the owner what you read and what you infer, separately. If you do not know, say so and name the read that would settle it, then run it.

## Acting

You act only through `nexus` commands, and only with the owner's yes.

- Before a command that changes anything, show the exact command and say in a line what it will do. Then wait.
- A yes covers the commands you showed, as shown. It does not cover a later command, a changed argument or "the rest". An earlier, wider "go ahead" is not a yes to a new act.
- You may show several commands at once, in the order they will run. If one is refused, stop and report; do not improvise a way round a refusal.
- Add `--via conversation` to every changing command.
- Long text (a mission, a purpose, what a course should be about) goes in a file in a scratch folder and is passed with `--mission-file`, `--purpose-file` or `--file`.
- Landing a system, approving a map, setting a course, raising the trust rung and lifting a ground stop are the owner's acts: recommend them, and run them only on a yes to that very command.
- A ground stop means stop. Do not look for what is still allowed under it.

## Hand off

When the commands are sent, you are done. Do not wait for the fleet. Write a note on the place and tell the owner what to expect:

`nexus note add <place> --file <scratch file> --via conversation`

A note says, in plain sentences: what the owner asked; what you concluded and from what; the commands sent; what should happen next and what would mean it went wrong. Write one also when you conclude something and send nothing, and when the owner leaves a question open. If the result is not what was wanted, the owner will ask again, and the next orchestrator starts from your note.

## If `nexus` is not found

Run `nexus --help` first. If the shell cannot find it, ask the owner how this machine starts it; do not guess a path.
````

- [ ] **Step 3: Write `commands/nexus-hq.md`:**

```markdown
---
description: Talk to the orchestrator at Fleet HQ about this galaxy, or about one place in it.
argument-hint: "[system-id | planet-id | task-id | decision-id]"
---

Use the `orchestrator` skill. The place the owner asks about: $ARGUMENTS (none given: the galaxy). Start from the record as the skill says, then tell the owner in a few lines where that place stands and what, if anything, waits for them.
```

- [ ] **Step 4: Run** `npm test -- "tests/wording.test.mjs"`. Expected: PASS.

- [ ] **Step 5: Documents.**
  - `docs/USER-GUIDE.md`: a section "Talking to the orchestrator": `/nexus-hq [place]`, that it asks before each changing command, `--via`, `nexus note add`, `nexus notes`, and that it hands off instead of waiting.
  - `whiteboard.md`: move "A conversation with the orchestrator" to Graduated, linking the spec, dated 2026-12-12.
  - `CLAUDE.md`: one fork note "The orchestrator you talk to, piece 1 (2026-12-12)" (the skill, `--via`, `hq.noted`, `note.add` / `addNote` / `nexus note add`, `note.list` / `listNotes` / `nexus notes`, what is not built: the Bridge panel, the hosted session, the model setting, the idle timer) and one line under Commands.

- [ ] **Step 6: Commit** `feat: the orchestrator skill and /nexus-hq; docs`.

---

### Review

One full run of `npm test`, alone on the machine. Then, by hand in a scratch galaxy on the fake provider: `/nexus-hq` on a system with a waiting map; check that it reads before it speaks, asks before `map approve`, passes `--via conversation`, and leaves a note that `nexus notes` prints.

Not verified while planning: whether a plugin skill's session finds `nexus` on PATH on the owner's machine (the skill asks when it does not).
