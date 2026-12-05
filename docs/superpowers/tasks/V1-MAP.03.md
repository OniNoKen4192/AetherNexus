# TASK: roles-map-config-limiter

## Meta
- **Task ID**: V1-MAP.03
- **Parent plan**: docs/superpowers/plans/2026-12-04-v1-map.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The config knows which providers draw a system's map (`roles.map`, defaulting to the review order) and how many streams one map may hold (`planning.max_streams`, default 6); the limiter can choose a provider for a drawing and holds it at a low pool and at a dry pool exactly as it holds a survey, never offering a refuel.

## Context
Nexus is gaining the map (design: `docs/superpowers/specs/2026-12-04-v1-map-design.md` §3, §5.2, §7): the orchestrator at Fleet HQ draws a map of streams for a system. A drawing is a voyage of role `map`. This task prepares the config and the limiter; nothing draws a map yet. The adapter type `Role` (`src/providers/adapter.ts`) is still `"implement" | "review" | "plan"` when this task runs: task V1-MAP.02 adds `"map"` to it afterwards, so the limiter's parameters are typed `Role | "map"` here (redundant but harmless once task 02 lands). The plan put this task after 02; the order was swapped at emission because `g.config.roles[role]` would not compile for a `map` role before `roles.map` exists. A drawing starts new work, so unlike customs it does not pass a low pool; and it never flies a cheaper model. Everything here mirrors what `roles.plan` and `planning.max_tasks` already do, one key further. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary: the orchestrator **draws** a map; a map has **streams**. In anything a person reads (messages, test names, comments) do not say that a map is surveyed, charted or planned, or that it is adrift. The words `freighter` and `carrier` may appear only as hull or formation names of the existing catalogue entries (`tests/wording.test.mjs`).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/config/roles-map.test.mjs` | create | criteria 1–5 |
| `tests/server/limiter-map.test.mjs` | create | criteria 6–10 |
| `src/config/schema.ts` | modify | `roles.map`, `planning.max_streams`, defaults |
| `src/server/limiter/limiter.ts` | modify | role `map` in `fuelCheck` and `chooseProvider` |
| `tests/http/commands.test.mjs` | modify | repair only: the one assertion that deep-equals the whole `roles` object returned by `config.set_role_order` gains `map` |
| `tests/server/commission.test.mjs` | modify | repair only: the one assertion that deep-equals the whole `config.roles` gains `map` |
| `tests/server/config-roles.test.mjs` | modify | repair only: assertions that deep-equal the whole `roles` object gain `map` |
| `tests/config/roles-plan.test.mjs` | modify | repair only, and only if an assertion there deep-equals the whole `roles` or `planning` object |

### Do NOT touch
- `src/providers/**` — owned by task V1-MAP.02
- `src/server/commands/config.ts`, `src/server/commands/query.ts`, `src/server/http/**`, `src/cli/**` — owned by tasks V1-MAP.09 and V1-MAP.10 (the snapshot spells out `implement`, `review` and `plan` and gains `map` there)
- `src/server/limiter/pool.ts`, `src/server/limiter/wall.ts`, `src/server/dispatch.ts` — read them, do not change them
- `src/server/commands/system.ts`, `src/server/commands/assign.ts`, `src/server/commands/survey.ts`, `src/server/scheduler/**` — owned by tasks V1-MAP.06, .07 and .09
- `templates/config.example.json` — leave it as it is
- Existing tests other than the four named above. They must keep passing. If another existing test fails only because it deep-equals the whole normalised `roles` or `planning` object and now sees the new key, STOP and report BLOCKED naming the file and line (do not edit it, do not make the key optional).
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, in `src/config/schema.ts` (current code):

