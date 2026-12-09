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

### A conversation with the orchestrator
- **What:** the owner can talk to the orchestrator at Fleet HQ, per system, from the Bridge or from any decision. It reads the whole system (brief, map, every Provides, the log, Fleet HQ's code), answers in words, and proposes actions as existing commands (amend a mission, re-send a survey, cancel a delivery). The owner approves each action.
- **Why:** in the Goblin Ledger trial the survey of `planning` raised concerns because the map cut it loose from the `store` contract. Diagnosing that across streams and drafting the amended mission was done by hand, outside Nexus. Today the orchestrator only draws the map in one shot, and every later decision reaches the owner with two buttons and nobody to ask.
- **Notes:** decided by the owner, 2026-12-09:
  - A conversation starts fresh each time (context limits and idle time make that the normal case; compacted at best), so it is rebuilt from the record. What the orchestrator concludes is written down as events, never left in chat.
  - A built-in idle timer: when the orchestrator reaches a decision point, asks the owner, and gets no answer in 10 minutes, it does a rest stop (writes down where it is and what it is waiting for, then ends).
  - Open: provider and role (`roles.map` is the natural fit), whether a turn takes a flight slot and fuel, whether this is the same thing as intake (slice 3 piece 4), a standing per-system summary the rest stop rewrites.
  - To be designed after the trial.
- **Added:** 2026-12-09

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

## Dropped

Ideas considered and passed on, with a one-line reason — so we don't re-litigate them later.
