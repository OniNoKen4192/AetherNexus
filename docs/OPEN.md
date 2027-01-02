# Open items

Every open item recorded in the notes, collected on 2026-12-12 when `CLAUDE.md` was split. The original sentences are still in the notes, untouched; this file only gathers them.

What counts here: anything a note marks as open, still open, known and left, not built, not verified, not covered, not checked, not designed, not in this piece, an idea for later, or a live check that was not flown or was flown once. What does not: departures from a design that a note records as decided.

Each line: the item, the date the note gives for it (if any), and the note it came from. Notes are in `docs/notes/`, rule files in `.claude/rules/`.

## Decided by the owner on 2026-12-12, still to do

- Emily's collaborator access: set aside until she wants to contribute again.

## Decided by the owner on 2026-12-13: the order of work

The second real project (HockeyVision) was run on 2026-12-13 and landed one system. Next, in this order: the open items in this file, then founding (an intake step when a project is started), then the repair loop.

## Founding a galaxy (onboarding)

The owner's direction (2026-12-13): one onboarding process, something like a fleet founding screen; some intake step is needed when a project is started. Not designed, and where it happens (a Bridge screen or the conversation with the orchestrator) is not decided.

- No founding step in the app: a galaxy is created with `nexus init` in a terminal. Since the start program (2027-01-01) a founded galaxy is opened and stopped from the start page without a terminal, but the page has no "New galaxy" and no "Bring in an existing project": they come with founding, piece C of `docs/superpowers/specs/2026-12-16-founding-design.md`. (2026-12-13; `founding.md`, `start-program.md`)
- Config other than the trust rung (`roles`, the test commands, the providers' models) is changed only by editing `.nexus/config.json`. (2026-12-13; `founding.md`)
- A project with no stack yet has no test command, and Nexus has no step for deciding the stack and making the starter commit; done by hand for the second project. (2026-12-13; `founding.md`)
- Not verified: that the test command is needed before the first survey, and whether a running server picks up a changed test command. (2026-12-13; `founding.md`)
- The owner's direction: a delivery set adrift is handled in conversation with the orchestrator, which explains it and fixes it on the owner's yes. Seen on HockeyVision: Python cache files set `video.01` adrift (`audit_violations`); the fix was a hand edit of `.git/info/exclude` in an ordinary session. The orchestrator skill allows only `nexus` commands, so it could not have made that edit; not tried with the orchestrator. (2026-12-13; `founding.md`)
- Nothing checks that the test command can be run (a bare `pytest` was proposed and is not on the PATH); it needs the stack, which is the intake step. The ignore rules for build leftovers are written by `nexus init` since 2026-12-14 (`loose-threads.md`). (2026-12-13; `founding.md`)
- The orchestrator's brief waits for the owner's yes as a file in a temp folder. (2026-12-13; `founding.md`)
- A galaxy made before 2026-12-14 has neither the ignore rules nor roles without `fake`: edit by hand or `nexus init --force`. And `nexus init` where `.git` is a file (a linked worktree, a submodule) fails at the exclude write with `ENOTDIR`, after the config is written. (2026-12-14; `loose-threads.md`)
- Nothing installs a project's dependencies and no ship may: `video.02` and `video.05` went adrift (`backend_failure`) on `No module named 'cv2'`. (2026-12-13; `founding.md`)
- Open: whether the starter commit is the fleet's first job instead of the owner's. (2026-12-13; `founding.md`)

## The start program

All from `start-program.md` (2027-01-01).

- No desktop icon outside Windows: macOS and Linux run `nexus home` in a terminal.
- The walk on the owner's PC is one sample (Windows 11, Chrome), after a first walk that found one fault. Not seen by a second check: a second tab on a second click of the icon, and Claude's line of the machine check.
- A galaxy's server keeps running until it is stopped, also one in a temp folder that a cleanup later empties (seen: sixteen days). The start page has no "stop all".
- The icon runs this checkout's `dist/cli/main.js`, so it follows whatever was last built here.
- Not built, the next two pieces of the same design: the conversation in the app (B) and founding (C).
- Open, needs a design: the access tokens of the start program and of every running galaxy are in the per-user folder, where a ship (a program of the same user) can read them and then act as the owner on the Bridge.
- Known and left after the whole-branch review (each reasoned from the code, none reproduced; the list is in `start-program.md`): three starts at the same moment can leave a start program nobody finds; a hung hidden start leaves a row on "Opening…"; a galaxy on an offline network drive makes every row wait; cookies of free-port servers pile up in the browser; a refused second start empties the running server's log; a reserved port is not replaced by a free one; three tests check less than their names say.
- Not run on Linux or macOS until the first push's CI.

## Found on the second real project's run, outside founding

All from HockeyVision (2026-12-13; `founding.md`). The run's records are in `docs/research/2026-12-13-hockeyvision/`.

- A reply cannot widen a task's scope: the audit reads scope from the spec's body, which a reply does not change. `tracking.06` needed one line of a test owned by `tracking.05`, and the reply had to rule inside the task's own files instead.
- An uncommitted change to `.nexus/config.json` is invisible to a ship that reads the file in its worktree. The survey's prompt states the galaxy's commands since 2026-12-14, which removed the harm seen on this run (one stream's specs said `npm test`); no guard was added, because `nexus config set trust` writes that file. The live survey check has not been run since the prompt changed. (`loose-threads.md`)
- A ship left a folder the owner could not open (`%TEMP%\pytest-of-<user>`), and the shakedown's suite failed on 32 of 155 tests until the owner removed it in an administrator terminal. A guess, not verified: a Codex ship created it under its sandbox's identity.
- Two shakedowns of the same code rated one issue differently (a note in round 2, blocking in round 3); the owner landed with an overrule. Turning the finding into a task needs the repair loop (see Shakedown and landing).
- Not checked on this run: the app itself on a real LiveBarn file, and the frontier path (the orchestrator created the system by hand and plotted no course).

## Fixed on 2026-12-14

The six review leftovers ruled "to fix" (`open-items-2.md`) and four guards from the second project's run were fixed on the branch `fix/loose-threads`: `loose-threads.md`.

## Open: needs a design

- No later expedition can take back in a system whose prospect was put back after opening (set-out takes only prospects on the frontier), so the owner finishes it by hand: survey, map, deliveries, landing. (2026-12-11; `frontier-review.md`)
- `autopilot` loads as `highways` and cannot be selected: a placeholder for a later rung. (2026-12-05; `the-map.md`)
- Not checked, because only the orchestrator can judge it: a mission that leans on a stream it does not depend on. (2026-12-09; `stream-provides.md`)

## Known and left

Checked on 2026-12-14 and left on purpose. One reason each; the fuller reasons are in `open-items-2.md`. An item comes back only if it is seen to cost something.

Left because the Bridge page is temporary (the owner, 2026-12-12):

- Raising the rung to `highways` warns about deliveries only, not about the maps it will draw. (`the-map.md`)
- The Bridge's fuel line for Fleet HQ shows whenever a drawing is on offer and the pool is low, and then replaces `map rejected: …`. (`the-map.md`)
- The Bridge has no `Send anyway` for a drawing waiting on fuel (`--override` is CLI only). (`the-map.md`)
- The Bridge says nothing of a standing split or of a put-back system (the server's line says both since 2026-12-14). (`frontier-split.md`, `frontier-review.md`)
- The Bridge's note box for the course stays open after its action is gone. (`the-course.md`)

Left because no command reaches it:

- With an unrecorded older plotting and a newer one, `finish_course` is planned, fails twice and hides a dead newer plotting from `fail_stale_course`. `nexus course plot` or `discard` recovers. (`the-course.md`)
- `asCourse` does not look inside `course` or `facts`: the server always sends the shape. (`the-course.md`)
- A prospect's map drawn before the brief piece has no brief: both pieces merged on 2026-12-11, and every drawing since stores one. If one exists, approve with a file or draw again. (`frontier-split.md`)
- A sector or prospect whose id is `none` cannot be named in `prospect amend`. (`frontier-review.md`)

Left because it is rare and the way out is known:

- A crash inside `assignPlanet` between the event and the planet's branch leaves the planet assigned with no branch (a missing worktree repairs itself). By hand: `git branch <planet's branch> <the system's branch>`. (`the-map.md`, `.claude/rules/the-map.md`)
- The map check allows three shapes of territory inside paths no task may touch (a wildcard first, an exclusion with its own wildcard, `.nexus/**`): one survey paid and refused, after a model's mistake the prompt warns against. A general fix risks refusing good maps, which costs a drawing. (`open-items-1.md`)
- A status line inside an ignored BRIEF block still counts for a plain map (the plain prompt asks for no such block). (`frontier-split.md`)
- Territory comparison in split mode is case-folded: the same folder on Windows; on Linux or macOS a kept stream could gain a folder that differs only by case. (`frontier-split.md`)
- Two processes plotting at the same instant could compute the same round: the launch itself is guarded, and the second is refused. (`the-course.md`)
- After the course piece a galaxy at `highways` whose newest expedition returned earlier gets one plotting unasked, once. (`the-course.md`)
- A plotting that fails before launch is reported twice and then left until the state changes: `nexus course plot` or a restart of `nexus serve` tries again. (`the-course.md`, `.claude/rules/course.md`)

Left because it is untidy and nothing more:

- `splitMap` gives its own refusal before the stop or landed one. (`frontier-split.md`)
- `kept` is stored in the owner's order while `patterns` are in map order. (`frontier-split.md`)
- `mapView` reads the map events twice per call; the snapshot computes `courseView` about four times. (`frontier-split.md`, `the-course.md`)
- A due return is written by `setCourse`'s settle step even when the set then refuses: the event is true and the next command would write it. (`the-course.md`)
- A missing `Purpose:` or `Goal:` gives two findings. Checking shape first would hide a second fault and could cost a plotting round. (`the-course.md`)
- A failed flight between two check rejections does not break "in a row": one automatic retry fewer, which saves a paid call. (`the-course.md`)
- A scheduler failure that itself changes the course's state is reported three times. (`the-course.md`)
- In a prospect's prompt "the brief" names both the purpose to be cut and the block to write. A prompt change is only proven by a live drawing, and the one live split check passed. (`frontier-split.md`)

Test notes, not product faults:

- The terminal's line after a course's main-tree answer is covered by a server test, not through the CLI. (`the-course.md`)
- A test that appends `prospect.opened` for a prospect in no expedition makes its system read as put back: now a warning in `.claude/rules/tests-frontier.md`.

## Shakedown and landing

Not in the landing piece (2026-12-10; `landing.md`):

- A repair loop that turns findings into tasks.
- The galaxy map.
- Removing a landed system's worktrees.
- Intake (also named as not built in `surveys.md` and `the-map.md`; it is the fourth piece of slice 3 in `v1-transfers.md`).

## The orchestrator

Not built, piece 2 (2026-12-12; `orchestrator.md`):

- A Bridge panel and a session hosted by `nexus serve`.
- A config setting for the orchestrator's model.
- Approval by button.
- Notes on the Bridge (a note is read with `nexus notes` and `nexus system show` only).
- The whiteboard's idle timer.
- `roles.map`, `roles.course` and `roles.shakedown` are not folded into one orchestrator setting.

Not verified (2026-12-12; `orchestrator.md`):

- That a Claude Code session finds `nexus` on PATH (the skill asks).
- The orchestrator fixing the galaxy's plumbing by hand on the owner's yes (the rule loosened on 2026-12-13, in `skills/orchestrator/SKILL.md` and `docs/ORCHESTRATOR.md`): not tried in a session. The installed `nexus` plugin is a copy, so the changed skill reaches other folders only after a merge and a plugin update. (`founding.md`)
- The orchestrator diagnosing a ship set adrift: on HockeyVision those were settled in an ordinary session. (2026-12-13; `founding.md`)

## Verification and tests

- Verification runs once (a ship checks its own task's tests, and the project's full suite runs once per task at review, one at a time on the machine) is the owner's decision and is not built into AetherNexus yet. (2026-12-02; `verification-runs-once.md`)
- Open: where AetherNexus runs that one full check (customs or the dock). (2026-12-02; `verification-runs-once.md`)
- Open: a cap on concurrent local verification separate from `scheduler.max_concurrent_ships`. (2026-12-02; `verification-runs-once.md`)
- Open, the same question: a shakedown's suite is locked per galaxy (`.nexus/state/suite.json`), so two galaxies on one machine can run their suites at once. (`.claude/rules/shakedown.md`)
- Open: `tests/e2e/fuel.test.mjs:363` fails under the suite's own load at default parallelism (seen again 2026-12-05, with `tests/http/cargo-lore.test.mjs:12` timing out at 30 s in another run; both pass alone). (`verification-runs-once.md`) Its waits were lengthened on 2026-12-12 (`open-items-1.md`); whether that is enough under load is not confirmed.
- `tests/http/pid-reuse.test.mjs` skips its three stranger tests, with the reason, when the system gives no answer about a process's start time after four tries, on Windows only (a loaded Windows CI runner, 2026-12-12; on Linux and macOS no answer fails the test). A run where they are skipped has not shown that a reused pid reads as dead. (`open-items-1.md`)
- Not covered by the tests' guard against real adapters: a child started with an environment that drops the variable, and a bare `node --test <file>` on a test that does not import the helpers. (`.claude/rules/tests.md`)
- Not covered by starting programs by full path: `codex`, which is npm's `codex.cmd` and goes through a shell from the ship's worktree. (2026-12-10; `.claude/rules/programs-and-pids.md`)

## Wording and stored words

- The legacy class `freighter` survives only in old `ship.registered` events. (`still-open.md`)
- Not given flight words: diagnostic park reasons (`backend_failure`, `audit_violations`, …), the verdicts, the Activity tab's event names. (2026-12-08; `shown-words.md`)

## Ship art, the Bridge and the Galaxy (v1.5)

- Ship art per faction is not designed yet. (`still-open.md`)
- The Bridge shows ships in words (`web/src/ships.ts`), no images yet. (2026-11-19; `ship-catalogue.md`)
- The parent design's section 11 (`docs/2026-10-10-aether-nexus-design.md`: scene layout, event → animation table) predates the ship catalogue and the command rename and still uses the old ship classes and event names, so it needs a pass for jobs, factions, weights and formations before anyone builds from it. (2026-11-28; `open-galaxy-v1-5.md`)
- Nothing yet designs how the Bridge panels should look and feel (the owner wants a UI that reads as a UI, not a web page). (2026-11-28; `open-galaxy-v1-5.md`)

## Live checks: not flown, or one sample

- Fuel readings: one sample each for Codex and the Claude SDK, live check 2026-11-19 (`tests/live/fuel.live.test.mjs`). (`v1-fuel.md`)
- Survey: run once on 2026-12-03 on the Claude SDK provider (one sample); Codex has not flown a survey. (`.claude/rules/surveys.md`)
- Map: run once on 2026-12-08 on the Claude SDK provider (one sample); Codex has not drawn a map. (`.claude/rules/the-map.md`)
- Shakedown: run once on 2026-12-10 on the Claude SDK provider (one sample); Codex has not read a system. (`.claude/rules/shakedown.md`)
- Split drawing: run once on 2026-12-11 on the Claude SDK provider (one sample); Codex has not drawn a split. (`frontier-split.md`)
- Course: run once on 2026-12-11 on the Claude SDK provider (one sample); a debrief, a replot and Codex have not been flown live. (`the-course.md`)
- Codex adapter: one delivery with a real write on 2026-12-09 on 0.153.4; a resumed round, a wall hit and an abort have not been flown live. (`.claude/rules/codex.md`)
- Cargo lore: the 8 s model deadline has never been tested live (pinned 2026-11-29). To be tried during a real project: turn `cargo_lore` on there, watch for `cargo.lore_recorded` against attempts that ran out of time, and raise the deadline if real replies miss it. Not checked on HockeyVision (2026-12-13): one search found no lore events and nothing more was looked for. (`cargo-lore.md`, `docs/CARGO-LORE.md`, `founding.md`)
- The orchestrator skill: used in one real project (HockeyVision, 2026-12-13), where it wrote the brief, created the system and left a note. One sample; diagnosing and the course were not exercised. (`orchestrator.md`, `founding.md`)

## Ideas for later

- The owner's idea, the half of cargo lore not built: write a few hundred sci-fi production chains by hand into the catalogue, each with a simple generated icon, instead of (or as the fallback for) calling a model, so a dependency chain reads as one supply chain. Fluff only, no function. Recorded in `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` §2. (2026-11-28; `cargo-lore-idea.md`)

## Left out of a piece, and recorded as built by a later note

Listed so nothing is dropped; the later note is the evidence.

- "Fuel, limiter and rung selector deferred to v1" (2026-11-13; `v0-5-serve.md`): fuel and the limiter are in `v1-fuel.md`; a rung selector in the Bridge header is named in `the-map.md`.
- "`highways` and `autopilot` load as `roundabout` and cannot be selected yet" (2026-11-15; `v1-scheduler.md`): `highways` can be selected since `the-map.md`; `autopilot` is still open (see the scheduler, above).
- "Not in this piece: the integration review and landing a system, and `highways`" (2026-11-29; `v1-transfers.md`, and again in `surveys.md` and `the-map.md`): `the-map.md` and `landing.md`.
- "Not in this part: the brief written by the orchestrator, proposals for the frontier, splitting a prospect, the debrief when an expedition returns" (2026-12-10; `frontier-1.md`): `frontier-split.md` and `the-course.md`.
- The course "not planned yet" (2026-12-11; `frontier-split.md`): `the-course.md`.

## Ruled on 2026-12-14 (were under "Unclear")

Seven items the first collection could not classify, each ruled by reading the note it came from. The eighth (whether the course's whole-branch fixes closed an item on the task reviews' list) was settled by the check: none did. The reasons are in `open-items-2.md`.

Closed, nothing to do:

- "freighter" is to become one ship tier (`command-names.md`): the ship catalogue of the same date is what was built. A ship's tier is its weight; "freighter" is a hull and a formation name.
- The cargo lore return value `"held"` (`ground-stop.md`): left on purpose, an internal value the owner never reads.
- The machine's Codex stays at 0.153.4 while Lanes is used here (`.claude/rules/codex.md`): a standing condition of this PC, kept as a gotcha in the rule file. It ends when Lanes is no longer used to build AetherNexus.

Left, because the Bridge page is temporary (the owner, 2026-12-12); to be looked at again when the Galaxy UI is designed:

- No editor for a planet's `depends_on` or `provides` (`planet-amend.md`). `nexus planet amend` does it.
- No editor for `roles.map` in the Routing panel (`the-map.md`). The config file or `config.roles` does it.

Open, and moved to where they belong:

- A note is not on the Bridge (`orchestrator.md`): part of the Bridge panel under "The orchestrator", not built.
- One suite at a time per galaxy, and two galaxies on one machine can overlap (`.claude/rules/shakedown.md`): the same question as the cap on concurrent local verification under "Verification and tests". It is real on the owner's PC, where a second project's galaxy runs beside this repository's own suite.