```ts
export type NexusConfig = {
  // …
  roles: { implement: string[]; review: string[]; plan: string[] };
  planning: { max_tasks: number };
  // …
};
const SCHEMA_V2: Record<string, Record<string, string>> = {
  // …
  roles: { implement: "string[]", review: "string[]", plan: "string[]?" },
  planning: { max_tasks: "posint?" },
  // …
};
// validateConfig:
//   for (const role of ["implement", "review", "plan"]) … errors.push(`roles.${role} names unknown provider '${id}'`)
// normalizeConfig:
//   const review = (roles["review"] as string[] | undefined) ?? [...ids];
//   out["roles"] = { implement: … ?? [...ids], review, plan: (roles["plan"] as string[] | undefined) ?? [...review] };
//   out["planning"] = { max_tasks: planning["max_tasks"] ?? 12 };
export const DEFAULT_CONFIG: NexusConfig;   // roles: { implement: ["codex", "fake"], review: ["claude", "fake"], plan: ["claude", "fake"] }, planning: { max_tasks: 12 }
```

Produced, in `src/config/schema.ts`:

```ts
roles: { implement: string[]; review: string[]; plan: string[]; map: string[] };
planning: { max_tasks: number; max_streams: number };
```
- Schema: `roles.map` is an optional string list (`"string[]?"`); `planning.max_streams` is an optional integer ≥ 1 (`"posint?"`). An unknown key under `planning` is still refused.
- `validateConfig`: every id in `roles.map` must be a configured provider; message `roles.map names unknown provider '<id>'`.
- `normalizeConfig`: `roles.map` defaults to a **copy** of the normalised `roles.review` (not the same array object as `roles.review` or `roles.plan`); `planning.max_streams` defaults to `6`; `max_tasks` is unchanged. Key order of the normalised objects: `implement, review, plan, map` and `max_tasks, max_streams`.
- `DEFAULT_CONFIG`: `roles.map: ["claude", "fake"]`, `planning: { max_tasks: 12, max_streams: 6 }`.

Existing, in `src/server/limiter/limiter.ts` (current code):

```ts
export type FuelVerdict = { allow: true } | { allow: false; reason: "dry" | "low"; until?: string };
export type Capacity = { free: number; providerUse: Map<string, number> };
export type Choice =
  | { kind: "fly"; provider: string; model?: string; reroutedFrom?: { provider: string; reason: "dry" | "low" }; refuelFor?: { provider: string; reason: "dry" | "low" } }
  | { kind: "held"; provider: string; reason: "dry" | "low"; until?: string; canRefuel?: { provider: string; model: string } }
  | { kind: "none"; message: string };
export function fuelCheck(g: Galaxy, role: Role | "plan", provider: string, model?: string): FuelVerdict;
export function chooseProvider(g: Galaxy, p: { role: Role | "plan"; tier: string | null; mayRefuel: boolean; requested?: string; override?: boolean; capacity?: Capacity }): Choice;
export function fuelHold(g: Galaxy, taskId: string, action: "send" | "inspect"): (Choice & { kind: "held" }) | null;
```

Produced, in `src/server/limiter/limiter.ts` — same functions, `role` typed `Role | "plan" | "map"` in both:

