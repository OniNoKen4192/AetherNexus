---
paths:
  - "src/server/commands/survey*.ts"
  - "src/server/commands/territory.ts"
  - "src/validate/plan-check.ts"
  - "prompts/plan.md"
  - "web/src/components/PlanetSurvey.tsx"
  - "tests/**/*survey*"
  - "tests/**/*plan-check*"
  - "tests/**/*plan-role*"
  - "tests/server/territory.test.mjs"
---

# Gotchas: surveys

- Surveys: the default `roles.plan` is `["claude", "fake"]`, so a survey held for fuel on a config that keeps `fake` in that list (the built-in default, `nexus init --with-fake`, a galaxy made before 2026-12-14) is rerouted to the `fake` provider and charts the fake script's task: set `roles.plan` before running unattended. At `roundabout` a planet assigned with a territory is surveyed at once unless it was assigned `--by-hand`. A survey of stream `a` is refused while a task or a spec file named `a.<digit>…` exists (`a.99`, `a.01-FIX1.md`; `a.b.01` belongs to stream `a.b` and does not count), and while its overview file `<plans_dir>/<system-id>-<stream-id>.md` exists: both before any fuel is spent. `survey-state.ts` (the read model) imports none of `planets.ts`, `decision.ts` or `dispatch.ts`; `planets.ts` and `survey.ts` import it, and `answer.ts` sits above `decision.ts` and `survey.ts` so neither imports the other. A superseded adrift survey ship is not reused in the same launch transaction: a new one is commissioned. The live survey check (`tests/live/survey.live.test.mjs`) was run once on 2026-12-03 on the Claude SDK provider: charted three tasks from a three-file stream in 51 s (one sample; Codex has not flown a survey).
