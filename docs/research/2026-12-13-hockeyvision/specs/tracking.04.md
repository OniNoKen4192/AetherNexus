# TASK: fake-tracker

## Meta
- **Task ID**: tracking.04
- **Parent plan**: .nexus/plans/S-20261213-first-track-tracking.md
- **Depends on**: tracking.02
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
`hockeyvision.tracking.fakes.FakeTracker` replays scripted per-frame detection lists. It returns the next list on each `update` and `[]` once the lists run out, so tests and CPU-only runs can stand in for the real detector.

## Context
`FakeTracker` satisfies the `FrameTracker` Protocol structurally. That Protocol is defined in `hockeyvision/tracking/detector.py` by tracking.03, which is built in parallel. Do NOT import `detector.py` from `fakes.py`: the files are built at the same time, and the fake must not depend on the detector. The Protocol it must match is reproduced below exactly. Later streams use `FakeTracker` in their own tests, for example to drive the CLI without a GPU.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/tracking/test_tracking_fakes.py` | create | see Acceptance |
| `hockeyvision/tracking/fakes.py` | create | FakeTracker |

### Do NOT touch
- `hockeyvision/tracking/detector.py` (tracking.03, parallel), `types.py`, `__init__.py`, `follow.py`, `trackfile.py`.
- Standing exclusions: `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# Protocol it must satisfy (defined in hockeyvision/tracking/detector.py by tracking.03):
class FrameTracker(Protocol):
    def update(self, frame: np.ndarray) -> list[Detection]: ...
    def reset(self) -> None: ...

# hockeyvision/tracking/fakes.py
from hockeyvision.tracking.types import Detection
class FakeTracker:
    def __init__(self, frames: list[list[Detection]]) -> None
    def update(self, frame: np.ndarray) -> list[Detection]
        # returns a new list equal to frames[k] on the k-th call (0-based);
        # returns [] for every call after the lists run out; ignores frame content
    def reset(self) -> None
        # increments self.reset_count; does NOT rewind the script
    update_count: int   # number of update calls so far (public attribute)
    reset_count: int    # number of reset calls so far (public attribute)
```

## Constraints
- Standard library plus `hockeyvision.tracking.types` only (numpy only in type hints, under `TYPE_CHECKING`).
- Copy the input list of lists on construction, so mutating the caller's list does not change the script.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- tests/tracking/test_tracking_fakes.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. Three scripted frames come back in order from three `update` calls, and a fourth call returns `[]`.
2. Mutating the list returned by `update` does not affect later calls or the script.
3. `reset()` increments `reset_count` without rewinding, and `update_count` counts calls, including calls past the end.
4. `FakeTracker([])` returns `[]` from the first call.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No randomness, noise generation or synthetic-scene builders.
- Do not import or modify `detector.py`.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
