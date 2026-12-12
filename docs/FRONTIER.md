# The frontier and expeditions

Until now you created each system yourself, one at a time. The frontier lets you write down several pieces of work ahead of time, in the order you want them, and send a batch of them off together. The fleet then works through the batch by itself and comes to you only for the two things it never does: approving a map and landing a system.

## The four things

- **Sector.** A lasting goal that groups work, such as "billing" or "the importer". It does nothing by itself; it is a label that says what a prospect is for, and it counts how many of its prospects have landed.
- **Prospect.** A system you have **sighted** and not yet **opened**: an id, a title and a purpose (a paragraph or a page on what should exist when it is done). A prospect may **build on** other prospects, which means it must not start until they have landed.
- **The frontier.** The ordered list of prospects still waiting. The order is yours; it is the order you mean to work them in.
- **Expedition.** The prospects the fleet works on now. You send one by naming prospects from the frontier; it **sets out**, and it **returns** by itself when every one of its prospects has either landed or been **put back**. One expedition is out at a time.

A prospect that is opened becomes an ordinary system (`S-<date>-<prospect id>`), and from there everything is as before: the orchestrator draws its map, you approve it, the streams are surveyed and delivered, the shakedown runs, you land it. Two things are different for a prospect's system, both described under "The brief and the split" below: the orchestrator writes the system's brief and you approve it together with the map, and a map that turns out too large can be split.

## One example run

```
nexus sector add importer --title "The importer" --goal "Bank files come in without hand work"
nexus prospect sight csv --title "CSV import" --purpose-file notes/csv.md --sector importer
nexus prospect sight rules --title "Matching rules" --purpose "Match imported lines to accounts." --sector importer --builds-on csv
nexus frontier                      # sectors, the frontier in order, what each prospect waits for
nexus frontier order rules csv      # the named prospects go to the front, in that order
nexus expedition set-out csv rules  # send both; csv is opened first because rules builds on it
nexus expedition                    # how far it is and what waits for you
```

Other commands: `nexus sector amend <id> [--title] [--goal]`, `nexus sector close <id>`, `nexus prospect amend <id> [--title] [--purpose | --purpose-file] [--sector <id> | --sector none] [--builds-on <id>... | --builds-on none]`, `nexus prospect drop <id>`, `nexus prospect open <id>`, `nexus prospect put-back <id> --note <text>`. The Bridge has the same: the expedition at the top of the left column, the frontier under it with `↑` `↓`, `Open`, `Drop`, checkboxes and `Send expedition`, and forms to sight a prospect and add a sector.

## What waits for you, and where it says so

The expedition has one line, and it names the next thing only you can do:

```
expedition E-1: 0 of 2 landed; waiting for you: approve the map of CSV import (and 1 more)
```

`nexus status` prints that line first while an expedition is out; `nexus expedition` lists every waiting entry under `Waiting for you`; the Bridge shows the same list. The entries are:

| Entry | What to do |
|---|---|
| `approve the map of <title>` | `nexus map show <system-id>`, then `nexus map approve <system-id>` (or redraw it with a note) |
| `approve or split the map of <title>` | the same, and the map could also be split: see "The brief and the split" |
| `look at the map of <title>` | the orchestrator has questions, a drawing failed, or two drawings in a row were rejected: `nexus system show <system-id>` |
| `land <title>` | the shakedown passed: `nexus system land <system-id>` |
| `run the shakedown of <title> again` | it passed, but Fleet HQ or the galaxy has moved since: `nexus shakedown run <system-id>` (at `highways` the fleet does this itself and the entry does not appear) |
| `land <title> again` | the landing is on record but the galaxy's branch did not move: `nexus system land <system-id>` finishes it, and what builds on it waits until then |
| `look at the shakedown of <title>` | it found problems or the suite failed: `nexus shakedown show <system-id>` |
| `merge the pull request of <title>` | the landing went out as a pull request and waits for its merge |
| `answer <n> questions in <title>` | decisions on the system, its planets or its tasks: `nexus status` lists them |

A passed shakedown now also opens a request to land the system, so it shows among the decisions like any other question. Landing answers it. Every answered decision records where the answer came from: the command line, the Bridge page, or (later) a conversation.

## The brief and the split

