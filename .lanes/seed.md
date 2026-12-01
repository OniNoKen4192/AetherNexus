# Seed — 2026-12-01

**HEAD at close:** 4862a1b7605658a9575fb9a771525abb4ec0a418

**Where we left off:** `main` holds everything through the ground stop (PR #13), merged with CI green on all five jobs. Tree clean, nothing unpushed, no open PRs apart from this rest stop's own. The design for slice 3 piece 2, planning (surveys), is approved and on `main`; its implementation plan is not written. Pieces 3 and 4 (the map, intake) are not designed.

**Parked:**
- Owner decision: should a recalled moon accept new instructions before it is sent again? Today a reply is accepted only on a parked moon.
- Ground stop minors, none blocking: the refusal message shows a raw timestamp; a planet is named without its system; the stop is re-read several times per snapshot; test gaps (a sibling moon carrying on under a stop, finishing a half-done dock, page rendering, the stop vocabulary in the wording test). Ledger: `.superpowers/sdd/2026-11-29-v1-ground-stop/progress.md` (git-ignored).
- Emily has no collaborator access; her work arrives under the owner's GitHub login and git identity.
- Cargo lore: the 8 s model deadline is untested live (pinned; raise when a real project runs).
- 26 empty folders under `.lanes/worktrees/`; git-ignored, delete by hand. Leftover `nexus-*` folders in the Windows Temp directory.
- Still open from before: the stored words `dropped` / `moon.dropped` need a migration; ship art per faction; the v1.5 items in the fork notes; no rendering tests for the page.

**See:** triplog.md (2026-12-01 entry) for the session narrative.

**First action on resume:** write the implementation plan for the planning piece from `docs/superpowers/specs/2026-11-29-v1-planning-design.md`.
