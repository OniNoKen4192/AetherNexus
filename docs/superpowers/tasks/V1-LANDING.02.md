# TASK: adapters-shakedown-role

## Meta
- **Task ID**: V1-LANDING.02
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: V1-LANDING.03
- **Estimated scope**: M
- **Model hint**: sol

## Objective
Every provider adapter can fly a job of role `shakedown`: read-only, with a shell to look around as customs has, in a fresh session, bringing back a `ShakedownReport` (the status line of the reply and the raw text). The fake provider answers a shakedown job from a scripted reply, chosen by the system the prompt names.

## Context
Nexus is gaining the shakedown (design: `docs/superpowers/specs/2026-12-10-v1-landing-design.md` §5.3, §11): once every stream of a system has delivered, the orchestrator at Fleet HQ reads the whole system and replies in plain text with markers. That reading is a voyage of role `shakedown`. This task teaches the adapters the role and nothing else: no voyage is launched here. The role `map` was added the same way one piece ago (`tests/providers/map-role.test.mjs`), and `shakedown` copies it in every adapter with one difference: the Claude tool list is customs' (`Read`, `Grep`, `Glob`, `Bash`), not the map's, because the orchestrator may run read-only commands (`git log`, `git diff`). The full reply is parsed later by another module; the adapter's `parseShakedownReport` only reads the status line. `roles.shakedown` exists in the config since V1-LANDING.03, so widening `Role` compiles. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary for anything a person reads (messages, test names, comments): Fleet HQ **runs** a shakedown; it **passes** or **finds problems**. Never say review, inspect, audit, customs or clear for a shakedown (naming customs' tool list in a code comment is fine). The words `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/providers/shakedown-role.test.mjs` | create | criteria 1–9 |
| `tests/fixtures/scripts/shakedown.json` | create | the fake provider's default shakedown reply |
| `src/providers/adapter.ts` | modify | `Role`, `ShakedownReport`, `parseShakedownReport`, the `done` event's report type |
| `src/providers/claude-sdk/index.ts` | modify | tools for `shakedown`; report parser; `roles` |
| `src/providers/codex-exec/index.ts` | modify | `shakedown` wherever `plan` and `map` are special-cased; `roles` |
| `src/providers/fake/index.ts` | modify | script choice and the `done` step for `shakedown`; `roles` |
| `src/providers/index.ts` | modify | only the `placeholder` adapter's `roles` list gains `"shakedown"` |
| `src/server/http/commands.ts` | modify | only the role list of `config.roles` gains `"shakedown"` |
| `src/server/limiter/limiter.ts` | modify | only the two parameter types: `Role \| "plan" \| "map" \| "shakedown"` may become `Role` (optional tidy; leave it if you prefer) |

### Do NOT touch
- `src/config/schema.ts`, `src/server/commands/query.ts`, `tests/config/**`, `tests/server/limiter*.test.mjs` — landed with V1-LANDING.03
- `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/validate/**` — security-routed
- `src/server/commands/**`, `src/server/scheduler/**`, `src/cli/**`, `src/core/words.ts`, `web/**`, `prompts/**` — owned by later tasks
- `tests/fixtures/scripts/map.json`, `survey.json` and every other existing script
- Existing tests. They must keep passing unchanged. If an existing test fails because it lists every role of an adapter or exhausts `Role`, STOP and report BLOCKED naming the file and line.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file (for example the compiler names a file that no longer type-checks), STOP and report BLOCKED with the compiler output.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, in `src/providers/adapter.ts` (current code):

```ts
export type Role = "implement" | "review" | "plan" | "map";
export type MapReport = { status: "DRAWN" | "QUESTIONS" | null; raw: string };
export type AgentEvent =
  // …
  | { kind: "done"; ts: string; data: { report: ImplementReport | ReviewReport | SurveyReport | MapReport; session_id?: string } }
  // …
export type Job = { voyageId: string; role: Role; specPath: string; specText: string; prompt: string; round: number; deltaSpec?: string; auditJson?: string; previousSessionId?: string; model?: string };
export interface ProviderAdapter { readonly id: string; readonly roles: Role[]; dispatch(job: Job, ctx: DispatchCtx): AsyncIterable<AgentEvent>; /* … */ }
export function parseMapReport(text: string): MapReport;
//   const status = /^MAP:[ \t]*(DRAWN|QUESTIONS)[ \t]*\r?$/m.exec(text)?.[1] …; return { status: status ?? null, raw: text };
```

