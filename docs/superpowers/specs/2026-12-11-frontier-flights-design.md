# The frontier and expeditions, part 2: the orchestrator's flights — design

Status: draft, written 2026-12-11 from the design conversation of that day; read once by a builder, whose four questions are settled in §6.2, §7.3, §7.5 and §7.7. Not yet approved.
Parent: `2026-12-10-backlog-sprints-design.md` (its §5, §6 and §11 describe these flights with working words; where this document differs, this document holds, and §13 lists the differences). Part 1 as built: the "frontier and expeditions" fork notes (`docs/notes/frontier-1.md`, `docs/notes/frontier-review.md`) and `docs/FRONTIER.md`.

## 1. Intent

Part 1 gave the galaxy a frontier of prospects and expeditions that open them, all typed by the owner. The orchestrator does nothing there yet: a prospect's system gets the brief `<title>\n\n<purpose>`, nobody proposes what to sight or what to send next, a prospect that turns out too large stays whole, and a returned expedition leaves no account.

Part 2 gives the orchestrator those jobs, so the galaxy works the way the owner and the orchestrator already work together: **the orchestrator proposes, the owner reads one thing and gives one answer**, and nothing takes effect unaccepted.

## 2. What the owner decided

1. When an expedition returns, the owner wants **one thing to read and one answer to give** (2026-12-11). The account of the expedition, the changes to the frontier and the next expedition are one document with one acceptance.
2. Two kinds of flight, not five (2026-12-11, approach A of §5): a **course** at galaxy level, and the **brief and the split riding on the map drawing**.
3. From the parent, unchanged: nothing takes effect unaccepted; the fleet never lands, never approves and never accepts; a prospect opens only from landed code; fuel only pauses; no hard cap on a prospect's size (the split is a proposal the owner may take).

Everything else in this document is the designer's call, for the owner to check.

## 3. Words

| Word | What it is | Verbs |
|---|---|---|
| **course** | the orchestrator's proposal for the galaxy: the debrief of the expedition that returned (when one is due), changes to the frontier, and the next expedition | the orchestrator **plots** a course; the owner **sets** it, has it **plotted again** with a note, or **discards** it |
| **debrief** | the account of a returned expedition; a part of a course | — |
| **brief** | what a system is to build, written by the orchestrator against the code as landed; a part of a map | the orchestrator writes it; the owner approves it with the map |
| **split** | cutting a prospect's map in two: the streams that stay, and a new prospect for the rest | the owner **splits** a map |

Never for a course: draw, survey, chart, approve, propose (in shown text and names), saga, epic, sprint, backlog. "Course" is the designer's pick and the owner's to change.

## 4. Goals, non-goals, anti-goals

Goals
- A prospect's system gets a real brief, written when its map is first drawn, and approved with the map.
- A map that is two pieces of work can be split by one answer; the rest becomes a prospect at the front of the frontier.
- One galaxy-level flight turns the owner's text (a product description, a note, or nothing) or an expedition's return into a course; setting it applies every change and sends the expedition in one transaction.
- At `highways` the scheduler plots a course when an expedition returns. No rung sets one.
- The numbers in a debrief come from the server, never from the model.

Non-goals
- The standing conversation and its panel (the next project; it will call these commands).
- The repair loop. A shakedown's findings reach the orchestrator through the debrief's facts and may come back as prospects, nothing more.
- Taking a put-back system into a later expedition; closing a system whose map was discarded (parent §11.1, §11.5). Both stay as part 1 left them.
- A Bridge editor for a course (the page shows it and offers the buttons; edits go through a file).

Anti-goals
- A second answer between an expedition's return and the next one setting out.
- A course that waits unseen: whenever one waits, `nexus status`, the snapshot and the Bridge say so first.
- A check that passes what `set` then refuses for a reason known at check time: the course check and the frontier commands share one set of rules.
- A brief or a split that costs a flight of its own.

## 5. Approaches

**A. Two kinds of flight (chosen).** A galaxy-level course carries debrief, frontier changes and next expedition in one reply with one decision. The brief and the split are blocks of the map reply, so opening a prospect stays as part 1 built it and the owner's one map approval covers the brief.

**B. As the parent drafted, with the proposals merged.** The same course, but the brief and the split as flights of their own before the map. It keeps the brief on record before any map exists, and costs two or three flights per opening, each with its own rejected, failed, out-of-fuel and recalled states and decisions on a new target (a prospect), for a brief the owner still reads together with the map.

**C. Five flights, as §5–§6 of the parent read literally.** Dropped: it cannot give the owner one thing to read.

