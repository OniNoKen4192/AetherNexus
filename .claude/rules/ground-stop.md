---
paths:
  - "src/server/commands/traffic.ts"
  - "src/server/dispatch.ts"
  - "src/server/commands/park.ts"
  - "src/db/reducers/traffic.ts"
  - "web/src/traffic.ts"
  - "web/src/planets.ts"
  - "web/src/components/GroundStop.tsx"
  - "tests/**/*traffic*"
  - "tests/**/*ground-stop*"
  - "tests/server/recall.test.mjs"
---

# Gotchas: ground stops

- Ground stops: `traffic.ts` must not import `dispatch.ts` (`dispatch.ts` imports it for the launch refusal and the recall; `placeIds` reads the moon and planet rows itself). The recall poll is `RECALL_POLL_MS`; tests of `runVoyage` pass `recallPollMs`, while the server and the CLI always use the default, so an end-to-end test needs a script that outlasts one second. Under a stop a refused transfer writes nothing, so a turned-back voyage's reconciliation task is written by the first send after the lift. The page reloads an open moon's detail on `traffic.stopped` / `traffic.resumed` (`isTrafficEvent`), because a stop on a system carries no task id. `web/src/planets.ts` keeps its own copy of the stop reader: `tests/http/page-planets.test.mjs` compiles it without `traffic.ts`, and a parity test keeps the two in step. The one thing the scheduler does at a stopped place: a ship whose process died there is recalled (`recall_stale` in `plan.ts`, `recallStaleMoon` in `park.ts`: the same three events as a live recall, `stale: true` on `voyage.recalled`), so it does not keep a flight slot (`max_concurrent_ships`, `per_provider_max`) from the rest of the galaxy until the lift; with no stop a dead ship is still parked for a person (`park_stale`). At `manual` nothing recalls it and a hand park frees the slot. A stop from another process can land while a pickup is getting ready: `sendDelivery` asks again before the carry-over commit and before the gate, and if the launch itself is refused after the gate, a moon that was `awaiting_pickup` is put back there (`moon.awaiting_pickup` with `because: "ground_stop"`, the only `gated → awaiting_pickup` arrow), so it reads true and can be cancelled; that gate stays on record, so the next pickup is one round further on. A first delivery, a FIX round or a replied park refused in that same instant stays `gated` and is sent after the lift. `resumeTraffic` also finds a moon stop by the task id or moon id stored on the stop itself (`orphanedMoonStop`), because a cancel racing the stop leaves a stop on a moon that `moons.byTask` no longer finds.
