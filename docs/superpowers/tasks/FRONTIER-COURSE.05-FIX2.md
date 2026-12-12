# TASK: course-plot-fix2

## Meta
- **Task ID**: FRONTIER-COURSE.05-FIX2
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.05 round 0 and fix round 1 (both in this same worktree)
- **Estimated scope**: S
- **Model hint**: sol

## Objective
Three things are wrong after fix round 1:
1. The rendered prompt tells the orchestrator four things that get a reply turned away, or leaves them out: it says to leave out every block there is nothing to say for, although a plotted course without an OVERVIEW is rejected (`the course has no overview`); it does not say that a prospect's block must come after the block of a new prospect it builds on (`prospect second: unknown prospect 'first'`); it does not say that every block needs its `Title:` line (`prospect b: no title`); and its DROP sentence speaks only of the frontier, although a prospect in the expedition that builds on a prospect put back also refuses the drop (`drop p1: prospect 'p1' is still needed by 'p2'`).
2. The rendered prompt's layout: `## What came before` and `## What to do` follow the text before them with no empty line whenever facts or a history are given; with neither there are three empty lines in a row; the example has two empty lines where a state-dependent piece is left out. The line under `### Expedition out` still names a prospect that was put back and stands on the frontier again.
3. Clauses of three round-1 tags are asserted by no test: f05 (the commands' rejection and "nothing written" for a waiting course and for nothing to plot again; rule 5 for a replot), f13 (the newest event after the race), f07 (the third rejection's decision).

