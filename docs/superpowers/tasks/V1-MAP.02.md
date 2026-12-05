# TASK: adapters-map-role

## Meta
- **Task ID**: V1-MAP.02
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: V1-MAP.03
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Every provider adapter can fly a job of role `map`: read-only, exactly as it flies a `plan` job, bringing back a `MapReport` (the status line of the reply and the raw text). The fake provider answers a map job from a scripted reply, chosen by the system the prompt names.

## Context
Nexus is gaining the map (design: `docs/superpowers/specs/2026-12-04-v1-map-design.md` §3, §5.1, §5.3): the orchestrator at Fleet HQ draws a map of streams for a system. A drawing is a voyage of role `map`; the model reads the code and replies in plain text with markers. This task teaches the adapters the role and nothing else: no voyage is launched here (tasks 05 and 08 do that). The role `plan` (a survey) was added the same way one piece ago, and `map` copies it in every adapter: same tools, same sandbox, same model rule, same "no session resume". The full reply is parsed later by `src/validate/map-check.ts` (already in the tree, do not change it); the adapter's `parseMapReport` only reads the status line. `roles.map` exists in the config since V1-MAP.03, so widening `Role` compiles. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary: the orchestrator **draws** a map. In anything a person reads (messages, test names, comments) do not say that a map is surveyed, charted or planned. The words `freighter` and `carrier` may appear only as hull or formation names of the existing catalogue entries (`tests/wording.test.mjs`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/providers/map-role.test.mjs` | create | criteria 1–9 |
| `tests/fixtures/scripts/map.json` | create | the fake provider's default map reply |
| `src/providers/adapter.ts` | modify | `Role`, `MapReport`, `parseMapReport`, the `done` event's report type |
| `src/providers/claude-sdk/index.ts` | modify | tools for `map`; report parser; `roles` |
| `src/providers/codex-mcp/index.ts` | modify | `map` wherever `plan` is special-cased; `roles` |
| `src/providers/fake/index.ts` | modify | script choice and the `done` step for `map`; `roles` |
| `src/providers/index.ts` | modify | only the `placeholder` adapter's `roles` list gains `"map"` |
| `src/server/limiter/limiter.ts` | modify | only the two parameter types: `Role \| "plan" \| "map"` becomes `Role` (optional tidy; leave it if you prefer) |

### Do NOT touch
- `src/validate/map-check.ts`, `tests/fixtures/map.mjs`, `tests/validate/**` — landed, read only
- `src/providers/claude-sdk/gate-hook.ts` — security-routed
- `src/server/dispatch.ts`, `src/server/limiter/wall.ts` — owned by task V1-MAP.05
- `src/config/schema.ts` — landed with V1-MAP.03
- `src/server/commands/**`, `src/server/scheduler/**`, `src/server/http/**`, `src/cli/**`, `web/**`, `prompts/**` — owned by tasks 06–11
- `tests/fixtures/scripts/survey.json` and every other existing script
- Existing tests. They must keep passing unchanged. If an existing test fails because it lists every role of an adapter or exhausts `Role`, STOP and report BLOCKED naming the file and line.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file (for example the compiler names a file outside `src/providers/` that no longer type-checks), STOP and report BLOCKED with the compiler output.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, in `src/providers/adapter.ts` (current code):

```ts
export type Role = "implement" | "review" | "plan";
export type SurveyReport = { status: "CHARTED" | "CONCERNS" | null; raw: string };
export type AgentEvent =
  // …
  | { kind: "done"; ts: string; data: { report: ImplementReport | ReviewReport | SurveyReport; session_id?: string } }
  // …
export type Job = { voyageId: string; role: Role; specPath: string; specText: string; prompt: string; round: number; deltaSpec?: string; auditJson?: string; previousSessionId?: string; model?: string };
export interface ProviderAdapter { readonly id: string; readonly roles: Role[]; dispatch(job: Job, ctx: DispatchCtx): AsyncIterable<AgentEvent>; /* … */ }
export function parseSurveyReport(text: string): SurveyReport;
//   const status = /^SURVEY:[ \t]*(CHARTED|CONCERNS)[ \t]*\r?$/m.exec(text)?.[1] …; return { status: status ?? null, raw: text };
```

