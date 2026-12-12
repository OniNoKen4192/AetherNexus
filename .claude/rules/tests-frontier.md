---
paths:
  - "tests/**/*frontier*"
  - "tests/**/*expedition*"
  - "tests/**/*prospect*"
---

# Gotchas: tests of the frontier

- Tests: frontier worlds use `sight(w, id, extra)` and `sentWorld(ids, patch)` from `tests/fixtures/frontier.mjs` (prospects sighted, each building on the one before, and an expedition sent; the world also holds the fixture's own hand-made system `Waterfall`). A test that needs a prospect's system without the whole chain appends `prospect.opened` with an existing system's id, and `system.landed` for a landing. Scripts for a prospect's system are written before it exists, by its id: `systemIdFor("<prospect id>")` with `drawnWorld` and `scriptShakedown`.
