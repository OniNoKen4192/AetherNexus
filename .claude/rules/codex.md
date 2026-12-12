---
paths:
  - "src/providers/codex-exec/**"
  - "tests/providers/codex*"
  - "tests/fixtures/codex-run.mjs"
  - "tests/live/codex*"
---

# Gotchas: Codex

- Codex: the adapter starts `codex exec --json` (and `codex exec resume <id>`), one process per flight. On Windows `codex` is npm's `codex.cmd`, so the command goes through a shell: every argument is a fixed word or passes `SAFE_TOKEN` (model ids, session ids), the prompt goes in on stdin and the working directory is the process's own; anything else on that command line needs the same care. An abort ends the process tree with `taskkill /T` there. Codex writes progress and warnings to stderr, shown in the feed as `codex: …` lines. The ship inherits the server's environment without `NODE_TEST_CONTEXT`: with it a ship's own `node --test` prints nothing (the old adapter passed only a short safe list of variables). Live check 2026-12-09 on 0.153.4 (`tests/live/codex-exec.live.test.mjs`): one delivery with a real write, 30 s, three commands; a resumed round, a wall hit and an abort have not been flown live. The Lanes plugin (`lanes@lanes`) still starts `codex mcp-server`, which Codex CLI 0.154.0 removed, so the machine's Codex stays at 0.153.4 for as long as Lanes is used here (`npm install -g @openai/codex@0.153.4`, with every `codex.exe` closed or npm leaves a mixed install). 0.145.0's elevated Windows sandbox took about 10 s per command and hung some writes; 0.153.4 takes about 1 s (measured 2026-12-09).
