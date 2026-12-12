# Whiteboard

Parking lot for feature ideas and future development. Nothing here is committed work — it's a place to capture thoughts so they don't get lost. When an idea graduates, move it to a plan/issue and delete it from here.

## How to use

- Add ideas under **Ideas** with a short name, a one-liner, and any context worth keeping.
- Don't over-polish entries; a rough note beats a lost idea.
- Periodically triage: promote, park longer, or drop.

## Ideas

<!-- Template:
### Idea name
- **What:** one-line description
- **Why:** the problem or opportunity it addresses
- **Notes:** rough thoughts, open questions, links
- **Added:** YYYY-MM-DD
-->

### Cargo that suits its ship
- **What:** let a catalogue cargo entry name the hulls or formations it suits, and filter on that when a trip's cargo is drawn.
- **Why:** cargo is drawn by weight alone (`pickCargo` in `src/core/catalogue/pick.ts`), so a mining vessel carries "spare parts" as often as "ore samples". Fluff only, no function.
- **Notes:** seen in the Goblin Ledger trial (Calm Crossing, `store.10`). A formation already filters by weight and faction the same way; an entry with no list would suit every ship. Fits with the hand-written production chains idea in the transfers design, §2.
- **Added:** 2026-12-09

## Graduated

Ideas that moved on to real planning (link to where they went).

- **Roundabout (v2)** → `docs/superpowers/specs/2026-07-25-roundabout-automation-design.md` (declared-trust automation ladder + `/lanes-run`). Graduated 2026-07-25.
- **Highways (v3)** → `docs/superpowers/specs/2026-07-25-highways-streams-design.md` (two-level stream orchestration: stream map + `/lanes-highway` + `routing.attention`). Graduated 2026-07-25.
- **Claude failover** → `docs/superpowers/specs/2026-07-26-claude-failover-design.md` (declared `backend.failover_tiers` + `lanes-claude-implementer` re-dispatch in unattended runs). Graduated 2026-07-26.
- **Rest stop** → `docs/superpowers/specs/2026-07-26-rest-stop-design.md` (`/lanes-rest-stop` guided close-out + `triplog.md` + seed pointer hook). Graduated 2026-07-26.
- **A conversation with the orchestrator** → `docs/superpowers/specs/2026-12-12-orchestrator-conversation-design.md` (piece 1: the `orchestrator` skill and `/nexus-hq` for a Claude Code session, `--via` on the CLI, notes in the log; a Bridge panel and a hosted session are piece 2). The owner's decisions of 2026-12-09 kept: a conversation starts fresh and is rebuilt from the record; conclusions are written down as events. Dropped for piece 1: the idle timer. Graduated 2026-12-12.

## Dropped

Ideas considered and passed on, with a one-line reason — so we don't re-litigate them later.
