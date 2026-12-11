# TASK: config-shakedown-landing

## Meta
- **Task ID**: V1-LANDING.03
- **Parent plan**: docs/superpowers/plans/2026-12-10-v1-landing.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The config accepts a provider order for the role `shakedown` and two optional blocks, `shakedown` and `landing`; two helpers give their settings with defaults; the limiter chooses a provider for a shakedown exactly as it does for a map drawing; the snapshot shows the new role order.

## Context
Nexus is gaining the shakedown and landing a system (design: `docs/superpowers/specs/2026-12-10-v1-landing-design.md` §5.2, §6, §11). A shakedown is flown by a provider chosen from `roles.shakedown`; the server runs the project's suite with the settings in `shakedown`; a system lands in the galaxy the way `landing` says. This task is config and plumbing only: nothing runs a suite or lands anything here. `roles.map` was added the same way one piece ago (`tests/config/roles-map.test.mjs`, `tests/server/limiter-map.test.mjs` show the pattern).

Order of work in this plan: this task lands **before** V1-LANDING.02, which adds `"shakedown"` to the adapter type `Role`. So here the role is spelled as a string literal beside `Role` in the limiter's parameter types, and `Role` itself is not touched.

"Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary for anything a person reads (error texts, test names, comments): Fleet HQ **runs** a shakedown; the owner **lands** a system **in the galaxy**. Never say review, inspect, audit, customs or clear for a shakedown. The words `freighter` and `carrier` are hull words in catalogue data only (`tests/wording.test.mjs`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/config/shakedown-landing.test.mjs` | create | criteria 1–7 |
| `tests/server/limiter-shakedown.test.mjs` | create | criteria 8–9 |
| `src/config/schema.ts` | modify | types, schema, validation, normalisation, `DEFAULT_CONFIG`, the two helpers |
| `src/server/limiter/limiter.ts` | modify | only the two parameter types gain `\| "shakedown"` |
| `src/server/commands/query.ts` | modify | only the snapshot's `roles` (type and value) and the provider list built from the role orders gain `shakedown` |
| `tests/http/commands.test.mjs` | modify | only the one `config.roles` expectation (line 197) gains `shakedown: ["fake"]` |

### Do NOT touch
- `src/providers/**`, `src/server/http/commands.ts`, `tests/providers/**` — owned by task V1-LANDING.02
- `src/server/commands/system.ts`, `src/core/words.ts`, `web/**` — owned by tasks 08, 13, 14
- `src/server/commands/config.ts` — it needs no change (it copies the normalised `roles`)
- `templates/**`
- Existing tests other than the one line named above. They must keep passing unchanged. If another existing test fails because it compares a whole `roles` object, STOP and report BLOCKED naming the file and line.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED with the compiler output.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, in `src/config/schema.ts` (current code):

```ts
export type NexusConfig = {
  // …
  commands: { test: string; lint: string; typecheck: string; acceptance_runner: string };
  roles: { implement: string[]; review: string[]; plan: string[]; map: string[] };
  planning: { max_tasks: number; max_streams: number };
  // …
};
// Block -> field -> type tag. A trailing "?" means optional. Tags in use: "string", "string?", "string[]", "string[]?", "posint?", "bool?", "number?", …
const SCHEMA_V2: Record<string, Record<string, string>> = {
  // …
  roles: { implement: "string[]", review: "string[]", plan: "string[]?", map: "string[]?" },
  cargo_lore: { provider: "string", model: "string?" },
  // …
};
const OPTIONAL_BLOCKS = new Set(["review_suite", "automation", "roles", "planning", "scheduler", "server", "db", "cargo_lore", "fleet", "intake", "idle", "gravity"]);
export function validateConfig(cfg: unknown): string[];   // error texts: `unknown key '<block>.<key>'`, `'<block>.<key>' must be an integer >= 1`, `roles.<role> names unknown provider '<id>'`
//   for (const role of ["implement", "review", "plan", "map"]) { … roles.<role> names unknown provider … }
export function normalizeConfig(cfg: unknown): NexusConfig;
//   const review = roles.review ?? [...ids];
//   out.roles = { implement: …, review, plan: roles.plan ?? [...review], map: roles.map ?? [...review] };
export const DEFAULT_CONFIG: NexusConfig;   // roles: { implement: ["codex", "fake"], review: ["claude", "fake"], plan: ["claude", "fake"], map: ["claude", "fake"] }
```

