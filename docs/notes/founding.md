# Founding a galaxy: what the owner does by hand today

Found on 2026-12-13, while writing out the steps to start the second real project. Nothing here is built or designed. The owner's direction: treat it as one onboarding process, something like a fleet founding screen on the Bridge; the design comes later.

## What happens outside the Bridge today

For a new project, everything up to the first course:

- **Creating the galaxy.** `nexus init` in a terminal. The Bridge cannot be opened before it, because `nexus serve` needs a galaxy.
- **Config other than the trust rung.** `roles` (the default lists end in `fake`, so a held ship is rerouted to a provider that does no work), `commands.test` and `commands.acceptance_runner`, and the providers' models are changed by editing `.nexus/config.json`. Only `nexus config set trust` and the Bridge's rung selector exist.
- **Talking to the orchestrator.** Claude Code with the `orchestrator` skill; no panel (already recorded in `orchestrator.md`).
- **Installing the skill.** The `nexus` plugin has to be installed in Claude Code from this repository before `/nexus-hq` exists in another folder. Done for the second project (the system's note there was written `via conversation`); the installed plugin is a copy, so a skill change here reaches other folders only after a merge and a plugin update.

## A project with no stack yet

`nexus init` writes `commands.test: "npm test"`, and the test command is used by task specs and by the shakedown. A project that starts from nothing has no stack and so no test command, and the stack is the first thing the owner and the orchestrator would decide together. Nexus has no step for that. The order used for the second project, by hand:

1. `git init`, a README that says what the product is, `nexus init`, remove `fake` from `roles`, commit.
2. Decide the stack in conversation with the orchestrator; record it with `nexus note add --galaxy`.
3. One starter commit by hand: the empty project for that stack with one passing test. Set the two test commands, commit.
4. `nexus serve`, then the course.

Not verified: that the test command is needed before the first survey (read from how surveys and the shakedown use it, not tried on an empty project), and whether a running server picks up a changed test command.

## Found during the second project's first run (HockeyVision, 2026-12-13)

- **Build leftovers set a delivery adrift.** `video.01` wrote only files in its territory, then the test run left Python's cache files (`__pycache__/*.pyc`) in the worktree and the scope audit counted them as out of scope (`audit_violations`). The tracking stream did not hit it because its first task happened to add a `.gitignore`; the video stream had none. Fixed by hand: `__pycache__/` and `*.pyc` added to the project's `.git/info/exclude` (shared by every worktree, and not a change in the owner's folder), then a reply on the moon; round 2 passed the audit. A starter commit with the stack's `.gitignore` would have prevented it.
- **The owner's direction: the system needs a way to handle things like this without the owner working in a terminal, and the conversation with the orchestrator counts as that way**: it tells the owner what happened and the owner asks it to fix the situation, as was done here in an ordinary session. Not tried on this case with the orchestrator itself. One known limit: the skill lets the orchestrator act only through `nexus` commands, and the ignore rule was a hand edit of `.git/info/exclude`, which no `nexus` command makes.
- **The orchestrator's brief was a file in a temp folder.** By the skill's own rule (long text goes in a scratch folder, so that nothing appears in the owner's folder during a flight). The text is copied into the record when the system is created, but until the owner says yes the temp file is the only copy, and it is not somewhere the owner would look.
- **A bare `pytest` is not on this PC's PATH**; the orchestrator proposed it as the test command. `python -m pytest` is what works. Nothing checks that a test command can be run before a ship uses it.
- **Nothing installs the project's dependencies.** `video.02` and `video.05` went adrift (`backend_failure`) on `No module named 'cv2'`: the code and tests were written, and OpenCV was not installed in the PC's Python. No ship may install it. The same will happen for PyTorch and the detector.
- **A reply cannot widen a task's scope.** `tracking.06` stopped, correctly, on a contradiction: a test owned by `tracking.05` (do not touch) requires following to continue at an overlap of 0.44, and the new rule declares the player lost at 0.3. The plain fix was one line of that test, but the audit reads scope from the spec's body, which a reply does not change, so the reply had to rule inside the task's own files (an overlap that already existed at the click is exempt until it ends). Settled in an ordinary session, not by the orchestrator.
- **The two streams' specs name different test commands.** The tracking stream's specs say `npm test -- <file>` (its first task wrote a `package.json` that runs pytest); the video stream's say `python -m pytest`. The galaxy's command was `python -m pytest` by then. Not looked into: where the survey took `npm test` from.
- **The galaxy's branch did not exist.** `git init` on this PC names the first branch `master`; the landing branch defaults to `main`. Nothing said so until the shakedown, after every stream had reached Fleet HQ (`the galaxy's branch 'main' does not exist`). Fixed by renaming the branch by hand. `nexus init` does not check it.
- **A ship left a folder the owner could not open.** The shakedown's suite failed on 32 of 155 tests: pytest's temp folder (`%TEMP%\pytest-of-<user>`) refused access to the owner. A guess, not verified: a Codex ship created it under its sandbox's identity. The shakedown's report named the cause and the fix correctly; the owner took ownership and removed the folder in an administrator terminal, and the next shakedown passed.
- **Two shakedowns of the same code rated one issue differently.** Round 2 called the output video starting at `--start` a note; round 3 called it blocking. The owner landed with an overrule. There was no way to turn the finding into a task (the repair loop, not built).
- **The system landed** (2026-12-13): 20 tasks over three streams, from an empty README, in one sitting. Not checked on this run: cargo lore's 8 s deadline (no lore events were looked for beyond one search that found none), and the app itself on a real LiveBarn file.
- **The orchestrator created the system by hand** (`nexus system create` with its own brief) and did not plot a course. Not a fault; noted because the frontier path was not exercised.

## Open

- The owner decided (2026-12-13) to loosen the skill's rule that the orchestrator acts only through `nexus` commands, so it can make a fix like the one here. The owner's reason: Aether Nexus is an automation skin over what the owner and a session already do together, so the orchestrator should be able to do what a session does. How far, as proposed by the session and accepted by the owner: on the owner's yes, with the exact change shown, it may change the galaxy's plumbing by hand (git ignore rules, `.nexus/config.json`, leftovers in a worktree); product code, specs and the database stay with the ships and the commands. Written into `skills/orchestrator/SKILL.md` and `docs/ORCHESTRATOR.md`. Not tried in a session.
- Whether the scope audit should treat a stack's known build leftovers differently, or whether the founding step should write the ignore rules.
- A check at founding that the test command runs.

- A founding process on the Bridge that covers the four hand steps above.
- Whether the starter commit should be the fleet's first job instead of the owner's.
