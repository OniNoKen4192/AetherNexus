# v1 slice 3, piece 2 — surveys: a planet's stream becomes task specs and moons (design)

**Status:** approved by the owner, 2026-11-29
**Parent:** `docs/2026-10-10-aether-nexus-design.md` §6.2 (plan fan-out → moons)
**Builds on:** `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` (piece 1), `docs/superpowers/specs/2026-11-15-v1-fuel-design.md`, `docs/superpowers/specs/2026-11-19-ship-catalogue-design.md`

Marking used below: **(owner)** = decided by the owner in conversation; **(call)** = the designer's choice, open to correction.

---

## 1. Intent

Slice 3 takes Nexus from "the owner sets up every task by hand" to "the owner hands over a brief, approves one map, and comes back to a finished integration branch". Piece 1 built the back end of that (transfers and the waterfall). This piece removes the next manual step: writing every task spec by hand.

After this piece the owner assigns a stream to a planet (mission, territory, dependencies), and a **survey ship** reads the code and comes back with the task specs for that stream. The server checks them, writes them down and assigns one moon per task. From there everything already built takes over: deliveries, customs, docks, transfers, supply runs.

**As of today (verified in the code):**

- The ship job `survey` exists in the catalogue types (`src/core/catalogue/types.ts`) and the voyage role `plan` exists in the schema (migration 001 onward). Nothing uses either. The built-in catalogue has no formation for the job `survey`.
- `Role` in `src/providers/adapter.ts` is `"implement" | "review"`; `roles` in the config has `implement` and `review` only; the Claude SDK adapter's tool table and the limiter's `chooseProvider` are keyed by those two roles.
- `runVoyage` (`src/server/dispatch.ts`) is written for a moon: it loads the moon by task id, takes its scope from it, and addresses the `main_tree_changed` question to the moon.
- A spec is a file under `pipeline.tasks_dir` in the main tree. It is read from disk, never from git (`assignMoon`, `src/server/commands/assign.ts`), and copied into the task's worktree at launch. The server already writes one kind of spec itself without committing it: a reconciliation task (`src/server/commands/reconcile.ts`), after a `tree.written` record so no flying voyage mistakes it for a foreign change.
- A spec's body cannot be edited after its moon is assigned: the next delivery refuses ("spec body changed since assign").
- A planet stores `territory` (globs). Nothing checks it: not against other planets, not against a task's Touch list.
- There is no plan prompt in `prompts/`. The old Lanes planner prompt is `agents/lanes-stream-planner.md`; the spec contract is `templates/TEMPLATE.md`.

## 2. Goals, non-goals, anti-goals

**Goals**

- One command, or none at `roundabout`, turns an assigned planet into moons with specs that the existing pipeline accepts unchanged.
- A survey that produces something wrong (a spec outside the planet's territory, a broken dependency, a missing acceptance command) writes nothing and says exactly what was wrong.
- Two planets can no longer be given the same file. Piece 1 left this open.
- The survey is a ship: visible in the fleet and the feed, asks the limiter, spends fuel, takes a flight slot.

**Non-goals (later pieces, or not at all)**

- The stream map, cross-stream interfaces, the integration review, landing a system, `highways` (piece 3). In this piece streams are still typed in by hand with `planet assign`, and the survey ship is told only the planet's mission, its territory and the streams it depends on.
- Intake (piece 4).
- Re-surveying a planet that already has moons. One survey per planet in this piece **(call)**. A surveyed task the owner dislikes is cancelled before it starts (§5.4) and, if wanted, replaced by a hand-assigned spec. A "reject this survey and fly it again with my comment" action is left for later.
- Checking hand-assigned specs (`moon assign`) against the territory **(call)**: `moon assign` stays as it is. Only what a survey brings back is checked.
- A plan document between the survey and the specs (see §3).

**Anti-goals**

- Any commit to the owner's main tree by the system. A commit moves HEAD, and every delivery in flight would then open `main_tree_changed` when it returns and stall the waterfall. **(owner: the survey never commits; the alternative, exempting spec-only commits from the guard, was rejected because it weakens the one check that catches a delegate's shell reaching outside its worktree.)**
- A survey ship that can write anywhere.
- A planet that is "adrift", "planned", "finished" or "closed". A planet is a place (piece 1). Ships go adrift; a planet holds a state line.
- A new meaning for an existing status word.

