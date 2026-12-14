# TASK: detector-seam

## Meta
- **Task ID**: tracking.03
- **Parent plan**: .nexus/plans/S-20261213-first-track-tracking.md
- **Depends on**: tracking.02
- **Estimated scope**: M
- **Model hint**: terra
- **Gravity**:

## Objective
`hockeyvision.tracking.detector` defines the `FrameTracker` Protocol and `UltralyticsTracker`. `UltralyticsTracker` runs YOLO + ByteTrack on consecutive frames and returns person-only `Detection`s with persistent track ids. Importing the module never imports ultralytics or torch.

## Context
This is the seam between the GPU world and the testable logic. The Follower and the CLI depend only on `FrameTracker`. `UltralyticsTracker` is the real implementation and needs `pip install hockeyvision[gpu]`, but tests must run without ultralytics installed. Test it by injecting a stub `ultralytics` module with `monkeypatch.setitem(sys.modules, "ultralytics", stub)`. The stub's `YOLO` returns fake result objects holding numpy arrays. `FakeTracker` (tracking.04) is built in parallel and satisfies the same Protocol structurally, so the Protocol text below must match exactly.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/tracking/test_tracking_detector.py` | create | stubbed ultralytics, see Acceptance |
| `hockeyvision/tracking/detector.py` | create | Protocol + UltralyticsTracker |

### Do NOT touch
- `hockeyvision/tracking/types.py`, `hockeyvision/tracking/__init__.py` (tracking.02).
- `hockeyvision/tracking/fakes.py` (tracking.04, parallel), `follow.py`, `trackfile.py`.
- `pyproject.toml`, `package.json`.
- Standing exclusions: `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/tracking/detector.py
from __future__ import annotations
from typing import Protocol, runtime_checkable
import numpy as np
from hockeyvision.tracking.types import Box, Detection

@runtime_checkable
class FrameTracker(Protocol):
    def update(self, frame: np.ndarray) -> list[Detection]:
        """frame: BGR HxWx3 uint8; called on consecutive frames; returns
        person detections with persistent track_ids."""
        ...
    def reset(self) -> None:
        """Clear tracker state."""
        ...

PERSON_CLASS_ID = 0

class UltralyticsTracker:
    def __init__(self, model: str = "yolo11m.pt", tracker: str = "bytetrack.yaml",
                 device: str = "cuda:0", conf: float = 0.1, imgsz: int = 1280) -> None
    def update(self, frame: np.ndarray) -> list[Detection]
    def reset(self) -> None
```
Behaviour:
- `__init__` runs `from ultralytics import YOLO` inside the method, then `self._model = YOLO(model)`, and stores the other arguments.
- `update` calls `self._model.track(frame, persist=True, tracker=<tracker>, classes=[PERSON_CLASS_ID], conf=<conf>, imgsz=<imgsz>, device=<device>, verbose=False)` and reads `results[0].boxes`:
  - `xyxy` (N×4), `conf` (N), `cls` (N), and `id` (N, or `None` when the tracker assigned no ids).
  - Each attribute may be a torch tensor or a numpy array. Convert through a helper that calls `.cpu().numpy()` when `.cpu` exists, and `np.asarray` otherwise.
  - Keep only rows whose `cls == 0`. Return `Detection(Box(*map(float, xyxy)), float(conf), int(id) or None)`, preserving order.
  - Return `[]` when `boxes` is `None` or empty.
- `reset` calls `.reset()` on each item of `self._model.predictor.trackers`, if `predictor` is not None and has `trackers`. Otherwise it does nothing.

## Constraints
- No top-level import of `ultralytics` or `torch`. numpy at top level is allowed.
- No new dependencies. The test must pass with ultralytics NOT installed.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- tests/tracking/test_tracking_detector.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. Importing `hockeyvision.tracking.detector` leaves `"ultralytics"` and `"torch"` absent from `sys.modules` (check in a `subprocess` running `python -c ...` so other tests cannot pollute the result).
2. With a stub `ultralytics.YOLO`, `UltralyticsTracker().update(frame)` converts stub results to `Detection`s, drops non-person rows, and passes `persist=True`, `classes=[0]`, and the configured `conf`/`imgsz`/`device`/`tracker` to `track`.
3. When the stub `boxes.id` is `None`, every returned `track_id` is `None`. When `boxes` is empty, `update` returns `[]`.
4. `reset()` calls `reset()` on every stub tracker in `predictor.trackers`, and does not raise when `predictor` is `None`.
5. `isinstance(UltralyticsTracker(...), FrameTracker)` is True (with the stub).

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No model download, GPU test or real-video test.
- No class filtering beyond person, and no extra constructor options.
- Do not implement `FakeTracker` here.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
