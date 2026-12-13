# Triplog

Session-by-session project memory, newest first: what shipped, what
was decided and why, what was left loose. Written by /lanes-rest-stop;
the dated specs remain the deep record each entry links to.

## 2026-12-13 — the orchestrator skill; open items; the second real project (HockeyVision)

**Shipped:** fbe2707..8d7e8b1 — merged to `main` (PRs #34–#37): the `orchestrator` skill, `/nexus-hq`, notes in the log and `--via` (#34); `CLAUDE.md` split into `docs/notes/`, path-scoped rules and `docs/OPEN.md` (#35); open items, first pass: a recalled ship's moon takes a reply, a reply during a pickup's preparation flies with that ship, the map's territory rule, a database from a newer build is refused (#36); migration 011: a cancelled delivery is stored in its own words and the log is rewritten (#37). Full suite on the migration branch: 2109 tests, 0 fail. Not shipped: HockeyVision, a throwaway project, was founded by hand and landed one system of 20 tasks; its records are in `docs/research/2026-12-13-hockeyvision/`.

**Decisions:**
- The orchestrator is a Claude Code session with a skill, not a separate component: Aether Nexus is an automation skin over what the owner and a session already do. Design: `docs/superpowers/specs/2026-12-12-orchestrator-conversation-design.md`.
- A recalled ship's moon accepts new instructions before it is sent again; no cap on `highways` maps; the stored word `dropped` was migrated, not left (`docs/notes/open-items-1.md`, `delivery-cancelled.md`).
- The orchestrator may change the galaxy's plumbing by hand on the owner's yes (ignore rules, the config, build leftovers); product code, specs and the database stay with ships and commands. Drafted in the skill, not committed.
- A delivery set adrift is handled in conversation with the orchestrator; that counts as the way to deal with it, and no Bridge feature is needed for it.
- Founding a galaxy is to be designed as one onboarding process (a fleet founding screen); discussion before anything is recorded as decided.
- On HockeyVision: an overlap that existed at the click is exempt from the lost-player rule until it ends (the session's ruling, flagged by the shakedown as a trade-off); the system was landed over one blocking finding by overrule.

**Loose ends:** uncommitted drafts on `docs/founding-open-items` (`docs/notes/founding.md`, `docs/OPEN.md`, `docs/ORCHESTRATOR.md`, `skills/orchestrator/SKILL.md`, `CLAUDE.md`, `.gitignore`, `docs/research/`); `.lanes/config.json` modified locally; 11 empty folders under `.lanes/worktrees/`; `S:\HockeyVision` still on disk; `@modelcontextprotocol/sdk` not yet removed; not tested: the orchestrator diagnosing an adrift ship, the frontier path on a real project, cargo lore's 8 s deadline.

## 2026-12-12 — slice 3 finished; the trial's fixes; the frontier, expeditions and the course

**Shipped:** 4862a1b..ff32838 — merged to `main` (PRs #14–#33): surveys (#15); the map and the rung `highways` (#16, #17); the shakedown and landing a system (#28); from the Goblin Ledger trial: shown words (#21), a stored pid is not an identity (#22), one second try after a backend failure (#23), what a stream provides (#25), `planet amend` does more (#26), the `codex exec` adapter (#27); the frontier and expeditions, part 1 (#30); part 2: the brief and the split on the map drawing (#32) and the course (#33). Full suite on the course branch: 2068 tests, 0 fail. Live checks, one sample each on the Claude SDK: survey, map, shakedown, split, course.

**Decisions:**
- Each piece's decisions and departures are in its fork note under `docs/notes/` and its design under `docs/superpowers/specs/` (2026-11-29 planning, 2026-12-04 map, 2026-12-10 landing, 2026-12-10 backlog-sprints, 2026-12-11 frontier-flights).
- The owner always approves the map, lands a system, sets a course and sends an expedition: no rung does these.
- The scheduler never moves the owner's branch: a landing on record whose branch has not moved is the owner's to finish.
- Verification runs once: a ship checks its own task's tests, and the full suite runs once per task at review, never two at a time on the machine.
- `codex exec` replaced `codex mcp-server` (removed in Codex CLI 0.154.0); the machine's Codex stays at 0.153.4 while the Lanes plugin is used here.
- Part 2 of the frontier was built as two pieces riding on existing flights where possible: the brief and the split ride on the map drawing; the course is one flight, one text, one answer.
- A course is checked by a dry run of the frontier's own commands, so there is one set of rules. Rejected: a second copy of the rules in the validator.
- macOS CI reports but does not block.

**Loose ends:** see `.lanes/seed.md` (2026-12-12).

## 2026-12-01 — ground stop; planning piece designed

**Shipped:** 4201f42..4862a1b — merged to `main`: the ground stop (PR #13, ten plan tasks through Lanes plus three fixes from the whole-branch review): `traffic.stop` / `traffic.resume` on a system, a planet, a moon or all traffic; launches, customs, docks, transfers and supply runs refused under a stop; ships in flight recalled by a one-second poll of the shared database (voyage status `recalled`); the scheduler plans nothing at a stopped place; migration 005; banner, markers and controls on the Bridge. Also on `main`: the approved design for slice 3 piece 2, planning (surveys), with no code yet. CI green on all five jobs.

**Decisions:**
- The ground stop was built before the planning piece, between slice 3's pieces 1 and 2: the owner wants to be able to stop any effort in progress, whatever its type. Spec `docs/superpowers/specs/2026-11-29-v1-ground-stop-design.md`.
- A stop questions and undoes nothing: a recalled ship ends `recalled`, its cargo awaits pickup, and there is no park, no decision and nothing said to the limiter. Wording: a stop is issued and lifted, a ship is recalled.
- A cargo-lore answer that arrives under a stop is discarded and paid for again after the lift. The owner's ruling: the cost is small and rarely met.
- Finishing what had begun is not refused: an open carry voyage in the same direction, and a dock whose merge has started (`en_route`).
- `traffic stop <id> --all` is refused instead of ignoring the id.
- Changed after the whole-branch review, at the owner's word: the scheduler does one thing at a stopped place, recalling a ship whose process died there, so it does not keep a flight slot from the rest of the galaxy. The design had said housekeeping waits for the lift.
- A pickup refused by a stop after its gate is put back to `awaiting_pickup` (new arrow `gated → awaiting_pickup`); the gate stays on record, so the next pickup is one round further on. Rejected: un-recording the gate, which risked a false "raided by pirates".
- A moon stop can be lifted by the task id or moon id stored on the stop itself, so a cancel racing the stop cannot leave one that nobody can lift.
- User docs went to `README.md`; `docs/USER-GUIDE.md` is the Lanes guide inherited from upstream.
- Pipeline: Task 8's spec was corrected and re-emitted as 08B; Task 4 went to review although the Codex call had timed out, because the work was complete and checked.

**Loose ends:** see `.lanes/seed.md` (2026-12-01).

## 2026-11-29 — fuel follow-ups, transfers and the waterfall, cargo lore

**Shipped:** 42ec34f..4201f42 — merged to `main`: the ship catalogue (PR #7); fuel follow-ups 1–6, with crash-safe customs verdicts, `record_verdict` and the test guard `NEXUS_NO_REAL_ADAPTERS` (PR #8); two open items for v1.5 in the fork notes (PR #9); v1 slice 3 piece 1, transfers and the waterfall: `transfer.send`, `supplies.send`, planet dependencies, the scheduler running the waterfall at `verdicts` and `roundabout`, conflicts turned into reconciliation tasks, migration 004, planets by stage on the Bridge (PR #10, ten plan tasks through Lanes, nothing parked); opt-in cargo lore, Emily's contribution (PR #11). Full suite on the final tree: 898 tests, 0 fail; CI green on all five jobs.

**Decisions:**
- Slice 3 is built as four pieces, back to front: transfers, planning, the map (`highways`), intake. Transfers first because every later piece needs somewhere to send its output.
- A planet is a place: never "finished", "closed" or "adrift". Its finished work is cargo, and what it holds, has delivered and has been supplied with is projected from events. Spec `docs/superpowers/specs/2026-11-28-v1-transfers-design.md`.
- The owner manages Fleet HQ; the orchestrator is the owner's trusted direct report. The orchestrator assigns dependencies and the server runs the waterfall, so the owner never times a transfer.
- A transfer is a real voyage (role `carry`, fleet and faction `hq`), not a bare git step: rejected the lighter option so transfers show up in the fleet, the log and the Bridge like every other trip.
- A conflict becomes a task (`<stream>-RECONCILE-<n>`), not a question for the owner: with code in a language the owner does not write, resolving it by hand is what would end up delegated anyway. Two reconciliations in a row, and the third conflict asks.
- A first delivery to a planet whose dependencies have not arrived, or that is due supplies, is refused at every rung. Four older tests that expected a hand-sent one to be accepted were changed.
- Cargo lore: lore sits on transfer and supply-run manifests, not delivery rows, so "cargo" keeps one meaning; nothing shows until real lore exists; the model call checks the pool first, and a provider with no metered pool needs no reading.
- Emily owns her contribution: review feedback goes to her to fix, unless the owner says otherwise. PR #11 was merged with two fixes of mine at the owner's word.
- Deferred to the piece 2 design: a commit to the main tree while a delivery flies opens `main_tree_changed` and holds that planet's transfers, which would stall a planner that commits specs mid-run.
- Pinned by the owner: the lore call's 8-second deadline has never been run live; raise it when a real project runs.
- Ledger with the reviewers' minors for transfers: `.superpowers/sdd/2026-11-28-v1-transfers/progress.md` (git-ignored); the same list is in PR #10's description.

**Loose ends:** see `.lanes/seed.md` (2026-11-29).

## 2026-11-20 — v1 scheduler, fuel and limiter, command rename, ship catalogue

**Shipped:** 2ed1514..42ec34f — merged to `main`: npm audit fix (PR #3); v1 slice 1, the scheduler and the lower trust rungs with a rung selector on the Bridge (PR #4); v1 slice 2, fuel readings, the limiter, refuelling and the fuel gauge (PR #5); commands renamed after what moves (PR #6). On `design/ship-catalogue` (27 commits, not pushed): ships as lasting records with job, fleet, faction, weight and formation, commissioned on demand inside the launch transaction; cargo drawn per trip; the catalogue (`src/core/catalogue/`, optional `.nexus/catalogue.json`); migration 003; reads, `nexus fleet` and the Bridge show ships in words; voyage-ending events release their ship in the same transaction, with `nexus fleet recover`. Full suite on the branch: 764 tests / 760 pass / 4 live skipped / 0 fail.

**Decisions:**
- The scheduler runs only inside `nexus serve`; `plan.ts` decides and `loop.ts` acts. A first delivery is refused until the moon's dependencies are settled, at every rung. An action refused twice in a row parks the moon. Spec `docs/superpowers/specs/2026-11-14-v1-scheduler-design.md`.
- Every launch and inspection asks the limiter first, whoever sends it. A held ship is rerouted or waits, never parked; `adrift` now means only "needs a person". A second wall hit in a row on one provider parks the moon `rate_limited`. Spec `docs/superpowers/specs/2026-11-15-v1-fuel-design.md`.
- Commands are named after what moves (`delivery.send`, `customs.send`, `cargo.dock`, `delivery.cancel`), with no aliases. The job is a "delivery"; "freighter" and "carrier" are hulls and formation names only, enforced by `tests/wording.test.mjs`.
- Fleet size is never a limit, and there is no cap on open deliveries (owner's decision). The only limits are the two scheduler caps, dependencies and fuel. Spec `docs/superpowers/specs/2026-11-19-ship-catalogue-design.md`.
- Reducers copy ship and cargo data from the event and never read the catalogue or config, so a catalogue edit never changes a ship that exists and rebuild stays byte-equal.
- A ship left `assigned` by a crash was silently replaced by a new one. Fixed at the root: every event that ends a voyage is written with the ship's release in one transaction (`appendAll`). Ships stranded by older builds are released at `nexus serve` start and by `nexus fleet recover`; plain `nexus fleet` stays read-only, because a read must not write.
- A crash between a customs return and its verdict leaves the moon `reviewing` with no action offered. Owner's decision 2026-11-20: a follow-up, not a blocker for the ship catalogue PR.
- Ship-catalogue Task 2: the Codex call went silent for 1800 s and was aborted while Codex finished the work. Merged after my own verification plus a one-line doc fix, not a second Codex round (owner's decision).
- Migration 003 and the `dispatch.ts` changes (security-routed) were done with the owner's go, not unattended.
- Ledgers with every review's minors: `.superpowers/sdd/2026-11-15-v1-scheduler/`, `2026-11-15-v1-fuel/`, `2026-11-19-ship-catalogue/` (git-ignored).

**Loose ends:** see `.lanes/seed.md` (2026-11-20).

## 2026-11-14 — v0.5 Bridge designed, built through Lanes, merged

**Shipped:** bbb92b9..2ed1514 (PR #2, merge commit) — `nexus serve`: a loopback HTTP server (127.0.0.1, per-start token exchanged for an HttpOnly SameSite=Strict cookie, Host and Origin checks, `.nexus/server.json` lock) with reads, a server-sent-events feed with `Last-Event-ID` replay, HTTP commands and a voyage runner that runs voyages concurrently and cancels them; limits enforced inside the launch transaction; per-voyage git log scope (`withGitLog`) replacing the single-flight ruling; main-tree change detection with a "was that you?" decision (`nexus decision answer`); `nexus events --follow`; the Bridge page (`web/`, Preact + Vite, built to `dist/web`) covering the whole moon lifecycle, routing order and ship retire. 379 tests (2 live skipped); CI green on 5 OS/Node jobs. Done-when proven twice: `tests/e2e/bridge.test.mjs` and a Chrome walkthrough (REJECT → reply → APPROVE → dock from the page).

**Decisions:**
- Server-sent events, not the WebSocket the parent design named: the feed is one-way, so SSE gives reconnect and replay for free; commands are plain HTTP POST. Spec `docs/superpowers/specs/2026-11-13-v0.5-bridge-design.md`.
- Cookie auth on loopback stands. The cookie is not port-scoped (browsers don't scope by port); cross-origin requests are refused and every `GET /api/*` is read-only. Documented as a known limitation in the README.
- The page decides nothing: it renders exactly the actions the server lists and applies nothing optimistically. Cost accepted: brief windows where the page shows old state.
- No idempotency guard on `moon.reply` (owner decision): a second reply is allowed by design and the server cannot tell a duplicate from a deliberate note. Plan Review Focus 3 amended.
- Drop is offered only once a moon is parked; on an audited moon the main-tree question is answered first. Spec §5.3 annotated with the as-built behaviour.
- A voyage with this server's pid that the runner no longer tracks is "stale" and parkable; HTTP `moon.park` refuses a voyage the runner is still running. Found by the final review (a failure just after launch orphaned the voyage and held a slot).
- `useCommand` keeps its request state across a change of the open moon; controls tied to a moon reset by remounting (keyed by task id, never by list position). Three task reviews failed on this class of defect before the hook was fixed at the root.
- Executed through Lanes at the `roundabout` level: Codex built the 11 DELEGATE tasks in worktrees, Claude did the 7 KEEP tasks (security-routed ones via the superpowers subagent loop) and every review. Codex's Windows sandbox set to `elevated` (the unelevated one cannot create pipes, so Node children failed `spawn EPERM`).
- Page components cannot be rendered under `node --test`; their tests check the built bundle and source text. Reviewers verified behaviour by rendering the real components on a fake DOM against a recording stub. A proper rendering test setup was not added.
- Fuel gauge, limiter and rung selector deferred to v1.
- Full ledger of rulings and deferred minors: `.superpowers/sdd/2026-11-13-v0.5-bridge/progress.md` (git-ignored).

**Loose ends:** see `.lanes/seed.md` (2026-11-14).

## 2026-10-14 — Fork Lanes → Aether Nexus; v0 skeleton designed, built, merged

**Shipped:** c5991ab..bbb92b9 (PR #1, merge commit) — standalone Node/TypeScript orchestrator: append-only SQLite event log with pure-reducer projections and byte-equal rebuild; generated terrain (systems→planets→moons) and a named ship roster per provider; `Git` class as the only git caller (refusal list, ceiling dirs, scrubbed env, worktrees under `.nexus/worktrees/`); ported gate/audit; moon/voyage transition tables; launch/inspect/dock/reply/drop/park/retire commands; fake, claude-sdk and codex-mcp adapters; `nexus` CLI; e2e suite on every fake script (CI gate, green on 5 OS/Node jobs); `bin/lanes-validate.mjs` and `hooks/` retired. Live: Claude and Codex adapters pass; stretch (Codex implements, Claude approves, dock) proven in a scratch repo.

**Decisions:**
- Places don't move, ships do: tasks are moons (terrain generated at system create, grown by discovery), work travels as voyages of named ships; Fleet HQ = integration branch. Why: the UI tracks ship movement; moons popping in/out made no sense. Spec `docs/superpowers/specs/2026-10-13-v0-skeleton-design.md` §4.0–4.2.
- Integration branch at every rung (tightening Lanes, which merged into the working branch below `highways`): the server does the merging, so the cost is nil. Parent design §7.
- Fake adapter is v0's CI gate; real adapters are a stretch, because CI can't log in. Spec §1.
- History keyed by assignment id, not task id or moon body — drop + re-assign (same or different id) must not inherit history. Two rounds of fixes; rejected: task-id keying (not unique across assignments).
- Git safety judged by the repository git resolves to, not the path string (`GIT_CEILING_DIRECTORIES`, stripped `GIT_*` env, registration check) after a probe committed onto `main` from a leftover worktree shell.
- Dock and FIX carry-over re-audit before committing; audit exempts exact `carried_sha` values instead of a spoofable author email; allowlist narrowed so `.nexus/config.json` edits are out of scope.
- `tools:` is a strict allowlist in the Agent SDK (spike-proven, `docs/spikes/2026-10-14-sdk-probe/`) → per-role tools lists, not `disallowedTools`.
- Paths canonicalized with `realpathSync.native` — GitHub Windows runners use 8.3 short TEMP paths.
- Schema stayed on migration 001 throughout (pre-release; no persisted DBs).
- Full ledger of ~30 rulings and deferred minors: `.superpowers/sdd/2026-10-13-v0-skeleton/progress.md` (git-ignored).

**Loose ends:** see `.lanes/seed.md` (2026-10-14).