Produced, in `src/providers/adapter.ts`:

```ts
export type Role = "implement" | "review" | "plan" | "map";
export type MapReport = { status: "DRAWN" | "QUESTIONS" | null; raw: string };
// done event: data.report: ImplementReport | ReviewReport | SurveyReport | MapReport
/** The status of a map reply: the first line that is exactly `MAP: DRAWN` or `MAP: QUESTIONS` (spaces or tabs allowed
 *  after the colon and at the line end; CRLF counts as a line end). None -> null. `raw` is the input, unchanged. */
export function parseMapReport(text: string): MapReport;
```
A map job passes `""` for `Job.specPath` and `Job.specText`, as a survey job does.

Existing role handling to mirror (current code; `map` is treated exactly as `plan` at each of these places):

```ts
// src/providers/claude-sdk/index.ts
const TOOLS: Record<Role, string[]> = { implement: [...], review: ["Read", "Grep", "Glob", "Bash"], plan: ["Read", "Grep", "Glob"] };
const report = role === "review" ? parseReviewReport(raw) : role === "plan" ? parseSurveyReport(raw) : parseImplementReport(raw);
id, roles: ["implement", "review", "plan"],

// src/providers/codex-mcp/index.ts
const sandboxFor = (job: Job): string => (job.role === "implement" ? "workspace-write" : "read-only");
if (job.role !== "plan" && job.previousSessionId) return dropUnknown({ prompt: job.prompt, threadId: job.previousSessionId }, schema);
if (job.role === "plan") return dropUnknown({ prompt: job.prompt, cwd: ctx.cwd, sandbox: sandboxFor(job), "approval-policy": "never", ...(job.model !== undefined ? { model: job.model } : {}) }, schema);
const tool = job.role !== "plan" && job.previousSessionId ? "codex-reply" : "codex";
const threadId = reported ?? (job.role === "plan" ? undefined : job.previousSessionId);
if (job.role !== "plan") { /* file_changed events from git status */ }
const report = job.role === "review" ? parseReviewReport(body) : job.role === "plan" ? parseSurveyReport(body) : parseImplementReport(body);
id, roles: ["implement", "review", "plan"],

// src/providers/fake/index.ts
export type FakeStep = … | { done: { status?: …; verdict?: …; reasoning?: string; delta_spec?: string; survey?: string } } | …;
const streamOf = (job: Job): string => job.prompt.match(/^SURVEY OF STREAM:[ \t]*(\S+)/m)?.[1] ?? "stream";
// pick: for role "plan": names[0] (a FAKE-SCRIPT: in the prompt) ?? `survey-<stream>` when that file exists ?? "survey"
// done: job.role === "plan" ? parseSurveyReport((d.survey ?? "").replaceAll("{{stream}}", streamOf(job))) : …
id: opts.id ?? "fake", roles: ["implement", "review", "plan"],
```