## 3. Approaches

Three ways to get from a stream to specs were considered.

1. **Specs come back in the ship's reply (chosen).** The survey ship flies read-only, like customs. Its reply holds one block per task. The server parses the reply, runs the plan check and only then writes files. The ship cannot write; every provider's read-only mode is reused; a reply cut short fails the check and writes nothing. Cost: one long reply for a big stream, bounded by a task cap (§5.2).
2. **The ship writes spec files into a scratch folder; the server collects them.** More comfortable for long output, but it needs a third tool profile, a writing ship next to the owner's tree, and rules for a half-written folder. More surface for the same result.
3. **Two flights as in Lanes: a plan document, then a cheaper model turns it into specs.** Twice the fuel and twice the ways to fail. In Lanes the plan document existed because KEEP tasks had no spec; in Nexus every task is a spec, so the document has no reader left.

**Picked: 1 (owner handed the choice to the designer; call).**

## 4. What happens, and when

### 4.1 Sending a survey

`survey.send` takes a planet. It is refused unless all of these hold:

- the planet has a stream assigned and a non-empty territory;
- no moon on the planet is assigned (surveyed or hand-written);
- no survey voyage for the planet is open (`launched` or `working`);
- the planet's dependencies have arrived and no supply run is due: the same condition piece 1 uses for a first delivery (`planetState`: `waitingOn` empty and `supplyDue` false). **(call)** A dependent planet is therefore surveyed after its supplies arrive, so the survey ship reads the real upstream code in the planet's worktree and does not guess at it. This costs nothing in the waterfall: that planet could not start deliveries earlier anyway.
- no `main_tree_changed` question is pending for the planet (§6.3), and no survey decision is open on it (§6.1), unless this send is the answer to it;
- the planet has never been surveyed (no `planet.surveyed`), whatever happened to its moons since;
- the planet is not under a ground stop (`docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md`, built before this piece); a survey in flight is recalled by one like any other ship, and a recalled survey records nothing for the planet;
- no task id in the galaxy and no file in `tasks_dir` already starts with `<stream-id>.` **(call)**. Task ids are unique across the galaxy (spec path, worktree and branch are keyed on the bare id) while a stream id is unique only inside its system, so this is refused before the flight, with the clashing id or file named, and never discovered after frontier fuel was spent. Known limit: two systems cannot both survey a stream called `a`; the owner picks distinct stream ids.

The ship:

- voyage role `plan`, ship job `survey`, commissioned on demand like any other ship (fleet = the provider, faction from the provider, weight from `providers.<id>.weights` by the model flown);
- provider from a new `roles.plan` order; when the config has none it defaults to the `roles.review` order **(call)**, since both are frontier, read-only work;
- model: the provider's first tier (`providers.<id>.tiers[0]` through `providers.<id>.models`), the same lookup a reconciliation task uses for its tier **(call)**;
- asks the limiter first. A survey starts new work, so it is held like a delivery: a `low` pool holds it, a `dry` pool holds it **(call)**. No refuel for a survey: it never flies a cheaper model **(call)**. A held survey is rerouted down `roles.plan` or waits (`limiter.held`); `--override` / `Send anyway` work as for a delivery;
- counts against `scheduler.max_concurrent_ships` and `scheduler.per_provider_max`;
- runs with `cwd` = the planet's worktree, read-only and with no shell **(call)**: on the Claude SDK adapter the role `plan` gets `Read`, `Grep`, `Glob` only (customs also has `Bash`, but customs works in a throwaway task worktree; a stray file in the planet's worktree would make the next dock or supply run refuse it); Codex flies it in its `read-only` sandbox. The survey ship therefore cannot try an acceptance command; it writes one from what it reads;
- prompt `prompts/plan.md` (§5.1), rendered with the stream id, mission, territory globs, the streams it depends on with their missions, the task cap, the configured tier names, the spec template and the project's standing exclusions (`routing` lists the gate already uses).

