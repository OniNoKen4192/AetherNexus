# v1 — ground stop: space traffic control can stop any effort (design)

**Status:** approved by the owner, 2026-11-29
**Parent:** `docs/2026-10-10-aether-nexus-design.md` §6, §7
**Builds on:** `docs/superpowers/specs/2026-11-15-v1-fuel-design.md` (how a ship that runs out of fuel ends), `docs/superpowers/specs/2026-11-28-v1-transfers-design.md`
**Built before:** `docs/superpowers/specs/2026-11-29-v1-planning-design.md` (surveys), which inherits it

Marking used below: **(owner)** = decided by the owner in conversation; **(call)** = the designer's choice, open to correction.

---

## 1. Intent

**(owner)** Space traffic control must be able to pause any effort in progress, whatever its type. The case: the owner sees that something has gone badly off course and needs to talk it through with the orchestrator. Until that talk is over, the effort must stop spending resources.

A **ground stop** is that pause. STC issues it on a place: a moon, a planet, a system, or everything. Ships in flight there are recalled at once, nothing new is sent there, and it stays that way until STC lifts it. Nothing is lost and nothing is parked.

**As of today (verified in the code):**

- One flying ship can be stopped: `voyage.cancel` on the Bridge, or Ctrl-C in the CLI, aborts the voyage (`src/server/http/runner.ts`, `src/cli/run.ts`). It ends `interrupted`: the ship and the moon go adrift and a decision opens that a person must answer (`parkVoyage`, `src/server/dispatch.ts`). This reaches only a voyage the same process is flying, and only deliveries and customs.
- The scheduler can be silenced for the whole galaxy by setting the rung to `manual`. Ships already flying carry on, and a person can still send more.
- There is nothing in between: no way to say "nothing goes to this moon, this planet or this system until I say so".
- A ship that hits its provider's wall ends without anyone having to look (`endOutOfFuel`): the voyage ends `out_of_fuel`, the ship is released in the same transaction, a delivery's part-finished work stays in the worktree and the moon is `awaiting_pickup` (customs: the moon is back to `audited`). The next ship carries the work on after a carry-over audit. This is the shape a recall needs.

## 2. Goals, non-goals, anti-goals

**Goals**

- One action stops an effort of any size and any type from spending fuel, within about a second, whichever process is flying the ships.
- While the stop stands, no one can send a ship there by accident: not the scheduler, not a person.
- Lifting the stop needs one action, and the work carries on from where it was with no question to answer per ship.
- The owner can see at a glance what is stopped, since when and why.

**Non-goals**

- The conversation with the orchestrator itself, and anything the orchestrator does about what went wrong.
- Abandoning the effort. That is the existing `delivery.cancel`, which already works on cargo that awaits pickup.
- Pausing a model's session and resuming the same session later (the parent design's live steering, R9). A recalled ship's unfinished turn is lost; its files are kept.
- A stop the server issues by itself. Only a person issues or lifts one **(call)**.
- Changing what `voyage.cancel`, Ctrl-C or a server shutdown do. They still end `interrupted` and need a reply: there, one ship was stopped and someone should say what happens next.

**Anti-goals**

- A stop that leaves one question per ship. Stopping a system with eight ships flying must not produce eight decisions.
- A second meaning for an existing word. "Hold" and "held" already mean a ship waiting on fuel (`limiter.held`); `interrupted`, `out_of_fuel` and `adrift` each keep their one meaning. Hence new words: **ground stop**, **recalled**.
- A place that is "paused", "frozen" or "closed". The place is as it was; traffic to it is stopped.

## 3. Approaches

1. **A ground stop is a record on a place; every launch checks it, and every flying ship watches for it (chosen).** The stop is an event in the log. The launch transaction refuses a ship bound for a stopped place. A voyage in flight checks about once a second whether its place has been stopped, and aborts itself as `recalled`. Because the check reads the shared database, it reaches ships flown by any process: the server, a CLI command in another terminal.
2. **The server aborts the ships it is flying (the existing `runner.cancel`) and the scheduler skips stopped places.** Less to build, but it cannot reach a ship flown from the CLI, and a person could still send a ship by hand unless every command also checked. It ends up needing most of 1 anyway.
3. **Use the rung: a per-system or per-planet `manual`.** Does not recall anything and does not stop a person; it answers a different question (who sends) from the one asked (nothing flies).

**Picked: 1 (call; the owner confirmed the behaviour and the name).**

## 4. What a ground stop does

### 4.1 Where it can be issued

On a moon (addressed by its task id), a planet, a system, or the whole galaxy. A place is **stopped** when it, or anything above it, carries a ground stop: a stop on a system covers every planet and moon in it; a stop on the galaxy covers everything.

