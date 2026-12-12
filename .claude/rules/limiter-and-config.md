---
paths:
  - "src/server/limiter/**"
  - "src/config/**"
  - "src/core/catalogue/**"
  - "src/core/fleet.ts"
  - "src/server/galaxy.ts"
  - "src/server/commands/config.ts"
  - "tests/config/**"
  - "tests/**/*limiter*"
  - "tests/**/*fuel*"
  - "tests/**/*catalogue*"
---

# Gotchas: the limiter, fleet config, the catalogue

- The limiter's clock is `g.now()`; a wall hit holds a pool for at least 60 s whatever reset the provider gave. Tests move `g.now` instead of sleeping.
- `fleet.freighters`, `fleet.customs`, `fleet.carriers` and `fleet.surveyors` are still accepted in `.nexus/config.json` and ignored: ships are commissioned on demand. `fleet.name_theme` and `fleet.seed` still matter.
- `.nexus/catalogue.json` and `providers.<id>.weights` are read when a galaxy is opened; an invalid catalogue, or a weight the catalogue does not list, refuses the open (and a running server refuses to reload such a config). A catalogue edit needs a restart of `nexus serve`, and never changes a ship that already exists.
