# TASK: course-state-fix1

## Meta
- **Task ID**: FRONTIER-COURSE.04-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.04 round 0 (committed in this same worktree by the controller)
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Three things are wrong after round 0:
1. `expeditionFacts(...).tokens` lists a provider that used nothing: a provider whose only `usage` event carries no counts comes back as `{ provider, input: 0, output: 0 }`. It must be left out.
2. `factsText` writes each overruled finding on a line of its own, so a landed prospect takes several lines. It must be one line per prospect.
3. Twelve behavioural criteria have no assertion. Each gets a test of its own (list under Acceptance).

## Context
The reviewer probed `src/server/commands/course-state.ts` on every item below and it behaved as specified, so every new course-state test is expected to pass against the code as it stands. If one fails, do not change `course-state.ts`: STOP and report BLOCKED with the failing assertion. Only `expedition-facts.ts` has defects. The Claude SDK adapter emits a `usage` event even when a message has no token counts, which is why defect 1 is reachable. The existing tests in both files stay; add to them. Both test files already have the helpers you need (`withWorld`, `launch`, `returned`, `plotted`, `body`; `finding`, `reviewed`, `landed`, `usage`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/expedition-facts.test.mjs` | modify | add tests `c01`, `d01`, `d02`; first |
| `tests/server/course-state.test.mjs` | modify | add tests `c05` … `c18`, `a01`; first |
| `src/server/commands/expedition-facts.ts` | modify | only the two defects: the `tokens` filter and `factsText`'s lines |

### Do NOT touch
- `src/server/commands/course-state.ts`, `src/db/statements.ts`.
- Every other test file and fixture (`tests/fixtures/**`, `tests/helpers.mjs`), and every file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:** `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`; `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`; `package.json`, `package-lock.json`.

## Interfaces
No signature changes. Changed behaviour in `src/server/commands/expedition-facts.ts`:
- `expeditionFacts(...).tokens`: after summing, a provider whose `input` and `output` are both 0 is left out.
- `factsText(facts)`: exactly `1 + facts.prospects.length + facts.splits.length + facts.tokens.length` lines joined by `"\n"`, no empty line, no trailing newline. A landed prospect's one line holds its title, its id, the landing date, whether the shakedown passed or the owner overruled findings, every overruled finding's title, the note, and how many notes. The wording stays yours; the text still matches no `/[a-z]_[a-z]/`.

## Constraints
- As the original spec: tests import from `dist/`, append events by hand, and every test ends with the `rebuild` / `dumpProjections` check and `w.cleanup()` (the files' `withWorld` does both).
- One `test(...)` per tag below; its title starts with the tag and a colon (`test("c07: …"`), at the start of a line. Do not merge two tags into one test.
- `courseLine` is a pure function of the view: a test may pass it a real view with fields replaced (`{ ...view, counts: … }`).
- A hand-appended `expedition.set_out` needs its prospects sighted first (`prospect.sighted` with `id`, `title`, `purpose`), and an expedition must have returned before the next sets out.
- No new dependency. Leave the work uncommitted.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const t=['tests/server/expedition-facts.test.mjs','tests/server/course-state.test.mjs'].map(f=>fs.readFileSync(f,'utf8')).join('\n').split('\n').filter(l=>l.startsWith('test(')).join('\n');const miss=['c01:','d01:','d02:','c05:','c07:','c08:','c09:','c10:','c11:','c12:','c13:','c15:','c17:','c18:','a01:'].filter(k=>t.indexOf(k)<0);if(miss.length){console.error('no test titled: '+miss.join(' '));process.exit(1)}"
```
```
npm test -- "tests/server/expedition-facts.test.mjs" "tests/server/course-state.test.mjs" "tests/db/registry.test.mjs" "tests/server/map-state.test.mjs"
```
The first fails now (no such titles). Once the tests exist, `d01` and `d02` fail until the source is fixed.

### Behavioral criteria

`tests/server/expedition-facts.test.mjs`:
- **c01**: in the world of the existing test "1-2" (or one built the same way), `assert.deepEqual(expeditionFacts(w.g, id), { … })` on the whole object: `expedition_id: w.expedition.id`, `set_out` equal to `w.g.db.get("expeditions.byId", { id }).set_out_ts`, `returned` equal to the `ts` given to the appended `expedition.returned`, and `prospects`, `splits`, `tokens` as that test expects.
- **d01**: on the landed system: provider `nil` with one `usage` event whose `data` is `{}`; provider `quiet` with a launched voyage and no `usage` event; provider `zeta` with `{ input_tokens: 3, output_tokens: 4 }` and `{ input_tokens: 10 }`. On the system of a member that was opened and then put back (`prospect.opened`, then `prospect.put_back`): provider `beta` with `{ input_tokens: 1, output_tokens: 2 }`. On the fixture's own system (`w.systemId`, no member's): provider `alpha` with any counts. `tokens` deep-equals `[{ provider: "beta", input: 1, output: 2 }, { provider: "zeta", input: 13, output: 4 }]`.
- **d02**: a returned expedition with one prospect landed with two overruled findings and a note, one put back, one split, one provider: `factsText(facts).split("\n")` has `1 + prospects + splits + tokens` entries, none empty; the one line that holds the landed prospect's title also holds both overruled titles and the note; the text matches no `/[a-z]_[a-z]/`.

`tests/server/course-state.test.mjs`:
- **c05**: an empty galaxy: `courseView` deep-equals `{ status: "none", voyage_id: null, round: 0, provider: null, course: null, facts: null, notes: [], findings: [], unrecorded: false, ended: null, stale: null, dead: false, debrief_due: null, counts: { sighted: 0, changed: 0, dropped: 0, expedition: 0 } }`; `courseLine` is `""` at `manual` and at `highways`.
- **c07**: `courseLine` of a ready, not stale view for the counts (sighted, changed, expedition): (1,0,0) `a course is ready for you: 1 new prospect (nexus course show)`; (2,0,0) `… 2 new prospects …`; (0,1,0) `… 1 changed …`; (0,0,3) `… an expedition of 3 …`; (2,3,0) `… 2 new prospects, 3 changed …`; (1,0,2) `… 1 new prospect, an expedition of 2 …`; (0,2,1) `… 2 changed, an expedition of 1 …`; (2,2,2) `… 2 new prospects, 2 changed, an expedition of 2 …`; (0,0,0) `a course is ready for you (nexus course show)`; (0,0,0) with `dropped: 4` the same bare line. Each asserted as the full string.
- **c08**: (a) E-1 sets out and returns, then a course with `expedition: null` is plotted: `stale` null. (b) E-2 sets out: `stale` still null and the line is the ready line. (c) E-2 returns: `stale` is `expedition E-2 has returned since this course was plotted` and the line `a course is waiting but expedition E-2 has returned since this course was plotted: plot it again or discard it`. (d) a second course with an expedition block is plotted (`stale` null), E-3 sets out: `stale` is `expedition E-3 has set out since this course was plotted`, the line `a course is waiting but expedition E-3 has set out since this course was plotted: plot it again or discard it`. (e) E-3 returns and E-4 sets out: `stale` names E-3's return.
- **c09**: a `course.rejected` of kind `questions` with findings `["why?", "how?"]` naming a returned voyage: status `questions`, `findings` deep-equal, `provider` `"fake"`, line `the orchestrator has questions: why?`.
- **c10**: a `course.set` naming the plotted voyage, after the `course.plotted`, with a body that differs from the plotted one and a `facts` object: status `set`; `course` deep-equals the set body; `facts` deep-equals the object; `notes` is `[]` although the plotted event had notes; `stale` null; line `""` at `manual`. Then an expedition sets out and returns: status still `set`, `debrief_due` its id, line `expedition E-1 has returned: plot a course when you like` at `manual` and `""` at `highways`.
- **c11**: plotted, then `course.set_aside { outcome: "discarded" }`: status `discarded`, `course` null, line `""`. Launch round 2: status `plotting`, `voyage_id` `galaxy/course/2`, `round` 2. `voyage.out_of_fuel` on it: status `none`, `ended` `"out_of_fuel"`.
- **c12**: plotted (round 1); launch round 2; `voyage.recalled` on it: status `ready`, `ended` `"recalled"`, `course` is round 1's body, `voyage_id` `galaxy/course/2`, `round` 2. Then `course.set_aside { outcome: "replotted" }`: status `none`, `ended` null.
- **c13**: a returned voyage with no record: `unrecorded` true; after a `course.rejected` naming it: false. A second voyage returns: true (the first one's record does not count); after a `course.set_aside`: false. A third returns: true; after a `course.plotted` naming it: false.
- **c15**: (a) nothing: `{ text: null, note: null, lastCourse: null, findings: [], questions: [], askedBy: null }`. (b) `course.requested { asked_by: "owner", text: "focus" }`, a check rejection `["F"]`, a questions rejection `["Q"]`: `text` `"focus"`, `findings` `["F"]`, `questions` `["Q"]`, `askedBy` `"owner"`. (c) then `course.plotted`: `lastCourse` is its body, `findings` and `questions` both `[]`. (d) then a `replotted` set-aside with note `"again"`, a `course.requested { asked_by: "return" }` with no text, a questions rejection `["Q2"]`: `text` still `"focus"`, `note` `"again"`, `questions` `["Q2"]`, `findings` `[]`, `askedBy` `"return"`, `lastCourse` unchanged. (e) then a `discarded` set-aside: everything as in (a). (f) a new request with text `"second"` and a plotted course, then a `course.set`: everything as in (a). Each step a whole-object `deepEqual`.
- **c17**: empty galaxy: `setCourseAside(g, "discarded", "command")` is `[]`; `setCourseAside(g, "replotted", "command")` deep-equals `[{ kind: "course.set_aside", payload: { outcome: "replotted" } }]`; with note `"   "` the same (no `note` key); with `" again "` the payload is `{ outcome: "replotted", note: "again" }`. With a plotted course and a pending galaxy decision `set_course`: `setCourseAside(g, "discarded", "conversation", "  no  ")` deep-equals `[{ kind: "course.set_aside", payload: { outcome: "discarded", note: "no" } }, { kind: "decision.resolved", payload: { decision_id: <its id>, outcome: "discarded", via: "conversation" } }]`; after appending them, `setCourseAside(g, "discarded", "command")` is `[]`.
- **c18**: no decision: `pendingGalaxyTree` is undefined. A pending `main_tree_changed` with `target_kind: "system"`, `target_id: w.systemId`: still undefined. A pending galaxy `set_course`: still undefined. A pending galaxy `main_tree_changed` opened with no `reasoning`: `{ id: <its id>, reasoning: "" }`.
- **a01** (amendment A1): `courseLine` of a view with `findings: []` is `course rejected` for `rejected`, `the orchestrator has questions` for `questions`, and `plotting the course failed: unknown` for `failed`.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Any change to `course-state.ts`, to the statement, or to the wording of `factsText` beyond what the two defects need.
- Rewriting or retitling the existing tests.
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
