# TASK: follower-core

## Meta
- **Task ID**: tracking.05
- **Parent plan**: .nexus/plans/S-20261213-first-track-tracking.md
- **Depends on**: tracking.02
- **Estimated scope**: M
- **Model hint**: terra
- **Gravity**:

## Objective
`hockeyvision.tracking.follow` provides `FollowConfig` and `Follower`. Given an owner click, `Follower` picks a detection and follows its `track_id` frame by frame. It reports `not_started` before any click and `no_match_at_click` when a click hits nothing. It declares `lost_missing` when the followed id disappears, and the lost state latches until the next click.

## Context
The Follower must prefer "lost" over following the wrong player. This task builds the state machine and the missing-id rule. tracking.06 then adds three more loss rules to the same file: low score, ambiguity and jump. Structure the code so tracking.06 can add them in one private check method without rewriting `step`. The required shape is below. Camera pans mean absolute positions are meaningless, but that matters only for tracking.06.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/tracking/test_tracking_follow_core.py` | create | see Acceptance |
| `hockeyvision/tracking/follow.py` | create | FollowConfig, Follower |

### Do NOT touch
- `hockeyvision/tracking/types.py`, `__init__.py`, `detector.py`, `fakes.py`, `trackfile.py`.
- Standing exclusions: `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/tracking/follow.py
from hockeyvision.tracking.types import Box, Click, Detection, FrameState

@dataclass
class FollowConfig:
    min_score: float = 0.3
    ambiguity_iou: float = 0.3
    max_jump_ratio: float = 1.0
    max_missing_frames: int = 0
    click_margin_px: float = 10.0

class Follower:
    def __init__(self, config: FollowConfig | None = None) -> None   # None -> FollowConfig()
    @property
    def is_following(self) -> bool
    def step(self, frame_index: int, time_s: float, detections: list[Detection],
             click: Click | None = None) -> FrameState
    # private hook extended by tracking.06; in this task it always returns None:
    def _check_loss(self, det: Detection, detections: list[Detection]) -> str | None
```
Behaviour of `step`, called once per frame in order:
- If `click` is given and `click.frame_index != frame_index`, raise `ValueError`.
- **Click handling.** Candidates are the detections with `track_id is not None` whose box, grown by `click_margin_px` on every side, contains `(click.x, click.y)` (edges inclusive).
  - If there are several, pick the one whose box centre is nearest to the click (Euclidean). Ties go to the first in list order.
  - On a match: follow that `track_id`, reset the missing counter, record the box as the last tracked box, and return `tracked=True, box=det.box, score=det.score, reason=None`.
  - Loss rules are NOT applied on the click frame, because the owner has just confirmed the identity.
  - With no match: stop following, latch the reason `"no_match_at_click"`, and return it.
  - A click while already following (or lost) re-targets.
- **No click, never clicked.** Return `tracked=False, box=None, score=None, reason="not_started"`.
- **No click, latched.** After a failed click or a latched loss, return the same latched reason (box/score None) until the next click.
- **No click, following.**
  - Find the detection with the followed `track_id`. If there are duplicates, use the highest score.
  - If it is absent: increment the missing counter. If the counter is greater than `max_missing_frames`, latch `"lost_missing"` and stop following. Either way return `tracked=False, box=None, score=None, reason="lost_missing"`. While the counter is still within the grace period, `is_following` stays True.
  - If it is present: reset the missing counter and call `_check_loss(det, detections)`. If that returns a reason, latch it, stop following and return it (box/score None). Otherwise record the box as the last tracked box and return `tracked=True` with the detection's box and score.
- `time_s` and `frame_index` are copied into the `FrameState` unchanged.
- `is_following` is True from a successful click until a loss latches or a click fails.
- Keep the last tracked box in an attribute (e.g. `self._last_box: Box | None`). tracking.06 needs it for the jump rule.

## Constraints
- Standard library only (`math` allowed). No numpy is needed.
- No logging and no printing.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- tests/tracking/test_tracking_follow_core.py
```

**Behavioral criteria** (each must be covered by a test in this task, on small hand-built `Detection` lists):
1. Before any click, every frame returns `tracked=False, reason="not_started"` and `is_following` is False.
2. A click inside one box starts following it. Following frames with the same `track_id` (moved a little) return `tracked=True` with the new box and score.
3. A click 5 px outside a box edge still matches (default margin 10). A click 20 px outside returns `"no_match_at_click"`, and later frames repeat that reason.
4. A click inside two overlapping boxes picks the one with the nearest centre. A detection with `track_id=None` is never picked.
5. When the followed id disappears with `max_missing_frames=0`, `step` returns `lost_missing`, and later frames stay `lost_missing` even if the id reappears. A new click resumes following.
6. With `max_missing_frames=2`, the id missing for 2 frames and then returning gives `lost_missing`, `lost_missing`, then `tracked=True`. Missing for 3 frames latches the loss.
7. A click whose `frame_index` differs from the `step` frame_index raises `ValueError`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- The low-score, ambiguity and jump rules are tracking.06. `_check_loss` returns None here.
- No re-acquisition heuristics (re-id or motion prediction). Lost stays lost until a click.
- No config validation beyond the dataclass defaults.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
