---
paths:
  - "src/server/commands/transfer.ts"
  - "src/server/commands/reconcile.ts"
  - "src/server/commands/planets.ts"
  - "tests/**/*transfer*"
  - "tests/**/*reconcile*"
  - "tests/**/*waterfall*"
---

# Gotchas: transfers, Fleet HQ, reconciliation

- Fleet HQ's worktree is `.nexus/worktrees/<system-id>/hq` (recreated if deleted by hand). A transfer or a supply run refuses a target worktree with uncommitted changes and merges nothing.
- A carry voyage is never "in flight" (`voyages.inFlight` excludes role `carry`). One left `launched` or `working` was left by a process that died mid-transfer: `planetActions` offers nothing while it is open, the next `sendTransfer` / `sendSupplies` finishes that same voyage, and the scheduler plans it when the voyage's owner pid is dead or its own.
- A reconciliation task's spec names no fake script, so on the fake provider it runs `happy`. Tests that need it to resolve a conflict overwrite `happy.json` in the world's own scripts directory (`reconcileWith` in `tests/server/reconcile.test.mjs`).
