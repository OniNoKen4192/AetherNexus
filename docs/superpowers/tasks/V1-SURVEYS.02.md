# TASK: plan-role-in-the-adapters

## Meta
- **Task ID**: V1-SURVEYS.02
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: V1-SURVEYS.03
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Every provider adapter can fly a job of role `plan`: read-only, with no shell, bringing back a `SurveyReport` (a status line and the raw reply). The fake provider answers such a job from a script that holds the reply text, with the stream id filled in.

## Context
Nexus is gaining survey ships (design: `docs/superpowers/specs/2026-11-29-v1-planning-design.md` §4.1, §4.2, §8). A survey ship reads a planet's code and replies with task specs as plain text; the server parses that text elsewhere (another task). This task only teaches the three adapters the new role. Nothing launches a `plan` voyage yet, so `dispatch.ts` and the server are not touched; the other two roles must behave exactly as today. A survey ship must not be able to write or run a shell: on the Claude SDK that is the tool allowlist, on Codex the `read-only` sandbox. The spec lists two statuses for `SurveyReport`; this plan adds `null` for "the reply has no status line". "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary rule enforced by `tests/wording.test.mjs`: the words `freighter` and `carrier` may appear only inside catalogue data. Do not use them anywhere in this task.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/providers/plan-role.test.mjs` | create | all behavioral criteria |
| `tests/fixtures/scripts/survey.json` | create | the shipped default survey script, see Interfaces |
| `src/providers/adapter.ts` | modify | `Role`, `SurveyReport`, `parseSurveyReport`, the `done` report union |
| `src/providers/claude-sdk/index.ts` | modify | tools for `plan`, report parsing, `roles` |
| `src/providers/codex-mcp/index.ts` | modify | sandbox, model and report for `plan`, `roles` |
| `src/providers/fake/index.ts` | modify | script pick and `done.survey` for `plan`, `roles` |
| `src/providers/index.ts` | modify | only the `roles` list of `placeholder` |

### Do NOT touch
- `src/providers/claude-sdk/gate-hook.ts`, `src/providers/codex-mcp/fuel.ts` — read them, do not change them
- `src/config/**`, `src/server/limiter/**`, `src/core/**` — owned by task V1-SURVEYS.03 (already landed: `roles.plan` exists in the config and the limiter accepts role `plan`)
- `src/db/**`, `src/core/transitions.ts` — owned by task 1; `src/validate/**` — task 4; `src/server/dispatch.ts`, `src/server/limiter/wall.ts` — task 5
- `src/server/**`, `src/cli/**`, `web/**`, `prompts/**` — owned by tasks 6 to 12
- Existing tests under `tests/providers/` and existing scripts under `tests/fixtures/scripts/` — they must keep passing unchanged
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, in `src/providers/adapter.ts` (current code):

```ts
export type Role = "implement" | "review";
export type ImplementReport = { status: "IMPLEMENTED" | "IMPLEMENTED_WITH_DEVIATIONS" | "BLOCKED" | "BACKEND_FAILURE" | "RATE_LIMITED"; files_changed?: string[]; test_output?: string; deviations?: string; blocked_reason?: string; raw: string };
export type ReviewReport = { verdict: "APPROVE" | "FIX" | "REJECT"; reasoning: string; delta_spec?: string; raw: string };
// AgentEvent member:
//   | { kind: "done"; ts: string; data: { report: ImplementReport | ReviewReport; session_id?: string } }
export type Job = { voyageId: string; role: Role; specPath: string; specText: string; prompt: string; round: number; deltaSpec?: string; auditJson?: string; previousSessionId?: string; model?: string };
export type DispatchCtx = { cwd: string; touch: string[]; timeoutMs: number; signal: AbortSignal };
export interface ProviderAdapter { readonly id: string; readonly roles: Role[]; dispatch(job: Job, ctx: DispatchCtx): AsyncIterable<AgentEvent>; classify(err: unknown): ErrorClass; completeText?: TextCompletion; }
```

Produced, in `src/providers/adapter.ts`:

```ts
export type Role = "implement" | "review" | "plan";
export type SurveyReport = { status: "CHARTED" | "CONCERNS" | null; raw: string };
// done.data.report becomes: ImplementReport | ReviewReport | SurveyReport
/** The status of a survey reply: the first line that is exactly `SURVEY: CHARTED` or `SURVEY: CONCERNS`
 *  (spaces or tabs allowed after the colon and at the line end; CRLF counts as a line end). None -> null.
 *  `raw` is the input, unchanged. */
export function parseSurveyReport(text: string): SurveyReport;
```
`Job.specPath` and `Job.specText` stay required strings; a plan job passes `""` for both.

