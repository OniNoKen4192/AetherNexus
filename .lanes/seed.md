# Seed — 2026-11-29

**HEAD at close:** 4201f42d0512a24786846730305e8c42ea06ed32

**Where we left off:** `main` holds everything through v1 slice 3 piece 1 (transfers and the waterfall, PR #10) and opt-in cargo lore (PR #11). Tree clean, nothing unpushed, no open PRs apart from this rest stop's own. The owner walked the Bridge on a demo galaxy and called it good for now, expecting tweaks once a real project runs at real speed. Pieces 2 to 4 of slice 3 (planning, the map, intake) are not designed.

**Parked:**
- Emily has no collaborator access; her work arrives under the owner's GitHub login and git identity. Needs an invite, her own `gh` login and her own `git config` where her agent runs. The owner is looking into it.
- Owner decision for the piece 2 design: should a spec-only commit to the main tree be exempt from `main_tree_changed` while a delivery flies?
- Cargo lore: the 8 s model deadline is untested live (pinned; raise when a real project runs). Transfer manifests are looked up at display time and every past transfer with lore stays listed under its planet.
- Transfers minors, none blocking: listed in PR #10's description and the git-ignored ledger `.superpowers/sdd/2026-11-28-v1-transfers/progress.md`.
- 19 empty folders under `.lanes/worktrees/`; git-ignored, delete by hand.
- Leftover `nexus-*` folders in the Windows Temp directory from demo and test runs.
- Still open from before: the stored words `dropped` / `moon.dropped` need a migration; ship art per faction; the v1.5 items in the fork notes; no rendering tests for the page.

**See:** triplog.md (2026-11-29 entry) for the session narrative.

**First action on resume:** start the design conversation for slice 3 piece 2 (planning), beginning with the main-tree-commit decision.
