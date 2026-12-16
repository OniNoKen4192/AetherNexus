# TASK: video-time-helpers

## Meta
- **Task ID**: video.01
- **Parent plan**: .nexus/plans/S-20261213-first-track-video.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
`hockeyvision.video` exists as a package. `hockeyvision.video.reader` provides `parse_time`, which turns the owner's time strings into seconds, and `time_to_frame`, which turns seconds into a frame index.

## Context
This is the first task of the video I/O stream, and the repository has no Python code yet. Later tasks in this stream add `VideoInfo`, `probe`, `FrameReader` and `read_frame` to the same `reader.py`, so create the module in a way that is easy to extend. Owners type times like `"75"`, `"1:15"`, `"1:15.5"` or `"0:01:15"` to point at a moment in a hockey video. `hockeyvision/__init__.py` is outside this stream's territory and must not be created; `hockeyvision` works as a namespace package. Run tests with `python -m pytest` from the repository root so the root is on `sys.path`. `numpy`, `opencv-python` and `pytest` are assumed to be installed already.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/video/test_time.py` | create | tests for parse_time and time_to_frame |
| `hockeyvision/video/__init__.py` | create | module docstring only; no imports of submodules |
| `hockeyvision/video/reader.py` | create | parse_time, time_to_frame |

### Do NOT touch
- `hockeyvision/__init__.py`: outside the territory; do not create it.
- `hockeyvision/video/clicker.py` (owned by video.04) and `hockeyvision/video/render.py` (owned by video.05 and video.06).
- `tests/video/conftest.py`: owned by video.02.
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`, `.nexus/config.json`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/video/reader.py
def parse_time(text: str) -> float:
    """Accepts "SS", "MM:SS", "HH:MM:SS"; each part a non-negative number,
    the LAST part may carry decimals (e.g. "75", "75.5", "1:15", "1:15.25",
    "01:02:03.5"). Surrounding whitespace is ignored.
    In "MM:SS" and "HH:MM:SS", the seconds part must be < 60 and, in
    "HH:MM:SS", the minutes part must be < 60. A single "SS" may be any
    non-negative value. Returns total seconds as float.
    Raises ValueError for: empty string, more than 3 parts, empty parts,
    signs, non-numeric parts, decimals in a non-last part, out-of-range parts."""

def time_to_frame(time_s: float, fps: float) -> int:
    """round(time_s * fps) as int. Raises ValueError if time_s < 0 or fps <= 0."""
```

## Constraints
- Python 3.10+, standard library only for this task. Type hints on public functions.
- Parsing must be strict: validate with a regular expression or explicit checks, not `float()` alone. `float()` accepts `"1e3"`, `"inf"` and `"nan"`, and all of them must be rejected.
- `hockeyvision/video/__init__.py` must not import `cv2` or any submodule.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/video/test_time.py -q
```

**Behavioral criteria** (each must be covered by a test in this task):
1. `parse_time("75") == 75.0`, `parse_time("1:15") == 75.0`, `parse_time("1:15.5") == 75.5`, `parse_time("01:02:03") == 3723.0`, `parse_time(" 0:00:01.25 ") == 1.25`.
2. `parse_time` raises `ValueError` for `""`, `"abc"`, `"1:2:3:4"`, `"1:60"`, `"1:60:00"`, `"-5"`, `"1.5:10"`, `":30"`, `"1e3"`, `"inf"`.
3. `time_to_frame(1.0, 30.0) == 30`, `time_to_frame(0.52, 25.0) == 13`, `time_to_frame(0, 29.97) == 0`.
4. `time_to_frame` raises `ValueError` for a negative time and for `fps <= 0`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
python -m pytest tests/video -q
```

## Out of Scope
- Do not add `VideoInfo`, `probe`, `FrameReader` or `read_frame` (tasks video.02 and video.03).
- Do not add packaging files (`pyproject.toml`, `requirements.txt`, `setup.cfg`).
- Do not support other formats such as `"1m15s"` or frame numbers.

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

### A1 — 2026-12-13 — human: Python cache files (__pycache__, .pyc) are now ignored by git and no longer count against scope. The files already written are in scope; confirm the tests pass and report.
