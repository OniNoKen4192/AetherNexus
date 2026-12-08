# v1 slice 3, piece 3 — the map: a brief becomes streams and planets (design)

**Status:** approved by the owner, 2026-12-04
**Parent:** `docs/2026-10-10-aether-nexus-design.md` §6.1 (intake → system, steps 3 and 4), §7 (trust rungs)
**Builds on:** `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` (piece 1), `docs/superpowers/specs/2026-11-29-v1-planning-design.md` (piece 2, surveys), `docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md`, `docs/superpowers/specs/2026-11-15-v1-fuel-design.md`

Marking used below: **(owner)** = decided by the owner in conversation; **(call)** = the designer's choice, open to correction.

---

## 1. Intent

Slice 3 takes Nexus from "the owner sets up every task by hand" to "the owner hands over a brief, approves one map, and comes back to a finished integration branch". Piece 1 built transfers and the waterfall. Piece 2 built surveys, so a planet gets its tasks without the owner writing specs. This piece removes the last hand-typed step in front of them: deciding the streams.

After this piece the owner creates a system with a brief. The **orchestrator**, the frontier model working at Fleet HQ, reads the code and **draws the map**: the streams of work, each with a mission, a territory, what it depends on and what it provides to the others. The owner approves the map once. The server then assigns one planet per stream, and everything already built takes over: surveys, deliveries, customs, docks, transfers, supply runs.

The owner's words for the top of this: "Here's the feature. Please do the things." **(owner)**

**As of today (verified in the code):**

- `createSystem` (`src/server/commands/system.ts`) stores `title`, `brief` and `base_sha` on `system.created` and creates the integration branch. Nothing reads the brief afterwards.
- `assignPlanet` (`src/server/commands/assign.ts`) takes `streamId`, `mission`, `territory`, `dependsOn`, `byHand`. It checks territory overlap (`territory.ts`) and dependency cycles (`dependencyCycle` in `planets.ts`). A planet with a territory and without `byHand` has `tasks_from: survey`.
- A planet stores no description of what it provides to other streams. The survey prompt (`prompts/plan.md`) is told only the ids of the streams the planet builds on.
- `runVoyage` (`src/server/dispatch.ts`) serves a moon or a planet, and always takes or commissions a ship. `voyages.ship_id` is `NOT NULL`; `task_id` and `assignment_id` have been nullable since migration 004, and the table has no `system_id` column (current definition: migration 005). The role check allows `implement`, `review`, `carry`, `plan`. `endOutOfFuel` (`src/server/limiter/wall.ts`) and `answerQuestion` (`src/server/commands/answer.ts`) each know a moon and a planet as targets, nothing else.
- `Role` in `src/providers/adapter.ts` is `"implement" | "review" | "plan"`; the config has `roles.implement`, `roles.review`, `roles.plan` and `planning.max_tasks`.
- `automation.level` accepts `highways` and `autopilot` in the file, the scheduler reads both as `roundabout` (`src/server/scheduler/plan.ts`), and `config set trust` refuses both (`src/server/commands/config.ts`).
- A decision row names its target with a free `target_kind` text; `system` is not used by any decision yet. A ground stop can already stand on a system.
- Cargo lore (`src/server/cargo-lore.ts`) is the one place a model is called without a ship. It sends text only and has its own small pool check; it does not read code, record fuel readings or answer a ground stop.

## 2. Goals, non-goals, anti-goals

**Goals**

- One command, or none at `highways`, turns a brief into a checked map waiting for the owner.
- Approving the map assigns every planet with its mission, territory, dependencies and what it provides. Nothing is assigned before the approval, so a map the owner does not want leaves nothing behind.
- A map the owner does not like can be sent back with a note, or edited as a file and approved from the command line. **(owner)**
- A map that is wrong in a checkable way (overlapping territories, a dependency loop, a stream id that cannot be surveyed) never reaches the owner as approvable.
- Drawing the map spends fuel under the same rules as every flight: it asks the limiter, records readings, stops at the wall, and answers a ground stop.
- `highways` becomes a real, selectable rung.

