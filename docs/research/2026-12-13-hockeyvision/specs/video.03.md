# TASK: video-frame-reading

## Meta
- **Task ID**: video.03
- **Parent plan**: .nexus/plans/S-20261213-first-track-video.md
- **Depends on**: video.02
- **Estimated scope**: M
- **Model hint**: terra
- **Gravity**:

## Objective
`FrameReader(path, start_frame)` is a context manager that yields `(frame_index, frame)` pairs in order from `start_frame` to the end of the file. `read_frame(path, frame_index)` returns exactly the requested single frame.

## Context
`reader.py` already contains `parse_time`, `time_to_frame`, `VideoInfo` and `probe`; keep them unchanged. Downstream streams use `FrameReader` to run detection from an owner-chosen start time, and `read_frame` to show one frame in the click window. Both must land on the exact frame index asked for. Use the existing `synthetic_video` fixture in `tests/video/conftest.py`: frame i is filled with gray value 20·i, so a frame's mean value identifies its index within ±6.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/video/test_frames.py` | create | tests for FrameReader and read_frame |
| `hockeyvision/video/reader.py` | modify | add FrameReader, read_frame |

### Do NOT touch
- `tests/video/conftest.py`: use it as it is; it is owned by video.02.
- `hockeyvision/video/__init__.py`, `tests/video/test_time.py`, `tests/video/test_probe.py`.
- `hockeyvision/video/clicker.py`, `hockeyvision/video/render.py`.
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`, `.nexus/config.json`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/video/reader.py
class FrameReader:
    def __init__(self, path: str | Path, start_frame: int = 0) -> None: ...
        # Raises ValueError if start_frame < 0. Does not open the file yet.
    def __enter__(self) -> "FrameReader": ...
        # Opens cv2.VideoCapture; FileNotFoundError if missing,
        # ValueError if it cannot be opened. Positions at start_frame.
    def __exit__(self, *exc) -> None: ...   # releases the capture; never suppresses
    def close(self) -> None: ...            # idempotent release
    def __iter__(self) -> Iterator[tuple[int, numpy.ndarray]]: ...
        # Yields (frame_index, frame) with BGR uint8 frames of shape (H, W, 3),
        # frame_index starting at start_frame and increasing by 1, until the
        # capture returns no more frames. start_frame >= frame count yields nothing.
        # Iterating before __enter__ raises RuntimeError.

def read_frame(path: str | Path, frame_index: int) -> numpy.ndarray:
    """Returns frame `frame_index` (BGR uint8, (H, W, 3)).
    FileNotFoundError if missing; IndexError if frame_index < 0 or the
    frame cannot be read (past the end). Always releases the capture."""
```

## Constraints
- Seeking must be frame-accurate. Seek with `CAP_PROP_POS_FRAMES`, then check `CAP_PROP_POS_FRAMES`. If it is not the requested index, reopen the file and `grab()` forward from frame 0. Some codecs seek only to keyframes.
- Use only `numpy` and `cv2`. Keep a small private helper for opening and seeking that both `FrameReader` and `read_frame` use; do not write the logic twice.
- Do not change existing functions in `reader.py`.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/video/test_frames.py -q
```

**Behavioral criteria** (each must be covered by a test in this task):
1. With `FrameReader(p)` on a 10-frame synthetic video, the indices are exactly `0..9`. Each frame has dtype uint8 and shape (48, 64, 3), and the mean of frame i is within 6 of 20·i.
2. `FrameReader(p, start_frame=4)` yields indices `4..9`, and the frame contents match those indices.
3. `start_frame` equal to or past the frame count yields nothing. `start_frame=-1` raises `ValueError`.
4. Iterating a `FrameReader` outside a `with` block raises `RuntimeError`.
5. `read_frame(p, 7)` has a mean within 6 of 140. `read_frame(p, 10)` and `read_frame(p, -1)` raise `IndexError`. A missing path raises `FileNotFoundError`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
python -m pytest tests/video -q
```

## Out of Scope
- No threading, prefetching or frame skipping (stride) options.
- No colour conversion: frames stay BGR as OpenCV returns them.
- Do not edit the conftest fixture; if it seems insufficient, report BLOCKED.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
