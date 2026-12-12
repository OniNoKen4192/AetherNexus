# v1 slice 3, piece 1 — transfers to Fleet HQ and planet dependencies (design)

**Status:** approved by the owner, 2026-11-28
**Parent:** `docs/2026-10-10-aether-nexus-design.md` §1, §6, §7, §14.1 (slice 3 of v1)
**Builds on:** `docs/superpowers/specs/2026-11-14-v1-scheduler-design.md`, `docs/superpowers/specs/2026-11-19-ship-catalogue-design.md`

Marking used below: **(owner)** = decided by the owner in conversation; **(call)** = the designer's choice, open to correction.

---

## 1. Intent

Slice 3 takes Nexus from "the owner sets up every task by hand" to "the owner hands over a brief, approves one map, and comes back to a finished integration branch". It is built as four pieces, back to front **(owner)**:

1. **Transfers** (this document): a planet's finished work is carried to Fleet HQ, and a planet that depends on another stream starts by itself once that stream's work has arrived.
2. Planning: a survey ship turns a planet's stream into task specs and moons.
3. The map: the orchestrator splits a brief into streams with their dependencies; the owner approves the map once; `highways`.
4. Intake: work arrives from outside and is triaged.

**Who is who (owner).** The owner manages Fleet HQ. The **orchestrator** is the frontier model working at Fleet HQ, the owner's trusted direct report: it issues the orders (from piece 3 on, it writes the stream map and its dependencies). Fleet HQ is one place with two functions: orders go out from it, and finished work arrives at it. In git terms Fleet HQ is the system's integration branch.

**The owner's requirement for this piece (owner):** the orchestrator assigns dependencies between streams and the server runs the resulting waterfall. Independent streams run in parallel; a dependent stream starts when what it needs has arrived. The owner never has to work out when a dependent stream can start or when a stream's work should be checked in.

**As of today:**

- A delivery docks at its planet: the moon's branch merges into the planet's branch (`dockCargo`, `src/server/commands/dock.ts`). Nothing carries a planet's branch to the integration branch.
- Planets store `depends_on` (stream ids). `dependencyState` (`src/server/commands/deps.ts`) reports every one of them as unmet, always, so the scheduler never sends a first delivery to a moon on a dependent planet.
- A planet's branch and worktree are cut from the integration branch when the stream is assigned (`assignPlanet`), and never updated afterwards.
- The integration branch exists (`system/<system-id>/integration`) and has no worktree.
- The ship job `transfer` exists in the catalogue types and the voyage role `carry` exists in the schema; nothing uses either. The built-in catalogue has no formation for the job `transfer`.

## 2. Goals, non-goals, anti-goals

**Goals**

- A planet's work reaches Fleet HQ without a human deciding when, at every rung where the server already docks deliveries by itself.
- A planet that depends on other streams gets their work and then starts, with no command.
- The owner can see the waterfall: which planets run now, which wait, and on what.
- Every step is a ship that can be seen in the fleet and the feed, so the later 3D scene has something to animate.

**Non-goals (later pieces)**

- Writing plans, specs or the stream map (pieces 2 and 3). In this piece streams, territories and dependencies are still typed in by hand with `planet assign`.
- Checking that territories do not overlap, or that a task stays inside its planet's territory. The parent design places this in the plan check (piece 2). Until then two streams can be given overlapping work by hand; this piece does not prevent the conflict, it turns it into a task (§6).
- The integration review, landing a system, and the `highways` rung (piece 3). When every planet's work is at Fleet HQ, this piece shows that and does nothing further.
- Fuel: a transfer flies no model.
- **Cargo lore along a waterfall (owner, noted 2026-11-28 for later).** Fluff for the fun of it, with no function: a lightweight model names the cargo of each stream so that a dependency chain reads as one supply chain. The owner's example, for b → d → g: b carries "laser turret lenses", d "laser turret cannon assembly", g "Codex Shipyards 3x85mm laser turret array". In this piece a transfer's cargo label is drawn from the catalogue like a delivery's; the builder should keep the label a plain stored field on the voyage so a later piece can write a generated one into it.

**Anti-goals**

