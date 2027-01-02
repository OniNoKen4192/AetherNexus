---
paths:
  - "src/home/**"
  - "web/home.html"
  - "web/src/home/**"
  - "tests/home/**"
---

# Gotchas: the start program (`nexus home`)

- The per-user folder (`userDir()`, `src/home/user-dir.ts`) is the owner's real one unless `NEXUS_USER_DIR` is set. `tests/guard.mjs` sets it to a temp folder for every test; a script run by hand with bare `node` writes to the real list and records.
- A process that must outlive its starter and have no window is started with `startHidden` (`src/home/background.ts`), never with `spawn(..., { detached: true })`: on Windows a detached process has no console, and every program it then starts that is not told to hide (git, an agent's tools) opens a terminal window (trial, 2026-12-16). And on Windows Node ends its children when it exits: a starter that must hand something on waits for it (`c64906d`).
- The access token is in `home.json`, in `servers/<key>.json`, in the sign-in URL and in the cookie `nexus_token_<port>`, and nowhere else: not in a log, an event, a refusal or the galaxy's repository. The log files of hidden processes are in the same folder; print nothing there that holds a token or a sign-in URL.
- Claude's sign-in answer holds an e-mail address and organisation names. They stay inside `src/home/machine.ts`.
- `rowOf` (`src/home/galaxies.ts`) asks the running server before it looks for `.nexus/config.json`: a server whose folder lost its config must still read as running, or nobody can stop it from the page (seen 2027-01-01).
- Tests: `stopGalaxyServer` answers when the record is gone, and the process still holds its folder for a moment after that. Wait for the pid to end before removing the galaxy's temp folder, or the cleanup fails with `EBUSY` on Windows.
- Tests never open a browser and never run the real `claude` or `codex`: `startHome` takes a `machine` function, `checkMachine` a `run`, `createShortcut` a `run`.
- The desktop icon runs this checkout's `dist/cli/main.js`. A start program or galaxy server that is already running keeps the build it was started with: close or stop it after a rebuild before judging a change by the page.