Produced, in `src/providers/adapter.ts`:

```ts
export type Role = "implement" | "review" | "plan" | "map" | "shakedown";
export type ShakedownReport = { status: "PASSED" | "PROBLEMS" | null; raw: string };
// done event: data.report: ImplementReport | ReviewReport | SurveyReport | MapReport | ShakedownReport
/** The status of a shakedown reply: the first line that is exactly `SHAKEDOWN: PASSED` or `SHAKEDOWN: PROBLEMS` (spaces or
 *  tabs allowed after the colon and at the line end; CRLF counts as a line end). None -> null. `raw` is the input, unchanged. */
export function parseShakedownReport(text: string): ShakedownReport;
```
A shakedown job passes `""` for `Job.specPath` and `Job.specText`, as a map job does.

Existing role handling (current code):

```ts
// src/providers/claude-sdk/index.ts
const TOOLS: Record<Role, string[]> = { implement: [...], review: ["Read", "Grep", "Glob", "Bash"], plan: ["Read", "Grep", "Glob"], map: ["Read", "Grep", "Glob"] };
const report = role === "review" ? parseReviewReport(raw) : role === "plan" ? parseSurveyReport(raw) : role === "map" ? parseMapReport(raw) : parseImplementReport(raw);
id, roles: ["implement", "review", "plan", "map"],

// src/providers/codex-exec/index.ts
const sandboxFor = (job: Job): string => (job.role === "implement" ? "workspace-write" : "read-only");
const resumes = (job: Job): boolean => job.role !== "plan" && job.role !== "map" && Boolean(job.previousSessionId);
function modelFor(job: Job, cfg?: ProviderConfig): string | undefined { if (job.role === "plan" || job.role === "map") return job.model; /* else the spec's Model hint through cfg.models */ }
export function buildCodexArgs(job: Job, cfg?: ProviderConfig): string[];   // ["exec", "--json", "-c", "sandbox_mode=…", "-c", "approval_policy=never", ("-m", model)?, "-"] or ["exec", "resume", "--json", …, session, "-"]
if (job.role !== "plan" && job.role !== "map") { /* file_changed events from git status */ }
const report = job.role === "review" ? parseReviewReport(body) : job.role === "plan" ? parseSurveyReport(body) : job.role === "map" ? parseMapReport(body) : parseImplementReport(body);
id, roles: ["implement", "review", "plan", "map"],

// src/providers/fake/index.ts
export type FakeStep = … | { done: { status?: …; verdict?: …; reasoning?: string; delta_spec?: string; survey?: string; map?: string } } | …;
const systemOf = (job: Job): string => job.prompt.match(/^MAP OF SYSTEM:[ \t]*(\S+)/m)?.[1] ?? "system";
// pick, for role "map": names[0] (a FAKE-SCRIPT: in the prompt) ?? `map-<system>` when that file exists ?? "map"
// done: job.role === "map" ? parseMapReport((d.map ?? "").replaceAll("{{system}}", systemOf(job))) : …
id: opts.id ?? "fake", roles: ["implement", "review", "plan", "map"],

// src/server/http/commands.ts
"config.roles": { fields: { role: s(false, ["implement", "review", "plan", "map"]), order: strings() }, … },
```

