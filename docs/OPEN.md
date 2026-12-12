# Open items

Every open item recorded in the notes, collected on 2026-12-12 when `CLAUDE.md` was split. The original sentences are still in the notes, untouched; this file only gathers them.

What counts here: anything a note marks as open, still open, known and left, not built, not verified, not covered, not checked, not designed, not in this piece, an idea for later, or a live check that was not flown or was flown once. What does not: departures from a design that a note records as decided.

Each line: the item, the date the note gives for it (if any), and the note it came from. Notes are in `docs/notes/`, rule files in `.claude/rules/`.

## Decided by the owner on 2026-12-12, still to do

- Remove the unused package `@modelcontextprotocol/sdk`: yes. The owner runs `npm uninstall @modelcontextprotocol/sdk` (a session's own rules block package removal), then checks `git diff package-lock.json` for dropped `@emnapi` entries before pushing. (`codex-adapter.md`)
- Rename the stored words `dropped` (moon status, `moon.dropped`) and the `drop` outcome with a migration: yes, as its own change. (`still-open.md`)
- Next after the open items: a second real project run through Nexus, with the orchestrator skill, before the Bridge panel or the repair loop.
- Emily's collaborator access: set aside until she wants to contribute again.

## The scheduler and the rungs

- `autopilot` loads as `highways` and cannot be selected. (2026-12-05; `the-map.md`)
- Raising the rung to `highways` warns about deliveries only, not about the maps it will draw. (2026-12-05, whole-branch review; `the-map.md`) Left on 2026-12-12: the warning is on the Bridge page, which is temporary, and it needs a count from the server of the maps a pass would draw.

## The map

- The Bridge's fuel line for Fleet HQ shows whenever a drawing is on offer and the pool is low, also at `manual`, for a hand system and after a discard, and then replaces `map rejected: …`. (2026-12-05, whole-branch review; `the-map.md`)
- The Bridge has no `Send anyway` for a drawing waiting on fuel (`--override` is CLI only). (2026-12-05, whole-branch review; `the-map.md`)
- A crash inside `assignPlanet` between the event and the worktree is not repaired by finishing an approval (older behaviour). (2026-12-05, whole-branch review; `the-map.md`)
- Not checked, because only the orchestrator can judge it: a mission that leans on a stream it does not depend on. (2026-12-09; `stream-provides.md`)
- The map check refuses a territory inside paths no task may touch only when the territory's fixed folder is under an exclusion that closes a whole folder or file. Still allowed, and still one survey paid for and refused: a territory whose wildcard comes first (`.nexus/s*/**` against `.nexus/specs`), one wholly inside an exclusion that has a wildcard of its own (`*.env` against `**/*.env`), and `.nexus/**` on a default config. (2026-12-12, review; `open-items-1.md`)
- A reply to a recalled ship's moon and a pickup of it by another process can still cross in the instant between the reply's own check and its write; the pickup reads the spec again once the moon is gated, which closes every longer gap. (2026-12-12, review; `open-items-1.md`)

## The brief and the split

- A prospect's map drawn before this piece has no brief and can only be approved with a file or drawn again. (2026-12-11, task reviews; `frontier-split.md`)
- `splitMap` gives its own refusal before the stop or landed one (a bad `keep` under a ground stop carries no `details.stop`). (2026-12-11, task reviews; `frontier-split.md`)
- `kept` is stored in the owner's order while `patterns` are in map order. (2026-12-11, task reviews; `frontier-split.md`)
- Territory comparison in split mode is case-folded. (2026-12-11, task reviews; `frontier-split.md`)
- A status line inside an ignored BRIEF block still counts for a plain map. (2026-12-11, task reviews; `frontier-split.md`)
- Fleet HQ's line and the Bridge say nothing of a standing split unless a split map waits (only the terminal's `split standing` line does). (2026-12-11, whole-branch review; `frontier-split.md`)
- In a prospect's prompt "the brief" names both the purpose to be cut and the block to write. (2026-12-11, whole-branch review; `frontier-split.md`)
- `mapView` reads the map events twice per call. (2026-12-11, whole-branch review; `frontier-split.md`)

## The frontier and expeditions

- No later expedition can take a system whose prospect was put back after opening back in yet (set-out takes only prospects on the frontier), so it stays the owner's by hand. (2026-12-11; `frontier-review.md`)
- Nothing on the Bridge or in `hq_line` says a system was put back. (2026-12-11; `frontier-review.md`)
- A test that appends `prospect.opened` for a prospect in no expedition makes its system read as put back. (2026-12-11; `frontier-review.md`)
- Known and left: a sector or prospect whose id is `none` cannot be named in `prospect amend`. (2026-12-11; `frontier-review.md`)

## The course

From the task reviews (2026-12-11; `the-course.md`):

- A wrapped step refusal drops the original `details`.
- A due return is written by `setCourse`'s settle step even when the set then refuses.
- Under a stop `course_actions` is `[]` although `course.discard` is not refused.
- The snapshot computes `courseView` about four times.
- A missing `Purpose:` or `Goal:` gives two findings (shape and dry run).
- A failed flight between two check rejections does not break "in a row".
- A scheduler failure that itself changes the course's state is reported three times.
- With an unrecorded older plotting and a newer one, `finish_course` is planned, fails twice and hides a dead newer plotting from `fail_stale_course` (no command path reaches that state).
- The Bridge's note box stays open after its action is gone.
- `asCourse` does not look inside `course` or `facts`.

Still open from the whole-branch review (2026-12-11; `the-course.md`):

