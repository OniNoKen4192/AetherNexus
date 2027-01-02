# AetherNexus

Fork of Lanes (https://github.com/OniNoKen4192/Lanes), a Claude Code plugin for cross-model task routing. Substantial changes planned — see "Fork notes" below.

Before working in an area, read that area's note in `docs/notes/` (the index is under "Fork notes" below). The notes are the record of what each piece built and decided; this file holds only what every session needs.

## Communication
- Keep replies concise: lead with the answer or result, then only the detail needed to act on it.
- Teach as you go: when making a non-obvious choice, give the one-sentence "why" (the principle, tradeoff, or mechanism), not a tutorial.
- Separate fact from inference. State what was verified (file read, command run, test output) versus what is assumed, and label guesses as guesses.
- Don't speculate beyond the evidence. If something is unknown, say so and name the check that would resolve it — then run that check when it's cheap.
- Never claim something works without evidence: show the command and its result.

## Workflow
- Read the relevant code before proposing changes; cite locations as `path:line`.
- For multi-file or unclear changes, explore and plan before editing. Small, obvious fixes: just do them.
- Keep diffs scoped to the task. No drive-by refactors; flag them instead.
- Fix root causes, not symptoms. Don't suppress errors or skip hooks/tests to get green.
- Commit only when asked. Work on feature branches, never directly on `main`.
- Every third-party file (3D model, texture, font, sound) gets a line in `assets/LICENSES.md` — source URL and license — in the same commit that adds it.

## Fork notes
- `origin` = OniNoKen4192/AetherNexus, `upstream` = OniNoKen4192/Lanes. Sync with `git fetch upstream` + merge/rebase. Push to `upstream` is disabled locally.
- Record divergences from upstream here as they're decided (architecture, renamed modules, dropped features).
- "Here" is now `docs/notes/`: one file per piece, plus one line in the index below. What a note leaves open also gets a line in `docs/OPEN.md`.
- Open items from every note, by area: `docs/OPEN.md`.

Index of `docs/notes/` (oldest first):
- `v0.md`: v0: what replaced `bin/lanes-validate.mjs` and `hooks/`
- `v0-5-serve.md`: v0.5: `nexus serve`, the Bridge page, the event feed
- `v1-scheduler.md`: the scheduler and the trust rungs
- `v1-fuel.md`: fuel, pools, the limiter, refuel
- `command-names.md`: how commands are named (what moves, never the moon)
- `ship-catalogue.md`: ships, jobs, fleets, factions, weights, the catalogue
- `v1-transfers.md`: transfers, supply runs, reconciliation, Fleet HQ, planet state
- `ground-stop.md`: ground stops and recalls (`traffic.ts`)
- `surveys.md`: surveys, the plan check, territories
- `the-map.md`: the map, the map check, `highways`
- `verification-runs-once.md`: full suite once per task, at review; read before delegating
- `shown-words.md`: stored identifiers versus the words a person reads
- `second-try.md`: the scheduler's one resend after a backend failure
- `stream-provides.md`: the map check's rule on `Provides`
- `planet-amend.md`: `planet amend` options
- `codex-adapter.md`: the `codex-exec` adapter
- `landing.md`: the shakedown and landing a system
- `frontier-1.md`: sectors, prospects, the frontier, expeditions
- `frontier-review.md`: frontier fixes after review; put-back systems
- `frontier-split.md`: the brief and the split on a prospect's map
- `the-course.md`: the course, steps, the dry run
- `orchestrator.md`: the orchestrator skill, `--via`, notes
- `open-items-1.md`: first pass over the open items; a recalled ship takes a reply; no cap on `highways` maps
- `delivery-cancelled.md`: migration 011, the stored words for a cancelled delivery (the log is rewritten)
- `still-open.md`: ship art and the legacy `freighter` class still open (the stored words were renamed: `delivery-cancelled.md`)
- `open-galaxy-v1-5.md`: what the Galaxy (v1.5) design still needs
- `cargo-lore.md`: cargo lore (model-named products)
- `cargo-lore-idea.md`: the owner's idea for hand-written production chains
- `founding.md`: founding a galaxy by hand today; the onboarding (fleet founding screen) idea, not designed
- `open-items-2.md`: second pass over the open items (2026-12-14): the unclear ones ruled, every review leftover checked and sorted into fix, design, or known and left
- `loose-threads.md`: the ten fixes of 2026-12-14 (the reply's transaction, the course under a stop, Fleet HQ's line, the survey's test commands, `nexus init`, the missing landing branch)
- `start-program.md`: `nexus home`, the start page, the desktop icon, the per-user folder, the two walks

## Commands
- `npm install` (SDK + MCP client deps; Preact + Vite as dev deps); `npm run build` (tsc to `dist/`, then `npm run build:web` builds the Bridge page from `web/` to `dist/web`).
- `npm test`: full suite, 6.5 to 8 minutes alone on the owner's PC (measured 2026-12-02) and it uses the whole CPU, so never run two at once, even in different worktrees. Builds first. One area: `npm test -- "tests/<dir>/*.test.mjs"` (Node 22.14 rejects a bare directory argument).
- Real adapters: `NEXUS_LIVE=1 npm test -- "tests/live/*.test.mjs"`. Never CI; spends the user's pool, so ask first.
- Validator selftest: `node dist/cli/main.js validate --selftest`
- Bridge: `node dist/cli/main.js serve [--port <n>]` (127.0.0.1, default 7341; open the printed URL). Also `nexus events --follow` and `nexus decision answer <id> --mine | --not-mine`.
- The start program: `nexus home` (from any folder: makes sure one start program runs on 127.0.0.1, default 7340, and opens the browser on its list of galaxies); `nexus home --shortcut` (an icon on the Windows desktop); `nexus serve --background` is what it starts for a galaxy. See `docs/notes/start-program.md`.
- Founding: `nexus init [--force] [--with-fake]` (roles without the `fake` provider unless `--with-fake`; warns when the landing branch does not exist).
- Surveys: `nexus survey send <planet-id>`; `nexus planet amend <planet-id> [--mission <m>] [--territory <glob>]... [--by-survey | --by-hand]`; `nexus planet assign … --by-hand` for a planet whose specs the owner writes.
- The map: `nexus map draw <system-id>`; `nexus map show <system-id> [--out <path>]`; `nexus map approve <system-id> [--file <path>]`; `nexus map redraw <system-id> --note <text>`; `nexus map split <system-id> --keep <stream>... [--note <text>]` (a prospect's map only); `nexus map discard <system-id>`; `nexus system create … --by-hand` for a system whose planets the owner assigns.
- Shakedown and landing: `nexus shakedown run <system-id>`; `nexus shakedown show <system-id> [--out <path>]`; `nexus system land <system-id> [--overrule --note <text>]`. See `docs/LANDING.md`.
- The frontier: `nexus sector add <id> --title <t> --goal <g>`; `nexus prospect sight <id> --title <t> (--purpose <p> | --purpose-file <path>) [--sector <id>] [--builds-on <id>]...`; `nexus frontier`; `nexus frontier order <id>...`; `nexus expedition set-out <prospect-id>...`; `nexus expedition`; `nexus prospect open <id>`; `nexus prospect put-back <id> --note <text>`. See `docs/FRONTIER.md`.
- The course: `nexus course plot [--note <text> | --file <path>]`; `nexus course show [--out <path>]`; `nexus course set [--file <path>]`; `nexus course replot --note <text>`; `nexus course discard`. See `docs/FRONTIER.md`.
- The orchestrator: `/nexus-hq [place]` in Claude Code; `nexus note add <id> | --galaxy (--text <t> | --file <path>)`; `nexus notes [<id>]`; `--via conversation` on any command. See `docs/ORCHESTRATOR.md`.
- Trust rung: `nexus config set trust <manual|verdicts|roundabout|highways>` (a running server picks the change up), or the selector in the Bridge header.
- CI (`.github/workflows/ci.yml`) runs the suite on Linux, Windows and macOS. The macOS job reports but does not block (`continue-on-error`, the owner's decision, 2026-12-08): merge on Linux and Windows green, and look at macOS only when it fails on a test.

## Gotchas
- `npm test` builds first; a stale `dist/` is the usual cause of a test importing a function that "does not exist".
- `node:sqlite` prints an ExperimentalWarning unless run via the npm scripts or the `nexus` entry.
- `npm install` / `npm audit fix` on Windows can drop the optional `@emnapi/core` and `@emnapi/runtime` lock entries, and `npm ci` then fails on Linux and macOS CI: check `git diff package-lock.json` before pushing.
- The built-in default `roles.implement` is `["codex", "fake"]` and `roles.review` is `["claude", "fake"]`, and a reroute walks that order to the `fake` provider, which does no real work. `nexus init` writes the roles without `fake` since 2026-12-14 (`--with-fake` keeps them; test fixtures call `initGalaxy` without `realRoles` and get the default). A galaxy made before that still has `fake` in its roles: take it out before running unattended.
- A Lanes worktree has no `node_modules`; `tests/http/page-*.test.mjs` run `tsc` from `process.cwd()/node_modules`, so link the main tree's `node_modules` into the worktree (a junction) before the full suite, and remove the link before `worktree remove`.
- The upstream Lanes plugin (`lanes@lanes`) is installed in this Claude Code environment; editing files here does not change it.
- Area gotchas are in `.claude/rules/*.md`, each with a `paths` list, and load by themselves when a session reads or edits a matching file (the `tests-*` and `tests.md` files hold the "Tests:" fixture gotchas). A new area gotcha goes there, not here. When working in an area without opening its files, read its rule file by hand.