Existing, in `src/server/limiter/limiter.ts`:

```ts
export function fuelCheck(g: Galaxy, role: Role | "plan" | "map", provider: string, model?: string): FuelVerdict;
export function chooseProvider(g: Galaxy, p: { role: Role | "plan" | "map"; tier: string | null; mayRefuel: boolean; requested?: string; override?: boolean; capacity?: Capacity }): Choice;
//   const order = p.requested !== undefined ? [p.requested] : g.config.roles[p.role];
//   …  if (p.role !== "implement") return heldChoice;   // only a delivery refuels
```

Existing, in `src/server/commands/query.ts`:

```ts
roles: { implement: string[]; review: string[]; plan: string[]; map: string[] };                      // the Snapshot type
const providers = [...new Set([...g.config.roles.implement, ...g.config.roles.review, ...g.config.roles.plan, ...g.config.roles.map])];
roles: { implement: g.config.roles.implement, review: g.config.roles.review, plan: g.config.roles.plan, map: g.config.roles.map },
```

Produced, in `src/config/schema.ts`:

```ts
export type NexusConfig = {
  // …
  roles: { implement: string[]; review: string[]; plan: string[]; map: string[]; shakedown: string[] };
  shakedown?: { suite_command?: string; setup_command?: string; suite_timeout_minutes?: number; suite_tail_lines?: number };
  landing?: { via?: "merge" | "pull_request"; branch?: string; remote?: string; poll_minutes?: number };
  // …
};
/** What the suite runner needs. Defaults: `commands.test`, no setup, 30 minutes, 200 lines. */
export function shakedownSettings(config: NexusConfig): { suiteCommand: string; setupCommand: string | null; timeoutMs: number; tailLines: number };
/** How a system lands. Defaults: `merge`, `main`, `origin`, 2 minutes. */
export function landingSettings(config: NexusConfig): { via: "merge" | "pull_request"; branch: string; remote: string; pollMs: number };
```

- `roles.shakedown` is optional in the file (`"string[]?"`) and always present after `normalizeConfig`: the file's own list, else a **distinct copy** of the review order (as `plan` and `map`). `DEFAULT_CONFIG.roles.shakedown` is `["claude", "fake"]`. Its provider ids are checked like every other role's (`roles.shakedown names unknown provider '<id>'`).
- The blocks `shakedown` and `landing` are optional and are **not** filled in by `normalizeConfig`: a config without them normalises to an object without them. Only the helpers apply defaults.
- Validation, each as one error text that names the key in the existing style:
  - an unknown key in either block: `unknown key 'shakedown.<key>'` / `unknown key 'landing.<key>'` (the existing generic check gives this once the blocks are in `SCHEMA_V2`);
  - `shakedown.suite_timeout_minutes`, `shakedown.suite_tail_lines`, `landing.poll_minutes`: integers >= 1 (the existing `posint?` text);
  - `shakedown.suite_command`, `shakedown.setup_command`: strings; `suite_command` empty or only spaces is refused: `'shakedown.suite_command' must be non-empty`;
  - `landing.via`: `'landing.via' must be "merge" or "pull_request", got <JSON of the value>`;
  - `landing.branch`, `landing.remote`: strings matching `/^[A-Za-z0-9][\w./-]*$/` (they become git arguments), else `'landing.branch' must be a branch name, got <JSON>` / `'landing.remote' must be a remote name, got <JSON>`.
- `shakedownSettings`: `suiteCommand` is `shakedown.suite_command` when set, else `commands.test`; `setupCommand` is the trimmed `shakedown.setup_command`, or `null` when unset, empty or only spaces; `timeoutMs` is minutes × 60 000; `tailLines` as given.
- `landingSettings`: `pollMs` is minutes × 60 000.

