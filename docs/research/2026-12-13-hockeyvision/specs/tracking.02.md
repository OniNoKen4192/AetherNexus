# TASK: tracking-types

## Meta
- **Task ID**: tracking.02
- **Parent plan**: .nexus/plans/S-20261213-first-track-tracking.md
- **Depends on**: tracking.01
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
`hockeyvision.tracking.types` provides the shared record types `Box`, `Detection`, `Click` and `FrameState`, with the exact field names, order and immutability listed under Interfaces.

## Context
These types are the contract between the detector, the follower, the track file writer, and later streams (CLI, rendering). Their shapes are fixed by the stream contract and must not be extended. `hockeyvision/tracking/__init__.py` must stay empty so that importing the package never pulls in heavy modules: the detector module will exist alongside it.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/tracking/test_tracking_types.py` | create | see Acceptance |
| `hockeyvision/tracking/__init__.py` | create | empty file (no imports) |
| `hockeyvision/tracking/types.py` | create | the four types |

### Do NOT touch
- `hockeyvision/__init__.py`, `pyproject.toml`, `package.json`, `.gitignore`: owned by tracking.01.
- `hockeyvision/tracking/detector.py` (tracking.03), `fakes.py` (tracking.04), `follow.py` (tracking.05/06), `trackfile.py` (tracking.07).
- Standing exclusions: `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/tracking/types.py
from __future__ import annotations
from dataclasses import dataclass
from typing import NamedTuple

class Box(NamedTuple):          # source-frame pixels
    x1: float
    y1: float
    x2: float
    y2: float

@dataclass(frozen=True)
class Detection:
    box: Box
    score: float
    track_id: int | None

@dataclass(frozen=True)
class Click:
    frame_index: int
    x: float
    y: float

@dataclass(frozen=True)
class FrameState:
    frame_index: int
    time_s: float
    tracked: bool
    box: Box | None
    score: float | None
    reason: str | None   # None when tracked; else one of
                         # "not_started", "no_match_at_click", "lost_missing",
                         # "lost_low_score", "lost_ambiguous", "lost_jump"
```
Optionally, also export a module-level `REASONS: frozenset[str]` holding the six reason strings. No other public names.

## Constraints
- Standard library only. No numpy import in this module.
- No validation logic and no methods beyond what NamedTuple/dataclass generate.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- tests/tracking/test_tracking_types.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. `Box(1, 2, 3, 4)` unpacks as `x1, y1, x2, y2` and supports `.x1`…`.y2`.
2. Assigning to a field of `Detection`, `Click` or `FrameState` raises `dataclasses.FrozenInstanceError`.
3. The field order of each dataclass matches Interfaces (check with `dataclasses.fields`).
4. Importing `hockeyvision.tracking` and `hockeyvision.tracking.types` succeeds.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No geometry helpers (IoU, centre, etc.) here. They belong to `follow.py`.
- No re-exports from `hockeyvision/tracking/__init__.py`.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