## Context
The reviewer probed every clause below. Tags marked RED fail on the code as it stands; the others pass unchanged and only pin behaviour. If a tag not marked RED fails, do not change `course.ts` to make it pass: STOP and report BLOCKED with the failing assertion. The wording of the prompt other than the four sentences named under Interfaces stays exactly as it is: the controller polishes it by hand in a later task. Vocabulary as before: the orchestrator **plots** a course; the owner **sets** it, has it **plotted again**, **discards** it; never draw, survey, chart, approve or propose for a course; never `saga`, `epic`, `sprint`, `backlog`, "freighter" or "carrier" (`tests/wording.test.mjs` reads `prompts/` too).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/course.test.mjs` | modify | first: add tests `h01` … `h05` at the end; change nothing that exists |
| `prompts/course.md` | modify | four sentences; where the placeholders of values that may be empty stand |
| `src/server/commands/course.ts` | modify | only inside `coursePrompt` and `historyText`: the trailing empty line of a value that may be empty, and the expedition line |

### Do NOT touch
- `tests/server/course-recovery.test.mjs`, `src/server/commands/answer.ts`, `tests/fixtures/**`, `tests/helpers.mjs`, every other test file.
- `src/server/commands/course-state.ts`, `expedition-facts.ts`, `course-apply.ts`, `frontier.ts`, `expedition.ts`, `frontier-state.ts`, `map.ts`, `map-state.ts`, `prompts/map.md`, `src/providers/**`, `src/db/**`, `src/server/http/**`, `src/cli/**`, `src/server/scheduler/**`, `web/**`.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:** `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`; `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`; `package.json`, `package-lock.json`.

## Interfaces
No signature changes. Changed behaviour, all in `prompts/course.md` and in `coursePrompt` / `historyText` of `src/server/commands/course.ts`:

**1. Four sentences in `prompts/course.md`.** Use them as written (the second acceptance command reads for a part of each). Change no other sentence.
- In the paragraph that starts `Use a SECTOR or PROSPECT block`, add at its end:
  ```
  Every SECTOR and PROSPECT block needs its `Title:` line. A new sector also needs its `Goal:` and a new prospect its `Purpose:`; in a block for an id already on record, a line left out leaves that part as it is. Write the block of a new prospect after the blocks of the new prospects it builds on: the blocks are applied in the order written.
  ```
- Replace the sentence `A DROP block names frontier prospects to remove, and nothing still on the frontier may build on any of them.` with:
  ```
  A DROP block names frontier prospects to remove. A prospect cannot be dropped while another prospect that has not been dropped still builds on it, wherever that one is. When that one is on the frontier, drop it too and name it first, or change its `Builds on`.
  ```
- Replace the sentence `Leave out every block for which there is nothing to say.` with:
  ```
  Every plotted course has an OVERVIEW block: what changes and why, in words for the owner. Leave out every other block for which there is nothing to say.
  ```

**2. Layout of the rendered prompt.**
- Every line that starts with `## ` or `### ` has an empty line before it and an empty line after it.
- The rendered prompt never has two empty lines in a row (`prompt.includes("\n\n\n")` is false) and holds no `{{`.
- How: as `prompts/map.md` does with `{{brief_shape}}=== OVERVIEW ===`. A value that may be empty (the facts section, what came before, the DEBRIEF piece of the example, the EXPEDITION piece of the example) ends with its own empty line when it is not empty, and its placeholder stands directly in front of the line that follows it in the template, with no line break between them.
- Line 1, the two anchors `## Your reply` and `## Rules for the reply`, the order of the sections, the example's content and the questions form stay as they are. Tests `f02` and `f03` pass unchanged.

**3. The line under `### Expedition out`.** `<expedition id>: <ids>` names only the prospects of the expedition that have not been put back (`expeditionView(g).prospects` entries whose `put_back` is `null`), in the expedition's order. `none` when no expedition is out, as now.

## Constraints
- Tests use the fake provider only, import from `dist/`, and each ends with the file's `finish(w)` for every world it made.
- One `test(...)` per tag; its title starts with the tag and a colon (`test("h01: …"`), at the start of a line. Do not merge two tags. One statement per line in what you add.
- Tests `1`–`17` and `f01`–`f17` stay exactly as they are.
- No real sleep. "Nothing written" means `w.g.db.get("events.maxId").id` is the same before and after (the file's `maxId`).
- Capture prompts with the file's `watch(w)`.
- No new dependency, no SQL outside `src/db/statements.ts`, no new statement. Leave the work uncommitted.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const t=fs.readFileSync('tests/server/course.test.mjs','utf8').split(/\r?\n/).filter(l=>l.startsWith('test('));const want=[1,2,3,4,5,6,7,8,9,10,11,12,13,14].map(String).concat(['f01','f02','f03','f04','f05','f06','f07','f08','f09','f10','f11','f12','f13','f14','f15','f16','f17','h01','h02','h03','h04','h05']);const miss=want.filter(k=>t.some(l=>l.slice(6).startsWith(k+':'))===false);if(miss.length){console.error('no test titled: '+miss.join(' '));process.exit(1)}"
```
```
node -e "const fs=require('fs');const t=fs.readFileSync('prompts/course.md','utf8');const bad=[];for(const s of ['Every SECTOR and PROSPECT block needs its','a line left out leaves that part as it is','after the blocks of the new prospects it builds on','still builds on it, wherever that one is','Every plotted course has an OVERVIEW block','Leave out every other block for which there is nothing to say'])if(!t.includes(s))bad.push('prompts/course.md lacks: '+s);for(const s of ['Leave out every block for which','nothing still on the frontier may build on'])if(t.includes(s))bad.push('prompts/course.md still holds: '+s);if(t.split(/\r?\n/)[0]!=='COURSE FOR THE GALAXY: round {{round}}')bad.push('line 1 is not the header');if(bad.length){console.error(bad.join('\n'));process.exit(1)}"
```
```
npm test -- "tests/server/course.test.mjs" "tests/server/course-recovery.test.mjs" "tests/server/via.test.mjs" "tests/validate/course-check.test.mjs" "tests/server/course-flight.test.mjs"
```
The first two fail now (run by the reviewer: exit 1 each). Once the tests exist, `h01` and `h02` fail until the source is fixed.

### Behavioral criteria
All in `tests/server/course.test.mjs`.

- **h01** (layout, RED): six prompts are captured.
  - (a) An empty galaxy, `plotCourse(g, {})`: its one prompt.
  - (b) `returnedWorld()`: `plotCourse(g, { text: "the text" })` with a reply that fails the check (debrief `account`, a prospect `p9` with `buildsOn: ["zz"]`); then `plotCourse(g, {})` with a valid reply (debrief `account`, a prospect `p9` with `buildsOn: []`); then `replotCourse(g, { note: "smaller" })` with a valid reply (debrief `account`, a prospect `p8`): all three prompts.
  - (c) `sentWorld(["p1"])`: `plotCourse(g, {})` with a valid reply, then `replotCourse(g, { note: "smaller" })` with a valid reply: both prompts.
  - For each of the six: every line of `prompt.split("\n")` that matches `/^#{2,3} /` has `""` as the line before it and `""` as the line after it; `prompt.includes("\n\n\n")` is `false`; `prompt.includes("{{")` is `false`.
  - The second prompt of (b) holds the lines `## Facts to debrief`, `## What came before` and `## What to do`, in that order; the first prompt of (a) holds neither `## Facts to debrief` nor `## What came before`.
- **h02** (the expedition line, RED): `sentWorld(["p1", "p2"])`, then `putBackProspect(g, { id: "p1", note: "later" })`, then a plot with a valid reply. With `lines = prompt.split("\n")` and `at = lines.indexOf("### Expedition out")`: `lines[at + 2]` is exactly `E-1: p2`; and the lines between `### Frontier, in order` and `### Away from the frontier` include `p1: Title p1`. In `sentWorld(["p1", "p2"])` with nothing put back, `lines[at + 2]` is exactly `E-1: p1, p2`.
- **h03** (criterion 3, what f05 left out):
  - A course waiting: `plotCourse(g, {})` rejects as a `Refusal` with exactly `a course is waiting: set it, plot it again with a note, or discard it`, and nothing is written.
  - An empty galaxy: `replotCourse(g, { note: "again" })` rejects as a `Refusal` with exactly `there is no course to plot again — plot one first`, and nothing is written.
  - Rule 5 for a replot: a world with one check rejection (`buildsOn: ["zz"]`), then a plain `plotCourse` whose adapter commits to the main tree and throws (as test `g03` in `tests/server/course-recovery.test.mjs` builds one; copy that adapter into the test), which returns `{ outcome: "failed", voyageId: "galaxy/course/2", reason: "backend_failure" }`. With `tree` the pending `main_tree_changed` decision and the fake adapter restored: `courseRefusal(g, { replot: true })` is `the galaxy has an unanswered main-tree question (decision <tree.id>) — answer it first`; `replotCourse(g, { note: "again" })` rejects as a `Refusal` with exactly that message, and nothing is written.
- **h04** (criterion 11, what f13 left out): the set-aside race of test 11 (the getter on `planning.max_prospects` that discards once `courseView(g).unrecorded`), once with a valid reply and once with a reply that fails the check (`buildsOn: ["zz"]`). In both, after the refusal `the course 'galaxy/course/1' was set aside before it was recorded`: the newest event in the log has kind `course.set_aside` and payload `{ outcome: "discarded" }`, and no decision is pending.
- **h05** (criterion 5, what f07 left out): three check rejections in a row by plain plots (reply `courseProspect("p9", { buildsOn: ["zz"] })`). After the second, exactly one decision is pending. After the third, exactly one decision is pending; its kind is `course_rejected`, it sits on `galaxy` / `""`, its id is the third result's `decisionId`, and that id is not the second result's `decisionId`.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Any change to `course.ts` outside `coursePrompt` and `historyText`; any change to the flight, the refusals, the transactions or `recordedFor`.
- Rewording any sentence of the prompt other than the four named; changing the example's content.
- Showing what a prospect away from the frontier builds on, or any other new data line.
- `setCourse`, HTTP, CLI, the snapshot, the page, the scheduler.
- Rewriting, retitling or strengthening the existing tests; do not fix unrelated failing tests, report them.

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