The owner chose A.

## 6. Piece 1: the brief and the split on the map

### 6.1 The brief

- For a system opened from a prospect (`systems.prospect_id` set), the map prompt shows the prospect's title and purpose as the work, and asks for a `=== BRIEF ===` block before `=== OVERVIEW ===`: what is to be built and why, what the code holds today (real paths and names), what is in and out, and what "done" means for someone who later reads the whole system (the shakedown reads the brief). About a page.
- The map check gains a rule: such a map has a brief that is not empty. For any other system the block is not asked for and is ignored if present.
- `map.drawn` carries `brief`. `map show`, `map show --out` and `map approve --file` carry the block; a changed brief in the file is an edit.
- `map.approved` carries `brief`, and the systems reducer then sets `systems.brief` to it (an event without the field leaves the column alone, so older logs replay unchanged). From then on the shakedown reads the approved brief. The prospect's own title and purpose are never changed by this.
- Every later drawing of the same map (after a note, a rejection, a split) is shown the prospect's title and purpose again, and the last brief and map under "What came before", as today.

### 6.2 The split

Only for a system opened from a prospect, and only while its map waits for approval (`ready`) with two or more streams.

**What offers it.** Read from the waiting map, not stored:
- `groups`: the connected groups of its streams by `Depends on` (direction ignored). More than one group means the map is at least two pieces of work.
- `suggested`: the orchestrator may add a block to a drawn map:

  ```
  === SPLIT ===
  Keep: <stream id>, <stream id>
  Reason: <why the kept streams are worth landing alone>
  ```

  Map check rules for it: every id is a stream of this map; not all of them; no kept stream depends on a stream that is not kept. The prompt says when to use it (part of the work is useful landed alone) and that it is a suggestion.

When either is present the map view carries `split_choices` (each group, and the suggestion with its reason), Fleet HQ's line reads `map ready for approval (could be split)`, and the expedition's waiting list reads `approve or split the map of <title>`.

**The answer.** `map.split` / `splitMap` / `nexus map split <system-id> --keep <stream>... [--note <text>]`, action `split_map` (offered whenever the conditions above hold; the owner may keep any set that is not empty, not everything, and closed under `Depends on`, whether or not it was offered). It is a redraw: `map.set_aside` with outcome `split` (the stored key is `outcome`, as for `redrawn` and `discarded`), the kept ids and the note, the `approve_map` decision resolved `redrawn`, and a new drawing whose prompt says which streams stay and that the rest becomes a prospect. No rung splits.

**The reply to a split** is a map like any other, with the narrowed brief, and exactly one more block:

```
=== PROSPECT <new id> ===
Title: <one line>
Purpose:
<what the rest is to achieve, written for someone who has not seen this map>
Builds on: this | none
=== END PROSPECT ===
```

Map check rules for a split drawing, each a check rejection like any other:
- the prospect block is there, once, complete, and its id is a valid id no prospect holds;
- the map's streams are exactly the kept streams, under their own ids (a kept stream left out would be in neither the map nor the prospect);
- every territory pattern is one of the kept streams' patterns in the map that was split (a split narrows; it never widens);
- no `=== SPLIT ===` block.

**When it takes effect.** At approval, in the approval's transaction and nowhere earlier: `map.approved` (with `split: { kept, prospect }`), `prospect.sighted` for the rest, and `frontier.ordered` placing it first on the frontier. The new prospect has the original's sector and `builds_on`, plus the original when the block says `Builds on: this`. It is on the frontier, in no expedition. `map approve --file` on a split map carries the prospect block and may edit it.

**Once only.** A map drawn under a split offers no further split: no `split_map`, no `split_choices`, no "could be split" in its line, and a `=== SPLIT ===` block in it is a finding. To cut it differently the owner discards the map and starts from the whole prospect.

**A closed sector.** If the original's sector has been closed by the time of the approval, the new prospect is sighted with no sector; the approval is not refused for it.

**Going back.** A redraw with a note keeps the split (the instruction stands for every drawing since it was given). Discarding the map drops it: the next drawing is of the whole prospect, as a discard already resets what a drawing is told.

## 7. Piece 2: the course

### 7.1 The flight

