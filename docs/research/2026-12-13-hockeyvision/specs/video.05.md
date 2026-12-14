# TASK: video-draw-marker

## Meta
- **Task ID**: video.05
- **Parent plan**: .nexus/plans/S-20261213-first-track-video.md
- **Depends on**: video.01
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
`hockeyvision.video.render.draw_marker(frame, box, label)` returns a copy of the frame with a clearly visible box-plus-halo marker, and an optional label, around the box. When `box` is None it returns the frame unchanged.

## Context
The output video highlights the tracked player on every frame where they were found. On frames where the player was lost, the tracker passes `None` and the frame must stay as it is. Boxes are plain `(x1, y1, x2, y2)` float tuples in frame pixels, and this stream imports nothing from other streams. The marker must stay readable on white ice and dark jerseys, hence a bright box drawn over a darker, thicker halo. Task video.06 adds the ffmpeg writer to the same `render.py` later; leave the module easy to extend.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/video/test_marker.py` | create | tests for draw_marker |
| `hockeyvision/video/render.py` | create | draw_marker |

### Do NOT touch
- `hockeyvision/video/reader.py`, `hockeyvision/video/clicker.py`, `hockeyvision/video/__init__.py`.
- `tests/video/conftest.py`.
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`, `.nexus/config.json`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/video/render.py
Box = tuple[float, float, float, float]   # (x1, y1, x2, y2), frame pixels

def draw_marker(frame: numpy.ndarray,
                box: Box | None,
                label: str | None = None) -> numpy.ndarray:
    """box None -> returns `frame` itself (same object, untouched).
    Otherwise returns an annotated COPY; the input array is never modified.
    Marker: a dark halo rectangle (thicker) drawn first, then a bright
    rectangle on top, both on the box rounded to int and clipped to the frame.
    Line thickness scales with frame size (at least 2 px for the bright
    line). If label is given, draw it just above the box (inside the frame
    when the box touches the top edge) with a dark background for contrast.
    Boxes fully or partly outside the frame never raise."""
```

## Constraints
- Use only `numpy` and `cv2`.
- Use anti-aliased lines (`cv2.LINE_AA`). Keep colours as module-level constants (BGR).
- Do not import from other `hockeyvision` modules.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/video/test_marker.py -q
```

**Behavioral criteria** (each must be covered by a test in this task):
1. `draw_marker(f, None) is f`, and `f` is unchanged (compare with a copy taken before the call).
2. With a box of (20.0, 20.0, 60.0, 50.0) on a 100x120 black frame, the result is a different object from the input. The input is still all zeros. Pixels on the box edge (for example at row 20, column 40) are non-zero in the result, and a far corner pixel (row 95, column 115) is still zero.
3. With a label, the call succeeds, the result keeps the input shape and dtype, and some pixels above the box differ from the version drawn without a label.
4. Boxes partly or fully outside the frame (negative coordinates, or coordinates past the width and height) do not raise, and the result keeps the input shape.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
python -m pytest tests/video -q
```

## Out of Scope
- Do not add `find_ffmpeg`, `FfmpegNotFoundError` or `VideoWriter` (video.06).
- No trails, arrows, ellipses or other marker styles, and no configuration options.
- Do not draw in place.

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

### A1 — 2026-12-13 — human: Cv2 Has been installed.