- Any step in the waterfall that waits for a person when nothing has gone wrong.
- A planet that is "closed", "finished" or otherwise changes what it is. A planet is a place; work arrives there and is carried away **(owner, by way of the metaphor rule: places persist, ships move, work is cargo)**.
- A conflict at Fleet HQ failing or parking some moon's delivery that itself succeeded.
- The owner resolving a git merge by hand **(owner)**.

## 3. Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen, owner)** | A transfer is a real voyage: a ship with the job `transfer` carries a planet's cargo to Fleet HQ. The same job flies outward: a **supply run** carries what a waiting planet needs from Fleet HQ to that planet. | Most new code. Every step is visible and animatable; a conflict parks the transfer ship and nothing else; follows the pattern of delivery and dock. |
| B | Fold it into the dock of the planet's last delivery: the same step merges on to the integration branch. | Least code. Nothing moves, so nothing to show. A conflict at HQ would fail a delivery that succeeded. Bringing a waiting planet up to date has no home. |
| C | No HQ until the end: a dependent planet takes its upstream planet's branch directly; the integration branch is assembled once. | Dependents could start slightly sooner. Conflicts surface only at the very end, and Fleet HQ stops being the one place finished work passes through. |

The designer proposed A and the owner confirmed it **(owner)**.

## 4. What moves, and when

### 4.1 Cargo at a planet

A planet **holds cargo** when deliveries have docked there since the last transfer left: its branch has work that Fleet HQ does not have. This is derived from events, not from git **(call)**: each `moon.merged` at the planet is cargo arriving; a docked transfer records which planet commit it carried.

A planet's cargo is **ready for transfer** when the planet holds cargo and every moon assigned on it is settled (`merged`). A moon that is adrift, quarantined, in flight or not yet visited keeps the cargo waiting. A cancelled delivery (`dropped`) does not.

If more moons are assigned after a transfer, their work is new cargo and a later transfer carries it. A planet may send any number of transfers.

### 4.2 Transfer (planet → Fleet HQ)

A ship with the job `transfer` is commissioned on demand, as every ship is. It merges the planet's branch into the system's integration branch and docks at Fleet HQ. The planet's stream is then **delivered**: the commit of the planet branch that reached HQ is recorded.

- No model, no provider call, no fuel, and the limiter is not asked. It does not count against `scheduler.max_concurrent_ships` or `per_provider_max` **(call)**: like a dock it is over in one step.
- Fleet HQ gets a worktree of its own for the merge (suggested `.nexus/worktrees/<system-id>/hq`), recreated if it was deleted by hand, as the planet worktree is.
- Check before act, as in `dockCargo`: if the planet commit is already an ancestor of the integration branch, only the events are written. A crash between the merge and its events must not merge twice.
- The events that end the voyage are one transaction with the release of the ship (`appendAll`), as `.claude/rules/voyages.md` requires for every way a voyage can end.

### 4.3 Supply run (Fleet HQ → planet)

A planet with a non-empty `depends_on` cannot build on work it does not have. A **supply run** is a `transfer` ship flying the other way: it merges the integration branch into the planet's branch, in the planet's worktree, and docks at the planet. The planet is then **supplied** as of that HQ commit.

- A planet's **dependencies have arrived** when, for every stream id in its `depends_on`: a planet in the same system carries that stream, it has been delivered at least once, it holds no cargo, and every moon assigned on it is settled. An id that no planet in the system carries is unmet, as an unknown task id is for a moon.
- A supply run is **due** when the planet's dependencies have arrived and the planet has not been supplied since the latest of those deliveries.
- If an upstream stream later delivers more work (a moon was added there by hand), another supply run becomes due. Moons already visited on the dependent planet are not held for it **(call)**: their worktrees were cut earlier, and their docks merge as usual.
- Planets with no dependencies never need a supply run.

### 4.4 The first delivery to a dependent planet

`sendDelivery` refuses a **first** delivery to a moon whose planet has dependencies that have not arrived, or for which a supply run is due, **at every rung, manual included (call)**. This matches the rule for a moon's own dependencies and replaces the scheduler-only hold of slice 1 (whose design said this slice would replace it with a real check). The refusal names what is missing ("waiting on stream `<id>`", "waiting for supplies from Fleet HQ"). Later visits to a moon (a fix round, a pickup, a reply) are not held.

