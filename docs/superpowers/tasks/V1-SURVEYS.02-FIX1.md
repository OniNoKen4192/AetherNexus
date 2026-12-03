# TASK: plan-role-tests-prove-their-criteria

## Meta
- **Task ID**: V1-SURVEYS.02-FIX1
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: S
- **Model hint**: sol

## Objective
`tests/providers/plan-role.test.mjs` passes even when the code is wrong in two ways, and misses one literal case:
1. A fake adapter that prefers `survey.json` over `survey-<stream>.json` passes the whole file, because no test puts both scripts in one folder.
2. "emits no `file_changed`" for a Codex plan dispatch is asserted in `process.cwd()`. In a clean checkout `git status` is empty, so the assertion holds even if the adapter did report changed files.
3. Criterion 1's literal input `"…\r\nSURVEY: CONCERNS\r\n…"` is not tested.

After this task, three added tests make each of these fail when the behaviour is wrong.

## Context
Round 0 of V1-SURVEYS.02 is committed in this worktree and was reviewed: the implementation in `src/providers/` is correct and must not change. Only the test file is weak. The reviewer confirmed weakness 1 by mutation (reversed precedence passes today's tests) and weakness 2 with a clean temp repository (a `review` dispatch, which does report changed files, emits none there). The existing nine tests in the file are fine and stay exactly as they are; this task only adds tests. "Affected workflow IDs" is none because the project has no `review_suite` block.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/providers/plan-role.test.mjs` | modify | add three tests (and any imports they need); change nothing else |

### Do NOT touch
- Everything under `src/` — the implementation is approved as it stands
- `tests/fixtures/scripts/survey.json` and every other fixture script
- `tests/helpers.mjs` and every other test file (import from them, do not edit them)
- The nine existing tests in `tests/providers/plan-role.test.mjs`: do not edit, rename, weaken or remove them
- Any file not listed under Touch. If the objective seems to need another file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes
- Do not commit; leave the change uncommitted.

## Interfaces
Three new top-level `test(...)` calls with exactly these titles (the acceptance command looks for them):

```text
"parseSurveyReport reads the literal CRLF reply"
"fake plan prefers the stream script over a default survey script in the same folder"
"Codex plan emits no file_changed in a repository with uncommitted files"
```

Available to use, unchanged:

```js
// tests/helpers.mjs
makeRepo() // -> { dir, git(...args), write(relPath, text), cleanup() } : a committed temp git repository
// dist/providers/codex-mcp/index.js
createCodexAdapter(id, cfg, { makeClient: async () => client, sessionsRoot })  // sessionsRoot: a folder to read Codex session logs from
// dist/providers/fake/index.js
createFakeAdapter(scriptsDir)
```
The file already has `planJob`, `ctx`, `collect` and `writeScript`.

## Constraints
- Node `node --test`, `.mjs`, imports from `dist/` as the file already does. No new dependencies. No real provider is called.
- Temp folders and repositories are removed in a `finally` (or by `makeRepo`'s own cleanup).
- The Codex test passes `sessionsRoot` pointing at an empty temp folder, so it never reads a real Codex home.
- Do not use the words `freighter` or `carrier`.

## Acceptance

**Test commands (run both, in this order; both must exit 0):**
```bash
npm test -- "tests/providers/*.test.mjs"
```
```bash
node -e "const r=require('node:child_process').spawnSync(process.execPath,['--disable-warning=ExperimentalWarning','--import','./tests/guard.mjs','--test','--test-reporter=tap','tests/providers/plan-role.test.mjs'],{encoding:'utf8'});const need=['parseSurveyReport reads the literal CRLF reply','fake plan prefers the stream script over a default survey script in the same folder','Codex plan emits no file_changed in a repository with uncommitted files'];const miss=need.filter(t=>r.stdout.indexOf(' - '+t)<0);if(r.status||miss.length){console.error('plan-role tests failing or missing: '+miss.join('; '));process.exit(1)}console.log('delta acceptance ok')"
```
On the round 0 tree the first exits 0 and the second exits 1 (all three titles missing), confirmed by the reviewer.

**Behavioral criteria** (each covered by the named test):
1. "parseSurveyReport reads the literal CRLF reply": `parseSurveyReport("…\r\nSURVEY: CONCERNS\r\n…")` deep-equals `{ status: "CONCERNS", raw: <that same string> }`.
2. "fake plan prefers the stream script over a default survey script in the same folder": one temp scripts folder holds both `survey.json` and `survey-b.json`, with different reply texts.
   - A plan job whose prompt is `SURVEY OF STREAM: b\n` returns the `survey-b.json` reply.
   - In the same folder, a plan job whose prompt is `SURVEY OF STREAM: c\n` returns the `survey.json` reply.
3. "Codex plan emits no file_changed in a repository with uncommitted files": in a `makeRepo()` repository with one uncommitted file written before the dispatch, using an injected client:
   - Control: a `review` dispatch (tool result text `VERDICT: APPROVE\nok`) emits a `file_changed` event for that file.
   - A `plan` dispatch (tool result text starting `SURVEY: CONCERNS`) in the same repository emits no `file_changed` event and ends with a `done` whose report status is `CONCERNS`.
4. The nine existing tests in the file are byte-for-byte unchanged and still pass; the file then has 12 tests.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- Do not change anything under `src/`, including the stale comment above `sandboxFor` (noted for final review).
- Do not rewrite or "tidy" the existing nine tests, and do not add tests beyond the three named.
- Do not update documentation.
- Do not fix unrelated failing tests or lint warnings — report them instead.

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
