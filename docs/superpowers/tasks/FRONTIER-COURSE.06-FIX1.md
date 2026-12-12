# TASK: course-set-fix1

## Meta
- **Task ID**: FRONTIER-COURSE.06-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-11-frontier-course.md
- **Depends on**: FRONTIER-COURSE.06 round 0 (its work is in this same worktree)
- **Estimated scope**: S
- **Model hint**: sol

## Objective
`setCourse` behaves as specified; its test file does not prove it. After round 0:
1. Test `1:` does not build the world its criterion states: the course's block for `keep` carries a purpose, so the amendment is not "new title only".
2. Test `4:` compares the set course's facts with a fresh reading of the expedition, not with the facts as plotted.
3. Test `9:` checks the refusal with `startsWith`; the second finding's words are not asserted.
4. Test `10:` deletes the whole expedition block instead of only `b`'s line in it, so "the rest is set" (an order and an expedition of the remaining prospect) is never run, and the result and the `course.set` payload are checked field by field.
5. Nothing runs the two things `setCourse` does under the write lock: the re-check in the first step and the rethrow round each later step.
6. The helper `refusal` in the test file is used by nothing.

## Context
The reviewer ran every recipe below against `src/server/commands/course.ts` as it stands and each one passed, so **no tag is RED against the source**: every test here is expected to pass the moment it is written correctly. If one fails, do not change `course.ts`: STOP and report BLOCKED with the failing assertion and its actual value. What fails now is only the first acceptance command (the titles do not exist yet).

