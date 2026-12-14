# Second pass over the open items (2026-12-14)

After the second real project (`founding.md`) the owner set the order: the open items first, then founding, then the repair loop. This pass sorted `docs/OPEN.md` so that it holds features, live checks and things left on purpose, and a short list to fix. No code changed in this pass.

## The "Unclear" items

Ruled by reading the note each came from.

- "freighter is to become one ship tier" (`command-names.md`): closed. The ship catalogue, written the same day, is what was built: a ship's tier is its weight, and "freighter" is a hull and a formation name in catalogue data.
- Cargo lore's return value `"held"`: closed. Left on purpose in `ground-stop.md`; it is an internal value the owner never reads.
- Codex at 0.153.4 while Lanes is used here: a standing condition of the owner's PC, not an open item. It stays in `.claude/rules/codex.md`.
- No Bridge editor for a planet's `depends_on` and `provides`, or for `roles.map`: left, because the Bridge page is temporary and a command does each.
- A note is not on the Bridge: open, as part of the orchestrator's Bridge panel.
- One suite at a time per galaxy, two galaxies can overlap: open, the same question as the cap on concurrent local verification (`verification-runs-once.md`). It is real on the owner's PC since the second project.
- Whether the course's whole-branch fixes closed an item on the task reviews' list: none did (below).

## The review leftovers

Thirty items from the reviews of the map, the split, the frontier and the course were checked against the code by reading it (two read-only passes; no test or build was run, so each scenario is read from the code, not seen). All thirty were still true. Two were narrower than recorded: the `assignPlanet` crash strands only a missing branch, not a missing worktree, and a map without a brief needs a drawing made in the hours between two pieces merged on the same day.

The rule used: fix what misleads the owner, costs a paid flight or leaves a wrong record, when the fix is small; leave the rest with one reason, and bring an item back only if it is seen to cost something.

To fix (six; in `docs/OPEN.md`, not fixed yet):

- `courseActions` returns `[]` under a stop on all traffic before it asks whether a discard is possible (`src/server/commands/query.ts`). `tests/http/course-commands.test.mjs` h08 pins `[]` with a ready course and changes with the fix.
- The snapshot's course line shows the fuel wait on a looser condition than the scheduler's own (`query.ts`, `snapshot`, against `src/server/scheduler/plan.ts`), so it can say "waiting on fuel" while a decision waits on the owner.
- `hq_line` says nothing of a put-back system (`putBackSystem` is read only by the scheduler's plan). Check for an import cycle before `system.ts` imports `frontier-state.ts`.
- `mapLine` mentions a split only when a split map waits (`src/server/commands/map-state.ts`). The terminal's own `split standing` line (`src/cli/format.ts`) would then say it twice.
- `replyMoon` checks `shipRecalled` outside any transaction, then writes the spec and appends two events separately (`src/server/commands/park.ts`). Keep the order check, write, events: a file write is not rolled back.
- The wrapped step refusal in `setCourse` drops `details` (`src/server/commands/course.ts`).

Needs a design, so it stays open: taking a put-back system into a later expedition (it touches set-out, the opening, what is next to open and when an expedition is due); `autopilot`; and a mission that leans on a stream it does not depend on, which only the orchestrator can judge.

Known and left: the rest, together with the Bridge items left on 2026-12-12, listed in `docs/OPEN.md` under five reasons (the Bridge page is temporary; no command reaches it; rare with a known way out; untidy only; a test note). Three of them became sentences in rule files so the way out is where a session will read it: `.claude/rules/the-map.md` (a planet with no branch), `.claude/rules/course.md` (a plotting that fails before launch), `.claude/rules/tests-frontier.md` (an opening outside an expedition).

Two choices worth their reason:

- The map check's three allowed shapes of territory are left because deciding whether one glob lies wholly inside another is a general problem, and a wrong refusal rejects a whole map, which costs a drawing; the fault it guards against costs one survey and needs a model to ignore its prompt first.
- The duplicate finding for a missing `Purpose:` is left because checking shape before the dry run would hide a second, different fault and could cost one more plotting round.

## Found while looking at the second project's records

Where one stream's specs got `npm test` from: the survey's prompt never states the galaxy's test command (`surveyPrompt` in `src/server/commands/survey.ts` passes nothing from `commands`; `prompts/plan.md` says to work it out from what the surveyor reads). The tracking surveyor read `.nexus/config.json` in its worktree, which still said `npm test`, because the change to `python -m pytest` had been made by hand and not committed, and a worktree holds only committed files. Its spec says so in its own words. The video surveyor wrote `python -m pytest`; where it took that from is not in the records (a guess: the brief's stack). `templates/TEMPLATE.md`, which the surveyor is shown, still names `.lanes/config.json` for the test runner. Not fixed; in `docs/OPEN.md` under the second project's findings.