- In the snapshot the fuel line replaces every other course line at `highways`.
- After this piece is merged a galaxy at `highways` whose newest expedition returned earlier gets one plotting unasked.
- A plotting that fails before launch is reported twice and then left until the state changes.
- Two processes plotting at the same instant could compute the same round.
- The terminal's line after a course's main-tree answer is covered by a server test, not through the CLI.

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
- The whiteboard's idle timer.
- `roles.map`, `roles.course` and `roles.shakedown` are not folded into one orchestrator setting.

Not verified (2026-12-12; `orchestrator.md`):

- That a Claude Code session finds `nexus` on PATH (the skill asks).

## Verification and tests

- Verification runs once (a ship checks its own task's tests, and the project's full suite runs once per task at review, one at a time on the machine) is the owner's decision and is not built into AetherNexus yet. (2026-12-02; `verification-runs-once.md`)
- Open: where AetherNexus runs that one full check (customs or the dock). (2026-12-02; `verification-runs-once.md`)
- Open: a cap on concurrent local verification separate from `scheduler.max_concurrent_ships`. (2026-12-02; `verification-runs-once.md`)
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

## Packages

- The unused `@modelcontextprotocol/sdk`: see the decided items at the top of this file.

## Live checks: not flown, or one sample

- Fuel readings: one sample each for Codex and the Claude SDK, live check 2026-11-19 (`tests/live/fuel.live.test.mjs`). (`v1-fuel.md`)
- Survey: run once on 2026-12-03 on the Claude SDK provider (one sample); Codex has not flown a survey. (`.claude/rules/surveys.md`)
- Map: run once on 2026-12-08 on the Claude SDK provider (one sample); Codex has not drawn a map. (`.claude/rules/the-map.md`)
- Shakedown: run once on 2026-12-10 on the Claude SDK provider (one sample); Codex has not read a system. (`.claude/rules/shakedown.md`)
- Split drawing: run once on 2026-12-11 on the Claude SDK provider (one sample); Codex has not drawn a split. (`frontier-split.md`)
- Course: run once on 2026-12-11 on the Claude SDK provider (one sample); a debrief, a replot and Codex have not been flown live. (`the-course.md`)
- Codex adapter: one delivery with a real write on 2026-12-09 on 0.153.4; a resumed round, a wall hit and an abort have not been flown live. (`.claude/rules/codex.md`)
- Cargo lore: the 8 s model deadline has never been tested live (pinned 2026-11-29). To be tried during the next real project: turn `cargo_lore` on there, watch for `cargo.lore_recorded` against attempts that ran out of time, and raise the deadline if real replies miss it. (`cargo-lore.md`, `docs/CARGO-LORE.md`)
- The orchestrator skill: `/nexus-hq` has not been used in a real Claude Code session; the next real project is its first use. (`orchestrator.md`)

## Ideas for later

- The owner's idea, the half of cargo lore not built: write a few hundred sci-fi production chains by hand into the catalogue, each with a simple generated icon, instead of (or as the fallback for) calling a model, so a dependency chain reads as one supply chain. Fluff only, no function. Recorded in `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` §2. (2026-11-28; `cargo-lore-idea.md`)

## Left out of a piece, and recorded as built by a later note

Listed so nothing is dropped; the later note is the evidence.

- "Fuel, limiter and rung selector deferred to v1" (2026-11-13; `v0-5-serve.md`): fuel and the limiter are in `v1-fuel.md`; a rung selector in the Bridge header is named in `the-map.md`.
- "`highways` and `autopilot` load as `roundabout` and cannot be selected yet" (2026-11-15; `v1-scheduler.md`): `highways` can be selected since `the-map.md`; `autopilot` is still open (see the scheduler, above).
- "Not in this piece: the integration review and landing a system, and `highways`" (2026-11-29; `v1-transfers.md`, and again in `surveys.md` and `the-map.md`): `the-map.md` and `landing.md`.
- "Not in this part: the brief written by the orchestrator, proposals for the frontier, splitting a prospect, the debrief when an expedition returns" (2026-12-10; `frontier-1.md`): `frontier-split.md` and `the-course.md`.
- The course "not planned yet" (2026-12-11; `frontier-split.md`): `the-course.md`.

## Unclear

- "freighter" is to become one ship tier (2026-11-19; `command-names.md`). Unclear because `ship-catalogue.md`, of the same date, says "freighter" and "carrier" are hulls and formation names in catalogue data; no note says whether that is the tier that was meant.
- The Bridge has no editor for a planet's `depends_on` or `provides` (2026-12-09; `planet-amend.md`). Unclear because the note states it as a fact and does not say whether an editor is wanted.
- The Routing panel has no editor for `roles.map` (2026-12-05; `the-map.md`). Unclear because it is listed among departures decided during the build, yet it reads as something missing.
- A note is not on the Bridge (2026-12-12; `orchestrator.md`). Unclear whether the Bridge panel listed under "not built" would cover it.
- One suite at a time per galaxy; two galaxies on one machine can overlap (`.claude/rules/shakedown.md`). Unclear because it is stated as a limit, and `verification-runs-once.md` leaves a cap on concurrent local verification open.
- The machine's Codex stays at 0.153.4 for as long as Lanes is used here, because the Lanes plugin still starts `codex mcp-server`, which Codex CLI 0.154.0 removed (`.claude/rules/codex.md`). Unclear whether this is a thing to resolve or a standing condition.
- The cargo lore return value `"held"` is an older name and stays (2026-11-30; `ground-stop.md`). Unclear because it is recorded as left on purpose, like the stored `adrift` of a failed drawing and the limiter's internal `held` (`the-map.md`), not as open.
- The whole-branch review of the course (2026-12-11; `the-course.md`) records fixes after the task reviews' open list was written. Unclear whether any of them closes an item on that list; all are listed above as the note has them.