Produced:
- **Claude SDK**: `TOOLS.shakedown` is `["Read", "Grep", "Glob", "Bash"]`; a `shakedown` job's report is `parseShakedownReport(raw)`; `roles` gains `"shakedown"`. Whatever else the adapter does for `map` and not for `implement` (options, settings, no resume) it does for `shakedown` too.
- **Codex**: at every place above `shakedown` behaves as `map`: sandbox `read-only`; the model is `job.model` only (never the spec's Model hint or `cfg.models`); `previousSessionId` ignored (a fresh `exec`, never `exec resume`); no `file_changed` events; report `parseShakedownReport(body)`; `roles` gains `"shakedown"`.
- **Placeholder** (`src/providers/index.ts`): its `roles` list gains `"shakedown"`; nothing else in that file changes.
- **`config.roles`** (`src/server/http/commands.ts`): the allowed roles gain `"shakedown"`; nothing else in that file changes.
- **Fake**: `roles` gains `"shakedown"`. `FakeStep`'s `done` gains `shakedown?: string`. For `job.role === "shakedown"`:
  - the system id is read from the prompt: `/^SHAKEDOWN OF SYSTEM:[ \t]*(\S+)/m`, or `"system"` when the line is missing (the map's `MAP OF SYSTEM:` reader is unchanged and is not used for this role);
  - the script picked is: the first `FAKE-SCRIPT:` name in the prompt; else `shakedown-<system-id>` when `<scriptsDir>/shakedown-<system-id>.json` exists; else `shakedown`;
  - `rounds` and `providers` redirects apply as for every role;
  - the `done` step yields `parseShakedownReport((d.shakedown ?? "").replaceAll("{{system}}", <system id>))`.
- **`tests/fixtures/scripts/shakedown.json`**: `{ "name": "shakedown", "role": "shakedown", "steps": [ { "usage": { "input_tokens": 10, "output_tokens": 20 } }, { "done": { "shakedown": <reply> } } ] }`, where `<reply>` is exactly this text (newlines as `\n` in the JSON string, no trailing newline):

```text
SHAKEDOWN: PASSED

=== OVERVIEW ===
The streams of {{system}} fit together and the suite is green.
```

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first.
- Follow `tests/providers/map-role.test.mjs` test for test: it shows how to capture the Claude SDK's `options`, how to call `buildCodexArgs`, how to drive a Codex dispatch against a stand-in process (`codexRun` from `tests/fixtures/codex-run.mjs`), and how to run the fake adapter with a scripts folder. The new file is that file's shape for `shakedown`.
- No new dependencies. No real provider is called by any test.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/providers/*.test.mjs" "tests/http/commands.test.mjs"
```
The first Touch entry creates the new test file; the command also runs the existing adapter tests.

**Behavioral criteria** (each covered by a named test in `tests/providers/shakedown-role.test.mjs`):
1. `parseShakedownReport` returns `PASSED` for `SHAKEDOWN: PASSED`, `PROBLEMS` for `SHAKEDOWN: PROBLEMS`, reads a CRLF reply with a tab after the colon and trailing blanks, takes the first status line when there are two, and returns `null` for `SHAKEDOWN: MAYBE`, for an indented `  SHAKEDOWN: PASSED`, for `x SHAKEDOWN: PASSED`, and for a text with no such line; `raw` is the input unchanged in every case.
2. The Claude SDK adapter gives a `shakedown` job the tools `Read`, `Grep`, `Glob`, `Bash` and nothing else (both the tool list and the allowed-tools list it passes), and a successful result whose text starts `SHAKEDOWN: PROBLEMS` yields a `done` event whose report is `{ status: "PROBLEMS", raw: <the text> }`.
3. A Claude `map` job still has no `Bash`, and a Claude `shakedown` job has none of `Edit`, `Write`, `MultiEdit`.
4. Codex args for a `shakedown` job: they contain `sandbox_mode=read-only`; `-m <model>` is present only when `job.model` is given and equals it (a `cfg.models.default` is not used); with `previousSessionId` set the args do not contain `resume` or the session id.
5. A Codex `shakedown` dispatch against a stand-in process yields a `done` with `status: "PASSED"` for a reply saying so, and yields no `file_changed` event even when the working directory has uncommitted files.
6. The fake provider answers a shakedown job with no script named from `shakedown.json`: `done.report.status` is `PASSED`, and `{{system}}` in the reply is replaced by the system id from the prompt's `SHAKEDOWN OF SYSTEM: <id>` line (and by `system` when the prompt has no such line).
7. With `shakedown-<system-id>.json` in the scripts folder the fake provider prefers it to `shakedown.json`; a `FAKE-SCRIPT: <name>` in the prompt wins over both; a `shakedown-<other-id>.json` is not used for this system; a prompt whose only system line is `MAP OF SYSTEM: <id>` does not select `shakedown-<id>.json`.
8. A script's `rounds` redirect sends a second reading (`job.round === 2`) to another script.
9. Every adapter built by `buildAdapters` from a config with a Claude, a Codex and a fake provider lists the role `shakedown`.

Also true after this task, covered by the existing `tests/http/commands.test.mjs` staying green: `config.roles` still refuses a role outside its list.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree, so it proves the wider `Role` compiles everywhere. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not launch, record or store any voyage; do not touch `runVoyage`.
- Do not write `prompts/shakedown.md` (task 09).
- Do not parse the reply beyond its status line in an adapter.
- Do not change how `map`, `plan`, `review` or `implement` jobs run.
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