Decisions the code cannot tell you:
- **The hook for "another process wrote in between".** `setCourse` reads `input.via` exactly once, after the dry run and before it opens its transaction. So an input object whose `via` is a getter stands in for another process: `{ get via() { if (firstRead) { /* write by hand here */ } return "page"; } }`. Whatever the getter writes is seen by neither the pre-write checks nor the dry run, only by the transaction. Count the reads in the test and assert the count is 1.
- The refusal of an amendment to a dropped prospect is `prospect 'keep' has been dropped`.
- `sight(w, "keep", …)` from `tests/fixtures/frontier.mjs` gives the purpose `Purpose of keep.`.
- `showCourse`'s text for the world of test `10:` ends `…=== ORDER ===\na\nb\n\n=== EXPEDITION ===\na\nb\nWhy: go\n\n=== QUESTIONS ===\n`.
- A landed prospect's title may be amended by hand, the facts of its expedition carry that title, and such an amendment does not make a waiting course stale. That is how "as plotted" is told from "read again".

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/server/course-set.test.mjs` | modify | the only file |

### Do NOT touch
- `src/server/commands/course.ts` and every other file under `src/`.
- Every other test file and every fixture (`tests/fixtures/**`, `tests/helpers.mjs`).
- Tests `2:`, `3:`, `5:`, `6:`, `7:`, `8:`, `11:`, `12:`, `13:`, `14:`, `15:` in this file: their bodies and titles stay as they are.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:** `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`; `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`; `package.json`, `package-lock.json`.

## Interfaces
No source change. Consumed as they are, all from `dist/`:
```ts
// dist/db/events.js
append(db, { kind, voyage_id?, payload })                      // one event, by hand
// dist/server/commands/frontier.js
amendProspect(g, { id, title })                                // also: addSector, closeSector, dropProspect (already imported)
// dist/server/commands/traffic.js
stopTraffic(g, { target: "galaxy", note }); stopCovering(g, {}); stopMessage(g, stop)
// dist/server/commands/course.js
setCourse(g, input); showCourse(g); plotCourse(g, {})
```

## Constraints
- Tests `1:`, `4:`, `9:` and `10:` are rewritten in place and keep their number: the new title starts with the number, a colon, a space, the tag and a colon (`test("9: r09: …"`). Tests `r16:` and `r17:` are new (`test("r16: …"`). Every `test(` starts at the start of a line. One `test(...)` per tag; never two tags in one test.
- Exact refusal words with `===`, exact event kinds in order with `deepEqual`, whole objects with `deepEqual` wherever a criterion below gives one. No `startsWith` in the six tests of this task.
- Every world ends with the file's `finish(w)` (the `rebuild` / `dumpProjections` check and `w.cleanup()`). "Writes nothing" means `maxId(w)` is as before the call.
- Remove the unused helper `refusal`. The helper `plotted` is now used (r04, r10, r16).
- Tests import from `dist/`. No new dependency. Leave the work uncommitted.

## Acceptance

### Test commands (run in this order; each must exit 0)
```
node -e "const fs=require('fs');const s=fs.readFileSync('tests/server/course-set.test.mjs','utf8');const t=s.split(/\r?\n/).filter(l=>l.startsWith('test(')).map(l=>l.slice(6));const want=['1: r01:','2:','3:','4: r04:','5:','6:','7:','8:','9: r09:','10: r10:','11:','12:','13:','14:','15:','r16:','r17:'];const miss=want.filter(k=>(t.filter(l=>l.startsWith(k)).length===1)===false);if(s.includes('function refusal('))miss.push('(the unused helper refusal is still there)');if(miss.length){console.error('missing or repeated test title: '+miss.join(' | '));process.exit(1)}"
```
```
npm test -- "tests/server/course-set.test.mjs"
```
The first fails now (`missing or repeated test title: 1: r01: | 4: r04: | 9: r09: | 10: r10: | r16: | r17: | (the unused helper refusal is still there)`). The second passes now and must pass afterwards with 17 tests.

### Behavioral criteria (`tests/server/course-set.test.mjs`)

- **r01** (test `1:`, criterion 1's world: "an amendment of `keep` (new title only)"). In the shared helper `fullReply`, the block for `keep` is `courseProspect("keep", { title: "Keep changed", purpose: null })`, so tests `1:` and `2:` both run the stated world. Test `1:` keeps every assertion it has now and adds: the `prospect.amended` event's payload deep-equals `{ id: "keep", title: "Keep changed" }`; after the set `w.g.db.get("prospects.byId", { id: "keep" }).purpose` is `"Purpose of keep."`.
- **r04** (test `4:`, criterion 4: "the debrief and the facts as plotted"). `returnedWorld`; a course with the debrief `account` is plotted; `debrief_due` is `E-1`. Take the `course.plotted` event (`plotted(w)`). Then `amendProspect(w.g, { id: "p1", title: "Renamed by hand" })`. Preconditions, asserted: `expeditionFacts(w.g, "E-1")` read now does **not** deep-equal the plotted payload's `facts`; `courseView(w.g).stale` is null. `setCourse(w.g, {})`: the first event written is `course.set`; its payload's `expedition_id` is `"E-1"`, its `debrief` is `"account"` and equals the plotted payload's, its `facts` deep-equal the plotted payload's `facts` and do not deep-equal the fresh reading. Afterwards `courseView(w.g).debrief_due` is null.
- **r09** (test `9:`, criterion 9). The same world as now. The refusal's message is exactly `the course no longer applies: prospect a: sector 's' is closed; prospect keep: prospect 'keep' has been dropped`; it writes nothing.
- **r10** (test `10:`, criterion 10). The same plot as now (`a`; `b` building on `a`; order `a, b`; an expedition of `a, b` with `Why: go`). The edited text is `showCourse`'s with three things removed and nothing else: the block of `b`, the line `b` under `=== ORDER ===`, the line `b` under `=== EXPEDITION ===`. Preconditions, asserted on the text: it does not include `PROSPECT b`; it has no line that is exactly `b`; it still includes `=== EXPEDITION ===` and `Why: go`. After `setCourse(w.g, { text })`:
  - the events written are exactly `course.set`, `decision.resolved`, `prospect.sighted`, `frontier.ordered`, `expedition.set_out`;
  - the result deep-equals `{ edited: true, sectors: [], sighted: ["a"], amended: [], dropped: [], ordered: true, expedition: { id: "E-1", prospects: ["a"] } }`;
  - the `course.set` payload deep-equals `{ voyage_id: <the plotted payload's voyage_id>, overview: "what changes", sectors: [], prospects: [{ id: "a", title: "Prospect a", purpose: "build a", buildsOn: [] }], drops: [], order: ["a"], expedition: { prospects: ["a"], why: "go" }, edited: true }`, and the event's own `voyage_id` is the same id;
  - `w.g.db.get("prospects.byId", { id: "b" })` is undefined; `expeditionView(w.g).prospects.map((p) => p.id)` deep-equals `["a"]`.
- **r16** (new; the first step asks again under the write lock). Three worlds, each on `fullWorld()`, each with the `via` getter described under Context, each asserting the getter was read once:
  - *The course was replaced.* The getter appends by hand `{ kind: "course.set_aside", payload: { outcome: "replotted" } }` and then a second `course.plotted` (`voyage_id` and payload copied from the first one, `overview: "second"`). `setCourse` refuses `no course is waiting to be set`; the events since the mark are exactly `course.set_aside`, `course.plotted`; `courseView(w.g).status` is `ready`.
  - *Another set won.* The getter calls `setCourse(w.g, {})`. The outer call refuses `no course is waiting to be set`; the events since the mark are 9, exactly one of them `course.set`.
  - *A stop was issued.* The getter calls `stopTraffic(w.g, { target: "galaxy", note: "hold" })`. With `stop = stopCovering(w.g, {})` read afterwards: the refusal's message is `stopMessage(w.g, stop)` and its `details` deep-equal `{ stop }`; the events since the mark are exactly `traffic.stopped`.
- **r17** (new; a step that refuses under the lock, and an error that is not a refusal). Two worlds:
  - *Two things changed after the dry run.* World: sector `s` added, `keep` sighted; the course sights `a` in `s` and amends `keep`'s title (as test `9:`). The getter calls `closeSector(w.g, { id: "s" })` and `dropProspect(w.g, { id: "keep" })`. `setCourse` refuses exactly `the course no longer applies: prospect a: sector 's' is closed` (one finding: the transaction stops at the first step that refuses, where the dry run would have named both); the events since the mark are exactly `sector.closed`, `prospect.dropped`; `courseView(w.g).status` is `ready`. Then `setCourse(w.g, {})` with no getter refuses with r09's two-finding message.
  - *Not a refusal.* `fullWorld()`. The getter replaces `w.g.db.get` with a function that throws one `TypeError("boom")` instance when the statement name is `sectors.byId` and calls the real method (bound to `w.g.db`) otherwise. What `setCourse` throws is that same instance (`assert.equal`), not a `Refusal`; `maxId(w)` is as before; after putting the real `get` back, `courseView(w.g).status` is `ready`. Put the real method back before `finish(w)`.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```

## Out of Scope
- Any change to `course.ts` or to any other source file. A test that fails against the source is reported, not worked round.
- Retitling or rewriting the eleven tests named under Do NOT touch.
- New fixtures or helpers outside this test file.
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