Every adapter's `roles` (Claude SDK, Codex, fake, and `placeholder` in `src/providers/index.ts`) becomes `["implement", "review", "plan"]`.

Claude SDK (`src/providers/claude-sdk/index.ts`), existing:

```ts
const TOOLS: Record<Role, string[]> = { implement: [...], review: ["Read", "Grep", "Glob", "Bash"] };
export function mapMessage(m: SDKMessage, role: Role): AgentEvent[];   // a "result"/"success" message yields usage + done
export function createClaudeAdapter(id: string, cfg: ProviderConfig, deps: { query?: QueryFn } = {}): ProviderAdapter;
```
Change: `TOOLS.plan = ["Read", "Grep", "Glob"]` (it flows into `options.tools` and `options.allowedTools` as today); for role `plan`, `mapMessage` parses a success result with `parseSurveyReport`. Nothing else about `options` changes.

Codex (`src/providers/codex-mcp/index.ts`), existing:

```ts
const sandboxFor = (job: Job): string => (job.role === "review" ? "read-only" : "workspace-write");
export function buildCodexArgs(job: Job, ctx: DispatchCtx, schema: unknown, cfg?: ProviderConfig): Record<string, unknown>;
```
Change, for `job.role === "plan"` only: sandbox `"read-only"`; the `model` argument is `job.model` when set and absent otherwise (the spec's Model hint and `cfg.models.default` are not consulted); `previousSessionId` is ignored (always the `codex` tool with `cwd`, `sandbox`, `approval-policy`, never `codex-reply`); `dispatch` emits no `file_changed` events and reports `parseSurveyReport(body)`. Roles `implement` and `review` build exactly the arguments they build today.

Fake (`src/providers/fake/index.ts`), existing:

```ts
export type FakeScript = { name: string; role: Role; steps: FakeStep[]; rounds?: Record<string, string>; providers?: Record<string, string> };
// FakeStep "done": { done: { status?; verdict?; reasoning?; delta_spec? } }
export function createFakeAdapter(scriptsDir: string, opts: { id?: string; pick?: (job: Job) => string } = {}): ProviderAdapter;
```
Change:
- The `done` step gains `survey?: string`.
- Default script pick for `job.role === "plan"` (when `opts.pick` is not given): the first `FAKE-SCRIPT: <name>` in the prompt; else `survey-<stream>` when `<scriptsDir>/survey-<stream>.json` exists; else `survey`. `<stream>` is the first capture of `/^SURVEY OF STREAM:[ \t]*(\S+)/m` in `job.prompt`, or the literal `stream` when no such line exists. The pick for the other two roles is unchanged.
- `providers` and `rounds` redirects work for a plan script as for any other.
- For a plan job the `done` step yields `{ kind: "done", data: { report: parseSurveyReport(text), session_id: "fake-<voyageId>" } }`, where `text` is `done.survey ?? ""` with every `{{stream}}` replaced by `<stream>`.

`tests/fixtures/scripts/survey.json`: `{ "name": "survey", "role": "plan", "steps": [ { "usage": { ... } }, { "done": { "survey": "<reply>" } } ] }`. The reply, once `{{stream}}` is filled in, is exactly this shape (each `===` marker alone on its line):

```text
SURVEY: CHARTED

=== OVERVIEW ===
<two or three sentences>

=== SPEC {{stream}}.01 ===
# TASK: charted-file

## Meta
- **Task ID**: {{stream}}.01
- **Parent plan**: none
- **Depends on**: none
- **Estimated scope**: S

## Objective
<one sentence>

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `src/{{stream}}/charted.js` | create | the charted file |

### Do NOT touch
- everything else

## Acceptance
**Test command (must exit 0):**
```bash
node -e "process.exit(0)"
```

## Report Format
STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED
=== END SPEC ===
```
No `Model hint` line in that spec.

## Constraints
- Node ≥ 22.13, TypeScript (strict, `exactOptionalPropertyTypes`-style spreads as the files already use), ES modules; tests are `node --test` files in `.mjs` that import from `dist/` (see `tests/providers/fake.test.mjs`, `tests/providers/claude-sdk.test.mjs`, `tests/providers/codex-mcp.test.mjs` for the patterns, including how a fake `query` and a fake MCP client are injected). `npm test` builds first.
- No new dependencies. No real provider is called by any test (`tests/guard.mjs`).
- `parseSurveyReport` is pure.
- The build must stay type-clean: adding `"plan"` to `Role` makes `Record<Role, …>` tables and `roles` literals elsewhere in `src/providers/` incomplete; fix those inside the Touch list. If the build then fails in a file outside the Touch list, STOP and report BLOCKED with the compiler output.
- Behaviour for roles `implement` and `review` is unchanged in all three adapters.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/providers/*.test.mjs"
```
The first Touch entry creates the new test file; the command also runs the existing provider tests, which must stay green.

**Behavioral criteria** (each covered by a named test in `tests/providers/plan-role.test.mjs`):
1. `parseSurveyReport`: `"SURVEY: CHARTED\n…"` → `CHARTED`; `"…\r\nSURVEY: CONCERNS\r\n…"` → `CONCERNS`; `"SURVEY: MAYBE"` → `null`; a text with no such line → `null`; `"prefix SURVEY: CHARTED"` (not at line start) → `null`; `raw` is always the input unchanged.
2. Claude SDK, with an injected `query`: a job of role `plan` is run with `options.tools` and `options.allowedTools` deep-equal to `["Read","Grep","Glob"]` and `options.cwd` equal to the ctx cwd; a success result whose text starts `SURVEY: CHARTED` yields a `done` event whose report is `{ status: "CHARTED", raw: <that text> }`.
3. Claude SDK: a job of role `review` still gets `["Read","Grep","Glob","Bash"]`.
4. Codex: `buildCodexArgs({ role: "plan", model: "m1", specText: "- **Model hint**: sol", … }, ctx, schema, { adapter: "codex-mcp", models: { sol: "x", default: "y" } })` has `sandbox: "read-only"` and `model: "m1"`; the same job without `model` has no `model` key; with `previousSessionId` set it still has `cwd` and `sandbox` and no `threadId`.
5. Codex: with an injected client whose tool result text starts `SURVEY: CONCERNS`, a plan dispatch ends with a `done` whose report status is `CONCERNS` and emits no `file_changed` event.
6. Fake: a plan job whose prompt starts `SURVEY OF STREAM: b` and names no script runs `tests/fixtures/scripts/survey.json`; the report's `raw` contains `=== SPEC b.01 ===` and `src/b/charted.js`, contains no `{{stream}}`, and its status is `CHARTED`.
7. Fake: with a scripts folder that also holds `survey-b.json`, the same job runs that file; with `FAKE-SCRIPT: other` in the prompt it runs `other.json` whatever else exists.
8. Fake: a plan script with `"rounds": { "2": "<name>" }` runs `<name>` for a job with `round: 2`.
9. Every adapter built by `buildAdapters(DEFAULT_CONFIG-like config, …)` lists `plan` in `roles`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
It builds the whole tree, so a compile break anywhere shows here. Do not run a bare `npm test`: one full-suite run fills this machine for six to eight minutes, so the controller runs it once per task at review, alone.

## Out of Scope
- Do not parse the reply's blocks or check its specs (task 4 does).
- Do not launch a voyage, touch the server, the config, the limiter or the catalogue.
- Do not change how Codex picks a model for `implement` or `review` jobs.
- Do not update documentation (handled in task 13).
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

## Amendments

### A1 — 2026-12-02 — accepted deviation
- **Original sha256**: 9d3002904cfcf8e8ef31204beb69f52dc9ac2b63fdbbda465b12be32fcba533b
- **Verdict ref**: FIX (round 0 review), task V1-SURVEYS.02, lanes-reviewer
- **Deviation**: The criterion 3 test ("Claude review retains Bash in its tool list") asserts `options.tools` for a review job and does not also assert `options.allowedTools`.
- **Reason accepted**: Criterion 3 does not name an option. `options.tools` is the strict allowlist, and `options.allowedTools` for a review job is already asserted by the pre-existing, unmodified test in `tests/providers/claude-sdk.test.mjs` (line 125), which the acceptance command runs.
- **Affected paths**: `tests/providers/plan-role.test.mjs`
- **Acceptance criteria**: unchanged