**The brief.** Your prospect's purpose says what you want. When the orchestrator draws the map of a prospect's system it also writes the system's **brief**: about a page on what is to be built and why, what the code holds today, what is in and out, and what "done" means. It arrives with the map (`nexus map show <system-id>` prints it first, as a `=== BRIEF ===` block), and approving the map approves the brief: from then on it is the system's brief, the one the shakedown reads the finished system against. (Survey crews are told their stream's mission and what the streams before it provide, not the brief.) To change it, redraw with a note, or edit the file from `nexus map show <system-id> --out <path>` and approve with `--file`. A map of a prospect's system without a brief is rejected like any other map that fails its check. Systems you create by hand keep the brief you gave them.

**The split.** Sometimes the map shows that a prospect is more than one system's worth of work. Then `nexus system show <system-id>` (and the Bridge) says so under the waiting map:

```
  could be split: keep a, b (a group of its own)
  could be split: keep c, d (a group of its own)
  nexus map split S-2026-12-11-csv --keep <stream>...
```

A "group of its own" is a set of streams that depend on nothing outside the set; `(suggested: …)` is a split the orchestrator itself proposes, with its reason. To split, name the streams this system keeps:

```
nexus map split <system-id> --keep a b [--note "ship the import first"]
```

That is an answer to the waiting map, like a redraw: the orchestrator draws once more, this time a map of exactly the kept streams with a brief for only them, and it names a **prospect for the rest** (an id, a title, a purpose, and whether the rest builds on this system). The new map waits for you as before; `nexus map show` prints the prospect block at the end, and the line under the map reads `split: keeps a, b; the rest becomes prospect <id> (<title>)`. Nothing has been sighted yet.

When you approve the split map, three things happen together: the kept streams get their planets, the rest is **sighted** as a prospect of its own (same sector unless it has been closed, building on whatever the original built on, plus the original itself if the orchestrator said so), and it goes **first on the frontier**. It is not in the expedition: send it with the next one, or reorder the frontier if it can wait.

- You can edit the rest's id, title or purpose before approving: `nexus map show <system-id> --out <path>`, change the `=== PROSPECT … ===` block, `nexus map approve <system-id> --file <path>`. If the id was taken in the meantime the approval tells you to do exactly that.
- You may only keep streams the map has, at least one and not all of them, and a kept stream's dependencies must be kept too.
- A split map cannot be split again. To go back to the whole prospect, discard the map (`nexus map discard <system-id>`) and draw again.
- A redraw with a note keeps the split; so does a drawing that ran out of fuel or was rejected and is drawn again.
- No trust rung splits a map: it is always your answer. At `highways` the fleet draws a split drawing again after a fuel wait, as it does any drawing.

## The course

A **course** is the orchestrator's answer to "what should the galaxy work on next?". The orchestrator **plots** it at Fleet HQ, reading the galaxy's landed code; you **set** it, have it **plotted again** with a note, or **discard** it. It is one thing to read and one answer to give.

A course can hold, in one text:

- a **debrief** of the expedition that just returned (what landed, what was put back and why), written by the orchestrator beside the server's own record of the facts: dates, what landed, what was put back, findings you overruled, tokens used per provider. The facts are the server's and come first; the account is the orchestrator's.
- an **overview**: what changes and why;
- new **sectors** and **prospects**, and changes to ones on record (a new title, purpose, sector, or what a prospect builds on);
- prospects to **drop**, and a new **order** for the front of the frontier;
- the next **expedition**, with one line of why;
- remarks or, when it cannot plot without you, **questions** in place of a course.

```
nexus course plot [--note <text> | --file <path>]   # ask for a course; the text says what it should be about
nexus course show [--out <path>]                    # read it (plain `nexus course` does the same)
nexus course set [--file <path>]                    # set it, as plotted or as you edited it
nexus course replot --note <text>                   # have it plotted again, with what to change
nexus course discard                                # set it aside
```

**Plotting changes nothing.** Sectors, prospects, the order and the expedition are touched only when you set the course, and then all at once: every change of the course and the expedition's set-out are one step, and if any part no longer applies (you dropped a prospect meanwhile, closed a sector, sent an expedition by hand) nothing is applied and the refusal names the part. The rules are the frontier's own commands: a course can do nothing `nexus prospect sight`, `amend`, `drop`, `frontier order` and `expedition set-out` would not let you do.

**Editing.** `nexus course show --out course.txt` writes the course as text; change it and give it back with `nexus course set --file course.txt`. Delete a prospect block (and its mentions in the order and the expedition), reword a purpose, take the expedition out. The debrief and the facts stay as plotted whatever the file says.

**From nothing.** With an empty frontier, `nexus course plot --note "<what the product is>"` (or `--file` for a page of it) is how a galaxy gets its first prospects and its first expedition without you typing them.

**A stale course.** A waiting course goes stale when an expedition returns after it was plotted, or when it names an expedition and you sent one yourself in the meantime. A stale course cannot be set: plot again or discard it.

**A plotting that stopped.** If the process that was plotting dies (the server was closed, the machine restarted), the course's line reads `the plotting of the course stopped with its process: plot a course again or discard it`, and either command works at every rung. After a fuel wait or a recall you can discard too, which tells the fleet at `highways` not to plot that course again.

**A change in your folder during the plotting.** If your folder changed (a commit, an edited file) while the course was being plotted, the course is kept back and its line reads `the course is back; answer the main-tree question first: nexus decision answer <id> --mine | --not-mine` (on the Bridge: `That was me` / `Not me` in the Course panel). `--mine` records the course; `--not-mine` discards it as a rejection.

**What a course may change.** Only prospects still waiting on the frontier: a block for a prospect that is in an expedition, opened or landed is refused (`prospect '<id>' is no longer on the frontier`). An id the course adds uses lower-case letters, digits and dashes only.

**While an expedition is out** a course may change the frontier but not send an expedition.

**When it does not come back as a course.** A reply that fails its check is rejected and the next plotting is told why; a second in a row asks you. Questions ask you at once. Plotting again is the answer to each of these, and to a plotting that failed. A main-tree change during the flight keeps the reply back behind the usual question (`nexus decision answer <id> --mine | --not-mine`).

Where it shows: `nexus status` prints the course's line first (`a course is ready for you: 2 new prospects, an expedition of 2 (nexus course show)`, `expedition E-1 has returned: plot a course when you like`, `course rejected: …`), and the Bridge has a Course panel at the top of the left column with the same line, the text, and the four buttons.

The orchestrator for a course is `roles.course` (default: the review order). At most `planning.max_prospects` (default 20) new prospects per course.

## Rules worth knowing

- **A prospect opens only from landed work.** `rules` is not opened until `csv` has landed, at any trust rung and with any flag, because its system is cut from the galaxy's branch (`landing.branch`, `main` unless you changed it) as the earlier landing left it, whatever branch your own folder is on. "Landed" means the galaxy's branch holds the work: if a landing is on record and the branch did not move, or the branch went another way afterwards, the refusal says so and says what to do. With `landing.via: "pull_request"` the base is the remote's branch after a fetch; if the fetch fails nothing is opened and the refusal carries git's own message.
- **How many at once.** No more prospects of an expedition are open at a time than `scheduler.max_concurrent_systems` (default 1). Prospects that do not build on each other can run side by side if you raise it.
- **Putting back.** `nexus prospect put-back <id> --note <why>` takes a prospect out of the expedition. Before it was opened it simply returns to its old place on the frontier. After it was opened, its system stays as it stands and is yours to finish or leave: the fleet finishes what was already under way there (a ship in flight, a verdict to record, a dock) and starts nothing new, at any rung, while your own commands still work. The prospect no longer counts towards the expedition.
- **Changing what a prospect builds on.** `nexus prospect amend <id> --builds-on …` works until the prospect is opened. While it is in an expedition it may only build on prospects of that expedition or on landed ones, the same rule as when the expedition set out.
- **With no expedition out,** `nexus prospect open <id>` on a prospect from the frontier sends an expedition of one. While an expedition is out, a prospect outside it cannot be opened: put it in the next one.
- **Dropping.** A prospect can be dropped while it is on the frontier and nothing builds on it. Its id stays taken.
- **A ground stop on all traffic** stops openings too. The expedition's return is still recorded under a stop, because it only writes down what has already happened.
- **Systems you create by hand** (`nexus system create`) are untouched by all of this: they belong to no prospect and no expedition.

## What each trust rung does

| Rung | Opening prospects | The expedition's return |
|---|---|---|
| `manual` | you: `nexus prospect open <id>` | written when you land the last system |
| `verdicts`, `roundabout` | you | as above, and the scheduler writes it if a crash left it unwritten |
| `highways` | the scheduler, one per pass, in the expedition's order | as above |

The course by rung:

| Rung | Plotting a course | Setting it |
|---|---|---|
| `manual`, `verdicts`, `roundabout` | you: `nexus course plot`. From `verdicts` up the scheduler finishes a record a crash cut short and ends a plotting whose process died. | you |
| `highways` | the scheduler, when an expedition returns (the course then carries the debrief); once more after a first rejection; again after a fuel wait or a recall. Never with a note, and never after you discarded the course for that return. | you |

At `highways` an expedition's return therefore costs one plotting without your asking. If you end a plotting with a ground stop and want it gone, discard the course before you lift the stop, or the fleet plots it again.

No rung sets or discards a course, sends an expedition by any other way, puts a prospect back, approves or splits a map, or lands a system. If the scheduler cannot open a prospect it says so on the Bridge (`the scheduler could not open <id>: …`), tries once more, and then leaves it until something about the expedition changes; opening it by hand works at any time.

## Not built yet

A repair loop that turns a shakedown's findings into tasks; taking a system that was put back after opening into a later expedition. Answering from a conversation: see `docs/ORCHESTRATOR.md`.
