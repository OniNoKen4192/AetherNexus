# Survey of stream tracking

The repository is almost empty. It holds only `README.md` (blank), `.nexus/config.json` and `.nexus/.gitignore`. There is no Python code, no `pyproject.toml` and no `package.json`. The configured test command is `npm test`, and `npm test` only works once `package.json` exists with `"test": "python -m pytest"`. So every task depends, directly or indirectly, on the project-setup task. Each acceptance command below is `npm test -- <task's test file>`, which npm passes through to `python -m pytest <file>`.

The stream is cut into 8 tasks, landing in this order:

1. **tracking.01, project scaffold.** Creates `pyproject.toml`, `package.json`, `.gitignore` and `hockeyvision/__init__.py`, plus a smoke test. Every later task builds on it.
2. **tracking.02, shared record types.** Creates `hockeyvision/tracking/__init__.py` (empty) and `types.py`, which hold `Box`, `Detection`, `Click` and `FrameState`. Every later module imports these.
3. **Three parallel branches after tracking.02.** They share nothing except the types, and their shared boundaries are written out in each spec:
   - **tracking.03, detector seam.** The `FrameTracker` Protocol plus `UltralyticsTracker`. Ultralytics is imported lazily, and the test uses a stub `ultralytics` module, so no GPU is needed.
   - **tracking.04, `FakeTracker`.** It satisfies `FrameTracker` structurally. The Protocol text is written identically in tracking.03 and tracking.04, so they can be built in parallel.
   - **tracking.07, track file writer.** `TrackMeta` and `write_track`, for JSON and CSV.
4. **tracking.05 → tracking.06, the `Follower`.** Both tasks touch `hockeyvision/tracking/follow.py`, so they are ordered:
   - tracking.05 builds `FollowConfig` and `Follower`. It covers the click choice, `not_started`, `no_match_at_click`, steady tracking, and `lost_missing` with the `max_missing_frames` grace period and the latch.
   - tracking.06 adds the three "prefer lost over a wrong identity" rules: `lost_low_score`, `lost_ambiguous` (IoU with another person box) and `lost_jump` (jump measured against box size).
   - The Follower is split here because the rule logic is the riskiest part of the stream, and it deserves its own diff and test file.
5. **tracking.08, import guard.** Lands last. It checks that importing every module in the stream leaves `ultralytics` and `torch` out of `sys.modules`. This makes the "no GPU dependencies at import" requirement part of the mission checked by a test.

These specs settle some choices the mission left open, so consumers and the parallel ships agree on them:
- **Missing-frame grace:** while the followed id is missing but still within `max_missing_frames`, `step` returns `tracked=False, reason="lost_missing"`, but the Follower keeps following. Once the count goes past `max_missing_frames`, the loss latches.
- **Jump threshold:** a jump is the distance between box centres, compared with `max_jump_ratio * max(w, h)` of the last tracked box.
- **Ambiguity threshold:** a heavy overlap means IoU >= `ambiguity_iou`.
- **The click frame is always trusted:** no loss rules are applied on it.
- **Detections with no track id:** a detection with `track_id=None` can never be clicked.
- **Latched reason:** after a failed or lost state, the same reason repeats on every frame until the next click.
- **CSV booleans:** written as `true` / `false`.
- **Test file names:** all test files are prefixed `test_tracking_`. This avoids pytest basename clashes with other streams' tests without needing `tests/__init__.py`, which is outside this territory.

`pyproject.toml` declares the console script `hockeyvision.cli:main` as the contract requires. `hockeyvision/cli.py` belongs to a later stream and is not created here. That causes no problem until someone runs the script.
