# The orchestrator you talk to, piece 1: the skill

Status: short design, written 2026-12-12 from the design conversation of that day. Not yet approved.
Marking: **(owner)** = decided by the owner in conversation; **(call)** = the designer's choice, open to correction.
Graduates the whiteboard entry "A conversation with the orchestrator" (2026-12-09).

## 1. Intent

Every decision reaches the owner as two buttons with nobody to ask. In the Goblin Ledger trial the survey of `planning` raised concerns because the map had cut it loose from the `store` contract; the diagnosis across streams and the amended mission were done by hand, outside Nexus.

The owner's framing **(owner)**: the work Aether Nexus does is the work the owner and a Claude Code session already do together, behind a presentation layer. The orchestrator is that session. It is always Claude, on the strongest model, and it is one orchestrator for the galaxy that is pointed at a place (the galaxy, a system, a planet, a moon, a decision).

## 2. Approaches

1. **A flight per reply.** Each owner message launches a one-shot read-only flight with a marker-format reply and a checker for the orders in it. Works on any provider. Rejected by the owner as overcomplicated: it makes a one-shot model imitate what an agent session already is.
2. **A hosted session inside `nexus serve`, with a panel on the Bridge.** The server runs a Claude Agent SDK session, streams it, and shows approvals as buttons. What the later UI will need; a real build.
3. **A skill for Claude Code (chosen).** Nothing new runs. A skill teaches a Claude Code session how to read a galaxy and act on it with `nexus` commands. Very small, usable at once, and its text is what approach 2 will load into its hosted session.

Chosen **(owner)**: 3 now, 2 later. 2 matters only once presentation in the later UI needs it.

## 3. Goals

- The owner can ask a Claude Code session about any place in a galaxy and get a diagnosis that reads across streams: the brief, the map, every `Provides`, surveys, decisions, the log, Fleet HQ's code.
- The session acts through existing `nexus` commands only, and asks before each act that changes something.
- What the orchestrator concluded and did is in the record, so a later session starts from the record and not from a chat.

## 4. Non-goals

- A Bridge panel, a hosted session, streaming, a config setting for the orchestrator's model (all piece 2; in piece 1 the model is whatever the Claude Code session runs).
- The idle timer of the whiteboard entry: a Claude Code session does not time out by itself, and the session writes its note when it hands off.
- Folding `roles.map`, `roles.course` and `roles.shakedown` into one orchestrator setting. Sensible later; it changes tested behaviour, so it is its own change **(call)**.
- Intake; the repair loop.

## 5. Anti-goals

- The orchestrator writing product code, specs or the database by hand. It reads files and runs `nexus`; ships do the work.
- A wide "go ahead" counted as approval of a later act (the frontier design's rule 5).
- The orchestrator landing a system, approving a map or setting a course without the owner having said so about that very act.

## 6. What is built

### 6.1 The skill

`skills/orchestrator/SKILL.md` in this plugin **(call: the name)**. It says:

- **Who you are.** The orchestrator at Fleet HQ, the owner's direct report. The product's words (the tables in `src/core/words.ts`, the fork notes' wording rules) are the words to use with the owner; never a stored identifier.
- **Start from the record.** `nexus status`, then the reads for the place asked about (`system show`, `map show`, `shakedown show`, `course show`, `frontier`, `expedition`, `events`, `notes`), then the code in Fleet HQ's worktree or a planet's. Read the notes on the place first.
- **Diagnose before proposing.** Say what was read and what is inferred.
- **Act through commands.** Reading is free. Before a command that changes anything, state the exact command and what it will do, and wait for the owner's yes to that command. Several commands may be asked about in one message; each is named. **(owner: approvals work as they do in a Claude Code session today.)**
- **Pass `--via conversation`** on every changing command.
- **Hand off (owner).** After the commands are sent, write a note (6.3) and stop. Do not wait for the fleet. If the result is wrong, the owner asks again and the next session reads the note.
- **Long text** (a mission, a purpose, a course's request) goes in a file under the scratch folder and is passed with the `--…-file` flag, because of shell quoting.
- **What never to do:** the anti-goals above; a live test; anything under a ground stop that the server would refuse.

A command file `commands/nexus-hq.md` **(call)** starts it: `/nexus-hq [place]`.

### 6.2 `--via` on the CLI

Every CLI command that reaches a server command accepts `--via <command|page|conversation>` and passes it through; default unchanged (`command`). Today only the page can send `via`. No stored format changes.

### 6.3 Notes

The whiteboard's decision **(owner, 2026-12-09)**: what the orchestrator concludes is written down as events, never left in chat.

- `note.add` / `addNote` / `nexus note add <system-id | planet-id | task-id> | --galaxy (--text <t> | --file <path>)`: appends `hq.noted { target_kind, target_id, text, via }`. Log-only, no migration **(call)**. Not refused under a ground stop or on a landed system: it changes nothing but the log.
- `note.list` / `listNotes` / `nexus notes [<place>]`: the notes on a place, newest first; a system's list includes its planets' and moons'.
- A note says: what was asked, what was concluded, which commands were sent, what is expected next. Plain text, at most 4,000 characters **(call)**.
- Not on the Bridge in this piece **(call)**; `nexus system show` prints the newest note's first line for the system.

## 7. Left to the builder

- Where `--via` is parsed (one place in `src/cli/run.ts` is expected).
- Whether the place of a note is resolved by the same helper a ground stop uses (`placeIds` in `traffic.ts`).
- Tests: `--via` reaches `decision.resolved`; notes add and list per place; the wording test covers the skill's file.
- `docs/USER-GUIDE.md` gets a short section; the whiteboard entry moves to Graduated.

## 8. How it will be judged

The owner uses it on the next real run. Expect tweaks to the skill's text; the two commands should not need them.
