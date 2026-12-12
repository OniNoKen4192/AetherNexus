# TASK: course-surface-fix1

## Meta
- **Task ID**: FRONTIER-COURSE.07-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.07 round 0 (its work is in this same worktree, uncommitted)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
The course's surface works as specified except for one printed line, and its two test files do not pin it. After round 0:
1. **Wrong words (the only source defect).** `courseSetLine` for a course that only sends an expedition (no sector, no prospect sighted, amended or dropped, no reorder) prints `course set: ; expedition E-1 set out with a, b`. It must print `course set: expedition E-1 set out with a, b` (and `course set as edited: expedition E-2 set out with a` when edited). `nexus course set` prints the wrong line for any course that names only an expedition of prospects already on the frontier.
2. HTTP test `3:` checks the three refusals with `assert.match`; test `4:` reads `via` from the `decisions` row, not from the log, and compares one field of the result; test `5:` checks a prefix of the course line and one field of the result; test `8:` stops an empty galaxy, where the list would be `["plot_course"]`-less anyway, so the rule "under a stop: `[]`" is never run against a waiting course; test `9:` never asserts that its first course is stale or its second rejected (both worlds pass with a rejected course).
3. CLI test `2:` checks refusals with `notEqual(code, 0)` and a pattern; `3:` matches the finding by pattern; `7:` and `8:` check a prefix of the printed line; `9:` matches each command name anywhere in the usage text.
4. Nothing tests: `via` on `course.plot`, `course.replot`, `course.discard`; the 200 answer when nothing flies; the snapshot's `waiting on <provider> fuel` line; `cannot read <path>` for `course plot` and `course set`; exit code 1 for a failed plotting and 2 for out of fuel; `courseLines` for `tree_question`, `out_of_fuel`, `recalled`, notes and `record finished, nothing flew`; `courseSetLine` beyond one combination; the course line printed before the expedition's line in `nexus status`.

## Context
The reviewer ran every recipe below against the built code in this worktree. **Exactly one tag is RED against the source: `c14`.** Every other tag is GREEN: its test is expected to pass the moment it is written correctly. If a GREEN test fails, do not change any source file to make it pass: STOP and report BLOCKED with the failing assertion and its actual value.