Produced:
- **Claude SDK**: `TOOLS.map` is `["Read", "Grep", "Glob"]`; a `map` job's report is `parseMapReport(raw)`; `roles` gains `"map"`. Whatever else the adapter does for `plan` and not for `implement` (options, settings, resume) it does for `map` too.
- **Codex**: at every place above `map` behaves as `plan`: sandbox `read-only`; args built from `job.model` only (never from the spec's Model hint or `cfg.models`); `previousSessionId` ignored (tool `codex`, no `threadId`); no `file_changed` events; report `parseMapReport(body)`; `roles` gains `"map"`.
- **Placeholder** (`src/providers/index.ts`): its `roles` list gains `"map"`; nothing else in that file changes.
- **Fake**: `roles` gains `"map"`. `FakeStep`'s `done` gains `map?: string`. For `job.role === "map"`:
  - the system id is read from the prompt: `/^MAP OF SYSTEM:[ \t]*(\S+)/m`, or `"system"` when the line is missing;
  - the script picked is: the first `FAKE-SCRIPT:` name in the prompt; else `map-<system-id>` when `<scriptsDir>/map-<system-id>.json` exists; else `map`;
  - `rounds` and `providers` redirects apply as for every role;
  - the `done` step yields `parseMapReport((d.map ?? "").replaceAll("{{system}}", <system id>))`.
- **`tests/fixtures/scripts/map.json`**: `{ "name": "map", "role": "map", "steps": [ { "usage": { "input_tokens": 10, "output_tokens": 20 } }, { "done": { "map": <reply> } } ] }`, where `<reply>` is this text (newlines as `\n` in the JSON string):

```text
MAP: DRAWN

=== OVERVIEW ===
One stream is enough for {{system}}: the work fits in one folder.

=== STREAM core ===
Mission:
Build the core module.

Territory:
- src/core/**

Depends on: none

Provides:
nothing
=== END STREAM ===

=== QUESTIONS ===
```

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first.
- Follow `tests/providers/plan-role.test.mjs` test for test: it shows how to capture the Claude SDK's `options`, how to call `buildCodexArgs`, how to drive a Codex dispatch against a stub client, and how to run the fake adapter with a scripts folder. The new file is that file's shape for `map`.
- The reply in `map.json` must parse cleanly: `parseMap` from `dist/validate/map-check.js` gives status `DRAWN`, one stream `core` and no findings (criterion 6 asserts it).
- No new dependencies. No real provider is called by any test.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/providers/*.test.mjs"
```
The first Touch entry creates the new test file; the command also runs the existing adapter tests.

**Behavioral criteria** (each covered by a named test in `tests/providers/map-role.test.mjs`):
1. `parseMapReport` returns `DRAWN` for `MAP: DRAWN`, `QUESTIONS` for `MAP: QUESTIONS`, reads a CRLF reply, takes the first status line when there are two, and returns `null` for `MAP: MAYBE`, for `  MAP: DRAWN` inside other text on the same line (`x MAP: DRAWN`), and for a text with no such line; `raw` is the input unchanged in every case.
2. The Claude SDK adapter gives a `map` job the tools `Read`, `Grep`, `Glob` and nothing else (both the tool list and the allowed-tools list it passes, whichever the adapter sets for `plan`), and a successful result whose text starts `MAP: DRAWN` yields a `done` event whose report is `{ status: "DRAWN", raw: <the text> }`.
3. A Claude `review` job still has `Bash` in its tool list.
4. Codex args for a `map` job: `sandbox` is `read-only`; `model` is present only when `job.model` is given and equals it (a `cfg.models.default` is not used); with `previousSessionId` set the args still carry `prompt` and `cwd` and no `threadId`.
5. A Codex `map` dispatch against a stub client calls the tool `codex`, yields a `done` with `status: "QUESTIONS"` for a reply saying so, and yields no `file_changed` event even when the working directory has uncommitted files.
6. The fake provider answers a map job with no script named from `map.json`: `done.report.status` is `DRAWN`, `{{system}}` in the reply is replaced by the system id from the prompt's `MAP OF SYSTEM: <id>` line (and by `system` when the prompt has no such line), and `parseMap(report.raw)` gives one stream `core` with territory `["src/core/**"]` and no findings.
7. With `map-<system-id>.json` in the scripts folder the fake provider prefers it to `map.json`; a `FAKE-SCRIPT: <name>` in the prompt wins over both; a `map-<other-id>.json` is not used for this system.
8. A script's `rounds` redirect sends a second drawing (`job.round === 2`) to another script.
9. Every adapter built by `buildAdapters` from a config with a Claude, a Codex and a fake provider lists the role `map`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree, so it proves the wider `Role` compiles everywhere. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not launch, record or store any voyage; do not touch `runVoyage`.
- Do not write `prompts/map.md` (task 08) or change `prompts/plan.md`.
- Do not parse the map beyond its status line in an adapter.
- Do not change how `plan`, `review` or `implement` jobs run.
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