Stops are separate records. A system stop and a stop on one of its moons can both stand; lifting the system's leaves the moon's. Issuing a stop on a target that already carries one is refused, and so is lifting one that is not there. A stop on a moon is issued by task id and stored with the moon's id (`target_id` is the moon id; the task id is kept beside it for display). It stops the effort at that moon: when that task's delivery is cancelled and the moon is cleared, the stop is lifted in the same transaction (`traffic.resumed`, with `because: "delivery_cancelled"`), so no stop is ever left on a barren moon for the next unrelated task to land on **(call)**. Stops on planets, systems and the galaxy stand until a person lifts them.

A stop carries an optional note (why), the time, and nothing else.

### 4.2 Nothing new is sent

Refused for a stopped place, at every rung, with a message that names the stop ("ground stop on system 'x' since 14:02: <note>"):

| Command | Stopped when |
|---|---|
| `delivery.send`, `customs.send` | the moon is stopped |
| `cargo.dock` | the moon is stopped |
| `transfer.send`, `supplies.send` | the planet is stopped |
| `survey.send` (planning piece) | the planet is stopped |

**(call)** Docks, transfers and supply runs spend no fuel, but they move work, and "stop that effort" means nothing moves. There is no override flag; the way through is to lift the stop.

Not refused, because they send nothing: answering a decision, a reply to a parked moon (it amends the spec and supersedes the parked voyage; the delivery it unlocks is refused by the stop), parking a stale voyage by hand, `voyage.cancel`, `verdict.record`, `delivery.cancel`, `planet assign`, `moon assign`, `planet amend`, reads, configuration. No decision's answer sends a ship today; one that ever does is refused like the command it stands for.

The check sits inside the launch transaction in `runVoyage` (and in the equivalent place for a carry voyage), so a stop and a launch cannot cross: either the stop is in the log first and the launch appends nothing, or the voyage is in the log first and the recall takes it.

The scheduler plans nothing for a stopped place: no moon action, no planet action, including its housekeeping (`park_stale`, `record_verdict`) **(call: one simple rule; the housekeeping happens after the lift)**. It records no fuel hold for a stopped place. Cargo lore is not requested for a stopped system **(call)**.

### 4.3 Ships in flight are recalled

A voyage that flies a model (roles `implement`, `review`, and `plan` once surveys exist) checks about once a second whether its place is stopped **(call: 1 s; the interval is a constant, and tests drive the check directly)**. When it is, the voyage aborts with the cause `recalled`. `recalled` wins over an error the adapter reported on the way down, as a timeout or an interrupt does today.

A recalled voyage ends like one that ran out of fuel, without any of the limiter's bookkeeping:

- `voyage.recalled` and the ship's release (`ship.released`, outcome `recalled`) are written in one transaction. The voyage's status is `recalled` (new; migration 005 widens the status list).
- **Delivery:** the work stays in the worktree; the moon is `awaiting_pickup`. The next delivery is a pickup exactly as after `out_of_fuel`: carry-over audit first, a new round number (`sendDelivery` gives every relaunch one), and no fix round used up, since the cap counts FIX verdicts.
- **Customs:** the moon is back to `audited`; the delivery it was inspecting keeps holding.
- **Survey:** nothing is recorded for the planet; it is "ready for survey" again.
- The recall opens no decision. Nothing is `adrift`. A recall is not a wall hit: it does not hold a pool and does not count toward "a second hit in a row".
- The main-tree check in `runVoyage` still runs for a recalled voyage, as it does before every other ending **(call)**. If the owner's tree changed during the flight, `main_tree_changed` opens as it would have when that ship returned by itself: it asks who changed the tree, which a recall must not hide. With an unchanged tree a recall leaves no question.

Not recalled:

- A carry voyage (transfer, supply run) and a dock. They are synchronous and take moments; one that has begun finishes. The stop takes effect before the next one.
- A delivery that is `holding` (returned, waiting for customs). Nothing is flying; it keeps holding.
- A voyage whose owning process has died. Nothing is flying it; the existing stale-voyage handling deals with it after the lift.

What a recall costs: the model's unfinished turn. The fuel already spent on it is spent.

### 4.4 Lifting it

`traffic.resume` removes one stop. The places it covered are under the current rung again, unless another stop still covers them:

- at `verdicts` and `roundabout` the scheduler sends pickups for recalled deliveries, customs for audited moons, and everything else it would plan, on its next pass;
- at `manual` nothing moves until the owner sends it.

The lift sends nothing itself.

## 5. Commands, actions, names

| Thing | Name |
|---|---|
| Issue | `traffic.stop` / `stopTraffic` / `nexus traffic stop <task-id \| planet-id \| system-id> [--note <text>]`, `nexus traffic stop --all [--note <text>]` |
| Lift | `traffic.resume` / `resumeTraffic` / `nexus traffic resume <task-id \| planet-id \| system-id>`, `nexus traffic resume --all` |
| Events | `traffic.stopped { target_kind: "galaxy" \| "system" \| "planet" \| "moon", target_id, note }`, `traffic.resumed { target_kind, target_id }`, `voyage.recalled { stop: { target_kind, target_id } }` |
| Voyage status | `recalled` |
| Ship release outcome | `recalled` |
| Actions | `stop_traffic` and `resume_traffic`, offered on every assigned moon, assigned planet and system in a list of their own, `traffic_actions`, beside the existing `actions` (amended 2026-11-29 while planning: the existing lists are typed and asserted in many places, and a stop is not a step in a moon's or a planet's work) |
| File | `src/server/commands/traffic.ts` |

