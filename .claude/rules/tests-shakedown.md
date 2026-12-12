---
paths:
  - "tests/**/*shakedown*"
  - "tests/**/*landing*"
  - "tests/**/*land-request*"
---

# Gotchas: tests of the shakedown and landing

- Tests: shakedown worlds are `deliveredWorld(streams?, patch?)` from `tests/fixtures/shakedown.mjs` (two streams delivered to Fleet HQ, roles on `fake`, `GREEN_SUITE`); replies come from `shakedownReply`, `finding` and `scriptShakedown` (the fake provider reads the system from the prompt's first line and runs `shakedown-<system-id>.json`, else `shakedown.json`). The fixture's galaxy is one commit (the specs) ahead of where the system was cut, so a first shakedown merges it in. A pull-request world adds a local bare repository as `origin` and a stand-in on `w.g.hosting` (`prWorld` in `tests/server/landing-pr.test.mjs`). `tests/server/scheduler-shakedown.test.mjs` takes about 7 minutes alone.