Decisions the code cannot tell you:
- **The fix** is in `courseSetLine` only (`src/cli/format.ts`): with no part and an expedition the line is `course set: expedition <id> set out with <a, b>`; with parts it stays `course set: <parts>; expedition <id> set out with <a, b>`; with neither it stays `course set: nothing changed` (also when `edited`).
- The fake provider's course scripts are read by round: `course-<round>.json`, else `course.json`. A script that fails the flight has `steps: [{ error: { classification: "unknown", message: "boom" } }]` (the plotting fails, reason `backend_failure`); one that hits the wall has `steps: [{ error: { classification: "rate_limited", message: "wall", resets_in_ms: 200 } }]`. The CLI file's helper `writeCourse` writes only `done` scripts, so write these two files in the test itself (`name: "course"`, `role: "course"`).
- A reply that came back and was not recorded is made by hand as `launch` and `returned` do in `tests/server/course-recovery.test.mjs`: `appendAll(db, () => [{ kind: "course.requested", payload: { round: 1, asked_by: "owner" } }, { kind: "voyage.launched", voyage_id: "galaxy/course/1", provider: "fake", payload: { role: "course", round: 1, provider: "fake", worktree: x.w.dir, owner_pid: 99999999 } }])`, then `append(db, { kind: "voyage.returned", voyage_id: "galaxy/course/1", payload: { role: "course", report: { raw: <the reply text> } } })`. Write them in the test; do not import a test file.
- A dry pool is made by hand: `append(w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: <an ISO time one hour ahead>, voyage_id: "prior" } })`.
- `returnedWorld(patch)` in `tests/fixtures/course.mjs` gives a galaxy whose expedition `E-1` has returned (a debrief is due); `patch` is a config patch function, e.g. `(c) => { c.automation.level = "highways"; }`. It has no server: read it with `snapshot(w.g, { ownPid: process.pid, failures: [] })` and `status(w.g)` from `dist/server/commands/query.js`, and end with `w.cleanup()`.
- The log is read with `events(x.w.g, {})` from `dist/server/commands/query.js` (every event, oldest first, each with `kind` and `payload`).
- A refusal in the terminal exits 2 and prints its words and a line break on stderr, nothing on stdout. An unknown command exits 1.
- The second argument `{ course: true }` that round 0 gives `startStreams` is read by nothing; new tests call `startStreams([])`.
- Stopping and lifting over HTTP: `traffic.stop` with `{ target: "galaxy", note: "hold" }`, `traffic.resume` with `{ target: "galaxy" }`; both answer 200.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/http/course-commands.test.mjs` | modify | tests `3:`, `4:`, `5:`, `8:`, `9:` rewritten in place; `h10:`, `h11:`, `h12:` new |
| `tests/cli/course.test.mjs` | modify | tests `2:`, `3:`, `7:`, `8:`, `9:` rewritten in place; `c10:` to `c15:` new |
| `src/cli/format.ts` | modify | `courseSetLine` only |

### Do NOT touch
- `src/cli/run.ts`, `src/server/commands/query.ts`, `src/server/http/commands.ts` (round 0's work there is accepted as it stands), `courseLines` in `src/cli/format.ts`, and every other file under `src/`.
- `src/server/commands/course.ts`, `course-state.ts`, `course-apply.ts`, `expedition-facts.ts`, `src/server/http/server.ts`, `runner.ts`, `src/server/scheduler/**`, `src/core/words.ts`, `web/**`, `prompts/**`, `src/db/**`.
- Every other test file and every fixture (`tests/fixtures/**`, `tests/helpers.mjs`, `tests/http/helpers.mjs`).
- Tests `1:`, `2:`, `6:`, `7:` in `tests/http/course-commands.test.mjs` and tests `1:`, `4:`, `5:`, `6:` in `tests/cli/course.test.mjs`: their bodies and titles stay as they are.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:** `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`; `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`; `package.json`, `package-lock.json`.

## Interfaces
One source change, no signature change:
```ts
// src/cli/format.ts
export function courseSetLine(result: SetCourseResult): string;
//   no part, no expedition      -> "course set: nothing changed"                       (unchanged; also when edited)
//   parts, no expedition        -> "course set: <parts>"                               (unchanged)
//   parts and an expedition     -> "course set: <parts>; expedition <id> set out with <a, b>"   (unchanged)
//   no part, an expedition      -> "course set: expedition <id> set out with <a, b>"   (CHANGED; today "course set: ; expedition …")
//   "course set as edited" replaces "course set" when `edited`, in the last three rows.
```
Consumed as they are, all from `dist/`:
```ts
// dist/cli/format.js
courseLines(result): string[];  courseSetLine(result): string
// dist/server/commands/query.js
courseActions(g); snapshot(g, { ownPid, failures }); status(g); events(g, {})
// dist/server/commands/course-state.js
courseView(g)        // .status, .stale, .findings, .debrief_due
// dist/db/events.js
append(db, event); appendAll(db, () => events)
```

## Constraints
- A test rewritten in place keeps its number: its title starts with the number, a colon, a space, the tag and a colon (`test("3: h03: …"`). A new test's title starts with the tag and a colon (`test("h10: …"`). Every `test(` starts at the start of a line. One `test(...)` per tag; never two tags in one test.
- In the nineteen tagged tests of this task: exact words with `assert.equal` or `assert.deepEqual` (never `assert.match`, `startsWith` or `includes` for words a criterion gives in full; where a criterion itself says "starts with", "includes", "does not include" or "no … anywhere", check it that way), exact status codes and exit codes with `assert.equal`, whole objects with `assert.deepEqual` wherever a criterion gives one. Terminal output is compared after `normalize` (the file's helper).
- One statement per line; the closing `} finally { await x.close(); }` / `} finally { w.cleanup(); }` idiom is allowed.
- Every world is closed or cleaned up in a `finally`.
- Tests import from `dist/`. Fake provider only (`--provider fake --quiet` for every flight started in the terminal). No new dependency. Leave the work uncommitted.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const miss=[];for(const [f,want] of [['tests/http/course-commands.test.mjs',['1:','2:','3: h03:','4: h04:','5: h05:','6:','7:','8: h08:','9: h09:','h10:','h11:','h12:']],['tests/cli/course.test.mjs',['1:','2: c02:','3: c03:','4:','5:','6:','7: c07:','8: c08:','9: c09:','c10:','c11:','c12:','c13:','c14:','c15:']]]){const t=fs.readFileSync(f,'utf8').split(/\r?\n/).filter(l=>l.startsWith('test(')).map(l=>l.slice(6));for(const k of want)if((t.filter(l=>l.startsWith(k)).length===1)===false)miss.push(f+' '+k);if((t.length===want.length)===false)miss.push(f+' has '+t.length+' tests, wants '+want.length)}if(miss.length){console.error('missing or repeated test title: '+miss.join(' | '));process.exit(1)}"
```
```
npm test -- "tests/http/course-commands.test.mjs" "tests/cli/course.test.mjs" "tests/http/commands.test.mjs" "tests/http/reads.test.mjs" "tests/cli/cli.test.mjs" "tests/words-parity.test.mjs"
```
```
node -e "import('./dist/cli/format.js').then(m=>{const base={edited:false,sectors:[],sighted:[],amended:[],dropped:[],ordered:false};const a=m.courseSetLine({...base,expedition:{id:'E-1',prospects:['a','b']}});const b=m.courseSetLine({...base,edited:true,expedition:{id:'E-2',prospects:['a']}});if((a==='course set: expedition E-1 set out with a, b'&&b==='course set as edited: expedition E-2 set out with a')===false){console.error('wrong: '+a+' | '+b);process.exit(1)}})"
```
The first fails now (nineteen tagged titles are missing and both counts are short: 9 of 12 and 9 of 15). The second passes now with 53 tests and must pass afterwards with 62. The third (run after the second, which builds `dist/`) fails now with `wrong: course set: ; expedition E-1 set out with a, b | course set as edited: ; expedition E-2 set out with a`.

### Behavioral criteria — `tests/http/course-commands.test.mjs`

- **h03** (test `3:`; GREEN). The same world and order as now. Each answer's status is 409 and its whole body deep-equals: `course.set` with nothing waiting `{ error: "no course is waiting to be set" }`; `course.show` with nothing `{ error: "there is no course to show" }`; `course.plot` while a course waits `{ error: "a course is waiting: set it, plot it again with a note, or discard it" }`.
- **h04** (test `4:`; GREEN). The same world as now. The answer to `course.set` with `{ via: "page" }` is 200 and its body deep-equals `{ result: { edited: false, sectors: [], sighted: ["a", "b"], amended: [], dropped: [], ordered: false } }`. In the log, the payloads of the `decision.resolved` events deep-equal `[{ decision_id: <the id of the pending set_course decision read before the set>, outcome: "set", via: "page" }]`.
- **h05** (test `5:`; GREEN). The same world as now. Read the snapshot's `course_line` first: it is `a course is ready for you: 2 new prospects (nexus course show)`. `course.show` answers 200; `Object.keys` of its result deep-equals `["text"]`; the text's first line is that course line and the text starts with `<that line>\n\nCOURSE: PLOTTED\n`. The edited text (as now: the block of `a` removed, `Builds on: a` → `Builds on: none`) does not include `PROSPECT a` and includes `=== PROSPECT b ===`. `course.set` with it answers 200 and its body deep-equals `{ result: { edited: true, sectors: [], sighted: ["b"], amended: [], dropped: [], ordered: false } }`.
- **h08** (test `8:`; GREEN). One world, in this order: (a) empty galaxy, `traffic.stop` answers 200, the snapshot's `course_actions` is `[]`; `traffic.resume` answers 200 and it is `["plot_course"]`. (b) A course is plotted and waits: `["replot_course", "set_course", "discard_course"]`. (c) `traffic.stop` answers 200: the snapshot's `course_actions` is `[]`, `courseActions(x.w.g)` is `[]`, `course.status` is still `ready` and `course_line` is still `a course is ready for you: 2 new prospects (nexus course show)`. (d) `traffic.resume` answers 200: `["replot_course", "set_course", "discard_course"]` again.
- **h09** (test `9:`; GREEN). The same two worlds as now, with what they are asserted. *Stale:* both `prospect.sight` calls and `expedition.set_out` answer 200; before the set-out the snapshot's `course.status` is `ready`, `course.stale` is null and `course_actions` is `["replot_course", "set_course", "discard_course"]`; after it `courseView(g).status` is `ready`, `courseView(g).stale` is `expedition E-1 has set out since this course was plotted`, `courseActions(g)` is `["plot_course", "replot_course", "discard_course"]`, the snapshot's `course_line` is `a course is waiting but expedition E-1 has set out since this course was plotted: plot it again or discard it`, and `course.set` answers 409 with `{ error: "the course cannot be set: expedition E-1 has set out since this course was plotted — plot it again" }`. *Rejected:* `courseView(g).status` is `rejected`, its `findings` deep-equal `["prospect bad: unknown prospect 'missing'"]`, `courseActions(g)` is `["plot_course", "replot_course", "discard_course"]`, and the snapshot's `course_line` is `course rejected: prospect bad: unknown prospect 'missing'`.
- **h10** (new; GREEN; `via` is passed through by every command). Scripts by round: round 1 `courseReply({ status: "QUESTIONS", overview: null, questions: "Which market?" })`, rounds 2 and 3 the file's `reply`. In order:
  1. `course.plot` `{ text: "t" }` → 202 `{ voyageId: "galaxy/course/1" }`; wait for `course.status` `questions`; then `course_actions` is `["plot_course", "replot_course", "discard_course"]` and `course_line` is `the orchestrator has questions: Which market?`.
  2. `course.plot` `{ via: "page" }` → 202 `{ voyageId: "galaxy/course/2" }`; wait for `ready` with `course.round` 2.
  3. `course.replot` `{ note: "again", via: "conversation" }` → 202 `{ voyageId: "galaxy/course/3" }`; wait for `ready` with `course.round` 3.
  4. `course.show` `{ via: "page" }` → 200; `course.show` `{ via: "nope" }` → 400.
  5. `course.discard` `{ via: "page" }` → 200 `{ result: { discarded: true } }`.
  6. In the log: the `decision.resolved` payloads deep-equal `[{ decision_id: 1, outcome: "replotted", via: "page" }, { decision_id: 2, outcome: "replotted", via: "conversation" }, { decision_id: 3, outcome: "discarded", via: "page" }]`; the `course.set_aside` payloads deep-equal `[{ outcome: "replotted", note: "again" }, { outcome: "discarded" }]`.
- **h11** (new; GREEN; 200 when nothing flies). `startStreams([])`; write by hand a reply that came back unrecorded (see Context; the reply text is the file's `reply`). `course.plot` with `{}` answers 200 and its body deep-equals `{ result: { outcome: "plotted", voyageId: "galaxy/course/1", decisionId: 1, counts: { sighted: 2, changed: 0, dropped: 0, expedition: 0 }, notes: [] } }` (no `flew` key). Afterwards `x.w.g.db.all("voyages.courseAll").length` is 1 and the snapshot's `course.status` is `ready`.
- **h12** (new; GREEN; the fuel line). No server. Three worlds, each read with `snapshot(w.g, { ownPid: process.pid, failures: [] })` and `status(w.g)`:
  - *highways, a debrief due* (`returnedWorld` with the level `highways`): before any fuel event the snapshot's `course.debrief_due` is `E-1`, `course_actions` is `["plot_course"]` and `course_line` is `""`. After the pool is made dry: the snapshot's `course_line` is `waiting on fake fuel`; `status(w.g).course_line` is `""`; reading the snapshot wrote nothing (`w.g.db.get("events.maxId").id` is the same before and after the read).
  - *roundabout, a debrief due* (`returnedWorld` with the level `roundabout`), pool dry: the snapshot's and the status's `course_line` are both `expedition E-1 has returned: plot a course when you like`.
  - *highways, no debrief due* (`worldWithStreams([], (c) => { c.automation.level = "highways"; })` from `tests/fixtures/waterfall.mjs`), pool dry: the snapshot's `course_line` is `""`.

### Behavioral criteria — `tests/cli/course.test.mjs`

- **c02** (test `2:`; GREEN). One world, in this order:
  1. A file holding `"\uFEFFfrom file\r\nsecond line\r\n"`; `course plot --file <it>` exits 0; the one `course.requested` event's `payload.text` is `from file\nsecond line`.
  2. `course plot --note x --file <it>`: exit 2, stdout `""`, stderr exactly `give --note or --file, not both\n`.
  3. An empty file, and a file holding `" \r\n "`: each `course plot --file <path>` exits 2 with stderr exactly `<path> is empty\n` (the path as given).
  4. `course plot --refuel` and `course replot --note n --refuel`: each exits 2 with stderr exactly `a course never refuels\n`.
  5. After all of it the log still holds exactly one `course.requested` event.
- **c03** (test `3:`; GREEN). *Rejected* (the reply as now): the first `course plot` exits 2 and its stdout is exactly `course rejected:\n  - prospect bad: unknown prospect 'missing'\n`; the same plot again exits 2 and its stdout is exactly `course rejected:\n  - prospect bad: unknown prospect 'missing'\na decision is open on the galaxy\n`. *Questions* (the reply as now): exit 2, stdout exactly `the orchestrator has questions:\n  - Which market?\na decision is open on the galaxy\n`.
- **c07** (test `7:`; GREEN). The same world as now. `course replot` without `--note`: exit 2, stderr exactly `missing --note\n`. With `--note again`: exit 0, stdout exactly `course plotted: 2 new prospects, an expedition of 2 — waiting for you (nexus course show)\n`. `course discard`: exit 0, stdout exactly `course discarded\n`; then plain `nexus course` exits 2 with stderr exactly `there is no course to show\n`.
- **c08** (test `8:`; GREEN). Empty galaxy: as now (no `course` anywhere in the output). While the course of `good` waits: the first line of `nexus status` is exactly `a course is ready for you: 2 new prospects, an expedition of 2 (nexus course show)`.
- **c09** (test `9:`; GREEN). `nexus unknown` exits 1; the lines of its stderr that start with `  course ` deep-equal, in this order: `  course plot [--note <text> | --file <path>] [--provider <p>] [--override] [--quiet]`, `  course replot --note <text> [--provider <p>] [--override] [--quiet]`, `  course set [--file <path>]`, `  course discard`, `  course show [--out <path>]`.
- **c10** (new; GREEN; a file that cannot be read). One world, `<missing>` a path that does not exist. `course plot --file <missing> --provider fake --quiet`: exit 2, stdout `""`, stderr exactly `cannot read <missing>\n`, and the log holds no `course.requested` event. Then the course of `good` is plotted. `course set --file <missing>`: exit 2, stderr exactly `cannot read <missing>\n`; the first line of `nexus status` is still `a course is ready for you: 2 new prospects, an expedition of 2 (nexus course show)`.
- **c11** (new; GREEN; exit codes of a flight that did not plot). Two worlds, the scripts under Context. *Failed:* `course plot --provider fake --quiet` exits 1, stdout exactly `plotting the course failed: backend_failure\n`, and the first line of `nexus status` is `plotting the course failed: backend_failure`. *The wall:* exits 2, stdout exactly `out of fuel — plot it again after the reset\n`.
- **c12** (new; GREEN; `courseLines`, called directly from `dist/cli/format.js`). With `counts` written `[sighted, changed, dropped, expedition]`, every result having `voyageId: "v"`, and `decisionId: 1`, `notes: []`, `flew: true` for a plotted result unless said otherwise, each of these deep-equals:
  | Result | Lines |
  |---|---|
  | plotted `[2, 3, 1, 2]` | `["course plotted: 2 new prospects, 3 changed, 1 dropped, an expedition of 2 — waiting for you (nexus course show)"]` |
  | plotted `[1, 0, 0, 0]` | `["course plotted: 1 new prospect — waiting for you (nexus course show)"]` |
  | plotted `[0, 1, 0, 0]` | `["course plotted: 1 changed — waiting for you (nexus course show)"]` |
  | plotted `[0, 0, 2, 0]` | `["course plotted: 2 dropped — waiting for you (nexus course show)"]` |
  | plotted `[0, 0, 0, 1]` | `["course plotted: an expedition of 1 — waiting for you (nexus course show)"]` |
  | plotted `[0, 0, 0, 0]` | `["course plotted — waiting for you (nexus course show)"]` |
  | plotted `[2, 0, 0, 2]`, no `flew` key | `["record finished, nothing flew: course plotted: 2 new prospects, an expedition of 2 — waiting for you (nexus course show)"]` |
  | plotted `[0, 0, 0, 0]`, `flew: false` | `["record finished, nothing flew: course plotted — waiting for you (nexus course show)"]` |
  | plotted `[1, 0, 0, 0]`, `notes: ["n1", "n2"]` | `["course plotted: 1 new prospect — waiting for you (nexus course show)", "the orchestrator also noted:", "  - n1", "  - n2"]` |
  | rejected, kind `check`, findings `["f1", "f2"]`, `decisionId: null` | `["course rejected:", "  - f1", "  - f2"]` |
  | rejected, kind `check`, findings `["f1"]`, `decisionId: 7` | `["course rejected:", "  - f1", "a decision is open on the galaxy"]` |
  | rejected, kind `questions`, findings `["q1"]`, `decisionId: 3` | `["the orchestrator has questions:", "  - q1", "a decision is open on the galaxy"]` |
  | `tree_question`, `decisionId: 12` | `["the course is back; answer the main-tree question first: nexus decision answer 12 --mine \| --not-mine"]` |
  | `out_of_fuel`, reason `out_of_fuel` | `["out of fuel — plot it again after the reset"]` |
  | `recalled`, reason `recalled` | `["recalled: a ground stop covers all traffic"]` |
  | `failed`, reason `backend_failure` | `["plotting the course failed: backend_failure"]` |

  (In the `tree_question` row the line holds a plain `|` between `--mine` and `--not-mine`; the backslash is this table's.)
- **c13** (new; GREEN; `courseSetLine`, called directly). With the base `{ edited: false, sectors: [], sighted: [], amended: [], dropped: [], ordered: false }` and only the named keys changed:
  | Result | Line |
  |---|---|
  | the base | `course set: nothing changed` |
  | `edited: true` | `course set: nothing changed` |
  | `sectors: ["s"]` | `course set: 1 sector` |
  | `sighted: ["a"]` | `course set: 1 prospect sighted` |
  | `edited: true`, `sighted: ["a", "b"]` | `course set as edited: 2 prospects sighted` |
  | `amended: ["a"]` | `course set: 1 amended` |
  | `dropped: ["a", "b"]` | `course set: 2 dropped` |
  | `ordered: true` | `course set: the frontier reordered` |
  | `ordered: true`, `expedition: { id: "E-1", prospects: ["a"] }` | `course set: the frontier reordered; expedition E-1 set out with a` |
  | `sectors: ["s", "t"]`, `sighted: ["a"]`, `amended: ["b", "c"]`, `dropped: ["d"]`, `ordered: true`, `expedition: { id: "E-1", prospects: ["a", "b"] }` | `course set: 2 sectors, 1 prospect sighted, 2 amended, 1 dropped, the frontier reordered; expedition E-1 set out with a, b` |
- **c14** (new; **RED now**; a course that only sends an expedition). Directly: the base with `expedition: { id: "E-1", prospects: ["a", "b"] }` gives `course set: expedition E-1 set out with a, b`; with `edited: true` and `expedition: { id: "E-2", prospects: ["a"] }` it gives `course set as edited: expedition E-2 set out with a`. In the terminal, one world: `prospect sight a --title A --purpose pa` and `prospect sight b --title B --purpose pb` exit 0; `course plot` for the reply `courseReply({ expedition: { prospects: ["a", "b"], why: "go" } })` exits 0 with stdout exactly `course plotted: an expedition of 2 — waiting for you (nexus course show)\n`; `course set` exits 0 with stdout exactly `course set: expedition E-1 set out with a, b\n`. (Today the three lines read `course set: ; expedition …`.)
- **c15** (new; GREEN; the course line comes before the expedition's). One world: `a` and `b` sighted as in c14; the same expedition-only course plotted; the first line of `nexus status` is exactly `a course is ready for you: an expedition of 2 (nexus course show)`. Then `expedition set-out a b` exits 0, and the first two lines of `nexus status` are exactly `a course is waiting but expedition E-1 has set out since this course was plotted: plot it again or discard it` and `expedition E-1: 0 of 2 landed`.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Any source change other than `courseSetLine`. A GREEN test that fails against the source is reported, not worked round.
- Retitling or rewriting the eight tests named under Do NOT touch.
- New fixtures or helpers outside the two test files.
- The usage text, `courseLines`, the HTTP table, the snapshot and the status: accepted as they stand.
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
