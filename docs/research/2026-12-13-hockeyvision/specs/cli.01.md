# TASK: run-summary

## Meta
- **Task ID**: cli.01
- **Parent plan**: .nexus/plans/S-20261213-first-track-cli.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
A new package `hockeyvision.app` exists. It contains `hockeyvision.app.summary`, which turns a list of `FrameState`s plus a measured wall time into a `RunSummary` and formats it as the text the CLI prints after a run. That text covers frames processed, wall time, processing fps against source fps, percent tracked, the times the player was lost, and clicks that matched no player.

## Context
The CLI (task cli.05) will call `summarize(...)` and print `format_summary(...)` after the long tracking pass. This task is pure logic: it does not read video and does not run a tracker. `FrameState` comes from `hockeyvision.tracking.types`. Its `reason` is None when tracked; otherwise it is one of `"not_started"`, `"no_match_at_click"`, `"lost_missing"`, `"lost_low_score"`, `"lost_ambiguous"` or `"lost_jump"`. Frames before the first click carry `reason == "not_started"`, and they do not count towards the percent tracked. This task also creates the `hockeyvision/app/__init__.py` package file that tasks cli.02–cli.04 add modules to.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/cli/test_cli_summary.py` | create | see Acceptance |
| `hockeyvision/app/__init__.py` | create | empty package file (a docstring at most) |
| `hockeyvision/app/summary.py` | create | `RunSummary`, `summarize`, `format_summary`, `format_time` |

### Do NOT touch
- `hockeyvision/app/pipeline.py` (owned by cli.02), `hockeyvision/app/clicks.py` (cli.03), `hockeyvision/app/options.py` (cli.04), `hockeyvision/cli.py` and `hockeyvision/__main__.py` (cli.05), `tests/cli/conftest.py` (cli.02), `README.md` (cli.06)
- Everything under `hockeyvision/tracking/`, `hockeyvision/video/`, `tests/tracking/`, `tests/video/`, plus `pyproject.toml` and `package.json`
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/app/summary.py
from hockeyvision.tracking.types import FrameState

@dataclass(frozen=True)
class RunSummary:
    frames_processed: int                      # len(states)
    active_frames: int                         # states whose reason != "not_started"
    tracked_frames: int                        # states with tracked == True
    wall_time_s: float
    source_fps: float
    lost_events: tuple[tuple[float, str], ...] # (time_s, reason) per loss event, in order
    no_match_times: tuple[float, ...]          # time_s of each state with reason "no_match_at_click"

    @property
    def processing_fps(self) -> float          # frames_processed / wall_time_s; 0.0 if wall_time_s <= 0
    @property
    def tracked_percent(self) -> float         # 100 * tracked_frames / active_frames; 0.0 if active_frames == 0

def summarize(states: Sequence[FrameState], wall_time_s: float, source_fps: float) -> RunSummary
# A loss event is a state whose reason starts with "lost_" and whose immediately
# preceding state in the sequence has tracked == True. A transient
# tracked -> lost_missing -> tracked -> lost_jump sequence yields two events.
# A run of consecutive lost_* states after one tracked state yields one event.

def format_time(seconds: float) -> str
# Round to tenths first (tenths = round(seconds * 10)), then split.
# < 1 hour: "M:SS.s"   e.g. 65.3 -> "1:05.3", 0 -> "0:00.0", 59.96 -> "1:00.0"
# >= 1 hour: "H:MM:SS.s" e.g. 3723.0 -> "1:02:03.0"

def format_summary(summary: RunSummary) -> str
# Multi-line text, exactly these lines in this order (no trailing newline required):
# "Frames processed: {frames_processed}"
# "Wall time: {wall_time_s:.1f} s"
# "Processing speed: {processing_fps:.1f} fps (source {source_fps:.1f} fps, {processing_fps/source_fps:.2f}x real time)"
#     (use 0.00x if source_fps <= 0)
# "Tracked: {tracked_percent:.1f}% of {active_frames} frames after the first click"
# "Lost at: " + ", ".join(f"{format_time(t)} ({reason})") or "Lost at: never" when there are no events
# Only when no_match_times is non-empty, one more line:
# "Click matched no player at: " + ", ".join(format_time(t))
```

## Constraints
- Python >= 3.10, `from __future__ import annotations`, type hints throughout. Follow the style of `hockeyvision/tracking/trackfile.py`.
- Standard library only, plus imports from `hockeyvision.tracking.types`. No new dependencies.
- Importing this module must not import cv2, ultralytics or torch.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/cli/test_cli_summary.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. `summarize` counts `frames_processed`, `active_frames` (which excludes `not_started`) and `tracked_frames` correctly on a hand-built list of `FrameState`s.
2. `tracked_percent` and `processing_fps` follow the formulas above, and both return 0.0 instead of raising when the denominator is zero.
3. A tracked → lost_missing → tracked → lost_jump → lost_jump sequence produces exactly two loss events, with the times and reasons of the first lost frame in each run.
4. `no_match_at_click` states appear in `no_match_times` and never in `lost_events`.
5. `format_time` gives `"1:05.3"` for 65.3, `"1:00.0"` for 59.96, and `"1:02:03.0"` for 3723.0.
6. `format_summary` contains `"Frames processed: "`, the `"Tracked: "` line and `"Lost at: never"` when there are no events. When there are events, it lists them as `time (reason)`.
7. The `"Click matched no player at:"` line appears only when `no_match_times` is non-empty.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No printing, logging or I/O: the CLI prints the returned string.
- Do not add fields such as model name or output paths to the summary.
- Do not edit the tracking or video packages, even where something there looks improvable. Report it instead.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