**Non-goals (later pieces, or not at all)**

- The integration review and landing a system. **(owner: its own piece, after this one.)** When every planet's work is at Fleet HQ, the system shows that and does nothing further, as today.
- Intake, triage and `autopilot`. The map is approved by the owner at every rung in this piece.
- A map editor on the Bridge. **(owner: the command line version only, for now.)**
- Changing a map after it is approved **(call)**. From then on the planets are ordinary planets: `planet amend` changes a mission or a territory, a ground stop halts work. Changing a planet's dependencies after assignment stays unsolved, as piece 2 left it.
- Drawing a map for a system that already has an assigned planet **(call)**: such a system was set up by hand.
- The bug path of the parent design §6.5.

**Anti-goals**

- A planet, a branch or a file created from a map nobody approved.
- A ship that exists in the data and is hidden from every view.
- Fleet HQ being "adrift", "finished" or "closed". Fleet HQ is a place; it has a state line.
- A second meaning for "survey". A ship surveys a planet and charts its moons; the orchestrator draws a map of a system's streams.
- Fuel spent, on upgrade, on a system that was set up before this piece.

## 3. Approaches

**What the owner sees.** Two pictures were considered. In the first a ship surveys the whole system and charts its planets; it reuses the most code, but "survey" would then mean two sizes of thing. In the second the orchestrator draws the map at Fleet HQ and no ship leaves. **Picked: the second (owner).** It matches piece 1's "who is who": the orchestrator works at Fleet HQ and issues the orders.

**How the drawing runs.** Three ways:

1. **A flight with no ship (chosen).** The drawing is a voyage of a new role `map`, scoped to a system, with no ship. `runVoyage` gains a third target and makes the ship optional. The limiter, the fuel readings, the wall, the recall poll and the stale-process handling are reused. Cost: the `voyages` table is rebuilt in the migration, because today every row must name a ship, and `dispatch.ts` (security-routed) changes.
2. **A hidden ship.** Least code. Rejected: every count and list of ships would need to remember to leave it out.
3. **A separate runner, as cargo lore has.** Rejected: the orchestrator must read code with tools, so the runner would be a second copy of the wall, recall and fuel handling.

**Picked: 1 (the owner handed the choice to the designer; call).**

**What the owner can do with a map they do not like.** Send it back with a note, and approve an edited copy from the command line; no Bridge editor. **(owner)**

## 4. Wording

- The orchestrator **draws** the map. The owner **approves** it, sends it back to be **redrawn** with a note, or **discards** it. **(owner: draw, redraw, approve; discard is a call.)**
- A map has **streams**. A stream **provides** something to the streams that depend on it.
- Fleet HQ's state line, in order of a normal run: `no map yet`, `drawing the map (<provider>)`, `map ready for approval`, `map approved`. The others: `map rejected: …`, `the orchestrator has questions: …`, `the drawing failed: …`, `waiting on <provider> fuel`, `ground stop`.
- Never, for a map or for Fleet HQ: survey, chart, adrift, planned, hold, pause. The stored voyage status of a failed drawing is `adrift` (section 7); no text a person reads uses that word for it.
- `tests/wording.test.mjs` must pass with the new prompt and the new page text.

## 5. The map

### 5.1 The reply

Plain text with markers, the same style as a survey reply. The same text is what `nexus map show` prints and what `nexus map approve --file` reads, so there is one parser.

```
MAP: DRAWN

=== OVERVIEW ===
<a few paragraphs: how the brief is cut, and why>

=== STREAM <stream-id> ===
Mission:
<what this stream must achieve, in a few sentences>

Territory:
- <glob>
- <glob>

Depends on: <stream-id>, <stream-id>      (or: none)

Provides:
<what the streams that depend on this one may rely on: module paths, function names, behaviour. "nothing" for a stream nobody depends on.>
=== END STREAM ===

=== QUESTIONS ===
<empty, or what the orchestrator could not settle from the brief and the code>
```

