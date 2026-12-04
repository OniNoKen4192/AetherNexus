# TASK: roles-plan-config-limiter-survey-formations

## Meta
- **Task ID**: V1-SURVEYS.03
- **Parent plan**: docs/superpowers/plans/2026-12-01-v1-surveys.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The config knows which providers fly surveys (`roles.plan`, defaulting to the review order) and how many tasks one survey may chart (`planning.max_tasks`, default 12); the limiter can choose a provider for a survey and holds it at a low pool as it holds a delivery, never offering a refuel; and the built-in catalogue can dress a ship whose job is `survey` at every built-in weight.

## Context
Nexus is gaining survey ships (design: `docs/superpowers/specs/2026-11-29-v1-planning-design.md` §4.1, §5.2). A survey is a voyage of role `plan`. This task prepares three things the later tasks build on; nothing launches a survey yet. The adapter type `Role` (`src/providers/adapter.ts`) is still `"implement" | "review"` when this task runs: task V1-SURVEYS.02 adds `"plan"` to it afterwards, so the limiter's parameters are typed `Role | "plan"` here (redundant but harmless once task 02 lands). The plan put this task after 02; the order was swapped at emission because `g.config.roles[role]` would not compile for a `plan` role before `roles.plan` exists. A survey starts new work, so unlike customs it does not pass a low pool; and it never flies a cheaper model. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary rule enforced by `tests/wording.test.mjs`: the words `freighter` and `carrier` may appear only as hull or formation names of the existing catalogue entries. Do not use them in anything this task adds.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/config/roles-plan.test.mjs` | create | criteria 1–5 |
| `tests/server/limiter-plan.test.mjs` | create | criteria 6–10 |
| `tests/core/catalogue-survey.test.mjs` | create | criteria 11–13 |
| `src/config/schema.ts` | modify | `roles.plan`, the `planning` block, defaults |
| `src/server/limiter/limiter.ts` | modify | role `plan` in `fuelCheck` and `chooseProvider` |
| `src/core/catalogue/builtin.ts` | modify | four formations with `job: "survey"`; change nothing that exists |
| `templates/config.example.json` | modify | only if an existing test fails without it; add `roles.plan` and `planning` there and say so in the report |

### Do NOT touch
- `src/providers/**` — owned by task V1-SURVEYS.02
- `src/server/commands/config.ts`, `src/server/commands/query.ts`, `src/server/http/**`, `src/cli/**` — owned by task V1-SURVEYS.11 (it teaches `setRoleOrder`, the snapshot and the commands about `plan`)
- `src/server/limiter/pool.ts`, `src/server/limiter/wall.ts`, `src/server/dispatch.ts` — read them, do not change them
- `src/core/catalogue/types.ts`, `src/core/catalogue/pick.ts`, `src/core/catalogue/load.ts`, `src/core/weight.ts`, `src/core/fleet.ts` — read only
- Existing tests — they must keep passing; change an existing test only where it deep-equals the whole normalised `roles` object or the whole normalised config and now sees the new keys, and list every such edit in the report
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
  roles: { implement: string[]; review: string[] };
  // …
};
const SCHEMA_V2: Record<string, Record<string, string>> = {
  // …
  roles: { implement: "string[]", review: "string[]" },
  // …
};
const OPTIONAL_BLOCKS = new Set(["review_suite", "automation", "roles", "scheduler", "server", "db", "cargo_lore", "fleet", "intake", "idle", "gravity"]);
export function validateConfig(cfg: unknown): string[];
export function normalizeConfig(cfg: unknown): NexusConfig;   // roles default: { implement: [...ids], review: [...ids] }
export const DEFAULT_CONFIG: NexusConfig;                     // roles: { implement: ["codex", "fake"], review: ["claude", "fake"] }
```

Produced, in `src/config/schema.ts`:

```ts
roles: { implement: string[]; review: string[]; plan: string[] };
planning: { max_tasks: number };
```
- Schema: `roles.plan` is an optional string list (`"string[]?"`: add that tag's handling beside `"string[]"` if the validator loop does not already accept the `?` form for lists). `planning` is a new optional block with one optional field `max_tasks`, an integer ≥ 1 (`"posint?"`); an unknown key under `planning` is refused like any unknown key.
- `validateConfig`: every id in `roles.plan` must be a configured provider; message `roles.plan names unknown provider '<id>'` (the form the other two roles use).
- `normalizeConfig`: `roles.plan` defaults to a **copy** of the normalised `roles.review`; `planning` is always present, `max_tasks` defaulting to `12`.
- `DEFAULT_CONFIG`: `roles.plan: ["claude", "fake"]`, `planning: { max_tasks: 12 }`.

Existing, in `src/server/limiter/limiter.ts` (current code):

```ts
export type FuelVerdict = { allow: true } | { allow: false; reason: "dry" | "low"; until?: string };
export type Capacity = { free: number; providerUse: Map<string, number> };
export type Choice =
  | { kind: "fly"; provider: string; model?: string; reroutedFrom?: { provider: string; reason: "dry" | "low" }; refuelFor?: { provider: string; reason: "dry" | "low" } }
  | { kind: "held"; provider: string; reason: "dry" | "low"; until?: string; canRefuel?: { provider: string; model: string } }
  | { kind: "none"; message: string };
