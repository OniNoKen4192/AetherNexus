# TASK: gather-clicks

## Meta
- **Task ID**: cli.03
- **Parent plan**: .nexus/plans/S-20261213-first-track-cli.md
- **Depends on**: cli.01
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
`hockeyvision.app.clicks.gather_clicks` asks the owner for one click per requested time (the start time first, then each `--at` time, in the given order). Every click is gathered before any tracking happens. It returns the confirmed clicks as `Click`s keyed by absolute frame index, and a skipped click (the window returns None) is left out.

## Context
All clicks are collected before the long GPU pass, so the owner is not interrupted mid-run. The CLI (cli.05) passes the list `[start_s, *at_s]`. The real window is `hockeyvision.video.clicker.ask_click(frame, title)`, which returns original-frame pixels or None. The real frame source is `hockeyvision.video.reader.read_frame(path, frame_index)`. Both are injected as parameters so tests never open a window or decode video. Frame indexes come from `hockeyvision.video.reader.time_to_frame(time_s, fps)`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/cli/test_cli_clicks.py` | create | see Acceptance |
| `hockeyvision/app/clicks.py` | create | `gather_clicks` |

### Do NOT touch
- `hockeyvision/app/__init__.py` and `hockeyvision/app/summary.py` (cli.01), `hockeyvision/app/pipeline.py` and `tests/cli/conftest.py` (cli.02), `hockeyvision/app/options.py` (cli.04), `hockeyvision/cli.py` and `hockeyvision/__main__.py` (cli.05), `README.md` (cli.06)
- Everything under `hockeyvision/tracking/`, `hockeyvision/video/`, `tests/tracking/`, `tests/video/`, plus `pyproject.toml` and `package.json`
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/app/clicks.py
from hockeyvision.tracking.types import Click
from hockeyvision.video.clicker import ask_click
from hockeyvision.video.reader import VideoInfo, read_frame, time_to_frame

AskFn = Callable[[numpy.ndarray, str], tuple[float, float] | None]
ReadFn = Callable[[str, int], numpy.ndarray]

def gather_clicks(
    video: VideoInfo,
    times_s: Sequence[float],        # times_s[0] is the start time; the rest are --at times
    ask: AskFn = ask_click,
    read: ReadFn = read_frame,       # called as read(video.path, frame_index)
) -> dict[int, Click]
# 1. Validate everything BEFORE opening any window. Raise ValueError if:
#    - times_s is empty;
#    - any frame index (time_to_frame(t, video.fps)) is >= video.frame_count;
#    - any later time is < times_s[0] (an --at before --start).
#    time_to_frame's own ValueError for negative times propagates.
# 2. For each time, in the given order: frame = read(video.path, idx);
#    title = f"Click the player at {t:.2f}s - Enter/Space: OK, Esc: skip";
#    point = ask(frame, title); None -> skip; otherwise
#    result[idx] = Click(idx, point[0], point[1]).
# 3. When two times map to the same frame index, the later confirmed click wins.
# Returns {} when every click is skipped (the caller decides what to do).
```

## Constraints
- Python >= 3.10, `from __future__ import annotations`, type hints throughout.
- No new dependencies. Do not import cv2 at module level in this file (`clicker` already imports cv2 lazily).
- Tests use fake `ask` and `read` callables and a hand-built `VideoInfo(path="clip.avi", fps=10.0, frame_count=100, width=64, height=48, duration_s=10.0)`. No GUI and no video files.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/cli/test_cli_clicks.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. For times `[1.0, 3.0, 5.0]` at 10 fps, `ask` is called three times in that order, with frames read at indexes 10, 30 and 50. The result holds `Click(10, x, y)` and so on, using the returned coordinates.
2. A click for which `ask` returns None is left out of the result, and the other clicks are kept.
3. When every ask returns None, the result is `{}`.
4. A time beyond the last frame, or an `--at` time before the start, raises `ValueError`, and `ask` is never called.
5. The title passed to `ask` contains the time formatted as `"{t:.2f}s"`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not modify `ask_click` or add a "skip all" or "undo" feature.
- Do not sort or deduplicate the times beyond the rules above.
- No argument parsing and no printing.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