```ts
export function fuelCheck(g: Galaxy, role: Role | "plan" | "map", provider: string, model?: string): FuelVerdict;
export function chooseProvider(g: Galaxy, p: { role: Role | "plan" | "map"; tier: string | null; mayRefuel: boolean; requested?: string; override?: boolean; capacity?: Capacity }): Choice;
```
- For `role: "map"`: the order walked is `g.config.roles.map` (or `[requested]`); a `dry` pool and a `low` pool both hold it (only `review` passes a low pool, as today); a held drawing is rerouted to the next provider in the order whose pool allows it (`reroutedFrom` set, exactly as for a survey); when every provider holds it the result is `kind: "held"` with **no** `canRefuel`, whatever `mayRefuel` and whatever `pool.refuel` is configured; `override: true` flies it on the first available provider; `capacity` is taken as for the other roles. The empty-order message is `no provider is configured for the map role`.
- Behaviour for `implement`, `review` and `plan` is unchanged. `fuelHold` is unchanged.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first. Patterns to follow: `tests/config/roles-plan.test.mjs` for the config tests and `tests/server/limiter-plan.test.mjs` for the limiter tests (worlds from `fuelPatch` in `tests/fixtures/world.mjs`, which gives providers pools, readings and a refuel target; the limiter's clock is `g.now`, moved by assigning it). The new test files are those two files' shape with `map` for `plan` and `max_streams` for `max_tasks`.
- Tests in this task pin `c.roles.map` to fake providers explicitly. No real provider is called by any test.
- No new dependencies.
- The build must stay type-clean. Any code elsewhere that builds a literal `NexusConfig["roles"]` or `NexusConfig["planning"]` without the new key will stop compiling: if that happens in a file outside the Touch list, STOP and report BLOCKED with the compiler output (do not widen the type to make the key optional).
- Never run two `npm test` commands at the same time.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/config/*.test.mjs" "tests/server/limiter-*.test.mjs" "tests/server/config-roles.test.mjs" "tests/server/commission.test.mjs" "tests/http/commands.test.mjs"
```
The first two Touch entries create the new test files; the command also runs the existing tests of the two areas and the three repaired files.

**Behavioral criteria** (each covered by a named test in the file given):
1. (`roles-map`) With `roles: { implement: ["a"], review: ["b", "a"] }` the normalised `roles.map` deep-equals `["b", "a"]` and is not the same array object as `roles.review` or `roles.plan`.
2. (`roles-map`) With no `roles` block, `roles.map` equals the normalised `roles.review` (every provider id); an explicit `roles.map` is kept as given, also when it differs from `roles.plan`.
3. (`roles-map`) `roles.map: ["nope"]` gives the error `roles.map names unknown provider 'nope'`; `roles.map: "a"` gives a type error naming `roles.map`.
4. (`roles-map`) `planning.max_streams` is `6` when the block or the field is absent and is kept when given; `0`, `1.5` and `"3"` are refused; `planning.max_tasks` still defaults to `12` beside it; `planning: { nope: 1 }` is refused as an unknown key.
5. (`roles-map`) `DEFAULT_CONFIG` passes `validateConfig` and has `roles.map` `["claude", "fake"]` and `planning` `{ max_tasks: 12, max_streams: 6 }`.
6. (`limiter-map`) With the first `roles.map` provider's pool `low`, and with it `dry`, `chooseProvider({ role: "map", tier: null, mayRefuel: false })` is `held` on that provider with the matching `reason` (and `until` for the dry pool) when no other provider is listed.
7. (`limiter-map`) With a second provider in `roles.map` whose pool allows a flight, the same call is `fly` on the second with `reroutedFrom` naming the first and its reason.
8. (`limiter-map`) With `pool.refuel` configured on the held provider and `mayRefuel: true`, the result is still `held` and has no `canRefuel` key; a delivery (`role: "implement"`) in the same world is still offered or given its refuel.
9. (`limiter-map`) `override: true` gives `fly` on the first provider; a `capacity` with `free: 0` gives `none`; a successful choice lowers `capacity.free` by one and raises that provider's `providerUse` by one.
10. (`limiter-map`) `roles.map`, `roles.plan` and `roles.review` orders are walked independently (different first providers give different choices); with `roles.map: []` the result is `none` with the message `no provider is configured for the map role`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test -- "tests/wording.test.mjs"
```
This builds the whole tree, so it proves the type change compiles everywhere. Do not run the full suite: the controller runs it once, at review.

## Out of Scope
- Do not add `"map"` to `Role` in `src/providers/adapter.ts` (task 02 does).
- Do not change `setRoleOrder`, the HTTP commands, the snapshot, the CLI or the page (tasks 09, 10, 11).
- Do not launch, record or store any voyage.
- Do not update documentation or `templates/config.example.json`.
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
