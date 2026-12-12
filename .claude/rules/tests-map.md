---
paths:
  - "tests/**/*map*"
---

# Gotchas: tests of the map

- Tests: map worlds are `worldWithStreams([], { map: true })` (one system the orchestrator maps, no planet); the second argument is a config patch or `{ patch, map }`. Replies come from `tests/fixtures/map.mjs` (`mapStream`, `mapReply`, `scriptMap`; `drawnWorld` also writes a survey and an implement script per stream, so a whole waterfall runs). The fake provider reads the system from the prompt's first line (`MAP OF SYSTEM: <id>`) and runs `map-<system-id>.json`, else `map.json`. An end-to-end test starts its server at `manual`, writes its scripts, then raises the rung, or the scheduler draws with the default script first.
- Tests: a prospect's map needs a brief, so replies for a prospect's system come from `mapReply({ brief, streams, split: { keep, reason }, prospect: { id, title, purpose, buildsOn } })` (`drawnWorld` sends a brief; a hand-made system ignores it). A waiting prospect map is `sentWorld(["one"])`, `openProspect`, `scriptMap(w, systemIdFor("one"), reply)`, `drawMap` (see `waitingWorld` in `tests/server/map-split.test.mjs`); a wall hit is `scriptMap(w, id, reply, undefined, { steps: [{ error: { classification: "rate_limited", … } }] })`. To stand in for another process writing between a check and its transaction, the split tests put a getter on `g.config.planning.max_streams`. A new field on a result or a read that an existing whole-object deep-equal covers is an optional key, never a hidden property.
