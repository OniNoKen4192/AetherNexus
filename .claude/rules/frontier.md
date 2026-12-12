---
paths:
  - "src/server/commands/frontier*.ts"
  - "src/server/commands/expedition*.ts"
  - "src/db/reducers/frontier.ts"
  - "web/src/frontier.ts"
  - "web/src/components/Frontier.tsx"
  - "tests/**/*frontier*"
  - "tests/**/*expedition*"
  - "tests/**/*prospect*"
---

# Gotchas: the frontier and expeditions

- The frontier: `frontier-state.ts` (the read model) imports no command file except `map-state.ts` and `shakedown-state.ts`; `expedition.ts` imports `system.ts`, which imports `landing.ts`, so `landing.ts` must not import `expedition.ts`: it calls `settleExpedition` from `expedition-return.ts`, which imports only the read model. A prospect's system id comes from the day it is opened (`systemIdFor`), so a system created by hand the same day from the same slug refuses the opening. A crash between `system.created` and the integration branch is finished by `nexus prospect open <id>` (the scheduler does not: `nextToOpen` never names a prospect that is already open). The scheduler's retry memo for a failed opening is keyed on the database only, so a cause outside it (a remote that was missing and now exists) needs a restart of `nexus serve` or an opening by hand.
