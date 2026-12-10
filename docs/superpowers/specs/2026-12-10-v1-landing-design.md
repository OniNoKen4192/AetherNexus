# v1 slice 3, piece 4a — the shakedown and landing a system (design)

**Status:** approved by the owner, 2026-12-10 (the draft; the changes a reviewer's check led to are marked **(check)** and listed in §14)
**Parent:** `docs/2026-10-10-aether-nexus-design.md` §1 (the portal: "HQ → `main`, the one trip the human flies"), §5 (events `system.reviewed`, `system.landed`)
**Builds on:** `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` (Fleet HQ, carry voyages), `docs/superpowers/specs/2026-12-04-v1-map-design.md` (a system-scoped voyage with no ship; the read-model pattern), `docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md`, `docs/superpowers/specs/2026-11-15-v1-fuel-design.md`

Marking used below: **(owner)** = decided by the owner in conversation; **(call)** = the designer's choice, open to correction.

---

## 1. Intent

Today the waterfall stops at "4 of 4 streams delivered". The trial project (Goblin Ledger, 39 tasks, four streams) finished there: its app sits on Fleet HQ's branch and nothing takes it to `main`. Nothing has looked at the system as a whole either: each task passed customs by itself, and the project's full test suite was never run on the combined work.

After this piece, a system whose streams have all delivered gets one **shakedown** at Fleet HQ, and the owner **lands** it in the galaxy.

The owner's picture **(owner)**: the galaxy is the project and its `main`. Each star system is one piece of that project with its own Fleet HQ. Several systems land in the same galaxy, one after another, so the galaxy moving under a system that is still being built is the normal case.

The owner wants to follow good software practice as closely as an AI fleet can **(owner)**. Three practices shape this piece: what lands is tested in the combination that will actually be on `main`; a person approves what reaches `main`; and automated checks on a pull request are used where the project has them.

**As of today (verified in the code):**

- `systems` has `status` (`open`, `landed`, `dropped`), `landed_ts`, `base_sha` and `integration_branch`; the statement `systems.setStatus` exists and nothing calls it. No reducer handles `system.reviewed` or `system.landed`.
- Fleet HQ's worktree is `.nexus/worktrees/<system-id>/hq` (`hqWorktree` in `src/server/commands/transfer.ts`), recreated on demand. A transfer refuses a target worktree with uncommitted changes.
- A map drawing is a voyage scoped to a system with no ship, planet or moon, served by `runVoyage` (`systemId`); it takes a flight slot, asks the limiter with its own role, is recalled by a ground stop and ends `out_of_fuel` at the wall (`src/server/commands/map.ts`, read model `map-state.ts`).
- `Role` in `src/providers/adapter.ts` is `"implement" | "review" | "plan" | "map"`; the stored role `review` is customs.
- A voyage that returns after the main tree's HEAD moved opens `main_tree_changed` (`src/server/dispatch.ts`); `tree.written` excuses paths, never a HEAD move.
- The config has `commands.test` (default `npm test`). `review_suite` is optional as a block, but once present it also requires `id_pattern`, `id_index` and `route_map` (`src/config/schema.ts`), so it cannot carry a suite command alone. Nothing runs the project's suite outside a ship's own sandbox.
- `runVoyage` (`src/server/dispatch.ts`) sends every role except `plan` and `map` to a moon, so a third system-scoped role is a change there, not reuse.
- `createSystem` takes `base_sha` from the main tree's HEAD, whatever branch is checked out.
- A survey writes its spec and overview files into the main tree uncommitted, a delivery copies the spec into the task's worktree, and the dock commits it. So Fleet HQ's branch tracks files that are untracked in the owner's folder: in Goblin Ledger, 39 spec files, byte for byte the same on both sides (checked 2026-12-10).
- Decisions can target a system (`target_kind: "system"`), and a ground stop can stand on one.

## 2. Goals, non-goals, anti-goals

**Goals**

- One command runs the shakedown of a system: Fleet HQ takes in the galaxy, the server runs the full suite once, and the orchestrator reads the whole system and reports.
- The report says, for each problem, what disagrees, what it implies, and the ways forward the orchestrator sees, with the one it recommends. **(owner: "Fleet HQ would diagnose the disagreement, provide the implications/problems, and propose ways forward")**
- The owner lands a system with one command or button, at every rung. The fleet never lands by itself. **(owner)**
- A system lands only on a shakedown of Fleet HQ and the galaxy exactly as they stand. The owner may overrule the orchestrator's findings; nobody overrules a red suite. **(owner)**
- Landing is a local merge, or a pull request where the galaxy has a remote. **(owner: both; the pull request "makes sense too")**
- Goblin Ledger can be landed with what this piece builds.

**Non-goals** (each is its own piece; the owner agreed the split and the order on 2026-12-10)

- **The repair loop (piece 4b).** The owner chooses a way forward, the orchestrator turns it into a follow-up map, the fleet builds it and the shakedown runs again. In this piece a shakedown that is not clean gives the written diagnosis, and the owner acts on it by hand (a planet and tasks assigned by hand already work).
- **The galaxy map (piece 4c).** The orchestrator cuts a whole project into small systems and orders them. Until then the owner creates systems one at a time, and nothing orders landings.
- Writing a task when the galaxy conflicts with Fleet HQ. This piece stops and asks (§5.1). **(call: see §14)**
- Removing a landed system's worktrees and branches.
- Running the suite anywhere else (customs, the dock). The owner's rule stands: verification runs once, at review.
- Turning on branch protection or any other setting on the hosting service.

**Anti-goals**

- A system that lands on a suite result a model reported. The suite's result is the server's own measurement.
- A landing that changes the owner's working folder without the owner having asked for it in that moment.
- A stale "ready to land": work arrives at Fleet HQ, or another system lands, and the old shakedown still counts.
- Two full suites running at once on one machine.

## 3. Approaches

**A. One command, three recorded stages (chosen).** `shakedown.run` does, in order: Fleet HQ takes in the galaxy; the server runs the suite in a worktree of its own; the orchestrator reads the system with the suite's result in its prompt. Each stage writes its event when it ends, so a crash resumes at the stage that was cut short, and the suite's result is a fact in the log. Landing is a separate command.

**B. The orchestrator does all of it in one flight, with a shell.** Fewer parts. But the suite's result becomes a model's claim, which breaks "nobody overrules a red suite", and fuel is spent while a model waits minutes for tests.

**C. The pull request's checks are the suite.** No local run. It cannot serve a galaxy with no remote (Goblin Ledger has none), the orchestrator would read without a test result, and a red check would arrive after the system read "ready".

The owner left the choice to the designer; A is the designer's pick. **(call)**

## 4. Wording

- A system has a **shakedown**: the trial of the whole assembled work before it is put into service. Fleet HQ **runs** a shakedown; a shakedown **passes**, **finds problems**, or **fails** (it could not be carried out). Never review, inspect, audit, customs or clear for it: those words belong to a task's own checks. **(call: the name is the designer's proposal; see §14)**
- Fleet HQ **takes in the galaxy**: the galaxy's branch is merged into Fleet HQ's branch.
- The owner **lands** a system **in the galaxy**. A landed system has **landed**. The parent design's "portal" stays as scenery for the 3D view and is not a command word.
- A problem the orchestrator reports is a **finding**, either **blocking** or a **note**. The owner **overrules** blocking findings by landing anyway.
- "The galaxy" in shown text is the galaxy's branch (`landing.branch`, default `main`).
- Stored words are plain (`shakedown`, `landed`, `awaiting_merge`); `src/core/words.ts` and `web/src/labels.ts` give each a shown word, and `tests/words-parity.test.mjs` keeps them in step.