### 4.5 Who sends them

| Rung | Transfer and supply run |
|---|---|
| `manual` | The owner, with a button on the planet or the CLI. `manual` means every step is the owner's. |
| `verdicts`, `roundabout` | The server, by itself, as soon as one is ready or due **(owner: the owner never times a transfer)**. The same rungs at which the server docks deliveries by itself. |

At `verdicts` the owner still sends each first delivery, as today; the supply run before it is automatic. `highways` and `autopilot` continue to load as `roundabout`.

Scheduler order **(call)**: transfers and supply runs are planned before any delivery or customs is sent, alongside docks. They cost nothing and unblock other work.

### 4.6 The waterfall

The stages are computed, not stored **(call)**: stage 1 is every assigned planet with no dependencies; a planet's stage is one more than the highest stage among the streams it depends on. A planet whose dependencies cannot be resolved (an unknown stream id, or a cycle) has no stage and is shown as blocked with the reason.

`planet assign` refuses a `depends_on` that would close a cycle among the streams already assigned in the system, and refuses a stream that names itself **(call)**. A dependency on a stream that is not assigned yet is accepted, because by hand the streams are assigned one at a time.

## 5. Commands, actions, names

Commands are named after what moves (`docs/notes/command-names.md`).

| What | Command | Function | CLI | Action name |
|---|---|---|---|---|
| Carry a planet's cargo to Fleet HQ | `transfer.send` `{ planetId }` | `sendTransfer` | `nexus transfer send <planet-id>` | `transfer` |
| Carry supplies from Fleet HQ to a planet | `supplies.send` `{ planetId }` | `sendSupplies` | `nexus supplies send <planet-id>` | `supply` |

- Both are synchronous, like `cargo.dock`: they answer with the result, not with a voyage to follow.
- Each refuses with a plain reason when there is nothing to do ("planet X holds no cargo", "a delivery to moon T is still out", "the dependencies of planet X have not arrived: stream S").
- Planets get their own available-actions list, parallel to a moon's (`availableActions`): `transfer`, `supply`, or nothing. The scheduler plans from it, as it does for moons.
- Stored words **(call)**: the voyage role stays `carry` for both directions, with the direction in the launch payload (`to: "hq" | "planet"`); the ship job is `transfer`. New planet events: `planet.delivered` (`{ planet_sha, hq_sha }`) and `planet.supplied` (`{ hq_sha }`). A voyage that met a conflict ends with the new status `turned_back` (§6.1). One event, one meaning.
- `voyages.task_id` and `voyages.assignment_id` are `NOT NULL` today and a transfer has no task. How a planet-scoped voyage is stored (a migration that relaxes the columns, or stand-in values) is left to the builder; whatever is chosen, `rebuild` must stay byte-stable and reducers must copy everything from the event.

**The ship.** A transfer ship belongs to Fleet HQ's own fleet, not to a provider's **(call)**: fleet `hq`, faction `hq`, never counted in a provider's limits and absent from the fuel gauges. The built-in catalogue gains formations for the job `transfer` and name rules for the faction `hq`; the hull word "carrier" stays catalogue data only (`tests/wording.test.mjs`). The weight of a transfer comes from how much it carries **(call)**: the number of moons' work in the cargo, mapped onto the catalogue's weight list (suggested: 1 → `light`, 2–4 → `standard`, 5 or more → `heavy`); a supply run is weighed the same way by the number of streams it brings. Exact thresholds and formation names are the builder's.

## 6. When something goes wrong

### 6.1 A conflict becomes a task (owner)

Two streams' work can collide where it meets: git cannot combine two versions of a file by itself. The owner's decision: **the owner does not resolve merges by hand. A conflict is work, and work is a task** that goes the normal route: a delivery does it, customs inspects it, it docks. The owner's reason: when the code is in a language the owner does not write, a model ends up doing this anyway.

A conflict is always reconciled **at the planet**, whichever way the ship was flying **(call)**: the planet's work and Fleet HQ's work are brought together on the planet's branch. Once that is done the planet's branch contains everything HQ has, so the supplies count as arrived and a transfer to HQ merges cleanly.

