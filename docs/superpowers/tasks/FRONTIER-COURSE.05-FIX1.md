# TASK: course-plot-fix1

## Meta
- **Task ID**: FRONTIER-COURSE.05-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.05 round 0 (committed in this same worktree by the controller)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Five things are wrong after round 0:
1. The prompt's wording is a string in `course.ts` and `prompts/course.md` holds only `{{body}}`. The rendered prompt does not say who the reader is, what to read, what any block does, or that a block may be left out; its status line example (`COURSE: PLOTTED (or COURSE: QUESTIONS)`) is not a status line; dropped prospects and closed sectors are not listed, so a reply that reuses a dropped id is rejected.
2. `plotCourse` flies while a main-tree question is pending on the galaxy for a plotting that brought nothing back. The new reply is then held behind the old question, and answering it records nothing.
3. `recordCourse` of an already recorded, older voyage returns the newest course's counts.
4. `CourseResult`'s `flew` is typed `true`; the contract says `boolean`.
5. Most behavioural criteria are asserted in part only. Each missing clause gets a test of its own (list under Acceptance).

## Context
The reviewer probed `course.ts` on every tag below. Except where a tag is marked RED, the code as it stands behaves as the tag says, so those tests are expected to pass unchanged. If one of them fails, do not change `course.ts` beyond the four changes named under Interfaces: STOP and report BLOCKED with the failing assertion. The model for the prompt is `prompts/map.md` with `mapPrompt` in `src/server/commands/map.ts`: the fixed wording is in the template; the code passes values, and builds only the pieces that depend on state (as `brief_rules`, `brief_shape`, `split_shape` there). Vocabulary: the orchestrator **plots** a course; the owner **sets** it, has it **plotted again**, **discards** it. Never draw, survey, chart, approve or propose for a course; never `saga`, `epic`, `sprint`, `backlog`, "freighter" or "carrier" (`tests/wording.test.mjs` reads `prompts/` too).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/course.test.mjs` | modify | first: add tests `f01` … `f17`; three named changes to existing tests |
| `tests/server/course-recovery.test.mjs` | modify | first: add tests `g01` … `g03` |
| `prompts/course.md` | modify | the fixed wording of the prompt |
| `src/server/commands/course.ts` | modify | only: `coursePrompt` (and its helpers), rule 5 of `courseRefusal`, the counts of an already recorded course, the type of `flew` |

### Do NOT touch
- `src/server/commands/answer.ts`, `tests/fixtures/**`, `tests/helpers.mjs`, every other test file.
- `src/server/commands/course-state.ts`, `expedition-facts.ts`, `course-apply.ts`, `frontier.ts`, `expedition.ts`, `frontier-state.ts`, `map.ts`, `map-state.ts`, `src/providers/**`, `src/db/**`, `src/server/http/**`, `src/cli/**`, `src/server/scheduler/**`, `web/**`.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:** `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`; `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`; `package.json`, `package-lock.json`.

## Interfaces
No signature changes except the type in item 4. Changed behaviour, all in `src/server/commands/course.ts` and `prompts/course.md`:

**1. The prompt.**
- `prompts/course.md` holds every fixed sentence. Line 1 stays exactly `COURSE FOR THE GALAXY: round {{round}}`. A rendered prompt contains no `{{`.
- `coursePrompt` passes values only (placeholder names are yours): the owner's text, or the one sentence that none was given; the galaxy as it stands (data lines); the facts section (its heading, `factsText`, and the instruction to explain and not restate the numbers), empty when no debrief is due; what came before (as now), empty when there is nothing; `planning.max_prospects`; and the state-dependent pieces of the example and of the rules named below. No other sentence of instruction and no part of the reply's shape is built in `course.ts`.
- Order of the rendered prompt: line 1; a short paragraph on who the reader is and what the job is; the owner's text; the galaxy as it stands; the facts; what came before; what to do, with `planning.max_prospects`; the reply's shape; the rules; the questions form.
- **The galaxy as it stands** holds:
  - every open sector with id, title and goal;
  - every closed sector on a line with its id and the word `closed`;
  - the frontier in order: each prospect with id, title, sector (or `none`), builds on (or `none`) and its purpose, laid out so that every line of the purpose is a whole line of the prompt (nothing appended to it, no indent);
  - everything not on the frontier, one line each holding id, title and the state in words: `in expedition`, `opened`, `landed`, and `dropped` (dropped prospects are read from `prospects.all`, status `dropped`);
  - the expedition that is out, with its id and its prospects' ids.
- **Fixed anchors** (the tests and the acceptance check use them): the lines `## Your reply` and `## Rules for the reply`, each alone on its line, in that order.
  - Between them stands one example reply: it starts at the line `COURSE: PLOTTED` and uses concrete ids, as `prompts/map.md` uses `first-stream-id`.
  - It holds an OVERVIEW; one SECTOR block; two PROSPECT blocks, the second with a `Sector:` line and a `Builds on:` line naming the first; a DROP block; an ORDER block; and `=== QUESTIONS ===` last.
  - It holds a DEBRIEF block (first) exactly when facts are given, and an EXPEDITION block with one `Why:` line exactly when no expedition is out.
  - Nothing else stands between the two anchors: no explanation and no placeholder line that is not valid course text.
  - The example passes `parseCourse` with no finding and `courseCheck` with no finding for the state it was rendered for.
- The prompt ends with the questions form: a line `COURSE: QUESTIONS`, then `=== QUESTIONS ===` and one line of text, as `prompts/map.md` ends.
- **What the fixed wording must say**, in plain words (the wording is yours; the reviewer reads for each point):
  1. the reader is the orchestrator; in front of it is a checkout of the galaxy's landed code; it reads the code enough to name real things; it changes nothing and its whole reply is the course;
  2. what a sector, a prospect, the frontier and an expedition are; that a prospect's purpose is all that whoever opens it later will know, so it is written for a reader who has not seen this prompt;
  3. what each block does: a SECTOR or PROSPECT block for an id on record changes it, any other id is new; only a prospect still on the frontier can be changed; `Sector:` names an open sector (on record or added by this course) or `none`; `Builds on:` names prospects on record and not dropped, or sighted by this course, with no cycle; DROP names frontier prospects nothing else still builds on; ORDER names frontier prospects, which go to the front in that order; EXPEDITION names the next expedition, frontier prospects each of whose `Builds on` has landed or is in it, then one `Why:` line;
  4. leave out every block there is nothing for; each of DEBRIEF, OVERVIEW, DROP, ORDER, EXPEDITION, QUESTIONS at most once; each marker alone on its line; no code fence;
  5. for this flight, stated as fact: a debrief is due (then the DEBRIEF block is required and explains what happened and why) or not (then no DEBRIEF block); an expedition is out (then no EXPEDITION block: this course changes the frontier only) or not;
  6. at most `planning.max_prospects` new prospects; ids are lower-case letters, digits and dashes; a course must change or debrief something;
  7. when to answer `COURSE: QUESTIONS` (it cannot be plotted without the owner's answer; one question per line; such a reply changes nothing, whatever else it holds), and that text under QUESTIONS in a plotted course is passed to the owner as remarks.

**2. `courseRefusal`, rule 5 (last, after the replot rule):** a pending main-tree question on the galaxy (`pendingGalaxyTree`) → `the galaxy has an unanswered main-tree question (decision <id>) — answer it first`. It applies to `plotCourse` and `replotCourse` before any provider is chosen, and again in `beforeLaunch` (which already asks `courseRefusal`). Step 1 of `plotCourse` is unchanged.

**3. `recordCourse` on a voyage already recorded as plotted:** `counts` are that course's own, counted from the `course.plotted` event that names the voyage (sighted: its prospects whose id no prospect on record holds; changed: the others; dropped: its drops; expedition: its expedition's prospects, 0 when null), never from `courseView`.

**4.** `CourseResult`'s plotted member: `flew?: boolean`.

## Constraints
- As the original spec: tests use the fake provider only, import from `dist/`, and each ends with the `rebuild` / `dumpProjections` check and `w.cleanup()` (the files' `finish`).
- One `test(...)` per tag; its title starts with the tag and a colon (`test("f07: …"`), at the start of a line. Do not merge two tags. Write one statement per line in what you add.
- The existing tests 1–17 stay, with three changes only: tests 3 and 10 wait for the launch with a promise resolved by `onLaunched` instead of `sleep(80)`; test 12's assertion on `w.g.git.revParse("HEAD")` reads the checkout's HEAD (`git -C <dir> rev-parse HEAD`) instead.
- No real sleep in a new test: wait for a launch with `onLaunched`, move `g.now` for a wall hit.
- "Nothing written" means `w.g.db.get("events.maxId").id` is the same before and after.
- To capture a prompt or the flight's cwd, wrap `w.g.adapters.fake.dispatch` as the file's `watch` does.
- No new dependency, no SQL outside `src/db/statements.ts`, no new statement. Leave the work uncommitted.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const t=['tests/server/course.test.mjs','tests/server/course-recovery.test.mjs'].flatMap(f=>fs.readFileSync(f,'utf8').split(/\r?\n/)).filter(l=>l.startsWith('test('));const want=[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17].map(String).concat(['f01','f02','f03','f04','f05','f06','f07','f08','f09','f10','f11','f12','f13','f14','f15','f16','f17','g01','g02','g03']);const miss=want.filter(k=>t.some(l=>l.slice(6).startsWith(k+':'))===false);if(miss.length){console.error('no test titled: '+miss.join(' '));process.exit(1)}"
```
```
node -e "const fs=require('fs');const t=fs.readFileSync('prompts/course.md','utf8').split(/\r?\n/);const s=fs.readFileSync('src/server/commands/course.ts','utf8');const bad=[];if(t[0]!=='COURSE FOR THE GALAXY: round {{round}}')bad.push('line 1 is not the header');for(const l of ['## Your reply','## Rules for the reply','COURSE: PLOTTED','COURSE: QUESTIONS','=== OVERVIEW ===','=== END SECTOR ===','=== END PROSPECT ===','=== QUESTIONS ==='])if(!t.includes(l))bad.push('prompts/course.md lacks the line: '+l);if(t.some(l=>l.includes('{{body}}')))bad.push('prompts/course.md still has {{body}}');for(const m of ['=== OVERVIEW ===','=== END PROSPECT ===','COURSE: QUESTIONS','Reply format'])if(s.includes(m))bad.push('course.ts still holds: '+m);if(bad.length){console.error(bad.join('\n'));process.exit(1)}"
```
```
npm test -- "tests/server/course.test.mjs" "tests/server/course-recovery.test.mjs" "tests/server/via.test.mjs" "tests/validate/course-check.test.mjs" "tests/server/course-flight.test.mjs"
```
The first two fail now. Once the tests exist, the tags marked RED fail until the source is fixed.

### Behavioral criteria

`tests/server/course.test.mjs`:
- **f01** (criterion 1): after a first plot, `course.requested` and `voyage.launched` have consecutive ids, and so do `course.plotted` and its `decision.opened`. The `course.plotted` event's `voyage_id` is `galaxy/course/1` and its payload's keys are exactly `voyage_id, round, overview, sectors, prospects, drops, order, expedition, notes`, with `expedition: null`. The `set_course` decision's reasoning contains `1 new prospect` and matches no `/[a-z]_[a-z]/`. A plotted reply with `questions: "a remark\n\n another "` returns `notes: ["a remark", "another"]`, and the event's `notes` are the same.
- **f02** (criterion 2, RED):
  - (a) An empty galaxy, no text: the prompt starts with `COURSE FOR THE GALAXY: round 1\n` and holds no `{{`.
  - (b) A world with `planning.max_prospects = 7`; an open sector `core` (title `Core engine`, goal `A fast core.`); a closed sector `old`; frontier prospects `first` and `tools` in that order, `tools` in sector `core`, building on `first`, with purpose `First paragraph.\n\nSecond paragraph.`; a dropped prospect `gone` (title `Gone thing`). The prompt holds the owner's text; `core`, `Core engine` and `A fast core.`; a line holding both `old` and `closed`; `first` before `tools`; `Second paragraph.` as a whole line (`prompt.split("\n").includes(...)`); a line holding `gone`, `Gone thing` and `dropped`; and `7`.
  - (c) `sentWorld(["p1", "p2"])`: one line each holding `p1` / `Title p1` / `in expedition` and `p2` / `Title p2` / `in expedition`, and `E-1`.
  - (d) `returnedWorld`: a line holding `p1`, `Title p1` and `landed`, and `factsText(expeditionFacts(g, "E-1"))`.
- **f03** (the reply's shape, RED): with `example(prompt)` = the text from the first line `COURSE: PLOTTED` after `## Your reply` up to `## Rules for the reply`, and `check(parsed, factsGiven, expeditionOut)` = `courseCheck(parsed, { factsGiven, expeditionOut, known: { prospects: [], sectors: [] }, maxProspects: 20, fromFile: false, applyFindings: [] })`:
  - (a) empty galaxy: `parseCourse(example)` has `status: "PLOTTED"`, `findings: []`, `debrief: ""`, `expedition` not null, one sector, two prospects, and the check is `[]`.
  - (b) `returnedWorld`: `debrief` not empty, `expedition` not null, the check with `factsGiven: true` is `[]`.
  - (c) `sentWorld(["p1"])`: `expedition` null, `debrief` empty, the check with `expeditionOut: "E-1"` is `[]`.
  - (d) In each, the text from the last line `COURSE: QUESTIONS` to the end parses to `status: "QUESTIONS"` with `findings: []` and a non-empty `questions`; the prompt holds no `{{`.
- **f04** (what came before): after a questions rejection (`Which market?`, `Which price?`) and a replot with the note `the home market`, the new prompt holds both questions and the note. After a check rejection (`buildsOn: ["zz"]`) on a plot with the text `the text`, then `discardCourse`, the next plot's prompt holds neither `zz` nor `the text`, and its `course.requested` payload is `{ round: 3, asked_by: "owner" }`.
- **f05** (criterion 3): for each state, the value of `courseRefusal(g)` and of `courseRefusal(g, { replot: true })`, the rejection of `plotCourse` or `replotCourse` as a `Refusal` with exactly that message, and nothing written:
  - a stop on all traffic with the note `hold`: both are `ground stop on all traffic since <stop.since>: hold`; both commands reject with `details.stop.target_kind === "galaxy"`.
  - being plotted (an adapter that waits for the abort; launch awaited through `onLaunched`): both are `a course is being plotted`; both commands reject.
  - a course waiting: plain is `a course is waiting: set it, plot it again with a note, or discard it`, replot is `null`.
  - nothing to plot again: replot is `there is no course to plot again — plot one first`, plain is `null`.
  - a stop on one system: both are `null`.
- **f06** (criterion 4): in `sentWorld(["p1"])`, a reply with no expedition block returns `{ outcome: "plotted", voyageId: "galaxy/course/1", decisionId: 1, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 }, notes: [], flew: true }` (whole object). A reply whose expedition block names `zz` and `p1` returns `{ outcome: "rejected", voyageId: "galaxy/course/1", kind: "check", findings: ["expedition E-1 is out: this course may only change the frontier"], decisionId: null }` (whole object).
- **f07** (criterion 5): three check rejections by plain plots (reply `courseProspect("p9", { buildsOn: ["zz"] })`).
  - First: `{ outcome: "rejected", voyageId: "galaxy/course/1", kind: "check", findings: ["prospect p9: unknown prospect 'zz'"], decisionId: null }` and no pending decision.
  - Second: `decisionId` is the id of the one pending decision, which is `course_rejected` on `galaxy` / `""` with a reasoning that contains the finding; `course.rejected` and its `decision.opened` are the last two events, consecutive.
  - Third: the second's decision has outcome `replotted`, and a new `course_rejected` is pending with the third's `decisionId`.
  - In a second world: check, then `replotCourse({ note })` with a check reply: `decisionId: null`, no pending decision.
  - In a third: check, a `QUESTIONS` reply, then `replotCourse` with a check reply: `decisionId: null`, no pending decision.
- **f08** (criterion 6): whole results.
  - `QUESTIONS` with `"Which?\n\n  And why?  "`: `{ outcome: "rejected", voyageId: "galaxy/course/1", kind: "questions", findings: ["Which?", "And why?"], decisionId: <the pending course_questions id> }`, the decision on `galaxy` / `""`, its reasoning holding both questions.
  - `QUESTIONS` with no question: kind `check`, findings `["the course asks questions but says none"]`, `decisionId: null`, no decision.
  - An empty reply: findings `["the course came back empty"]`, `decisionId: null`; `recordCourse` of that voyage again returns the same object and writes nothing.
  - A debrief with no facts: findings exactly `["a debrief with no returned expedition to account for"]`.
  - `returnedWorld` without a debrief: exactly `["an expedition returned: the course has no debrief"]`.
- **f09** (criterion 7):
  - A wall hit returns `{ outcome: "out_of_fuel", voyageId: "galaxy/course/1", reason: "out_of_fuel" }` with no pending decision.
  - Before the clock moves, `plotCourse` rejects with a message starting `the galaxy is waiting on fake fuel (dry), resets ` and writes nothing.
  - After `g.now` moves 120 s, a second wall hit returns `{ outcome: "failed", voyageId: "galaxy/course/2", reason: "rate_limited" }` and a `rate_limited` decision is pending on `galaxy` / `""`.
  - After another 120 s, `plotCourse({ via: "conversation" })` is plotted, that decision has outcome `replotted`, and its `decision.resolved` carries `via: "conversation"`.
  - All three `course.requested` payloads carry `text: "rec"` although only the first call gave it.
- **f10** (criterion 8): `plotCourse({ text: "  record \n" })` writes `{ round: 1, asked_by: "owner", text: "record" }`. `replotCourse({ note: "  different  ", via: "page", askedBy: "return" })` writes four consecutive events `course.requested`, `course.set_aside`, `decision.resolved`, `voyage.launched` with payloads `{ round: 2, asked_by: "return", text: "record", note: "different" }`, `{ outcome: "replotted", note: "different" }`, `{ decision_id: 1, outcome: "replotted", via: "page" }`; the prompt holds `=== PROSPECT first ===` and `different`. A replot with its own text writes `{ round: 3, asked_by: "owner", text: "a new text", note: "third" }`. In a second world: a reply left unrecorded (launch and return appended by hand), then `replotCourse({ note })`: the events written are `course.plotted`, `decision.opened`, `course.requested`, `course.set_aside`, `decision.resolved`, `voyage.launched`, `voyage.returned`, `course.plotted`, `decision.opened` (leaving `voyage.event` out), and the result names `galaxy/course/2`.
- **f11** (criterion 9): in the stale world of test 9, `courseView(g).stale` is `expedition E-1 has returned since this course was plotted` and `courseRefusal(g)` is `null`. `plotCourse({ via: "page" })` writes four consecutive events `course.requested { round: 2, asked_by: "owner", expedition_id: "E-1" }`, `course.set_aside { outcome: "replotted" }`, `decision.resolved { decision_id: 1, outcome: "replotted", via: "page" }`, `voyage.launched`. The prompt holds `=== PROSPECT old ===`.
- **f12** (criterion 10): after two check rejections (a `course_rejected` pending), `discardCourse(g, {})` writes exactly two consecutive events with payloads `{ outcome: "discarded" }` and `{ decision_id: 1, outcome: "discarded", via: "command" }`; the view reads `discarded`. A second discard rejects as a `Refusal` with exactly `there is no course to discard` and writes nothing. A discard while plotting (launch awaited through `onLaunched`) rejects with exactly `a course is being plotted — issue a ground stop on all traffic to end the plotting, then discard` and writes nothing.
- **f13** (criterion 11):
  - (a) After the refusal of test 11's race, the newest event is the discard's last one and no decision is pending.
  - (b) The same race with a reply that fails the check (`buildsOn: ["zz"]`): the same refusal, no `course.rejected`.
  - (c) With the getter appending a `voyage.launched` for `galaxy/course/2` owned by `process.pid` instead of discarding: `the course has moved on: the plotting 'galaxy/course/1' is not recorded`, no `course.plotted`.
  - (d) `recordCourse(g, "nope")` and `recordCourse(g, "galaxy/course/2")` (in flight) reject with `voyage '<id>' is not a plotting of a course that came back`.
- **f14** (criterion 12):
  - `galaxyWorktree(g)` returns `dir` = `path.join(g.paths.worktrees, "galaxy")`, `sha` = main's head, `from: "main tree"`; `git -C dir rev-parse HEAD` is that head and `git -C dir symbolic-ref -q HEAD` fails (detached).
  - After an untracked file and a changed tracked file are written into the checkout and the owner commits to main, the next plot flies with `ctx.cwd === dir`; afterwards the checkout's HEAD is the new head, `git status --porcelain` there is empty and the untracked file is gone.
  - With the folder deleted, the next `galaxyWorktree` leaves the checkout's HEAD at the head.
  - With the owner's folder on a branch `feature` one commit ahead: `from: "main"`, `sha` main's head.
  - `landing.branch = "nope"`: `plotCourse` rejects with exactly `the galaxy's branch 'nope' does not exist, so no course is plotted: set landing.branch to the branch systems land on`, nothing written.
  - `landing.via = "pull_request"` with a bare repository added as `origin`, main pushed, then one more local commit: `from: "origin/main"`, `sha` the pushed head.
  - `pull_request` with no remote: the message matches `/^origin\/main could not be fetched, so no course is plotted: \S/`, nothing written; and `plotCourse({ provider: "nope" })` there rejects with a message that does not contain `could not be fetched`.
- **f15** (criterion 13):
  - In `returnedWorld` with a plotted course whose reply has `questions: "a remark\nanother"`: `showCourse(g)` starts with `` `${courseLine(courseView(g), { rung: g.config.automation.level })}\n\nThe expedition, as recorded:\n${factsText(expeditionFacts(g, "E-1"))}\n\nCOURSE: PLOTTED\n` `` and `parseCourse` of it gives `questions: "a remark\nanother"`.
  - In a world with no expedition it starts with `` `${line}\n\nCOURSE: PLOTTED\n` ``.
  - `showCourse` rejects as a `Refusal` with exactly `there is no course to show` for an empty galaxy, after a rejection and after a discard.
- **f16** (criterion 14): one world: a check rejection, a second by a plain plot, `plotCourse({ via: "page" })` with a `QUESTIONS` reply, `replotCourse({ note, via: "conversation" })` with a valid reply, `discardCourse(g, {})`. Every `decision.opened` in the log has `target_kind: "galaxy"` and `target_id: ""`, and their kinds are `["course_rejected", "course_questions", "set_course"]`. The `decision.resolved` events' `[outcome, via]` are `[["replotted", "page"], ["replotted", "conversation"], ["discarded", "command"]]`.
- **f17** (RED): course 1 plotted with one prospect; `replotCourse` plots course 2 with two prospects and an expedition of both. `recordCourse(g, "galaxy/course/1")` returns `{ outcome: "plotted", voyageId: "galaxy/course/1", decisionId: <the pending set_course id>, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 }, notes: [] }` and writes nothing.

`tests/server/course-recovery.test.mjs`:
- **g01** (criterion 15): a reply left unrecorded, no stop: `plotCourse` returns exactly `{ outcome: "plotted", voyageId: "galaxy/course/1", decisionId: 1, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 }, notes: [] }`, the events written are exactly `course.plotted`, `decision.opened`, and `voyages.courseAll` has one row. The same under a stop on all traffic.
- **g02** (criterion 16):
  - On an empty galaxy `failStaleCourse` and `recallStaleCourse` both reject with `no course is being plotted`.
  - With a dead plotting and no stop, and with a stop on one system only, `recallStaleCourse` rejects with `no ground stop covers the galaxy`.
  - `failStaleCourse` writes two consecutive events, `voyage.adrift` with payload `{ reason: "stale", details: "the plotting's process is gone" }` and `decision.opened`; a second call rejects with `no course is being plotted`.
  - Under a stop on all traffic `recallStaleCourse` writes exactly one event, `voyage.recalled` with `voyage_id` the plotting's and payload `{ stop: { target_kind: "galaxy", target_id: "" }, stale: true }`.
  - Under a stop on all traffic `plotCourse` with a dead plotting rejects with the stop's message and `details.stop`, writes nothing, and the voyage is still `launched`.
  - With no stop, `plotCourse({ via: "page" })` writes (leaving `voyage.event` out) `voyage.adrift`, `decision.opened`, `course.requested`, `voyage.superseded`, `decision.resolved`, `voyage.launched`, `voyage.returned`, `course.plotted`, `decision.opened`, and the resolution's payload is `{ decision_id: 1, outcome: "replotted", via: "page" }`.
- **g03** (criterion 17; the middle part RED):
  - `mine`: `answerQuestion` returns exactly `{ moonStatus: null, parked: false, course: { outcome: "plotted", voyageId: "galaxy/course/1", decisionId: 2, counts: { sighted: 1, changed: 0, dropped: 0, expedition: 0 }, notes: [] } }` and writes `decision.resolved`, `course.plotted`, `decision.opened`. Answering decision 1 again rejects with `decision 1 is 'resolved' — only a pending decision can be answered`. `answerQuestion` on decision 2 rejects with `decision 2 is not a main-tree question about a course`.
  - A plotting that brought nothing back (an adapter that commits to the main tree and then throws): `plotCourse` returns `{ outcome: "failed", voyageId: "galaxy/course/1", reason: "backend_failure" }` and the pending kinds are `main_tree_changed` (id 1) and `course_failed`.
  - RED: while that question is pending, `courseRefusal(g)` is `the galaxy has an unanswered main-tree question (decision 1) — answer it first`, and `plotCourse` rejects with it and writes nothing.
  - `answerQuestion(… "mine", via: "conversation")` writes only `decision.resolved` with payload `{ decision_id: 1, outcome: "mine", via: "conversation" }` and returns `course: { outcome: "failed", voyageId: "galaxy/course/1", reason: "adrift" }`. With the fake adapter restored and a valid script, `plotCourse` then returns `plotted` for `galaxy/course/2`.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Any change to `course.ts` beyond the four named under Interfaces: the flight, the transactions, the stale endings and the tree answer stay as they are.
- `setCourse`, HTTP, CLI, the snapshot, the page, the scheduler.
- Rewriting or retitling the existing tests beyond the three named changes.
- Do not fix unrelated failing tests; report them.

## Report Format
Return exactly this structure:

```
STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
```