- A voyage of role `course`, scoped to the galaxy: no system, no planet, no moon, no ship. Id `galaxy/course/<round>`. `runVoyage` gains a fourth target for it.
- It reads a checkout of the galaxy's own, `.nexus/worktrees/galaxy`: detached at the landed head (the head of `refs/heads/<landing.branch>`; with `landing.via: "pull_request"`, `<remote>/<branch>` after a fetch, and a failed fetch refuses before any fuel is spent), recreated if deleted, reset to that commit before each flight. Read-only, like a drawing (`touch: []`).
- It takes a flight slot and asks the limiter with the role `course` (`roles.course`, default the review order); it never refuels. A wall hit ends it `out_of_fuel` with no decision (a second in a row on the same provider: `rate_limited`). Only a stop on all traffic covers it, refuses it and recalls it. A main-tree change during the flight keeps the reply back behind the usual question, as for a drawing.
- Decisions sit on `target_kind: "galaxy"` (new): `set_course`, `course_rejected`, `course_questions`, `course_failed`, `rate_limited`, `main_tree_changed`. Plotting again is the reply to all but the first and the last (resolved `replotted` inside the launch transaction).

### 7.2 What the orchestrator is told (`prompts/course.md`)

- The owner's text, when there is one: a product description, a note, a file.
- The galaxy as it stands: sectors; the frontier in order with each prospect's id, title, purpose and `builds_on`; everything elsewhere (in the expedition, open, landed, dropped) by id, title and state; the expedition that is out, if one is.
- **The facts of the expedition to debrief**, when one is due (§7.4), written by the server.
- What came before (the last course, the owner's note, findings, questions), as a map's history.
- `planning.max_prospects` (new, default 20): the most new prospects one course may sight.

### 7.3 The reply

Plain text with markers, the map's style. Any part may be absent except as the check requires.

```
COURSE: PLOTTED            (or COURSE: QUESTIONS)

=== DEBRIEF ===            the account, only when the prompt carried facts
=== OVERVIEW ===           what this course changes and why, for the owner

=== SECTOR <id> ===        a new sector, or an existing one changed
Title: …
Goal: …
=== END SECTOR ===

=== PROSPECT <id> ===      a new prospect, or one on the frontier changed
Title: …
Purpose:
…
Sector: <id> | none
Builds on: <id>, <id> | none
=== END PROSPECT ===

=== DROP ===               one prospect id per line
=== ORDER ===              prospect ids, one per line: the front of the frontier
=== EXPEDITION ===         prospect ids, one per line, in order; then a line "Why: …"
=== QUESTIONS ===
```

`src/validate/course-check.ts` parses it (`parseCourse`) and checks it (`courseCheck`). The check applies the changes in the order sectors, prospects, drops, order, expedition to the frontier as it stands and refuses what the commands would refuse: ids, an unknown or closed sector, an unknown, dropped or cyclic `builds_on`, a change to a prospect that is no longer on the frontier, a drop of a prospect something still builds on, an order naming what is not on the frontier, an expedition that `setOutExpedition` would refuse (a member not on the frontier, a `builds_on` neither landed nor in it). Also: no expedition block while one is out; a debrief exactly when facts were given; at most `planning.max_prospects` new prospects; a course that changes nothing, sends nothing and debriefs nothing is a finding.

**Closed sectors.** Part 1 lets `prospect amend` move a prospect into a closed sector while `prospect sight` refuses one. With the rules shared, both refuse: `amendProspect` is tightened to refuse a move into a closed sector (a prospect already in a sector that was closed later may stay and be amended otherwise).

**One set of rules.** The checks in `frontier.ts` and `setOutExpedition` and the course check must be the same code, so a course that passes is a course that can be set unless the frontier moved meanwhile. How (pure rule functions over a frontier state both sides build, or a dry run of the real appends) is the builder's.

What passes is `course.plotted` with the decision `set_course`, in one transaction; text under QUESTIONS in a plotted course is kept as `notes`. What does not pass is `course.rejected`, kind `check` (the next prompt carries the findings; a second in a row opens `course_rejected`) or kind `questions` (opens `course_questions` at once). An empty reply is a check rejection. A failed flight opens `course_failed`.

### 7.4 The debrief

- A debrief is **due** when the newest expedition has returned and no course that was set carries its debrief.
- The facts are a pure read (`expeditionFacts`), in `frontier-state.ts` or beside it: for each prospect of the expedition, landed (when; the shakedown's result; blocking findings the owner overruled, with the note; how many notes) or put back (the owner's note); splits made; tokens per provider, summed from the feed's `usage` events of the voyages of the expedition's systems (window readings are not "used" and are left out). More counts (fix rounds, ships set adrift) are the builder's to add where a query already exists.
- `course.plotted` stores the facts beside the orchestrator's account, and `course show` prints the facts as the server wrote them, then the account. The orchestrator is told to explain, not to restate numbers.

### 7.5 The owner's commands

| HTTP | Function | CLI |
|---|---|---|
| `course.plot` | `plotCourse` | `nexus course plot [--note <text> \| --file <path>] [--provider <id>] [--override]` |
| `course.replot` | `replotCourse` | `nexus course replot --note <text>` |
| `course.set` | `setCourse` | `nexus course set [--file <path>]` |
| `course.discard` | `discardCourse` | `nexus course discard` |
| `course.show` | `showCourse` | `nexus course [show] [--out <path>]` |

- **Plot.** Refused while a course waits that is not stale (set it, plot it again with a note, or discard it), while one is being plotted, and under a stop on all traffic. Allowed while an expedition is out: the course then changes the frontier only. A reply that came back and was never recorded (a crash) is recorded instead of flying again, as for a map.
- **Set.** One transaction: `course.set` (the owner's decision, with `edited`), then every change as the ordinary events (`sector.added` / `sector.amended`, `prospect.sighted` / `prospect.amended`, `prospect.dropped`, `frontier.ordered`, `expedition.set_out`), and the decision resolved `set`. There is no git in it, so no half-applied course exists. The course is checked again against the frontier as it stands at that moment; if it no longer applies the set is refused with the findings and plotting again is the way on.
- **`--file`** takes the course as edited text (what `course show --out` writes; the same parser and check; no status line needed). Deleting a block is how the owner accepts part of a course. A changed debrief in a file is ignored: the account is the orchestrator's.
- **Plot again** flies with the owner's original text and the note. The text is on record from the launch (`course.requested`, §7.6), so it outlives a flight that never comes back, a rejection and a wall hit.
- **A stale course.** A waiting course is **stale** once an expedition has returned after it was plotted (a debrief is now due that it does not carry), or once an expedition has set out after it was plotted and it names an expedition of its own. A stale course cannot be set; it offers plotting again and discarding, and its line says why. A plot (the owner's, or the scheduler's at `highways` after a return) sets it aside as `replotted` and the new prompt carries it under "What came before", so what it proposed is not lost and the owner still gives one answer. Any other movement of the frontier is caught when the course is set.
- **Discard** stands until the owner plots again: the scheduler plots nothing unasked after it.
- Every command takes `via`.

### 7.6 Events and reads

Events: `course.requested { round, asked_by: "owner" | "return", text?, note?, expedition_id? }` in the launch transaction; `course.plotted { voyage_id, round, expedition_id?, facts?, debrief?, overview, sectors, prospects, drops, order, expedition, notes }`, `course.rejected { voyage_id, kind, findings }`, `course.set { voyage_id, …the changes as set, edited }`, `course.set_aside { outcome: "replotted" | "discarded", note? }`.

Reads:
- `course-state.ts`, a read model that imports no command file but the other read models: `courseView` (`none` / `plotting` / `ready` / `rejected` / `questions` / `failed` / `set` / `discarded`, the parsed course, facts, findings, `unrecorded`, `stale`, `debrief_due`) and `courseLine`.
- `snapshot.course`, `snapshot.course_actions` (`plot_course`, `replot_course`, `set_course`, `discard_course`), `snapshot.roles.course`, `snapshot.planning.max_prospects`.
- The line, printed first by `nexus status` whenever it is not empty: `plotting a course (<provider>)`, `a course is ready for you: <n> new prospects, <m> changed, an expedition of <k> (nexus course show)`, `course rejected: …`, `the orchestrator has questions: …`, `plotting the course failed: …`, `waiting on <provider> fuel`, and, below `highways` with a debrief due and no course, `expedition E-<n> has returned: plot a course when you like`.
- Bridge, function only: `web/src/course.ts` (pure helpers) and `components/Course.tsx`: the line, the course's text, `Plot course` (a text box), `Set course`, `Plot again…` (a note box), `Discard`.

### 7.7 The scheduler

- `highways`: `plot_course` when a debrief is due, no course has been plotted, set or discarded since that return, no decision is pending on the galaxy and no stop covers all traffic. Also when a waiting course has gone stale because an expedition returned. Once more after a first check rejection; again after a wall hit or a recall: both also for a plot the owner started, flown again with the text on record, as `highways` already does for a map. Below `highways` nothing is flown again unasked. It passes no text of its own. A wait for fuel is `limiter.held` on the galaxy.
- From `verdicts` up: a plotting whose process died is ended (`fail_stale_course`, or `recall_stale_course` under a stop), and a reply left unrecorded is recorded (`finish_course`).
- No rung sets, plots again with a note, or discards. After the owner sets a course, its expedition is out and `open_prospect` carries on as part 1 built it.
- Order in a pass: after `return_expedition`, before `open_prospect`.

## 8. Constraints

- The reducers copy from the event and read no config; new columns and tables come in migration 010 (galaxy-scoped `course` voyages, `target_kind: "galaxy"`, whatever `courseView` needs stored; reading from the log, as the map does, is preferred).
- The stored-pid rule: every reader of `owner_pid` passes the launch event's `ts` to `pidAlive`.
- `course-state.ts` must not import `course.ts`, `expedition.ts`, `system.ts` or `dispatch.ts`; `landing.ts` must still not import `expedition.ts`.
- The default `roles.course` is the review order, so on a default config a course waiting for fuel is rerouted to `fake`: the gotcha belongs in `CLAUDE.md` with the others.
- Tests: the guard `NEXUS_NO_REAL_ADAPTERS` covers the new role; the fake provider reads `course.json` (and `course-<round>.json` if the builder needs it); fixtures in `tests/fixtures/course.mjs`, and the split's replies in `tests/fixtures/map.mjs`. `tests/wording.test.mjs` gains §3's forbidden words for course files.
- One live check each, asked of the owner first: a course from a short product description, and a split drawing.

## 9. Built as two pieces

1. **The brief and the split** (§6): the map prompt, parser, check, view, `map.split`, the approval's transaction, the reads, the Bridge button. No migration expected beyond what `map.approved` setting the brief needs (none: the column exists).
2. **The course** (§7): the galaxy-level flight, the checkout, the format and check, the commands, the debrief's facts, the scheduler, the reads, the Bridge panel, `docs/FRONTIER.md`.

Each gets its own plan and its own pull request. Piece 2 does not need piece 1, except that the debrief's facts list splits.

## 10. What is left to the builder

The exact prompt texts; the parser's tolerance (follow `parseMap`); how the shared rules are factored (§7.3); the shape of the galaxy target in `runVoyage` and of the galaxy's decisions in `answerQuestion`; whether `courseView` reads the log or a projection; what the page looks like; the fixtures; which further counts the facts carry.

## 11. Designer's calls, for the owner to check

1. The word **course**, with plot / set / plot again / discard.
2. A split takes effect at the approval of the split map, not when the owner says "split": until then nothing is sighted.
3. A split is offered only for systems opened from a prospect; a hand-made system's map cannot be split.
4. The new prospect goes to the front of the frontier and into no expedition; the next course (or the owner) sends it.
5. A split narrows territory strictly: the new map may use only patterns the kept streams already had.
6. A course may be plotted while an expedition is out, and then only changes the frontier.
7. Below `highways` nothing is plotted unasked, also after a return; the line says a debrief is due.
8. An edited debrief in a `--file` is ignored.
9. `planning.max_prospects`, default 20, as a backstop for one course.
10. A course goes stale when an expedition returns or sets out under it (§7.5), and at `highways` the scheduler then plots a new one that carries the old one's proposals forward, so there is still one answer.
11. A split map cannot be split again; discard and start over.
12. At `highways` a plot the owner started is flown again after a first check rejection, a wall hit or a recall, with the owner's text.
13. `prospect amend` now refuses a move into a closed sector (a small change to part 1).
14. The prospect's own title and purpose stay as sighted after its brief is approved and after a split; the system's brief is what is true once it is open.

## 12. Open, not in this project

- A put-back system cannot join a later expedition; a course can only send prospects that are on the frontier.
- A discarded map leaves its system open and empty with its prospect `opened`; the owner puts the prospect back by hand.
- The standing conversation will want to hand the orchestrator's words to `course.plot` and answer with `via: "conversation"`; nothing here blocks that.

## 13. Differences from the parent design

- §5 `backlog.propose`, §6 `sprint.propose` and the review are one flight and one decision (the course); §11.6's two answers in a row are gone.
- §6 and §11.5: the brief has no flight and no event of its own (`epic.briefed`); it is a block of the map and is on `map.drawn` / `map.approved`. No decision is ever opened on a prospect.
- §11.2: the split is a redraw of the map, not a flight of its own, and there is no `epic.split` event before approval; the record is `map.set_aside` (outcome `split`) and then `map.approved` with `split`.
- §11.5: a discarded map does not return the prospect to the frontier and no system status `set_aside` is added.
- §5: a course reads the landed head in a checkout of its own, not the owner's folder.
