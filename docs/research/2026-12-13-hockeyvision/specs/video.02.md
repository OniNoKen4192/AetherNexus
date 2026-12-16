# TASK: video-probe

## Meta
- **Task ID**: video.02
- **Parent plan**: .nexus/plans/S-20261213-first-track-video.md
- **Depends on**: video.01
- **Estimated scope**: M
- **Model hint**: terra
- **Gravity**:

## Objective
`hockeyvision.video.reader.probe(path)` returns a frozen `VideoInfo` with the file's path, fps, frame count, size and duration. A shared pytest fixture can generate tiny synthetic videos in a temp folder.

## Context
`reader.py` already has `parse_time` and `time_to_frame` from video.01; keep them unchanged. Other streams rely on `VideoInfo` and `probe` with exactly the names and field order below. The `synthetic_video` fixture created here is used again by video.03 to check frame-accurate reading. So each frame must be identifiable after lossy compression: frame i is filled uniformly with gray value 20·i. Tests must never depend on real hockey footage.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/video/test_probe.py` | create | tests for probe / VideoInfo |
| `tests/video/conftest.py` | create | `synthetic_video` factory fixture |
| `hockeyvision/video/reader.py` | modify | add VideoInfo, probe |

### Do NOT touch
- `hockeyvision/video/__init__.py` and `tests/video/test_time.py` (video.01).
- `hockeyvision/video/clicker.py` (video.04) and `hockeyvision/video/render.py` (video.05/06).
- `hockeyvision/__init__.py`: outside the territory.
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`, `.nexus/config.json`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/video/reader.py
@dataclass(frozen=True)
class VideoInfo:
    path: str
    fps: float
    frame_count: int
    width: int
    height: int
    duration_s: float          # frame_count / fps

def probe(path: str | Path) -> VideoInfo:
    """Uses cv2.VideoCapture; always releases the capture.
    path field = str(path) as given.
    Raises FileNotFoundError if the file does not exist.
    Raises ValueError if OpenCV cannot open it or reports fps <= 0."""
```
```python
# tests/video/conftest.py
@pytest.fixture
def synthetic_video(tmp_path) -> Callable[..., Path]:
    """Returns a factory:
        make(frame_count: int = 10, fps: float = 10.0,
             width: int = 64, height: int = 48, name: str = "clip.avi") -> Path
    Writes an MJPG .avi into tmp_path with cv2.VideoWriter (fourcc "MJPG").
    Frame i is a (height, width, 3) uint8 BGR array filled with 20*i.
    Requires 1 <= frame_count <= 12 (assert). Asserts the file exists and is
    non-empty before returning."""
```

## Constraints
- Python 3.10+. Use `numpy` and `cv2` (`opencv-python`); add no other dependencies.
- Do not change the behaviour of `parse_time` or `time_to_frame`.
- Use only MJPG/AVI in the fixture; it is the codec most reliably available in opencv-python builds.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/video/test_probe.py -q
```

**Behavioral criteria** (each must be covered by a test in this task):
1. Probing a synthetic video (frame_count=10, fps=10, 64x48) returns `fps == pytest.approx(10.0)`, `frame_count == 10`, `width == 64`, `height == 48`, `duration_s == pytest.approx(1.0)`, and `path == str(given_path)`.
2. `probe` accepts both `str` and `Path`.
3. `VideoInfo` is frozen: assigning a field raises `dataclasses.FrozenInstanceError`.
4. `probe` on a missing path raises `FileNotFoundError`.
5. `probe` on an existing non-video file (a text file) raises `ValueError`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
python -m pytest tests/video -q
```

## Out of Scope
- Do not add `FrameReader` or `read_frame` (video.03).
- Do not use ffprobe or any subprocess in `probe`.
- Do not add audio detection to `VideoInfo`.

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

### A1 — 2026-12-13 — human: Cv2 has been installed.
