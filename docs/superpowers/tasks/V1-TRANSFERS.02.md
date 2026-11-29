# TASK: transfer-formations-and-hq-fleet

## Meta
- **Task ID**: V1-TRANSFERS.02
- **Parent plan**: docs/superpowers/plans/2026-11-28-v1-transfers.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The built-in catalogue can dress a ship whose job is `transfer` at every built-in weight, Fleet HQ's own faction `hq` names its ships from its own word pools, and a pure function turns "how much a transfer carries" into a weight.

## Context
Nexus is gaining transfer ships: they carry a planet's finished work to Fleet HQ and supplies back out (design: `docs/superpowers/specs/2026-11-28-v1-transfers-design.md` §5). They belong to Fleet HQ's own fleet and faction, both called `hq`, not to a provider. Today the catalogue has no formation with `job: "transfer"`, so such a ship would fall back to the plain formation, and no name rules for `hq`, so it would be named from the theme list. This task adds data and one pure function only; nothing commissions a transfer ship yet (later tasks do). The weight of a transfer comes from how many units it carries, not from a model, which is why a new function is needed beside `weightFor`. "Affected workflow IDs" is none because the project has no `review_suite` block.

Vocabulary rule enforced by `tests/wording.test.mjs`: the words `freighter` and `carrier` may appear only as hull or formation names inside catalogue data. Do not use them in identifiers, comments, messages or test names.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/core/catalogue-transfer.test.mjs` | create | all behavioral criteria |
| `src/core/catalogue/builtin.ts` | modify | add the five formations and the `hq` name rules below; change nothing that exists |
| `src/core/weight.ts` | modify | add `transferWeight`; change nothing that exists |

### Do NOT touch
- `src/core/catalogue/types.ts`, `src/core/catalogue/pick.ts`, `src/core/catalogue/load.ts`, `src/core/fleet.ts` — read them, do not change them
- `src/db/**`, `src/core/transitions.ts` — owned by task V1-TRANSFERS.01
- `src/core/git.ts`, `src/validate/**` — owned by task V1-TRANSFERS.03
- `src/server/**`, `src/cli/**`, `web/**` — owned by tasks V1-TRANSFERS.04 to .09
- `tests/wording.test.mjs`, `tests/core/catalogue.test.mjs` — existing tests; they must keep passing unchanged
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

Existing, consumed unchanged:

```ts
// src/core/catalogue/types.ts
export type ShipJob = "delivery" | "customs" | "transfer" | "survey";
export type Vessel = { hull: string; count: number; role: "lead" | "escort" | "cargo" };
export type Formation = { id: string; name: string; job: ShipJob; weights?: string[]; factions?: string[]; vessels: Vessel[]; art?: string | null };
export type NameRules = { pools: Record<string, string[]>; patterns: string[] };
export type Catalogue = { weights: string[]; formations: Formation[]; cargo: CargoKind[]; names: Record<string, NameRules> };

// src/core/catalogue/builtin.ts
export const BUILTIN: Catalogue;            // weights: ["light", "standard", "heavy"]
export const PLAIN_FORMATION: ShipFormation; // id "plain"

// src/core/catalogue/pick.ts
export function pickFormation(c: Catalogue, q: { job: ShipJob; weight: string; faction: string }, rng: Rng): ShipFormation;
export function shipName(c: Catalogue, q: { faction: string; theme: string }, rng: Rng, used: Set<string>): string;

// src/core/rng.ts
export function mulberry32(seed: number): Rng;
```

Produced:

```ts
// src/core/weight.ts
/** The weight of a transfer, from how many units it carries (moons' work, or streams of supplies). */
export function transferWeight(units: number, weights: readonly string[]): string;
// units <= 1            -> weights[0]
// units <= 4            -> weights[Math.min(1, weights.length - 1)]
// otherwise             -> weights[weights.length - 1]
// `weights` is never empty (the catalogue loader guarantees it); do not add a check for it.
```

Data added to `BUILTIN.formations` (ids, names, weights and vessels exactly as given; no `factions` key):

```text
tender                  "Tender"                 job transfer  weights [light]     vessels: tender x1 lead
transport               "Transport"              job transfer  weights [standard]  vessels: transport x1 lead
transport-with-escort   "Transport with escort"  job transfer  weights [standard]  vessels: transport x1 lead, corvette x1 escort
fleet-carrier           "Fleet carrier"          job transfer  weights [heavy]     vessels: carrier x1 lead, frigate x2 escort
supply-convoy           "Supply convoy"          job transfer  weights [heavy]     vessels: transport x3 lead, corvette x2 escort
```

Data added to `BUILTIN.names`:

```text
hq: { pools: { adjective: <at least 16 words>, noun: <at least 16 words> }, patterns: ["{adjective} {noun}"] }
```
The words are yours to choose in a command-and-logistics register (for example Standing, Sovereign, Steadfast / Mandate, Charter, Relay). No word may appear in any `openai` or `anthropic` pool already in the file.

## Constraints
- Node ≥ 22.13, TypeScript, ES modules; tests are `node --test` files in `.mjs` that import from `dist/` (see `tests/core/catalogue.test.mjs` for the pattern). `npm test` builds first.
- No new dependencies.
- Follow the existing layout of `src/core/catalogue/builtin.ts`: word lists as `const` arrays above `BUILTIN`, one formation per line.
- Existing formations, cargo, weights and name rules stay byte-for-byte as they are; add only.
- `transferWeight` is pure: no config, no catalogue lookup beyond the list it is given, no clock, no randomness.
- The vocabulary rule in Context.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- "tests/core/catalogue-transfer.test.mjs"
```
The first Touch entry creates this test.

**Behavioral criteria** (each covered by a test in `tests/core/catalogue-transfer.test.mjs`):
1. `transferWeight` with `["light","standard","heavy"]`: 0 → `light`, 1 → `light`, 2 → `standard`, 4 → `standard`, 5 → `heavy`, 40 → `heavy`.
2. `transferWeight(3, ["only"])` is `only`; `transferWeight(9, ["a","b"])` is `b`; `transferWeight(2, ["a","b"])` is `b`.
3. For each of `light`, `standard`, `heavy`, over 50 seeds, `pickFormation(BUILTIN, { job: "transfer", weight, faction: "hq" }, mulberry32(seed))` never returns the formation with id `plain`, and only returns one of the five ids above whose weights include that weight.
4. Each of the five formations is present in `BUILTIN.formations` with exactly the id, name, job, weights and vessels listed under Interfaces.
5. No delivery or customs pick changes: for 50 seeds, `pickFormation` for job `delivery` at each weight never returns one of the five new ids.
6. 50 calls of `shipName(BUILTIN, { faction: "hq", theme: "classic" }, rng, used)` against one growing `used` set give 50 distinct names, each made of one word from the `hq` adjective pool and one from the `hq` noun pool.
7. No word in the `hq` pools appears in the `openai` or `anthropic` pools, and each `hq` pool has at least 16 distinct words.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not commission, launch or store any ship; no database, server, CLI or page change.
- Do not add cargo kinds, weights, or formations for other jobs.
- Do not change `weightFor`, `factionOf` or `unknownWeights`.
- Do not update documentation (handled in task V1-TRANSFERS.10).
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