Produced, in `src/server/limiter/limiter.ts`: both parameter types read `Role | "plan" | "map" | "shakedown"`. No other line changes: a shakedown is then held by a low or a dry pool, rerouted down `roles.shakedown`, and never refuelled, exactly as a map drawing.

Produced, in `src/server/commands/query.ts`: the snapshot's `roles` carries `shakedown: g.config.roles.shakedown`, and the provider list built from the role orders includes it (so a provider named only in `roles.shakedown` gets a pool in the snapshot).

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first.
- Follow `tests/config/roles-map.test.mjs` and `tests/server/limiter-map.test.mjs` for how a config is patched and a galaxy is made (`makeGalaxy` from `tests/helpers.mjs`; pin every role to fake providers, now including `shakedown`).
- No new dependencies. No real provider is called by any test.
- Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/config/*.test.mjs" "tests/server/limiter*.test.mjs" "tests/http/commands.test.mjs" "tests/http/reads.test.mjs"
```
The first Touch entry creates the new test file.

**Behavioral criteria** (1–7 in `tests/config/shakedown-landing.test.mjs`, 8–9 in `tests/server/limiter-shakedown.test.mjs`, 10 by the existing HTTP tests):
1. `roles.shakedown` omitted normalises to a copy of the review order that is not the same array as `roles.review`, `roles.plan` or `roles.map`; an explicit order is kept; an unknown provider is refused with `roles.shakedown names unknown provider 'nope'`; a non-list value is refused; `DEFAULT_CONFIG.roles.shakedown` is `["claude", "fake"]` and `validateConfig(DEFAULT_CONFIG)` is empty.
2. A config with neither block is valid and normalises with `shakedown` and `landing` both `undefined`; a config with both blocks fully set is valid and keeps every value.
3. `unknown key 'shakedown.nope'` and `unknown key 'landing.nope'` are reported.
4. `0`, `-1`, `1.5` and `"3"` are each refused for `shakedown.suite_timeout_minutes`, `shakedown.suite_tail_lines` and `landing.poll_minutes`, with the key's name in the error.
5. `shakedown.suite_command` `""` and `"  "` are refused with the key's name; `landing.via` `"rebase"` is refused with the text above; `landing.branch` and `landing.remote` each refuse `""`, `"-f"`, `"a b"` and `"--upload-pack=x"`, and accept `main`, `release/1.2` and `origin`.
6. `shakedownSettings(DEFAULT_CONFIG)` is `{ suiteCommand: "npm test", setupCommand: null, timeoutMs: 1_800_000, tailLines: 200 }`; with `suite_command: "npm run check"`, `setup_command: " npm ci "`, `suite_timeout_minutes: 5`, `suite_tail_lines: 50` it is `{ suiteCommand: "npm run check", setupCommand: "npm ci", timeoutMs: 300_000, tailLines: 50 }`; a `setup_command` of `""` gives `null`.
7. `landingSettings(DEFAULT_CONFIG)` is `{ via: "merge", branch: "main", remote: "origin", pollMs: 120_000 }`; with `via: "pull_request"`, `branch: "trunk"`, `remote: "upstream"`, `poll_minutes: 10` it is `{ via: "pull_request", branch: "trunk", remote: "upstream", pollMs: 600_000 }`.
8. `chooseProvider(g, { role: "shakedown", tier: null, mayRefuel: false })`: a low pool and a dry pool each hold it (`kind: "held"`, the reason, `until` for dry); with `roles.shakedown = ["fake", "spare"]` it flies `spare` with `reroutedFrom`; with an empty order the answer is `kind: "none"` naming the shakedown role.
9. A held shakedown is never refuelled: with `pool.refuel` configured on the held provider and `mayRefuel: true` the answer is still `held` and carries no `canRefuel`.
10. The snapshot's `roles` equals the galaxy's normalised `config.roles` (the existing `tests/http/reads.test.mjs` assertion), and `config.roles` answers with all five orders (the edited expectation in `tests/http/commands.test.mjs`).

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not add `"shakedown"` to the adapter type `Role` or to any adapter (task 02).
- Do not let `config.roles` over HTTP set the shakedown order (task 02 adds the word to that list).
- Do not run a suite, read git, or write any event.
- Do not change the page, the CLI or the documentation.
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
