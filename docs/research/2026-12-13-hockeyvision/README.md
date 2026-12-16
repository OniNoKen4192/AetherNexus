# HockeyVision: records of the second real project run (2026-12-13)

Copied from `S:\HockeyVision` after its one system landed, before the project was deleted. What happened and what it showed is in `docs/notes/founding.md`.

| File | What it is |
|---|---|
| `nexus.db` | local only, not in the repository (ignored in `.gitignore`); it exists on the owner's PC. A consistent copy of the galaxy's database (1,989 events, integrity check ok). Open it with a build at schema 11 or later. |
| `events.json`, `events.txt` | local only, like the database. The whole event log, as `nexus --json events` and `nexus events` print it. The system's brief, every reply, every audit and all three shakedown reports are in the payloads. |
| `status.txt`, `system.txt`, `fleet.txt`, `notes.txt` | the galaxy as it stood after landing |
| `status.json` | local only, like the database. The same status as JSON. |
| `map.txt` | the approved map |
| `shakedown-last.txt` | the third shakedown's report (rounds 1 and 2 are in the event log) |
| `specs/`, `plans/` | the 20 task specs and the three streams' plans the surveys wrote |
| `config.json` | `.nexus/config.json` as it ended |
| `git-info-exclude.txt` | the project's `.git/info/exclude`, with the two ignore rules added by hand |
| `git-log.txt` | every commit on every branch |
| `product-README.md` | the README the ships wrote for the app |

Not kept: the product's code and tests, and the ships' worktrees.