## 5. The shakedown

A shakedown is one **round** for one system, numbered from 1. It has three stages. `shakedown.started` is written first with the round, Fleet HQ's head and the owner pid; every later event of the round carries the round number.

A shakedown may run when: the system is `open`; it has at least one assigned planet; every assigned planet has delivered all it holds (Fleet HQ reads `n of n streams delivered`, no planet holds cargo, no carry voyage is open); no moon of the system is in flight; no decision is pending on the system other than one that running the shakedown answers (`galaxy_conflict`, `shakedown_rejected`, `shakedown_failed`, `rate_limited`; so in practice `main_tree_changed` and any kind added later refuse it) **(check)**; the system's `base_sha` is an ancestor of the galaxy's head (a system cut from a branch the galaxy does not hold would carry that branch's commits into the galaxy; the refusal says to merge that branch first) **(check)**; no ground stop covers it; no shakedown of it is under way; and the system is not awaiting a merge (§6.2). Otherwise it is refused with the reason in the owner's words.

### 5.1 Stage 1: Fleet HQ takes in the galaxy

- With `landing.via: "pull_request"` the server first fetches `landing.remote`, and the galaxy is `<remote>/<branch>`. Otherwise the galaxy is the local branch `landing.branch`. A missing branch, or a fetch that fails, ends the round as failed (§5.4) with the reason.
- If Fleet HQ's branch already contains the galaxy's head, nothing is merged.
- Otherwise the galaxy is merged into Fleet HQ's branch in Fleet HQ's worktree, as a merge commit by the galaxy's configured git identity. A worktree with uncommitted changes is refused before anything is merged, as a transfer does.
- **A conflict** aborts the merge, leaves Fleet HQ's branch where it was, and ends the round: `shakedown.stopped` with kind `galaxy_conflict` and the conflicting files (path and kind, as a transfer records them), and the decision `galaxy_conflict` on the system. Running the shakedown again is the reply and resolves it. In this piece the owner resolves the conflict by hand, by merging the galaxy in Fleet HQ's worktree and committing; the refusal text says so. **(call)**
- Success writes `galaxy.taken_in` with the galaxy's sha and Fleet HQ's head after the merge. These two shas are **what the shakedown is of**.

### 5.2 Stage 2: the server runs the suite

- The command is `shakedown.suite_command` when set, else `commands.test` **(check)**. An optional `shakedown.setup_command` (for example `npm ci`) runs first; if it exits non-zero the suite counts as failed and its output is the setup's.
- It runs in a worktree of its own, `.nexus/worktrees/<system-id>/shakedown`, checked out detached at Fleet HQ's head and brought back to exactly that commit before each run (tracked files restored, untracked files that are not ignored removed; ignored files such as an installed `node_modules` stay, so a setup is fast the second time). Fleet HQ's own worktree is never dirtied by a test run. **(call)**
- The server starts it as a child process through the shell, with the server's environment minus `NODE_TEST_CONTEXT` and `NEXUS_NO_REAL_ADAPTERS`, and stays responsive while it runs. **(call)**
- `shakedown.suite_timeout_minutes` (default 30) ends a run that hangs: the process tree is ended and the suite counts as failed with the reason "timed out".
- **One suite at a time per galaxy.** A second shakedown asked for while a suite is running is refused ("the suite of system <id> is running; one suite runs at a time"). The scheduler plans one shakedown at a time. **(call)**
- The end writes `suite.ran`: command, exit code, duration, whether it timed out, and the last `shakedown.suite_tail_lines` lines of its combined output (default 200). Exit code 0 is a pass; anything else is a fail.
- A red suite does **not** end the round. The orchestrator still reads, because its diagnosis of the failure is the product.

### 5.3 Stage 3: the orchestrator reads

A voyage of role `shakedown`, scoped to the system, with no ship, planet or moon (id `hq/<system-id>/shakedown/<round>`), served by `runVoyage` as a map drawing is. It reads in the suite's worktree (§5.2), which holds exactly Fleet HQ's head, with the tools customs has (it needs `git diff` and `git log`, and on the Claude SDK that means a shell). Reading there, a stray write can never make a transfer refuse Fleet HQ's worktree, and the worktree is brought back to the commit before its next use; a commit to Fleet HQ's branch would make the shakedown stale by §5.4's own rule. The prompt tells it not to run the suite: the result is in front of it. `runVoyage` is changed to serve this role for a system as it serves `map`. **(check)** It takes a flight slot and asks the limiter with the role `shakedown` (`roles.shakedown`, default the review order). A fuel wait is `limiter.held` on the system; a wall hit ends the voyage `out_of_fuel` with no decision (a second in a row on the same provider: `rate_limited` on the system); a ground stop recalls it. A shakedown never refuels.

`prompts/shakedown.md` gives it: the system's title and brief; the approved map's overview and each stream's mission, territory, dependencies and `Provides` (or the planets as assigned, for a hand system); the range to read, which is the galaxy's sha to Fleet HQ's head, so it is exactly what the landing would add and holds no other system's landed work **(check)**, and how many commits of the galaxy were taken in; every task with its rounds and its customs verdict; the suite's command, result, duration and output tail; and the paths no task may touch. First line: `SHAKEDOWN OF SYSTEM: <id>`.

What it is asked to look for: seams between streams (a caller and a provider that disagree), what a stream promised under `Provides` and did not deliver, duplicated work, work outside a stream's territory, and, when the suite is red, why.

**The reply** is plain text with markers, in the style of a map:

```
SHAKEDOWN: PASSED | PROBLEMS

=== OVERVIEW ===
A few paragraphs for the owner.

=== FINDING 1 ===
Severity: blocking | note
Title: one line
Where: paths, comma-separated
What:
What disagrees or is wrong.
Implications:
What it breaks or risks.
Ways forward:
- first way
- second way
Recommended: which way, and why in a sentence
=== END FINDING ===
```

`src/validate/shakedown-check.ts` parses it (`parseShakedown`) and checks it (`shakedownCheck`): one status line outside the finding blocks (two that disagree is a finding of the check); every finding has a severity that is one of the two words, a title and a `What`; a blocking finding has at least one way forward; `PASSED` with a blocking finding, or `PROBLEMS` with none, is a contradiction. Pure, like `map-check.ts`.

- **A reply that passes the check** is recorded: `system.reviewed` with the round, the two shas, the suite's result, the orchestrator's status, the overview and the findings.
- **A reply that does not** is `shakedown.rejected` with kind `check` and the findings of the check; nothing else of the round is lost. The next run of the shakedown flies only stage 3 again (stages 1 and 2 stand while the two shas are unchanged) and its prompt carries the check's findings. A second in a row opens the decision `shakedown_rejected` on the system. An empty reply is a check rejection.
- **A failed voyage** (the backend failed, the process died) opens `shakedown_failed` on the system. Running the shakedown again is the reply to every shakedown decision, resolved `rerun` inside the launch transaction.
- **A main-tree change during the reading** keeps the reply back (`main_tree_changed` on the system) until the owner answers, as for a map: `mine` records it, `not_mine` discards it as a check rejection.

### 5.4 The result, and when it goes stale

A recorded shakedown is one of:

| Result | When |
|---|---|
| `passed` | the suite is green and no finding is blocking |
| `problems` | the suite is green and at least one finding is blocking |
| `suite_failed` | the suite is red, whatever the orchestrator said |

A round that could not be carried out is `failed` (no galaxy branch, a fetch failure, the suite could not be started) with `shakedown.stopped` kind `error` and a reason; it opens `shakedown_failed`.

**Stale.** A recorded shakedown counts only while Fleet HQ's head and the galaxy's head are the two shas it recorded. A transfer that arrives, a hand commit at Fleet HQ, or another system landing makes it stale. A stale shakedown is still shown, marked stale, and offers nothing but running it again. With `pull_request` the galaxy's head is the remote branch as last fetched; the server does not fetch to find out (the hosting service judges the pull request, §6.2). **(call)**

### 5.5 Resuming

A round cut short by a crash is finished by the next `shakedown.run`, at the stage that was cut: a merge that completed but whose event is missing is recorded; a suite whose process died is run again; an orchestrator voyage whose process died is ended as failed and flown again. `pidAlive(pid, since)` with the launch event's `ts` decides whether the owner is dead. Finishing a round is allowed under a ground stop only for recording what had completed; nothing new is started there.

## 6. Landing

`system.land` / `landSystem` / `nexus system land <system-id> [--overrule --note <text>]`, action `land` (and `land_anyway` when an overrule is needed).

Refused unless the newest shakedown is recorded, not stale, and:

- `passed`; or
- `problems`, with `--overrule` and a note. The landing event records the findings that were overruled and the note. **(owner)**

`suite_failed` is never landed; `--overrule` does not change that, and the refusal says the suite must be green. **(owner)** A ground stop refuses a landing. A system with a pending decision is refused until it is answered.

### 6.1 By merge (`landing.via: "merge"`, the default)

Because Fleet HQ contains the galaxy, the landing only moves the galaxy's branch forward to Fleet HQ's head (fast-forward only; anything else is refused as stale).

- If the galaxy's branch is checked out in the main tree, the fast-forward is done there, and git refuses it when the owner's uncommitted changes would be overwritten: the refusal passes that on and nothing is written.
- **Files the pipeline left in the owner's folder.** An untracked file in the main tree that the landing would add (a survey's specs and overviews) stops git's fast-forward. Before the fast-forward the server compares each such file with the one landing: those with the same content (compared as git would store them, so line endings do not count) are removed and come back tracked and unchanged with the merge; if any differs, the landing is refused with the list and nothing is touched. The owner's folder ends with the same files and contents it had. **(check)**
- If it is not checked out, the branch is moved without touching any working folder.
- `system.landed` is written first with `via: "merge"`, both shas and the overruled findings; the reducer sets the system `landed` with `landed_ts`. Then the branch moves. A crash between the two is finished by the next `system land` (the branch is moved if it is still at the recorded sha). **(call: the order follows `map.approved`, the owner's decision on record first)**
- **Voyages flying in other systems** must not ask the main-tree question because of a landing. `system.landed` records the HEAD before and after. The main-tree check in `dispatch.ts` excuses a HEAD move only when recorded landings by merge lead from the HEAD the voyage found to the HEAD it sees on return, each starting where the one before ended, whenever those events were written (a voyage launched between the event and the branch move, or before a crash-finished move, is covered). A return to an older landing's commit, a move past a landing, and a pull of a landing made by pull request still ask. Of a landing's files only its `removed` copies are excused, and only as gone: a landed file that shows in the status was written by someone else. **(check; tightened 2026-12-10 after the build's review: the first wording, "equals the `after` of any `system.landed`" plus the landed diff's paths, excused a reset to an old landing and a stray write over any landed file)**
- Nothing is pushed. Pushing the galaxy stays the owner's.

### 6.2 By pull request (`landing.via: "pull_request"`)

Needs a remote (`landing.remote`, default `origin`) and the `gh` command, checked when a landing is asked for, with a refusal that names what is missing.

- The server pushes Fleet HQ's branch to the remote and opens a pull request against `landing.branch` with `gh pr create`: the title is the system's title, the body is the shakedown's overview, the suite's result, the findings (and which were overruled, with the note). It writes `landing.opened` with the pull request's number and URL and the pushed sha. The system reads **awaiting merge**.
- While a system awaits a merge: no shakedown, no transfer into Fleet HQ, no survey or delivery in that system is started (each refusal says a pull request is open and gives its URL).
- **Noticing the merge.** `gh pr view` gives the state. Merged: `system.landed` with `via: "pull_request"`, the pull request's URL and the merge commit. Closed without merging: `landing.closed`, and the system is open again with its shakedown as it was (usually stale by then). Who asks: the scheduler from `verdicts` up, every `landing.poll_minutes` (default 2); at `manual` the owner sends `system land` again, which checks and reports. **(call)**
- The server does not update the owner's local galaxy branch after a merge on the remote. The landing's message says to pull, and lists the untracked files in the main tree that the merged commit now tracks (they stop a pull until removed; the server does not remove them here, because the files would be missing from the owner's folder until the pull). The owner's pull moves HEAD with no event, so a voyage flying then asks the main-tree question and the owner answers `mine`. **(call, check)**
- If the hosted checks fail, the pull request stays open and the system stays awaiting merge; the owner closes it (then `landing.closed`) and acts on the failure.

### 6.3 A landed system

A landed system is finished. `sendDelivery`, `sendCustoms`, `dockCargo`, `sendTransfer`, `sendSupplies`, `sendSurvey`, the map commands, `assignPlanet`, `assignMoon`, `amendPlanet` and `runShakedown` refuse it ("system <id> has landed"). The scheduler plans nothing there. Its planets, moons, worktrees and branches stay as they are; reads still show them. Replies, decision answers and `traffic.resume` are not refused.

## 7. Commands

| Command | Function | CLI | Bridge |
|---|---|---|---|
| `shakedown.run` | `runShakedown` | `nexus shakedown run <system-id> [--provider] [--override]` | `Run shakedown` / `Run again` |
| `shakedown.show` (read) | `showShakedown` | `nexus shakedown show <system-id> [--out <path>]` | the Shakedown section |
| `system.land` | `landSystem` | `nexus system land <system-id> [--overrule --note <text>]` | `Land in the galaxy` / `Land anyway…` (a note box) |

`shakedown run` prints the result and each finding and exits 0 on `passed`, 2 otherwise. `system land` prints `landed <system-id> in <branch> at <sha>` or `opened <url>: awaiting merge`. `--override` is the limiter's, as for a map drawing.

## 8. The rungs

- **`manual`, `verdicts`, `roundabout`:** the owner runs the shakedown.
- **`highways`:** the scheduler runs the shakedown of every system that may have one (§5), once for each pair of shas: it does not run again on the same Fleet HQ and galaxy unless the owner asks, so a red suite is not retried in a loop. It runs once more after a first check rejection, and again after a wall hit or a recall. A shakedown is planned after every map, survey and moon action, one at a time.
- **From `verdicts` up:** the scheduler finishes a round cut short (§5.5), ends an orchestrator voyage whose process died (`fail_stale_shakedown`, or `recall_stale_shakedown` under a stop), and asks after open pull requests (§6.2).
- **Every rung:** the scheduler never lands and never overrules. **(owner)**

## 9. Ground stops

A stop covering the system refuses `shakedown.run` and `system.land` before anything is written. A shakedown under way is recalled at whichever stage it is in: the suite's process tree is ended, the orchestrator's voyage is recalled as any voyage is, and the round ends `shakedown.stopped` with kind `recalled`; no decision. After the lift the owner (or `highways`) runs it again. Noticing that an open pull request was merged is finishing what had begun and is not refused.

## 10. Reads

Each system in the snapshot, `nexus system show` and `nexus status` carries:

- `shakedown`: `status` (`none`, `ready`, `taking_in`, `suite`, `reading`, `passed`, `problems`, `suite_failed`, `galaxy_conflict`, `rejected`, `failed`), `stale`, `round`, the two shas, `suite` (`passed`, `exit_code`, `duration_ms`, `timed_out`, `tail`), `overview`, `findings`, and the check's findings after a rejection. `ready` means a shakedown may run and none is recorded for the current shas.
- `landing`: `status` (`none`, `awaiting_merge`, `landed`), `via`, the pull request's URL, `landed_ts`, the overruled findings and the note.
- `system_actions`: any of `shakedown`, `land`, `land_anyway`.
- `hq_line` gains, after the existing lines: `ready for shakedown`; `shakedown: taking in the galaxy`; `shakedown: running the suite`; `shakedown: the orchestrator is reading (<provider>)`; `shakedown passed: ready to land`; `shakedown found <n> blocking problems`; `shakedown: the suite failed`; `the galaxy conflicts with Fleet HQ: <n> files`; `shakedown rejected: …`; `the shakedown failed: …`; `awaiting merge: <url>`; `landed <date>`. A stale result reads `… (stale: run the shakedown again)`.
- `snapshot.roles.shakedown`, `snapshot.landing` (`via`, `branch`, `remote`).

The read model is `src/server/commands/shakedown-state.ts` (`shakedownView`, `landingView`, `shakedownLine`), read from the log and the system row, importing none of `shakedown.ts`, `system.ts` or `dispatch.ts`, as `map-state.ts` does. `systemActions` in `system.ts` says what the owner may do.

Bridge: `web/src/shakedown.ts` (pure helpers) and `components/Shakedown.tsx`: Fleet HQ's line with its buttons, the suite's result with its output tail, each finding with its severity, implications and ways forward, the stale marker, the pull request's link. Function only; the page's look is not this piece's concern.

## 11. Data

- Migration 008: `voyages` accepts role `shakedown` scoped to a system (as 007 did for `map`); `systems.shakedown_event_id` (the newest `system.reviewed`, NULL until then) and `systems.landing_event_id` (the open `landing.opened` or the `system.landed`).
- Events: `shakedown.started`, `galaxy.taken_in`, `suite.ran`, `shakedown.stopped` (kinds `galaxy_conflict`, `recalled`, `error`), `shakedown.rejected`, `system.reviewed`, `landing.opened`, `landing.closed`, `system.landed`. `system.landed` sets `systems.status = 'landed'` and `landed_ts` through `systems.setStatus`.
- Config: `roles.shakedown` (optional; default the review order); `shakedown { suite_command, setup_command, suite_timeout_minutes, suite_tail_lines }` (optional); `landing { via: "merge" | "pull_request", branch, remote, poll_minutes }` (optional; defaults `merge`, `main`, `origin`, 2).
- `Role` gains `"shakedown"`; every adapter lists it; the fake provider reads `SHAKEDOWN OF SYSTEM: <id>` and runs `shakedown-<system-id>.json`, else `shakedown.json`, whose `done` carries `{ shakedown: <reply text> }`.
- Decision kinds on a system: `galaxy_conflict`, `shakedown_rejected`, `shakedown_failed`, and the existing `rate_limited` and `main_tree_changed`.

## 12. Testing

- `tests/validate/shakedown-check.test.mjs`: the parser and the check, text in and findings out.
- `tests/server/shakedown.test.mjs`: each stage and each ending (nothing to take in, a clean merge, a conflict; a green, red, timed-out and unstartable suite, with the suite command a small script; a passed, problems and rejected reply; the refusals of §5); stale after a transfer, a hand commit and a moved galaxy; resuming each stage.
- `tests/server/landing.test.mjs`: by merge with the galaxy checked out and not checked out; a surveyed system whose spec files sit untracked in the main tree (identical: landed and still there; one edited: refused, nothing touched); the refusals (stale, `suite_failed` with and without `--overrule`, a dirty main tree, a stop, a system not cut from the galaxy); the overrule on record; the crash between the event and the branch; a voyage flying in another system is asked nothing after a landing; every refusal on a landed system.
- Pull request: `gh` and the remote are stood in for (a local bare repository as the remote; a `gh` stand-in on the `PATH` of the test, or an injected runner): opened, merged, closed, `gh` missing, no remote.
- Scheduler: `highways` runs one shakedown per pair of shas and never lands; `verdicts` finishes a cut round and notices a merge; nothing under a stop.
- `tests/fixtures/shakedown.mjs`: `shakedownReply`, `finding`, `scriptShakedown`, and a world whose streams have all delivered.
- End to end (`tests/e2e/landing.test.mjs`), the done-when: at `highways`, a two-stream system is mapped, approved, built and delivered; the shakedown runs unasked and passes; the test lands it; the galaxy's branch holds both streams' files and the system reads `landed`.
- Live (`tests/live/shakedown.live.test.mjs`, never CI, the owner's go-ahead each time): one small system read by the real orchestrator.

## 13. Left to the builder

- The exact git calls for the fast-forward in both cases, and for bringing the suite's worktree back to a commit; they go through `src/core/git.ts`.
- How the suite's child process is started, watched and ended on each platform (the Codex adapter's process-tree ending is the model on Windows).
- The wording of `prompts/shakedown.md` beyond what §5.3 fixes.
- Whether the stages live in one module or three, as long as `shakedown-state.ts` keeps its import rule.
- The order of the plan's tasks. A sensible cut: the check and the fake role; the state model and migration; stages 1 and 2; stage 3; landing by merge; the scheduler; the pull request; the Bridge.

## 14. Calls the owner should look at

1. **The name "shakedown".** Chosen because "review" already means customs in the stored words, and "inspect", "audit" and "cleared" are taken. If the owner prefers another word, it changes names only.
2. **A conflict with the galaxy stops and asks; it does not become a task in this piece.** Earlier in the conversation the designer proposed that it would become a task as a transfer conflict does. Writing that task needs a planet to put it on, and choosing or creating one is the repair loop's work (piece 4b). Until then the owner merges by hand at Fleet HQ.
3. **The suite runs in its own worktree**, not in Fleet HQ's, so a test run can never block a transfer.
4. **One suite at a time per galaxy**, not per machine. Two galaxies served on one PC could still overlap.
5. **A landed system keeps its worktrees and branches.** They take disk space (each may hold an installed `node_modules`); removing them is left for later.
6. **By pull request, the server never touches the owner's local `main`**; it tells the owner to pull.
7. **`highways` runs each shakedown once per state**, so a red suite waits for the owner instead of burning fuel in a loop.

Added after a reviewer read the draft as a builder, each marked **(check)** above:

8. **Spec files in the owner's folder.** Fleet HQ tracks the spec files a survey left untracked in the main tree, and git will not fast-forward over them. On a landing by merge the server removes the ones that are identical to what is landing (they come back with the merge) and refuses if any differs. By pull request it only lists them.
9. **A system must have been cut from the galaxy.** A shakedown is refused when the system's base commit is not in the galaxy's branch.
10. **The orchestrator reads in the suite's worktree**, not Fleet HQ's, and reads only what the landing would add.
11. **The suite command is `shakedown.suite_command`**, falling back to `commands.test`; `review_suite` cannot hold it alone.
12. **Running the shakedown again is refused only by a pending main-tree question** (and any decision kind it does not answer).
13. **A landing by merge excuses its own HEAD move for any voyage**, whenever the voyage was launched, and nothing else: see §6.

## 15. Done when

- `nexus shakedown run` on a system whose streams have all delivered takes in the galaxy, runs the suite once, flies the orchestrator and prints the result with its findings.
- `nexus system land` moves the galaxy's branch to Fleet HQ's head on a passed shakedown, refuses a stale or red one, and lands a `problems` result only with `--overrule` and a note, which the log keeps.
- With `landing.via: "pull_request"` it opens the pull request, the system reads awaiting merge, and a merge on the remote makes it `landed`.
- A landing does not make a voyage in another system ask the main-tree question.
- The full suite passes, and the end-to-end test of §12 passes.
- Goblin Ledger is landed on its `main` by these commands. (Done by the owner after the merge; its config sets `commands.test` to the project's own test command.)
