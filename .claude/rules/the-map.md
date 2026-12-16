---
paths:
  - "src/server/commands/map*.ts"
  - "src/validate/map-check.ts"
  - "prompts/map.md"
  - "web/src/map.ts"
  - "web/src/components/SystemMap.tsx"
  - "tests/**/*map*"
---

# Gotchas: the map

- The map: the default `roles.map` is the review order (`["claude", "fake"]`), so a drawing waiting for fuel on a config that keeps `fake` in that list (the built-in default, `nexus init --with-fake`, a galaxy made before 2026-12-14) is rerouted to the `fake` provider and draws the fake script's map: set `roles.map` before running unattended. At `highways` a system created without `--by-hand` is drawn at once. `map-state.ts` (the read model) imports none of `map.ts`, `system.ts` or `dispatch.ts`. A drawing has no ship: `runVoyage` serves a system (`systemId`) and writes no ship event, and a map voyage is not in `snapshot.voyages`. A discard supersedes a failed drawing in its own transaction, so `discarded` is decided by whether a drawing was launched after the discard, not by the voyage's last event. The live map check (`tests/live/map.live.test.mjs`) was run once on 2026-12-08 on the Claude SDK provider: drew two streams, both at stage 1, from a three-folder brief in 23 s (one sample; Codex has not drawn a map).
- The map: `assignPlanet` writes `planet.assigned` in its transaction and creates the planet's branch and worktree after it. A process that dies in between leaves a planet with no branch; a missing worktree alone is recreated by the next survey, dock or transfer, a missing branch is not, and the next survey or delivery fails on a raw git error. Finishing an approval skips a stream that already has a planet. Known and left (2026-12-14). By hand: `git branch <the planet's branch> <the system's integration branch>`.