Names follow the rule "named after what moves": traffic is what stops and resumes. In prose and on the Bridge it is a **ground stop** that is **issued** and **lifted**. `--all` on resume lifts the galaxy stop only, not every stop in the galaxy **(call)**.

How the CLI tells a task id from a planet id from a system id is the builder's (ids are distinct in form today; otherwise explicit flags).

## 6. What the owner sees

- **Bridge header:** a `Ground stop` control for the whole galaxy, and a banner while any stop stands: "Ground stop: system 'x' (since 14:02) — <note>" with `Lift`.
- **System, planet and moon cards:** a `Ground stop` button; on a stopped place, a "ground stop" marker that says where the stop sits ("ground stop on the system") and, on the place that carries it, `Lift`. While a place is stopped, its other send buttons are not offered: its `actions` hold only the ones §4.2 does not refuse, and `traffic_actions` holds `resume_traffic` on the place that carries the stop.
- **Planet state line** (`src/server/commands/planets.ts`): `ground stop` comes first, ahead of every other line. A moon's line says "ground stop" the same way; under it the card still shows what the moon was doing ("cargo awaiting pickup").
- **Feed:** `traffic.stopped`, each `voyage.recalled`, `traffic.resumed`, in words.
- **Fleet:** a recalled ship is idle again; its last voyage reads "recalled".
- **CLI:** `nexus status` and `nexus system show` list standing stops first; `nexus traffic stop` prints how many ships were in flight under the stop when it was issued.
- **Snapshot:** `stops: [{ target_kind, target_id, task_id, note, since }]` at the top, and on each system, planet and moon `stopped` (the nearest stop that covers it, or null) and `traffic_actions`.

```
┌ GROUND STOP · system 'checkout' · since 14:02 · "wrong auth model" ── [ Lift ] ┐
└────────────────────────────────────────────────────────────────────────────────┘
┌ Kepler · stream b · stage 1 ───────── ground stop on the system ┐
│ 1 of 4 moons settled · 2 cargo awaiting pickup                  │
└─────────────────────────────────────────────────────────────────┘
```

## 7. Tests and done-when

All on the fake provider.

- A stop on each kind of target; coverage downward (system → its planets and moons; galaxy → all); two stops on one branch, lifting one leaves the other.
- Every refusal in §4.2, at every rung, and each command §4.2 says is not refused.
- Recall: a `slow` delivery, a `slow` customs voyage; each ends within 2 s of the stop with the statuses of §4.3, the ship idle, no decision, no adrift, no limiter event; the release is in the same transaction as `voyage.recalled`.
- Recall across processes: a voyage flown by a child `nexus delivery send` is recalled by a stop issued from another handle on the same galaxy.
- The race: a stop appended before the launch transaction refuses the launch and commissions no ship.
- Lift at `roundabout`: the recalled delivery is picked up, audited and carried on with no fix round used up; at `manual` nothing moves.
- A moon stop is lifted when its delivery is cancelled; a recalled voyage with a changed main tree still opens `main_tree_changed`.
- Scheduler: plans nothing under a stop, records no hold; a moon outside the stop in the same system carries on.
- A transfer in progress when the stop arrives finishes; the next is refused.
- Rebuild: projections after `rebuild` are byte-equal, with stops standing and lifted; migration 005 keeps existing rows.
- Bridge and CLI: the buttons' commands, the banner, the lines, the snapshot fields.

**Done when:** on a demo galaxy at `roundabout` with two systems in flight, a ground stop on one system recalls its ships within two seconds and sends nothing more there, the other system carries on untouched, and lifting the stop lets the first system run to Fleet HQ with no further command and no decision to answer; and the full suite is green on the three CI platforms.

## 8. Left to the builder

- How the stops are projected (a table in migration 005, or read from events) and how "is this place stopped" is answered cheaply enough to ask once a second per flying voyage.
- Where the once-a-second check lives in `runVoyage` and how it shares the abort path with timeout and interrupt; the rule "an event that ends a voyage is written in one transaction with the release of its ship" holds for a recall.
- How much of `endOutOfFuel` is shared with the recall ending, and the moon event that puts the cargo at `awaiting_pickup` (reuse the existing one if its payload does not claim a wall hit; otherwise a sibling).
- Whether a recalled customs voyage needs anything beyond what `out_of_fuel` does for customs today.
- The Bridge's placement and styling of the controls, within the sketch above.
- CLAUDE.md fork notes and gotchas for this piece, in the same commit series.
