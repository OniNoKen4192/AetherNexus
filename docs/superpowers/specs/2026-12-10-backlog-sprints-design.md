# The backlog and sprints — design (draft)

Status: draft, written 2026-12-10 from the design conversation of that day. Not yet read by a builder; not yet approved.
Build order agreed with the owner: (1) the shakedown and landing (`2026-12-10-v1-landing-design.md`, in build), (2) **this**, (3) the orchestrator you talk to (a standing session with a terminal panel over the map; its own design), (4) the repair loop (acting on a shakedown's findings).

## 1. Intent

Today a system is created by hand, one at a time, and nothing orders systems or makes one wait for another. The owner wants the orchestrator to work the way a software team does: a standing backlog that a continuous conversation keeps changing, work pulled from it in sprints, small pieces that land one by one on tested code.

This project builds the machinery for that, reachable by plain commands. The conversation itself is the next project and will use these commands as its hands.

## 2. Words

| Word | What it is here | Exists today |
|---|---|---|
| Product | the galaxy: the project and its `main` | yes |
| Saga | a long-running theme across many epics: a name and a goal | no |
| Epic | one piece that can land by itself: while it waits, a **sketch** in the backlog; once started, a **system** with its own Fleet HQ, shakedown and landing | systems, by hand |
| Story | one stream of an epic: a planet | yes |
| Task | a moon: one spec, one delivery | yes |
| Backlog | the ordered list of epic sketches not yet started | no |
| Sprint | the batch of epics pulled from the backlog and worked now | no |
| Sprint review | the orchestrator's account of a finished sprint, with proposed backlog changes | no |

**The words above are this document's working vocabulary only** (the owner, 2026-12-10: the SDLC terms were a way to explain the layers of a galaxy; the metaphor is the design). Nothing shown, typed or stored uses them. The names the build uses:

| Working word | Name in AetherNexus | Why |
|---|---|---|
| Product | galaxy | exists |
| Saga | **sector**: a named region of the galaxy that systems belong to | a place, and places persist |
| Epic, waiting | **prospect**: a system sighted and not yet opened | it becomes a system; it is not one yet |
| Epic, started | system | exists |
| Story, task | planet, moon | exist |
| Backlog | **the frontier**: the ordered list of prospects | where the galaxy grows next |
| Sprint | **expedition**: the prospects the fleet opens and works now; it returns when each has landed or been put back | a thing that sets out and ends, with no calendar |
| Sprint review | **debrief** | what Fleet HQ hears when an expedition returns |

So wherever the sections below write `saga.added`, `epic.sketched`, `backlog.ordered`, `sprint.proposed`, `nexus epic …`, read `sector.added`, `prospect.sighted`, `frontier.ordered`, `expedition.proposed`, `nexus prospect …`, and so on: the plan writes out the full list. An expedition is proposed, accepted, sets out and returns; a prospect is sighted, amended, dropped and opened (it then is a system). These five words are the designer's picks, for the owner to change.

## 3. What the owner decided

1. **Rolling, not one cut up front.** The backlog is never finished; more features are found as the work goes.
2. **A sprint ends when its work is done**: every epic in it has landed or gone back to the backlog. No calendar.
3. **Fuel only pauses.** A dry pool holds the work until the reset and it carries on by itself (what the limiter does today).
4. **An epic starts only from landed code.** When one epic builds on another, the second waits until the first has landed in the galaxy. No stacking on work that has not landed.
5. **Acceptance has many avenues, driven by where the request arose.** A request for the owner's acceptance is one record; a reply in the conversation, a button on the place it concerns, and a command all answer it through the same command. An answer must be about that request: an earlier, wider "go ahead" is not acceptance of a later act. Landing needs no special case, but is always its own request.
6. **No hard cap on an epic's size.** An epic is one thing that can land by itself and be described in one sentence without "and". The orchestrator judges that and proposes a split when (a) the drawn map falls apart into groups of streams that do not depend on each other, which the server can check, or (b) part of the work would be useful landed alone. The owner accepts the split or keeps it whole. `planning.max_streams` stays as a backstop, not a definition of size.
7. **The fleet never lands** (from the landing design): every landing is the owner's.

## 4. Goals, non-goals, anti-goals

Goals
- A backlog of sagas and epic sketches in the event log, ordered, editable by command and from the Bridge.
- The orchestrator can propose backlog changes as a one-shot job; nothing takes effect unaccepted.
- Sprints: proposed by the orchestrator, accepted by the owner, run by the scheduler under rule 4, ended by rule 2, closed with a review.
- An epic sketch becomes a system when its turn comes: the brief is written then, against the code as landed.
- `scheduler.max_concurrent_systems` means something: how many epics of a sprint may be open at once.
- One record per request for acceptance, with where the answer came from.

Non-goals (later projects)
- The standing conversation and its panel.
- Acting on a shakedown's findings (the repair loop). This project only gives a finding somewhere to go: a new sketch in the backlog.
- Estimating, velocity, burndown, story points.

Anti-goals
- A sprint that stalls silently: whenever a sprint waits on the owner (a landing, a map, a split), every read says so and says for what.
- A second source of truth: nothing about the backlog or a sprint lives only in a model's context.
- An epic that starts from work that has not landed.

## 5. The backlog

- `saga.added { id, title, goal }`, `saga.amended`, `saga.closed`. A saga has no state beyond open or closed; it is closed by the owner.
- `epic.sketched { id, title, purpose, saga_id?, builds_on: epic ids }`, `epic.amended`, `epic.dropped`, `backlog.ordered { order: epic ids }`. `builds_on` may name sketches, started epics and landed ones; a cycle or an unknown id is refused.
- An epic's state is read from the log: `sketched` → `in_sprint` → `started` (it has a system) → `landed`; or `dropped`; or back to `sketched` when a sprint puts it back.
- Commands: `backlog.show`, `saga.add|amend|close`, `epic.sketch|amend|drop`, `backlog.order`; CLI `nexus backlog …`, `nexus saga …`, `nexus epic …`.
- **Proposals.** `backlog.propose { from: "brief" | "note" | "review", text }` flies the orchestrator once (a voyage of a new role, scoped to the galaxy, no ship), reading Fleet HQ-less: the main tree read-only, the backlog, what has landed. Its reply is plain text with markers in the style of a map (one block per added, changed, reordered or dropped sketch, and per saga), parsed and checked by a pure module. What passes is `backlog.proposed` with a decision for the owner; accepting applies every change in one transaction; the owner may accept an edited file, as `map approve --file` does. A rejected or failed proposal follows the map's rules (check rejection, questions, failed, out of fuel, recalled).

## 6. A sprint

- **Proposing.** `sprint.propose` flies the orchestrator once: which sketches, in what order, and why. `sprint.proposed` opens a decision; the owner accepts, edits (a file), or discards. The owner may also start a sprint by naming the epics. One sprint is open at a time per galaxy.
- **Starting an epic.** The scheduler (from the rung that today draws maps unasked, `highways`; by the owner's command below it) starts an epic of the open sprint when every epic it builds on has **landed** and fewer than `max_concurrent_systems` epics are started and not landed. Starting is: the orchestrator writes the full brief from the sketch and the code as it stands (`epic.briefed`), the server creates the system from the galaxy's head (`createSystem`, with the epic id on `system.created`), and the map is drawn. The owner accepts the brief and the map together, as the one map approval.
- **The split.** After a map passes the map check the server computes its connected groups of streams by `Depends on`. More than one group, or the orchestrator saying under a new `=== SPLIT ===` marker that part could land alone, makes the map's decision offer three answers: approve as drawn, redraw, or **split**. Split keeps the named streams in this epic, writes a new sketch for the rest (placed next in the backlog, building on this one only if the orchestrator says so) and redraws.
- **Running.** Unchanged: surveys, deliveries, customs, transfers, the shakedown. The epic's landing is the owner's.
- **Waiting on the owner.** A sprint's state line names what it waits for: `waiting for you: land <epic>`, `…: approve the map of <epic>`, `…: split or keep <epic>`.
- **Putting back.** The owner may put an epic back: before it has a system, it returns to the backlog as it was; after, the system is left as it stands (a ground stop is the tool for stopping it) and the epic leaves the sprint with a note.
- **Ending.** When every epic of the sprint has landed or been put back: `sprint.ended`, then the review.
- **The review.** One orchestrator flight: what landed (with each shakedown's result and overruled findings), what was put back and why, fuel used per provider, and proposed backlog changes in §5's format. `sprint.reviewed` holds the text; the proposed changes are a `backlog.proposed` like any other.

## 7. Acceptance, one record

Today's `decisions` rows are the record. This project adds to each answer **where it came from**: `via: "command" | "page" | "conversation"`, and for a conversation the words that gave it (the next project fills that in). Every command that answers a decision takes `via`; nothing else about decisions changes.

## 8. Rungs

- `manual`: nothing is proposed or started unasked.
- `verdicts`, `roundabout`: as today inside a system; a sprint's epics are started by the owner's command.
- `highways`: the scheduler starts each epic of the accepted sprint when rule 4 and the limit allow, and proposes the next sprint when one ends. It never accepts a proposal, a brief, a map or a split, and never lands.

## 9. What is left to the builder

The reply formats and their checks; migration and projections (or reading from the log, as the map does); the voyage scope for a galaxy-level flight; what `backlog.show` prints; how the Bridge lists the backlog and the sprint (function only: the page is temporary); the tests' fixtures.

## 10. Answered by the owner (2026-12-10)

1. **Shown words:** the metaphor, not the SDLC terms (§2).
2. **A system may be opened outside an expedition** (a hotfix): by command, as an expedition of one.
3. **Hand-made systems from before this project** are left as they are and land as today. The designer's call: the owner said plainly that such definitions are not theirs to give, so questions of this kind are decided by the designer and explained, not asked.
4. **After a landing by pull request the next system is cut from the remote's branch**, after a fetch. The designer's call, from the owner's rule that the work is driven by the orchestrator and waits for the owner only where their word matters: a pull is not a decision. A fetch moves nothing of the owner's; their folder may be behind, and every read then says so (`your folder is behind <remote>/<branch>: pull when you like`). With landing by merge nothing changes: the galaxy's local branch is the landed code.

## 11. Settled after the builder's read (2026-12-10)

Calls made by the designer, for the owner to check; none is the owner's word yet.

1. **An epic put back after it has a system** stays `started`: it is no sketch any more and does not return to the backlog. It is outside every sprint until a later sprint takes it in, which resumes the same system (no second brief, no second system). While outside a sprint it does not count against `max_concurrent_systems` and the scheduler starts nothing new in it (the owner's commands still work; a ground stop is still the tool for stopping it). Whenever it lands, in a sprint or not, it satisfies `builds_on`.
2. **The split** is one orchestrator flight, asked for by the owner's answer `split` with the streams to keep (`--keep <stream>...`; the server offers its connected groups, or the streams the orchestrator named under `=== SPLIT ===`, as the choices). The flight returns the narrowed brief of this epic and one sketch block for the rest (title, purpose, `builds_on`). The server records `epic.split { kept, new_epic }`, `epic.briefed` again (the system's brief follows the latest one: the system row's brief becomes writable by this one event), `epic.sketched` for the rest, placed next in the backlog, and then draws the map again. The map check gains one rule for that drawing: it names no stream outside the kept ones' territory. A failed or rejected split flight follows the map's rules.
3. **A landing is a request like any other.** A passed shakedown opens a decision `land` on the system; it goes stale with the reading (resolved `stale`), and `system.land` resolves it `landed`. Putting an epic back and starting a sprint by naming epics are the owner's own acts with no request before them: they carry `via` on their event.
4. **`via`** is a field of every command that can resolve a decision, the implicit ones too (a resend, a redraw, a rerun): default `command`, the Bridge sends `page`. It is stored on `decision.resolved`.
5. **The brief and the map.** `map redraw --note` on an epic's system has the brief written again first, with the note, then the map. A discarded map returns the epic to the backlog as a sketch, where it was, and its system is closed with nothing landed (a new system status, `set_aside`; its worktrees stay until the owner removes them). A brief flight that fails or is rejected opens its decision on the epic (`target_kind: "epic"`, new).
6. **After a sprint ends** the scheduler proposes the next one only once the review's backlog proposal has been answered. A discarded sprint proposal stands until the owner asks for another, as a discarded map does.
7. **Fuel in the review** is tokens per provider, summed from the feed's `usage` events of the sprint's voyages (a new read; no projection). Window readings are not "used" and are left out.
8. **Hand-made systems** do not count against `max_concurrent_systems`.

## 12. Built in two parts (2026-12-10)

Part 1 (`docs/superpowers/plans/2026-12-10-frontier-expeditions.md`): the records, the commands, expeditions sent by naming prospects, opening from landed code, the scheduler's part, `via`, the `land` request. Part 2, its own plan after part 1 lands: every orchestrator flight (frontier and expedition proposals, the brief, the split, the debrief) and the scheduler proposing the next expedition. One departure in part 1: a `land` request is never resolved `stale` (§11.3), because staleness is read from git and no event marks it; the read shows it as stale instead.
