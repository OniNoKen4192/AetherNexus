# TASK: video-click-window

## Meta
- **Task ID**: video.04
- **Parent plan**: .nexus/plans/S-20261213-first-track-video.md
- **Depends on**: video.01
- **Estimated scope**: M
- **Model hint**: terra
- **Gravity**:

## Objective
`hockeyvision.video.clicker.ask_click(frame, title)` shows one frame scaled to fit the screen. It lets the owner click (and re-click) a point, and returns the confirmed point in original-frame pixels, or None if cancelled. The pure scaling helpers are unit-tested.

## Context
Owners use this window to click the player to track on a chosen frame. Hockey footage is often 1080p or 4K, larger than the screen, so the frame is shown scaled down, and the click must be mapped back to original pixels. The interactive window is never tested, because it needs a display and a human. Only `fit_scale` and `window_to_frame` are tested, and the test must not open any window. Importing `clicker` must not open a window or require a display.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/video/test_clicker.py` | create | tests for fit_scale and window_to_frame only |
| `hockeyvision/video/clicker.py` | create | ask_click, window_to_frame, fit_scale |

### Do NOT touch
- `hockeyvision/video/reader.py` (video.01–03), `hockeyvision/video/render.py` (video.05/06), `hockeyvision/video/__init__.py`.
- `tests/video/conftest.py`.
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`, `.nexus/config.json`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/video/clicker.py
def fit_scale(width: int, height: int, max_width: int, max_height: int) -> float:
    """min(1.0, max_width / width, max_height / height). Never upscales.
    ValueError if any argument <= 0."""

def window_to_frame(x: float, y: float, scale: float) -> tuple[float, float]:
    """Window pixel -> original-frame pixel: (x / scale, y / scale).
    ValueError if scale <= 0."""

def ask_click(frame: numpy.ndarray, title: str) -> tuple[float, float] | None:
    """Opens an OpenCV window named `title` showing `frame` resized by
    fit_scale(frame width, frame height, available screen size).
    Left click: marks the point (visible marker drawn on a copy of the displayed
    image); a later left click replaces it. Enter (13/10) or Space (32)
    confirms -> returns window_to_frame(...) of the marked point; confirming
    with no point marked does nothing. Esc (27) or closing the window
    (cv2.getWindowProperty(title, cv2.WND_PROP_VISIBLE) < 1) returns None.
    Always destroys its window before returning. Never mutates `frame`."""
```

## Constraints
- Use only `numpy`, `cv2` and the standard library.
- Screen size: try `tkinter` (create a hidden root, read `winfo_screenwidth`/`winfo_screenheight`, then destroy it) inside try/except. Fall back to 1920x1080. Leave a margin of about 10% for window decorations. Do this inside `ask_click`, not at import time.
- Use `cv2.WINDOW_AUTOSIZE` so the displayed pixels equal the resized image and the scale mapping stays exact.
- Show a short hint text in the window (for example "click: mark  Enter/Space: OK  Esc: cancel").

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/video/test_clicker.py -q
```

**Behavioral criteria** (each must be covered by a test in this task):
1. `fit_scale(3840, 2160, 1920, 1080) == 0.5`, `fit_scale(640, 480, 1920, 1080) == 1.0`, and `fit_scale(1000, 2000, 1000, 1000) == 0.5`.
2. `fit_scale` raises `ValueError` when any argument is 0 or negative.
3. `window_to_frame(100, 50, 0.5) == (200.0, 100.0)` and `window_to_frame(10, 20, 1.0) == (10.0, 20.0)`.
4. Round trip: for scale 0.37 and point (123.0, 456.0), `window_to_frame(x * s, y * s, s)` returns approximately (123.0, 456.0).
5. `window_to_frame` raises `ValueError` for scale 0.
6. No test calls `ask_click`. Importing the module in the test does not open a window.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
python -m pytest tests/video -q
```

## Out of Scope
- No zoom, pan, multi-point selection or box dragging.
- No GUI toolkit other than OpenCV for the window. tkinter is only used to read the screen size.
- Do not import from `reader.py` or `render.py`.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