The status line is `MAP: DRAWN` or `MAP: QUESTIONS`. Only a status line outside the stream blocks counts, and two that disagree are a finding (the rule surveys ended up with).

A reply that says `DRAWN` and still writes something under `=== QUESTIONS ===` is drawn; what it wrote is kept as `notes` and shown beside the map **(call, the same as the owner's decision for surveys)**.

### 5.2 The check

`src/validate/map-check.ts` (new; `src/validate/**` is security-routed): `parseMap(raw)` and `mapCheck(parsed, input)`, returning findings as text. A map passes with no finding.

- At least one stream; at most `planning.max_streams` (new config key, default 6) **(call)**. One stream is a good answer for a small brief.
- Every stream id passes `SAFE_ID`, is unique in the map, and is not taken by a planet of this system.
- A stream id that a survey would refuse is a finding now, before any planet exists: a task or a spec file named `<id>.<digit>…`, or the overview file `<plans_dir>/<system-id>-<stream-id>.md` (the rules of `surveyRefusal`).
- Every stream has a mission, at least one territory glob, a `Depends on` line and a `Provides` section.
- No two territories overlap, by glob and by the files tracked at Fleet HQ (the rule of `territoryOverlap`).
- A territory glob that matches no tracked file is allowed (a stream may create a new folder) **(call)**.
- `Depends on` names streams of this map only; no stream depends on itself; no cycle.
- A decorated or indented marker line, or a stream block that never closes, is a finding, not a silently dropped stream.

### 5.3 What the orchestrator is told

`prompts/map.md` (new). First line `MAP OF SYSTEM: <system-id>` (the fake provider reads it). It carries the title and the brief, the base commit, the paths that no task may ever touch (the same exclusion list a survey is given), `max_streams`, the reply form, and, on a redraw, the previous map with the owner's note or the findings it was rejected for.

Rules for the cut, ported from the Lanes stream map (`docs/superpowers/specs/2026-07-25-highways-streams-design.md` §3) where they still apply:

- The fewest streams that can be worked on at the same time. Do not split what one stream can do.
- Territories never overlap. A file two streams need belongs to one of them; the other depends on it.
- A dependency only where one stream needs the other's work in the code before it can start.
- `Provides` names real paths and names, read off the code or decided here, so the surveys of two streams agree on the seam.
- Read the code before cutting. Reference code by path and name, never by line number.
- If the brief cannot be cut without an answer from the owner, say `MAP: QUESTIONS` and ask; do not guess.

The orchestrator reads Fleet HQ's worktree (`.nexus/worktrees/<system-id>/hq`), read-only, with the tool profile a survey uses.

## 6. Commands

Named after what moves: the map.

| Command | Function | CLI | Action |
|---|---|---|---|
| `map.draw` | `drawMap` | `nexus map draw <system-id> [--provider <id>] [--override]` | `draw_map` |
| `map.redraw` | `redrawMap` | `nexus map redraw <system-id> --note <text> [--provider <id>] [--override]` | `redraw_map` |
| `map.approve` | `approveMap` | `nexus map approve <system-id> [--file <path>]` | `approve_map` |
| `map.discard` | `discardMap` | `nexus map discard <system-id>` | `discard_map` |
| (read) | `showMap` | `nexus map show <system-id> [--out <path>]` | |

New files: `src/server/commands/map.ts` (the commands) and `src/server/commands/map-state.ts` (the read model, importing none of `dispatch.ts`, `decision.ts`, `planets.ts`, as `survey-state.ts` does).

### 6.1 Drawing

`drawMap` is refused, before any fuel is spent, when: the system has an assigned planet; a map is approved; a drawing is open; a map is waiting for approval ("approve it, redraw it with a note, or discard it"); a ground stop covers the system.

It is the reply to every map decision except `approve_map`: sending for a new drawing resolves `map_rejected`, `map_questions`, `map_failed` and `rate_limited` on the system as `redrawn`, inside the launch transaction.

**What a new drawing is told (call).** Every drawing after the first carries whatever the system's history holds since the last discard: the last map that came back, the owner's last note, the findings of the last check rejection, and the orchestrator's last questions. This holds whoever sends it (`map draw`, `map redraw`, the scheduler after a reset), so a note is never lost because the drawing it was written for ran out of fuel or was recalled.

What comes back:

- **Passes the check** → `map.drawn` (the parsed streams, the overview, any notes) and the decision `approve_map` on the system, in one transaction. Nothing is written to disk. No planet is assigned.
- **Fails the check** → `map.rejected` with kind `check` and the findings. The next drawing's prompt carries them. A second in a row opens the decision `map_rejected`.
- **`MAP: QUESTIONS`** → `map.rejected` with kind `questions`; opens `map_questions` at once, with the questions as its text.
- **The drawing fails** (backend failure, an empty reply) → the decision `map_failed`.
- **The wall** → the voyage ends `out_of_fuel`; a second hit in a row on the same provider opens `rate_limited` on the system. A drawing never refuels **(call, as a survey)**.
- **A ground stop lands during the drawing** → the voyage ends `recalled`. No decision.
- **The main tree changed during the drawing** → the reply is kept back behind the question `main_tree_changed` on the system; `mine` records it, `not_mine` discards it as a check rejection (the rule a survey follows; `answer.ts` routes a system's question here).

### 6.2 Redrawing

`redrawMap` needs a note and a previous drawing that came back (a waiting map, a rejection, questions). It sets a waiting map aside (`map.set_aside`, outcome `redrawn`), resolves the open map decision, and draws again with the previous map and the note in the prompt. The answers to the orchestrator's questions are given the same way: the note.

### 6.3 Approving

`approveMap` is offered while a map waits for approval.

1. With `--file`, the file is parsed and checked exactly like a reply. Any finding refuses the command with the list, and nothing changes. A file that passes replaces the drawn streams; the approval records `edited: true`.
2. Without `--file`, the drawn map is checked again (a planet or a file may have appeared since).
3. `map.approved` is written with the final streams, and `approve_map` is resolved `approved`, in one transaction. The approval is the owner's decision, so it is on record before anything is created.
4. Each stream is assigned with `assignPlanet`, in dependency order: mission, territory, `dependsOn`, the new `provides`, and `tasks_from: survey`.

`assignPlanet` creates a branch and a worktree, so step 4 cannot be one transaction with step 3. A crash in between leaves a map that reads `approved, 2 of 4 planets assigned`. The next `map approve` assigns the rest and never the same stream twice; the scheduler does it at `verdicts` and above **(call)**. Finishing is allowed under a ground stop, like any assign.

At `manual` and `verdicts` nothing else happens after the approval: the owner sends the surveys. At `roundabout` and `highways` the scheduler surveys the first stage at once (existing behaviour).

### 6.4 Discarding

`discardMap` sets aside whatever the system's map stands at short of approval: a waiting map, a rejection, questions, a failed drawing, a drawing that ran out of fuel (`map.set_aside`, outcome `discarded`). It resolves every open map decision on the system. The system stays, empty; the owner can draw again or assign planets by hand. Refused while a drawing is open (issue a ground stop to end one) and once a map is approved.

After a discard the scheduler never draws that system's map unasked, at any rung: the owner threw the map away, so the next drawing is the owner's to send (`map draw`) **(call)**. A discard also clears what a new drawing is told (6.1).

### 6.5 What a stream provides

`planet.assigned` gains `provides` (text, optional), stored in a new column `planets.provides`. `nexus planet assign` gains `--provides <text>` **(call)**, so a hand-built waterfall can use it too.

`prompts/plan.md` gains two things: "What this stream must provide to others", and, for each stream the planet builds on, what that stream provides. This is the "cross-stream interfaces" that piece 2 left to this piece. The plan check does not change.

### 6.6 Who draws: `map_from`

`system.created` gains `map_from`: `orchestrator` or `hand`. `nexus system create` gains `--by-hand`; without it a new system is `orchestrator`. A system created before this piece reads as `hand` (the stored value is NULL), so an upgrade spends no fuel on work set up earlier **(call, the rule migration 006 used for `tasks_from`)**.

`map_from` only tells the scheduler whether it may draw unasked. The owner can run `map draw` on any system with a brief and no assigned planet. Assigning a planet by hand in a system whose map is not approved is refused while a drawing is open and while a map waits for approval ("approve it, redraw it or discard it first"). Otherwise it is allowed, it resolves any open map decision on the system as `by_hand` in its own transaction (what `planet amend --by-hand` does for a survey), and from then on no map is drawn for that system.

## 7. The drawing as a flight

- A voyage of role `map`: `system_id` set, no planet, no moon, no ship, no cargo, `task_id` and `assignment_id` NULL (the way a survey is stored for a planet). Migration 007 rebuilds `voyages` so that `ship_id` may be NULL and the role check allows `map`, and adds `voyages.system_id`. `endOutOfFuel` and `answerQuestion` gain the system as a target. A rebuild from the log must leave `dumpProjections` byte-equal.
- `runVoyage` takes `{ systemId }` as a third target, with `role: "map"` and no other role. For this target no ship is taken, commissioned, released or set adrift; every other step is the one a survey goes through.
- It takes a flight slot and counts toward `scheduler.per_provider_max` **(call)**: it is a real model process on the machine.
- The limiter is asked with a new role: `roles.map` in the config, default the review order (as `roles.plan` is). `Role` gains `"map"`; the Claude SDK adapter and the Codex adapter give it the read-only tool profile of `plan`. A held drawing waits or is rerouted down `roles.map`; `--override` flies it anyway. The Bridge says `Fleet HQ is waiting on <provider> fuel`.
- Voyage statuses reused: `launched`, `working`, `docked` (the reply came back), `out_of_fuel`, `recalled`, `superseded`, `adrift` (the drawing failed). `voyages.inFlight` includes it.
- A drawing whose process died: at `verdicts` and above the scheduler ends it as failed (`map_failed`), or as recalled under a stop, so it does not keep a flight slot. At `manual` the next `map draw` supersedes it.
- A drawing spends nothing from Fleet HQ's own fleet (faction `hq`, no provider): the fuel is the provider's, and the reading is recorded against the provider's pool as for any voyage.

## 8. The rungs

| Rung | Who sends for the map | Who approves it |
|---|---|---|
| `manual`, `verdicts`, `roundabout` | the owner (`map draw`) | the owner |
| `highways` | the scheduler, for every system with `map_from: orchestrator`, no assigned planet, no map decision pending and no discarded map | the owner |

- `highways` becomes selectable (`config set trust highways`, the Bridge selector). It does everything `roundabout` does, and also: draws the map of a new system, draws again after a first check rejection, and draws again after the reset when a drawing ran out of fuel. (Finishing a half-assigned approved map is done from `verdicts` up, section 6.3: the owner's approval is already on record.)
- A system with any pending map decision is left to the owner.
- `autopilot` still loads as `highways` and cannot be selected.
- The scheduler plans a drawing ahead of every planet and moon action of that system (there are none yet) and under the same caps as any launch.

So at `highways` the owner's whole part is: create the system, approve the map, answer what parks.

## 9. Reads

- Each system in the snapshot, `nexus system show` and `nexus status` carries `map`: `status` (`none` / `drawing` / `ready` / `rejected` / `questions` / `failed` / `approved`), `streams` (id, mission, territory, depends on, provides, stage), `overview`, `findings`, `notes`, the last redraw note, `edited`, `assigned` (how many streams have their planet), `map_from`; and `map_actions`.
- `hq` gains the state `line` of section 4.
- `snapshot.roles.map`.
- `nexus map show` prints the waiting or approved map in the reply form of 5.1; `--out` writes it to a file to edit.
- `nexus map draw` and `redraw` print the outcome in words and exit 2 when recalled, as `survey send` does.

**The Bridge.** A system with no planets shows Fleet HQ with the brief and the state line. A sketch of a map waiting for approval:

```
Fleet HQ — map ready for approval                      [Approve] [Redraw…] [Discard]

  The brief is cut into three streams: the parser first, because both others read its output …

  Stage 1
    parser     Parse the new config format and reject unknown keys.
               territory: src/config/**            provides: parseConfig(text) in src/config/parse.ts
  Stage 2
    cli        Read the config through the parser in every command.
               territory: src/cli/**               builds on: parser
    docs       Describe the new format.
               territory: docs/config/**           builds on: parser

  The orchestrator also noted:
    - the old format has no tests; the parser stream adds them
```

`Redraw…` opens a note box. `Draw map` shows when there is no map; `Draw again` on a rejection, on questions and on a failed drawing, with the reason above it. After the approval the system shows its planets by stage, as today, and the overview stays readable under Fleet HQ. New page code: `web/src/map.ts` (pure helpers) and `web/src/components/SystemMap.tsx`.

## 10. Data

- Events: `map.drawn`, `map.rejected` (kind `check` or `questions`), `map.set_aside` (outcome `redrawn`, `discarded` or `by_hand`), `map.approved`; `voyage.*` for the drawing, with `system_id`; decisions `approve_map`, `map_rejected`, `map_questions`, `map_failed`, `rate_limited`, `main_tree_changed`, all with target kind `system`.
- Migration 007: the `voyages` rebuild of section 7; `planets.provides`; `systems.map_from`; `systems.map_event_id` (the `map.approved` event, NULL until then). The waiting map and its history are read from the log, as a survey's rejection is.
- Config: `roles.map` (optional, default the review order), `planning.max_streams` (optional, default 6).
- Reducers copy from the event and never read the config.

## 11. Testing

- The fake provider reads the system from the prompt's first line and runs `map-<system-slug>.json`, else `map.json`. `tests/fixtures/map.mjs` builds replies (`mapReply`, `mapStream`) and writes, for a given map, the map script, one survey script per stream and one implement script per charted task.
- Per file, the tests each task names. The full suite runs once, at review.
- End to end (`tests/e2e/map.test.mjs`), the done-when: at `highways`, `system create` with a brief; the map is drawn unasked; the test approves it; two dependent streams are surveyed, built and landed at Fleet HQ with no further command.
- Pinned by tests, because they are the likeliest to go wrong for a person:
  - an edited file with overlapping territories is refused and the waiting map is unchanged;
  - a crash between the approval and the last assign is finished by the next approve, with no stream assigned twice;
  - a ground stop on the system during a drawing ends it `recalled`, with no decision and no map;
  - a system created before migration 007 is never drawn unasked;
  - a second check rejection opens one decision, and drawing again resolves it.
- A live check (`tests/live/map.live.test.mjs`), run once and only with the owner's go: a real provider draws a map of a small fixture.

## 12. Left to the builder

- The exact SQL of the `voyages` rebuild.
- How `runVoyage`'s three targets share code.
- The shape of the page components and their styles, within the sketch above.
- The task cut of the plan.

## 13. Done when

At `highways`, on a galaxy with real roles set, the owner creates a system with a brief, approves one map, and finds every stream's work at Fleet HQ, having answered only what parked. At every lower rung the same result takes `map draw` and whatever that rung already asks for.