### 4.2 The reply

The reply is plain text in this shape **(call; the exact markers are the builder's, this is the content)**:

```
SURVEY: CHARTED | CONCERNS

=== OVERVIEW ===
<one page for the owner: what the tasks are, in what order, and why they are cut this way>

=== SPEC <task-id> ===
<a complete spec in the TEMPLATE.md form>
=== END SPEC ===
... one block per task ...

=== CONCERNS ===
<only with SURVEY: CONCERNS: what the mission needs that the territory does not allow>
```

- Task ids are `<stream-id>.<nn>` (`a.01`, `a.02`, …).
- `CONCERNS` is the survey ship saying the mission cannot be done inside the territory. It is the ported "Territory concerns" rule of the Lanes planner: flagging beats hiding. A reply with `CONCERNS` writes nothing, whatever else it contains.
- A reply with neither status line is treated as a rejected survey with the finding "no status line".

### 4.3 The plan check

Run by the server on a `CHARTED` reply, before anything is written. Every finding is collected; one finding rejects the whole survey.

1. At least one spec, at most `planning.max_tasks` (new config, default 12 **(call)**).
2. Every spec parses (`parseSpec`): a Task ID that equals its block header, has the form `<stream-id>.<nn>`, is unique in the reply and is not already assigned anywhere in the galaxy; a non-empty Touch list.
3. Every spec has the sections the template makes mandatory: Objective, Files/Touch, Acceptance with a test command, Report Format.
4. **Touch entries are plain file paths.** The gate and the audit read a Touch entry as a pattern (a literal entry also covers everything beneath it, `src/validate/match.ts`), so a surveyed spec may not carry a wildcard or name a directory: an entry with a glob character or a trailing slash is a finding, and so is an entry that is a path prefix of another entry in the same reply.
5. **Territory containment:** every Touch path matches at least one of the planet's territory globs.
6. **No trespass:** no Touch path matches the territory of another assigned planet in the same system.
7. No Touch path is in a pipeline-owned place (`tasks_dir`, `plans_dir`, the ledger) or matches `routing.do_not_touch` or `routing.security_routed`. The gate refuses such a spec at its first delivery (`src/validate/gate.ts`), and nothing in Nexus flies a security-routed task, so the moon would never settle and the waterfall would stall. The prompt tells the survey ship to answer `CONCERNS` when the mission needs such a file.
8. `Depends on` names only tasks in this reply; no cycle.
9. Two specs that touch the same path must be ordered: one depends on the other, directly or through others. Unordered tasks on one file would collide at the dock.
10. `Model hint` is one of the tier names of the first implement provider (`providers.<roles.implement[0]>.tiers`). `keep` is a finding, for the reason in 7. When that provider declares no tiers, the hint must be blank.

Restricted space (`routing.attention`) is not part of this check: `assignMoon` already opens its `restricted` decision per moon, and that keeps working.

### 4.4 Recording a survey that passed

In this order:

1. `tree.written` for every path about to be written (the spec files and the overview), then the files: specs at `<tasks_dir>/<task-id>.md`, the overview at `<plans_dir>/<system-id>-<stream-id>.md`. Each spec's `Parent plan` line names the overview file. Nothing is committed.
2. One moon assigned per spec through `assignMoon`, in task-id order.
3. `planet.surveyed` (planet scope; payload: the voyage id, the task ids, the overview path).

The survey voyage's return (`voyage.returned`, with the whole reply as its report) and its ship's release are written in one transaction before step 1, as for customs.

**A crash between the return and `planet.surveyed`** leaves a returned survey with a passing reply that was never fully recorded. The next `survey.send` for that planet finishes the record from the stored reply and flies nothing: no ship, no provider, no limiter. It writes any file that is missing, assigns any moon that is missing, then appends `planet.surveyed`. The scheduler plans it at the rungs where it sends surveys. This is the pattern piece 1 uses for a carry voyage left open and customs uses for an unrecorded verdict. The plan check runs again first, and a spec file that exists is compared by its body (an owner's `## Amendments` does not count as a difference). A file whose body differs from the stored reply is not overwritten: the finish is refused with the path named **(call)**. On the normal path no spec file can exist, because §4.1 refused the flight if one did.

### 4.5 Who sends surveys **(owner confirmed the rungs; the `verdicts` line for surveys is a call)**

| Rung | Survey | First delivery after it |
|---|---|---|
| `manual` | the owner | the owner |
| `verdicts` | the owner **(call: a survey starts new work and spends frontier fuel, and at this rung the server only continues work a person started)** | the owner, who can read the specs first |
| `roundabout` | the scheduler, for every planet that is ready (§4.1) and gets its tasks by survey (below) | the scheduler, with no stop |

**Which planets the scheduler surveys unasked (owner).** `planet assign` records where the planet's tasks come from: `tasks_from: "survey" | "hand"` on `planet.assigned`. A planet assigned with a territory defaults to `survey`; `--by-hand` (`byHand: true`) sets `hand`; a planet with no territory is always `hand`. A planet assigned before this piece has no such field and counts as `hand`, so a new build never spends frontier fuel on a planet the owner set up earlier. The scheduler only surveys `survey` planets. The owner may send a survey to a `hand` planet at any rung; the field limits the scheduler, not the command. `planet amend --by-survey | --by-hand` changes it.

In the scheduler a survey is a planet action, planned with transfers and supply runs ahead of every moon action, and passed through the limiter like a delivery. A survey the scheduler could not send follows the existing rule for planet actions (`src/server/scheduler/loop.ts`): it is reported once and tried again when the planet's state changes; no decision opens and nothing is parked **(call: no new park path for planets)**. A fuel hold or a full sky is a wait, not a failure, as for moons.

### 4.6 Territories may not overlap

Checked at `planet assign` (and `planet amend`, §5.3), in the same transaction as the event:

- A territory glob identical to one of another assigned planet's in the same system is refused.
- Every file tracked at the tip of the system's integration branch that matches the new territory and also matches another assigned planet's territory is a refusal naming the file and the other stream.

Files that do not exist yet cannot be caught here; check 6 in §4.3 catches them when a survey proposes them. Planets assigned before this piece are not re-checked.

An empty territory is still accepted at `planet assign` (hand-written work needs none); only `survey.send` requires one.

## 5. Commands, actions, names

### 5.1 The prompt

`prompts/plan.md` is new. It ports the rules of `agents/lanes-stream-planner.md` that still apply (stay inside the territory, dependencies stay in the stream, name concerns and do not hide them, reference code by pattern name and never by line number) and the Planner Emission Rules of `templates/TEMPLATE.md` (one task is one reviewable diff, interfaces before parallelism, the acceptance test must be runnable, contracts and not implementations). Lane tags, KEEP/DELEGATE and the Task/Lane Map are dropped: every task is a spec. It must pass `tests/wording.test.mjs`.

### 5.2 Names

| Thing | Name |
|---|---|
| Command | `survey.send` / `sendSurvey` / `nexus survey send <planet-id> [--provider <id>] [--override]` |
| Action (planet) | `survey` |
| File | `src/server/commands/survey.ts`; the check in `src/validate/plan-check.ts` |
| Events | `planet.surveyed`, `survey.rejected` (payload: voyage id, kind `check` or `concerns`, findings) |
| Config | `roles.plan` (string list), `planning.max_tasks` (positive integer, default 12) |
| Adapter role | `plan` added to `Role`; a `SurveyReport { status: "CHARTED" \| "CONCERNS"; raw }` next to the implement and review reports |
| Planet command | `planet.amend` / `amendPlanet` / `nexus planet amend <planet-id> [--mission <m>] [--territory <glob>]... [--by-survey \| --by-hand]` (§5.3), event `planet.amended` |
| Planet assign | gains `--by-hand` (`byHand`), stored as `tasks_from` (§4.5) |

Wording: a survey ship **surveys** a planet and **charts** its moons. A planet is "not surveyed" or "surveyed"; it is never "planned". The words follow the command-name rule: named after what moves (`survey.send`), never "verb the planet".

### 5.3 `planet amend` **(call)**

A survey that comes back with concerns needs a way out, and today nothing can change an assigned planet. `planet.amend` replaces the planet's mission and/or its whole territory list. The overlap check of §4.6 applies. Refused while a survey for the planet is open. It does not touch dependencies (changing those mid-waterfall is a piece 3 question).

### 5.4 Cancelling a task no delivery has visited (owner)

At `manual` and `verdicts` the owner reads the surveyed specs before sending the first delivery, and must be able to act on one they dislike. Today nothing allows it: a spec's body cannot change after its moon is assigned, and `delivery.cancel` refuses any moon that is not `adrift`, `quarantined` or `awaiting_pickup` (`requireDroppable`, `src/server/commands/park.ts`).

`delivery.cancel` is widened to a moon that no delivery has visited under its current assignment (status `emitted`, or `gated` with no implement voyage). It ends the same way a cancel does today (the moon is cleared and is barren again); there is no ship to release and no worktree to remove. The spec file stays on disk. The planet is not surveyed again (§4.1), and the owner may hand-assign a replacement with a different task id. Tasks in the same survey that depend on the cancelled one keep that dependency and wait, as they would for a hand-written task; the Bridge already shows what a moon waits on.

At `roundabout` there is no pause between the survey and the first deliveries; an owner who wants one issues a ground stop on the planet.

## 6. When something goes wrong

### 6.1 A survey that is rejected

The ship did its job and came back; what it brought is not usable. So the voyage ends `docked` like a customs voyage (not `adrift`), and `survey.rejected` is appended with the findings. Nothing is written to the tree, and no moon is assigned.

- **Check findings, first time:** the planet's state line shows the first finding. Sending again is allowed, and the next survey's prompt carries the previous findings ("your last survey was rejected for: …"). At `roundabout` the scheduler sends that second survey itself.
- **Check findings, second time in a row:** a decision opens on the planet (`survey_rejected`), with all findings as its reasoning. The scheduler sends nothing more for that planet.
- **Concerns:** a decision opens on the planet at once (`territory_concern`), with the concerns as its reasoning. A second flight would say the same thing, so the server does not re-send.

In both cases **sending a survey again is the reply**: it resolves the decision, as a re-sent transfer does in piece 1. The expected path for a concern is `planet amend`, then `survey send`.

### 6.2 A survey ship in trouble

- **Out of fuel mid-run:** the voyage ends `out_of_fuel`, the ship is released, nothing is recorded for the planet; the scheduler sends the next survey after the reset. A second wall hit in a row on the same provider opens a decision on the planet (`rate_limited`) and stops the scheduler for it.
- **Backend failure, timeout, interrupted:** the survey ship goes adrift (`voyage.adrift`, `ship.adrift`) with a decision on the planet (kind `adrift`, target the planet). Sending again supersedes the adrift voyage and resolves the decision.
- These are the delivery rules with the planet standing where the moon stands. No moon event is written for a survey.

### 6.3 The main tree

The tree guard in `runVoyage` covers a survey flight too. When HEAD moved or an unrecorded path appeared or vanished during the flight, `main_tree_changed` opens with the planet as its target; `mine` resolves it, `not_mine` leaves the decision resolved and discards the survey's reply (a `survey.rejected` of kind `check` with the finding "main tree changed during the survey") **(call)**. While it is pending, the survey's reply is not recorded and the planet offers no action. Piece 1's rule that a pending tree question stops the planet's transfer and supply run is unchanged.

The server's own writes in §4.4 are excused by `tree.written` for deliveries in flight, exactly as a reconciliation spec is.

## 7. What the owner sees

Planet state line (decided in `src/server/commands/planets.ts`, the one place for it), new lines in this priority, after "transfer adrift" and "reconciling" and the waits on dependencies and supplies, before the moon counts:

```
survey adrift: <reason>
survey rejected: <first finding>            (also for concerns: "survey raised concerns: <first line>")
survey in flight (<ship name>)
ready for survey                            (territory set, no moons, dependencies arrived)
no moons assigned                           (as today: no territory, or the owner assigns by hand)
```

A planet that was surveyed shows the existing lines ("0 of 5 moons settled", …).

- **Bridge:** the planet card gains a `Send survey` button when `survey` is in its actions, and, once surveyed, a "Survey" section that shows the overview text and the list of charted tasks. A rejected survey shows its findings in the same place. The survey ship appears in the fleet and the feed like any other ship (job `survey`, in words, no images).
- **CLI:** `nexus system show` and `nexus status` carry `survey` in a planet's `actions` and the new state lines; `nexus survey send` prints the task ids charted, or the findings.
- **Snapshot:** each assigned planet gains `survey: { status: "none" | "in_flight" | "charted" | "rejected" | "adrift", voyage_id, tasks, overview_path, findings }`.

Sketch of the card:

```
┌ Kepler · stream b · stage 1 ────────────────────────┐
│ ready for survey                    [ Send survey ] │
└─────────────────────────────────────────────────────┘
┌ Kepler · stream b · stage 1 ────────────────────────┐
│ 0 of 4 moons settled                                │
│ Survey ▸ b.01 parser · b.02 cache · b.03 … (4)      │
└─────────────────────────────────────────────────────┘
```

## 8. Tests and done-when

All on the fake provider; no test spends a real pool.

- The fake provider answers role `plan` from a script that holds the reply text (the builder picks the script form; `happy` for a plan job must be a valid one-task survey for the fixture's stream, or surveys must always name a script).
- Plan check: one test per rule in §4.3, each asserting that nothing was written and no moon was assigned.
- `survey.send` refusals: every bullet of §4.1.
- A passing survey: files on disk, uncommitted; `tree.written` precedes them; moons assigned in order; `planet.surveyed`; a delivery in flight during the survey does not open `main_tree_changed`.
- Crash recovery: a returned survey with no `planet.surveyed` is finished by the next send without a second flight, from every point between the steps of §4.4.
- Rejections: first and second check rejection, concerns, the reply; the second survey's prompt carries the findings.
- Limiter: held at `low` and `dry`, reroute down `roles.plan`, override; out of fuel then re-sent after the reset; second hit opens `rate_limited` on the planet.
- Scheduler: nothing at `manual` and `verdicts`; at `roundabout` a ready planet is surveyed, then its moons get first deliveries; a dependent planet is surveyed only after its supply run; the unfinished-record case is planned.
- Territory overlap at `planet assign` and `planet amend`.
- Bridge and CLI: the action, the lines, the button's command.

**Done when:** on a demo galaxy at `roundabout` with two streams (b depends on a), each with a territory and a mission and no hand-written spec, the fake provider's surveys chart both planets in waterfall order and both streams arrive at Fleet HQ with no command after `planet assign`; and the full suite is green on the three CI platforms.

**Live check (not CI, asks the owner first, spends the pool):** one real survey of a small stream on the Claude SDK provider, to learn whether a real reply passes the plan check and how long it takes. The reply shape in §4.2 is unproven against a real model until then.

## 9. Left to the builder

- How `runVoyage` serves a planet-scoped voyage: generalise its target, or a sibling that shares the launch transaction, the limits, the fuel readings, the git log scope and the tree guard. Whatever is chosen, the rule "an event that ends a voyage is written in one transaction with the release of its ship" holds for every way a survey ends.
- Whether a migration is needed (the next free number; the ground stop takes 005) and what it holds: likely a projection for the planet's survey state and a planet form of `pendingTreeDecision`. The stored voyage role `plan` and the decision target `planet` already exist.
- The built-in catalogue formation(s) for the job `survey`, and names for the hulls, inside the catalogue rules ("freighter" and "carrier" stay hull words only).
- The exact reply markers and the parser's tolerance (code fences around a spec block, trailing text), with the rule that a reply that cannot be parsed for certain is a rejection, never a guess.
- The decision kinds' Bridge wording, in the metaphor.
- Timeout for a survey flight (the delivery default unless a test or the live check shows otherwise).
- Where the previous findings come from when a second survey is sent (the last `survey.rejected` for the planet).
- CLAUDE.md fork notes and gotchas for this piece, in the same commit series.
