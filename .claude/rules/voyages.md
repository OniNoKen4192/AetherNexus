---
paths:
  - "src/server/dispatch.ts"
  - "src/server/commands/customs.ts"
  - "src/server/commands/delivery.ts"
  - "src/server/commands/dock.ts"
  - "src/server/commands/park.ts"
  - "src/db/reducers/voyages.ts"
  - "src/db/reducers/ships.ts"
  - "src/core/transitions.ts"
  - "tests/server/customs*"
  - "tests/server/delivery*"
  - "tests/server/dock*"
  - "tests/server/park*"
  - "tests/server/stranded-ships.test.mjs"
  - "tests/server/tree.test.mjs"
---

# Gotchas: voyages, customs, the main tree

- An event that ends a voyage is written in one transaction with the release of its ship (`appendAll`): customs' return, a supersede (FIX, reply, cancel), out of fuel, a dock. Keep it that way when adding a new way for a voyage to end. A ship stranded by an older build (`assigned`, no open or parked voyage) is released when `nexus serve` starts and by `nexus fleet recover`, logged as `ship.released` with outcome `recovered`. Plain `nexus fleet` only reads.
- Customs' verdict and what it does to the delivery are one transaction (`recordVerdict` in `src/server/commands/customs.ts`), but the customs voyage's return is written before it. A crash in between leaves the moon `reviewing` with the verdict only in the voyage's report (`unrecordedReturn`): the action `record_verdict` is then offered (`verdict.record` / `recordVerdict` / `nexus verdict record`, Bridge button "Record verdict"), which records the stored verdict without a ship, a provider or the limiter; the scheduler does it at `verdicts` and `roundabout`. `customs.send` refuses such a moon. The FIX amendment to the spec is written after the verdict and is finished by the next delivery if a crash cut it short (`amendForFix`, marked by `for_verdict` on `moon.amended`).
- A commit to the main tree while a delivery is flying moves HEAD, so that voyage opens `main_tree_changed` when it returns, and the pending question also stops the planet's transfer and supply run until it is answered. `tree.written` excuses paths, never a HEAD move. A survey commits nothing, so it does not do this: its spec files are written uncommitted, after a `tree.written` that excuses them.
