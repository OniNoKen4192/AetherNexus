# TASK: follower-loss-rules

## Meta
- **Task ID**: tracking.06
- **Parent plan**: .nexus/plans/S-20261213-first-track-tracking.md
- **Depends on**: tracking.05
- **Estimated scope**: M
- **Model hint**: sol
- **Gravity**:

## Objective
While following, `Follower` declares and latches `lost_low_score` when the followed detection's score is below `min_score`. It declares `lost_ambiguous` when another person box overlaps the followed box heavily, and `lost_jump` when the followed box moves more than `max_jump_ratio` times its own size in one frame.

## Context
`Follower` in `hockeyvision/tracking/follow.py` (built by tracking.05) already handles clicks, `not_started`, `no_match_at_click`, `lost_missing` and latching. It routes every present-id frame through the private method `_check_loss(det, detections) -> str | None`, which currently returns None. Implement the three rules there. The product rule is: prefer lost over following the wrong player. ByteTrack can swap ids when players cross, so heavy overlap and implausible jumps are treated as identity-swap risk. Jumps are measured relative to box size because the broadcast camera pans: absolute position change means nothing.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/tracking/test_tracking_follow_loss.py` | create | see Acceptance |
| `hockeyvision/tracking/follow.py` | modify | implement `_check_loss` + private geometry helpers |

### Do NOT touch
- `tests/tracking/test_tracking_follow_core.py`: owned by tracking.05. It must keep passing unchanged.
- `hockeyvision/tracking/types.py`, `detector.py`, `fakes.py`, `trackfile.py`.
- Standing exclusions: `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/tracking/follow.py (public API unchanged from tracking.05)
def _iou(a: Box, b: Box) -> float          # 0.0 when no overlap or zero union
def _center(b: Box) -> tuple[float, float]

class Follower:
    def _check_loss(self, det: Detection, detections: list[Detection]) -> str | None
```
Rules, checked in this order (the first hit wins):
1. `"lost_low_score"` if `det.score < config.min_score`.
2. `"lost_ambiguous"` if any OTHER detection in `detections` (a different object from `det`; its `track_id` may be another id or None) has `_iou(det.box, other.box) >= config.ambiguity_iou`.
3. `"lost_jump"` if there is a last tracked box `prev`, and the Euclidean distance between `_center(det.box)` and `_center(prev)` is greater than `config.max_jump_ratio * max(prev.x2 - prev.x1, prev.y2 - prev.y1)`.

Otherwise return None. The rules are not applied on the click frame, which tracking.05 already guarantees. After a missing-frame grace gap, the jump check compares with the last tracked box from before the gap.

## Constraints
- Standard library only. Do not change the public signatures or the tracking.05 behaviour.
- The reason strings are exactly as written above.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- tests/tracking/test_tracking_follow_loss.py tests/tracking/test_tracking_follow_core.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. A followed detection scoring 0.29 (`min_score` 0.3) gives `lost_low_score`. Scoring exactly 0.3 stays tracked.
2. A second person box with IoU ≥ 0.3 against the followed box gives `lost_ambiguous`. A box with IoU about 0.1 does not.
3. A 40×100 box whose centre moves 90 px in one frame stays tracked, while a move of 110 px gives `lost_jump`. Both moves are measured from the previous tracked box.
4. Pan invariance: a sequence where the box drifts 60 px per frame across 10 frames (each step ≤ 1× its size) stays tracked throughout.
5. Every loss reason latches: later frames repeat it even when conditions recover, and a new click resumes tracking.
6. When low score and ambiguity happen on the same frame, the reason is `lost_low_score` (order of checks).
7. `_iou` returns 0.0 for disjoint boxes and 1.0 for identical boxes.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No new `FollowConfig` fields and no velocity/Kalman prediction.
- No changes to click selection or to missing-frame handling.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>

## Amendments

### A1 — 2026-12-13 — human: Ruling on the contradiction: the core test stays unchanged and wins for its case. Rule 2 (lost_ambiguous) does not count another detection that has a track id, already overlapped the followed box at ambiguity_iou or more on the click frame, and has overlapped it on every frame since; once such a detection drops below the threshold it counts like any other from then on. Reason: the owner clicked the player inside that overlap knowingly, so only a new heavy overlap is an identity-swap risk. Detections without a track id are never exempt. Keep this in private state on Follower, cleared by a new click; no new FollowConfig fields. Add a test for the exemption and for its end (overlap ends, then a later overlap gives lost_ambiguous). All seven criteria still apply to overlaps that begin after the click.