What happens, in order:

1. **The ship turns back.** The merge is aborted (as `mergeNoFF` already does). The voyage ends as **turned back**: a new voyage status and event of its own **(call; one status, one meaning: it is not `adrift`, which means "needs a person", and not `superseded`)**. The ship is released in the same transaction. The event records the direction, both commits and the conflicting files.
2. **The server writes a reconciliation task** and assigns it to a moon on that planet, at every rung, `manual` included: it is the record of the conflict, not a decision.
   - The spec is a normal task spec in the tasks directory, written by the server (through the same main-tree bookkeeping the FIX amendment uses, so it does not raise the "main tree changed" question). Suggested task id: `<stream-id>-RECONCILE-<n>`.
   - **Objective:** the missions of the streams involved, the conflicting files, and the instruction to keep the intent of both sides; if that is not possible, report BLOCKED with the reason.
   - **Touch:** exactly the conflicting files. **Depends on:** nothing.
   - **Acceptance:** no conflict markers remain in the touched files, and the project's suite command passes when `review_suite.suite_command` is configured. The server checks for leftover markers itself in the audit, whatever the acceptance command is **(call)**.
   - **Model hint:** the implement provider's first (strongest) tier **(call)**: reconciling two streams is judgement work.
3. **Its starting point holds both sides.** When the first delivery is sent to this moon, the moon's branch is cut from the planet's branch as usual, and the server then merges Fleet HQ's branch into it and commits the result *with the conflict markers in it* as the task's base **(call)**. The delivery therefore changes only the conflicting files, which is what the audit and customs see. The merge commit has both parents, so when the task docks, Fleet HQ's work is part of the planet's history.
4. **It runs like any task.** `manual`: the owner sends its delivery. `verdicts`: the owner sends the first delivery, as for any moon. `roundabout`: the server sends it. The hold of §4.4 does not apply to a reconciliation moon: it *is* the planet's supplies.
5. **Afterwards.** When it docks, the planet's cargo is ready again and the supply run counts as arrived for the HQ commit it merged (written as `planet.supplied` by check before act, no second merge). The transfer flies again by the normal rules.

What still reaches the owner:

- The reconciliation task parks or is rejected like any task (BLOCKED, REJECT, out of fix rounds, restricted space: a conflict in a security-routed or attention file parks before any delivery, as it does for every moon).
- **Two reconciliations in a row** on the same planet without a transfer or supply run succeeding in between: the third conflict sends the ship `adrift` and opens a decision for the owner naming the planet, the direction and the files **(call)**. The server does not write a third task by itself.

Cost, stated on purpose: each conflict spends pool on one delivery and one inspection. Piece 2's territory check is what keeps conflicts rare.

### 6.2 A transfer that is adrift

A transfer ship is adrift only after the cap of §6.1, or when the transfer failed for a reason that is not a conflict (a git error, a missing worktree that cannot be recreated). In both cases a voyage exists and is parked, and a decision is open on the planet.

- The planet's own status does not change: the ship is adrift, the place is not **(call)**. Moons on the planet keep working. Nothing that depends on the stream starts.
- **Sending again is the reply (call).** `transfer` or `supply` stays offered on the planet while its ship is adrift. Sending it supersedes the parked voyage, releases its ship and resolves the decision in one transaction, then flies a new one. There is no separate reply command and no note.
- **The server never re-sends an adrift transfer by itself (call)**, at any rung. The owner's send is what says "try again".
- A send the scheduler planned that is then *refused* (the state changed underneath it) is not a park: it is recorded in the failures list and the planet is planned afresh on the next pass. The scheduler does not act twice on a planet whose commits have not changed since its last failed attempt.

### 6.3 Crashes and the main tree

- **A process that dies mid-transfer.** The next attempt finds the merge already done or not done (check before act) and finishes the events. A transfer ship left `assigned` with no open voyage is released by the existing stranded-ship recovery.
- **A process that dies between the turn-back and the reconciliation task.** The task is written from the turned-back event, so the next pass (or the next send at `manual`) writes it if it is missing; it is written once per turned-back voyage.
- **The main tree question** (`requireTreeAnswered`) guards these commands as it guards a dock.

