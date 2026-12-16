---
paths:
  - "src/server/commands/course*.ts"
  - "src/validate/course-check.ts"
  - "src/db/events.ts"
  - "prompts/course.md"
  - "web/src/course.ts"
  - "web/src/components/Course.tsx"
  - "tests/**/*course*"
  - "tests/db/steps.test.mjs"
---

# Gotchas: the course

- The course: the default `roles.course` is the review order (`["claude", "fake"]`), so a plotting waiting for fuel on a config that keeps `fake` in that list (the built-in default, `nexus init --with-fake`, a galaxy made before 2026-12-14) is rerouted to the `fake` provider and plots the fake script's course: set `roles.course` before running unattended. At `highways` every expedition's return costs one plotting unasked. A stop on all traffic recalls a plotting; lifting it before the course is discarded plots again at `highways`. The discard is offered under the stop. `course-state.ts` (the read model) imports no command file except `expedition-facts.ts`; `course.ts` imports none of `expedition.ts`, `map.ts`, `answer.ts` or `decision.ts` (`answer.ts` sits above it), and reaches the frontier's commands only through `course-apply.ts`. A step must not call `append`, `appendAll`, `appendSteps`, `trySteps` or `db.transaction`: it returns its events and the caller appends them. The dry run (`trySteps`) really writes inside its transaction and always rolls back, so nothing it did is visible afterwards, the event ids included. `setCourse` reads `input.via` exactly once, between the dry run and the transaction (the set tests hang their races on that read).
- The course: a plotting that fails before launch (the landing branch is missing, the remote cannot be fetched) is reported twice and then left until the course's state in the database changes. Mending the branch or the remote does not change that state, so nothing tries again: `nexus course plot`, or a restart of `nexus serve`, does. Known and left (2026-12-14); a failed opening behaves the same (`frontier.md`).