export function fuelCheck(g: Galaxy, role: Role, provider: string, model?: string): FuelVerdict;
export function chooseProvider(g: Galaxy, p: { role: Role; tier: string | null; mayRefuel: boolean; requested?: string; override?: boolean; capacity?: Capacity }): Choice;
export function fuelHold(g: Galaxy, taskId: string, action: "send" | "inspect"): (Choice & { kind: "held" }) | null;
```

Produced, in `src/server/limiter/limiter.ts` — same functions, `role` typed `Role | "plan"` in both:

```ts
export function fuelCheck(g: Galaxy, role: Role | "plan", provider: string, model?: string): FuelVerdict;
export function chooseProvider(g: Galaxy, p: { role: Role | "plan"; tier: string | null; mayRefuel: boolean; requested?: string; override?: boolean; capacity?: Capacity }): Choice;
```
- For `role: "plan"`: the order walked is `g.config.roles.plan` (or `[requested]`); a `dry` pool and a `low` pool both hold it (only `review` passes a low pool, as today); a held survey is rerouted to the next provider in the order whose pool allows it (`reroutedFrom` set, exactly as for a delivery); when every provider holds it the result is `kind: "held"` with **no** `canRefuel`, whatever `mayRefuel` and whatever `pool.refuel` is configured; `override: true` flies it on the first available provider; `capacity` is taken as for the other roles. The empty-order message stays `no provider is configured for the plan role`.
- Behaviour for `implement` and `review` is unchanged. `fuelHold` is unchanged.

Existing, in `src/core/catalogue/builtin.ts`: `export const BUILTIN: Catalogue` (weights `["light", "standard", "heavy"]`, formations one per line) and `export const PLAIN_FORMATION` (id `plain`). Types in `src/core/catalogue/types.ts`:

```ts
export type ShipJob = "delivery" | "customs" | "transfer" | "survey";
export type Vessel = { hull: string; count: number; role: "lead" | "escort" | "cargo" };
export type Formation = { id: string; name: string; job: ShipJob; weights?: string[]; factions?: string[]; vessels: Vessel[]; art?: string | null };
// src/core/catalogue/pick.ts
export function pickFormation(c: Catalogue, q: { job: ShipJob; weight: string; faction: string }, rng: Rng): ShipFormation;
// src/core/rng.ts
export function mulberry32(seed: number): Rng;
```

Data added to `BUILTIN.formations` (ids, names, weights and vessels exactly as given; no `factions` key):

```text
survey-probe          "Survey probe"         job survey  weights [light]     vessels: probe x1 lead
survey-cutter         "Survey cutter"        job survey  weights [standard]  vessels: survey-cutter x1 lead
deep-range-surveyor   "Deep-range surveyor"  job survey  weights [heavy]     vessels: surveyor x1 lead, tender x1 escort
survey-flotilla       "Survey flotilla"      job survey  weights [heavy]     vessels: surveyor x1 lead, probe x3 escort
```

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/`. `npm test` builds first. Patterns to follow: `tests/config/schema.test.mjs` and `tests/config/pool-refuel.test.mjs` for config tests; `tests/server/limiter-choose.test.mjs` for limiter tests (worlds from `fuelPatch` in `tests/fixtures/world.mjs`, which already gives providers pools, readings and a refuel target; the limiter's clock is `g.now`, moved by assigning it); `tests/core/catalogue-transfer.test.mjs` for catalogue tests.
- A test's config patch that sets `c.roles` must now be free to add `plan`; tests in this task pin `c.roles.plan` to fake providers explicitly.
- No new dependencies. No real provider is called by any test.
- Existing formations, cargo, weights and name rules stay byte-for-byte as they are; add only.
- The build must stay type-clean. Any code elsewhere that builds a literal `NexusConfig["roles"]` without `plan` will stop compiling: if that happens in a file outside the Touch list, STOP and report BLOCKED with the compiler output (do not widen the type to make it optional).

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/config/*.test.mjs" "tests/server/limiter-*.test.mjs" "tests/core/catalogue*.test.mjs" "tests/wording.test.mjs"
```
The first three Touch entries create the new test files; the command also runs the existing tests of the three areas.

**Behavioral criteria** (each covered by a named test in the file given):
1. (`roles-plan`) With `roles: { implement: ["a"], review: ["b", "a"] }` the normalised `roles.plan` deep-equals `["b", "a"]` and is not the same array object as `roles.review`.
2. (`roles-plan`) With no `roles` block, `roles.plan` equals the normalised `roles.review` (every provider id); an explicit `roles.plan` is kept as given.
3. (`roles-plan`) `roles.plan: ["nope"]` gives the error `roles.plan names unknown provider 'nope'`; `roles.plan: "a"` gives a type error naming `roles.plan`.
4. (`roles-plan`) `planning.max_tasks` is `12` when the block or the field is absent and is kept when given; `0`, `1.5` and `"3"` are refused; `planning: { nope: 1 }` is refused as an unknown key.
5. (`roles-plan`) `DEFAULT_CONFIG` passes `validateConfig` and has `roles.plan` `["claude", "fake"]` and `planning.max_tasks` `12`.
6. (`limiter-plan`) With the first `roles.plan` provider's pool `low`, and with it `dry`, `chooseProvider({ role: "plan", tier: null, mayRefuel: false })` is `held` on that provider with the matching `reason` when no other provider is listed.
7. (`limiter-plan`) With a second provider in `roles.plan` whose pool is `ok` or `free`, the same call is `fly` on the second with `reroutedFrom` naming the first and its reason.
8. (`limiter-plan`) With `pool.refuel` configured on the held provider and `mayRefuel: true`, the result is still `held` and has no `canRefuel` key; a delivery (`role: "implement"`) in the same world is still offered or given its refuel.
9. (`limiter-plan`) `override: true` gives `fly` on the first provider; a `capacity` with `free: 0` gives `none`; a successful choice lowers `capacity.free` by one.
10. (`limiter-plan`) `role: "review"` still flies on a `low` pool; `roles.plan` and `roles.review` orders are walked independently (different first providers give different choices).
11. (`catalogue-survey`) For each of `light`, `standard`, `heavy`, over 50 seeds, `pickFormation(BUILTIN, { job: "survey", weight, faction: "anthropic" }, mulberry32(seed))` never returns id `plain` and only returns one of the four new ids whose weights include that weight.
12. (`catalogue-survey`) Each of the four formations is present with exactly the id, name, job, weights and vessels listed under Interfaces, and none of their hull names contains `freighter` or `carrier`.
13. (`catalogue-survey`) For 50 seeds, picks for jobs `delivery`, `customs` and `transfer` never return one of the four new ids.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not add `"plan"` to `Role` in `src/providers/adapter.ts` (task 02 does).
- Do not change `setRoleOrder`, the HTTP commands, the snapshot or the page (task 11 and 12).
- Do not launch, commission or store any ship.
- Do not add cargo kinds, weights, name rules or formations for other jobs.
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