## 7. What the owner sees

Bridge, system view. A text sketch **(call; the look is the owner's to change)**:

```
SYSTEM  checkout-revamp                     Fleet HQ: 2 of 4 streams delivered

Stage 1   Hyperion  cart-api      delivered to Fleet HQ
          Artemis   pricing       2 of 3 moons settled
          Phoebe    emails        cargo ready for transfer        [Send transfer]   (manual only)
Stage 2   Hestia    checkout-ui   waiting on stream pricing
Stage 3   Orion     e2e-tests     waiting on stream checkout-ui
Blocked   Themis    reports       unknown stream 'billing'
```

- Each assigned planet shows one state line, in words: moons settled, cargo ready for transfer, delivered to Fleet HQ, waiting on stream `<id>`, waiting for supplies from Fleet HQ, supplies arrived, reconciling with Fleet HQ (task `<id>`, `<n>` files), transfer adrift: `<reason>`.
- Buttons "Send transfer" and "Send supplies" appear when the action is available. At rungs above `manual` they are still shown, and the server will usually have acted first.
- Transfer ships appear in the fleet list under Fleet HQ, and their voyages in the feed, like any other.
- A moon held by §4.4 shows the same reason in its "waiting on" line (the field `waiting_on_planets` exists today and now empties when the dependencies have arrived).
- `nexus status` and `nexus system show` print the same stage and state per planet. The snapshot carries the stage, the state and the available actions per planet; the page computes none of it.

## 8. Tests and done-when

All on the fake adapter; nothing here spends a pool.

1. `roundabout`, three planets: A and B independent, C depending on both, one moon each. With no command after the assigns: A's and B's cargo is transferred, C is supplied, C's delivery is sent only after that, and C's cargo reaches Fleet HQ. A file written on A is present in C's moon worktree.
2. The same at `verdicts`: transfers and the supply run happen by themselves; C's first delivery waits for the owner.
3. `manual`: nothing moves by itself; the actions are offered in order and each command works; a first delivery to C is refused with the reason until C is supplied.
4. A second moon assigned to A after its transfer: a second transfer carries it; C becomes due for another supply run; C's already-visited moon is not held.
5. A conflict at HQ (two planets given the same file by hand), at `roundabout`, no command: the transfer turns back, a reconciliation task is assigned on the planet with exactly the conflicting files in its touch list, its delivery starts from a commit holding both sides, it is inspected and docks, and the transfer then reaches HQ. No decision is opened. The same for a conflict on a supply run, where the dependent planet's own first delivery waits until the reconciliation has docked.
5a. At `manual` the reconciliation task is assigned by the server and its delivery waits for the owner. A reconciliation delivery that leaves a conflict marker fails its audit.
5b. A third conflict in a row on one planet: the ship is adrift, a decision is open, no third task is written, and the server does not re-send; the owner's re-send supersedes the parked voyage and resolves the decision.
6. A crash between the merge and its events, in each direction, and between a turn-back and its reconciliation task: the next attempt writes the events once, writes the task once and merges nothing twice; `rebuild` is byte-stable.
7. Cycle and self-dependency refused at `planet assign`; an unknown stream id shows as blocked.
8. Wording: `tests/wording.test.mjs` still passes.

**Done when:** on the fake adapter, a three-planet system with one dependent planet has every stream's work on the integration branch with zero commands after the assigns at `roundabout`, the Bridge shows the stages and each planet's state in words, and a conflict at Fleet HQ is reconciled by a task and reaches the integration branch without a command from the owner.

## 9. Left to the builder

- How planet-scoped voyages are stored (§5), the migration number, statement and reducer names, including the new voyage status.
- The exact text of the reconciliation spec and its prompt wording, and how the leftover-marker check is wired into the audit.
- Formation data, name rules for the faction `hq`, weight thresholds.
- Exact Bridge layout and component split; exact refusal sentences.
- Whether stage computation lives in a query helper or the snapshot builder.
- Fork notes and Gotchas lines in `CLAUDE.md` for what this piece changes.
