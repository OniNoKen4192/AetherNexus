# Loose threads: the fixes of 2026-12-14

Ten small fixes on the branch `fix/loose-threads`: the six review leftovers ruled "to fix" in `open-items-2.md`, and four guards the second real project (HockeyVision, `founding.md`) showed were missing. No new command, table or event. The plan is `docs/superpowers/plans/2026-12-14-loose-threads.md`; tasks 2 to 6 were built by Codex through the Lanes roundabout, each reviewed before it merged.

## What changed

- **A reply and a pickup cannot cross** (`replyMoon`, `src/server/commands/park.ts`). The check, the spec's new words and every event of a reply are now one transaction, with the moon read again inside it. Another process that wants to gate the moon for its pickup waits (`busy_timeout`, five seconds) and then reads the amended spec. The events and their order are unchanged. `tree.written` is still recorded first and in a transaction of its own, before the file is written (a voyage ending in another process reads that record without waiting, and would otherwise ask whose change the spec is); so the reply is checked twice, once before that record and once inside the transaction, where the answer counts. `releaseMoonVoyages` and `resolveDecisions` keep their behaviour for a cancelled delivery and the second try.
- **The course under a stop on all traffic** (`courseActions`, `query.ts`): the discard is offered when there is something to discard; plot, replot and set stay withheld. Before, lifting the stop to discard cost one paid plotting at `highways`.
- **The course's fuel line** (`snapshot`, `query.ts`): `waiting on <provider> fuel` shows only when the scheduler would plot now: no decision open on the galaxy, or a waiting course a return made stale whose only open decision asks to set it (the same rule as `scheduler/plan.ts`). The second half was added after review: the first version hid the line in exactly the case where the scheduler is waiting on fuel.
- **A wrapped step refusal keeps its details** (`setCourse`, `course.ts`).
- **Fleet HQ's line says a system was put back** (`showSystem`, `system.ts`): `…; put back: the fleet starts nothing new here`, for an open system that is not stopped and not landed. It follows whichever line was there (the map's, the streams', the shakedown's).
- **The map's line says a split still stands** (`mapLine`, `map-state.ts`): ` (split: keeps a, b)` on a drawing, rejected, questioning or failed map. `nexus system show` therefore says it twice on such a map, once in this line and once in `split standing:`, which carries the discard command; left so.
- **The survey's prompt states the galaxy's commands** (`surveyPrompt`, `prompts/plan.md`): the acceptance runner and the test command, from the galaxy's config as the server holds it, with the command prefix. The surveyor is told to use them also where a file it reads names another command. The template it is shown now says `.nexus/config.json` (`specTemplate` replaces the words; `templates/TEMPLATE.md` is shared with the Lanes skills and is not edited).
- **`nexus init` writes roles without the `fake` provider.** `--with-fake` keeps them.
- **`nexus init` writes ignore rules for build leftovers** into `.git/info/exclude`: `__pycache__/`, `*.py[cod]`, `.pytest_cache/`, `.mypy_cache/`, `.ruff_cache/`, `*.egg-info/`, `node_modules/`, `.DS_Store`, `Thumbs.db`.
- **A missing landing branch is said at once.** `nexus init` warns (`systems land on 'main', and this repository has no such branch (it is on 'master'): …`), and `nexus system create` refuses (`the galaxy's branch 'main' does not exist, so no system is created: …`). Only for landings by merge; a galaxy that lands by pull request need not have the branch locally. In a repository with no commit the branch exists in name only: `init` does not warn when that name is the landing branch, and `system create` says `the galaxy's branch 'main' has no commit yet, so no system is created: make the first commit`.

## Choices

- **Ignore rules at `init`, not a change to the scope audit.** The audit already follows git's ignore rules, so the fault was that nothing ignored the files. `dist/`, `build/` and `target/` are not in the list: a project may track them.
- **`--with-fake` and an unchanged built-in default.** `DEFAULT_CONFIG` still ends every role list in `fake`, and `initGalaxy` without `realRoles` writes it: every test fixture depends on that. Only the `nexus init` command passes `realRoles`.
- **`init` warns, `system create` refuses.** At `init` the owner may not have decided the branch yet; at the first system there is nothing to gain from going on.
- **No guard on an uncommitted `.nexus/config.json`.** `nexus config set trust` writes that file, so refusing to fly while it is uncommitted would block every flight after a rung change. The harm that happened (a surveyor reading a stale copy) is removed by the prompt.

## What the review found in the plan

The rule in `system create` broke two existing tests (`tests/server/prospect-base.test.mjs`, `tests/server/course.test.mjs`): each gave a missing landing branch through a fixture that creates a system. The reviewer rejected the task for it; on the owner's yes the two tests now assign the setting on the open galaxy after the world is built. A test that needs a galaxy with a missing landing branch must do the same.

The whole-branch review found nothing serious. Two of its points were fixed (the tree record had moved to after the file write; `system create` in a repository with no commit told the owner to rename a branch they were already on). Known and left: a reply that fails after the spec is written for a reason other than a refusal leaves the new words in the file with no events, and a second try adds them again (no input is known to do this; it was so before); two voyages of one moon holding the same ship has no test; no test runs the discard itself under a stop on all traffic.

## Still open

- A galaxy made before this change has neither the ignore rules nor the role change: edit `.nexus/config.json` and `.git/info/exclude` by hand, or run `nexus init --force` (it rewrites the config from the default).
- `nexus init` in a linked worktree or a submodule (`.git` is a file) fails at the exclude write with `ENOTDIR`, after the config is written. It did so before this change.
- An uncommitted `.nexus/config.json` is still invisible to a ship that reads the file in its worktree.
- Left for founding: installing a project's dependencies, checking that the test command runs, the starter commit, config other than the trust rung from a command.
- Left for a design of its own: a reply that widens a task's scope.
- The live survey check has not been run since the prompt changed.
