# TASK: tracking-pipeline

## Meta
- **Task ID**: cli.02
- **Parent plan**: .nexus/plans/S-20261213-first-track-cli.md
- **Depends on**: cli.01
- **Estimated scope**: M
- **Model hint**: terra
- **Gravity**:

## Objective
`hockeyvision.app.pipeline.run_pipeline` reads a video from a start frame to the end. It writes every frame to an injected writer and returns one `FrameState` per frame. Frames before the first click are written unmarked with reason `"not_started"`, and the tracker is not called on them. From the first click onward, each frame goes through `FrameTracker.update`, then `Follower.step` (which receives the click on its own frame), then `draw_marker` (given the box only when tracked), then `writer.write`.

## Context
This is the core of the stream. The CLI (cli.05) will call it with a real `UltralyticsTracker` and an ffmpeg `VideoWriter`. Tests call it with `FakeTracker` (from `hockeyvision.tracking.fakes`) and a recording writer, on a tiny synthetic MJPG video, so no GPU and no ffmpeg are needed. Clicks have already been collected (by cli.03) into a dict keyed by absolute frame index. The output must stay a full copy of the segment from `start_frame` to the end of the file, which is why frames before the first click are still written. The `Follower` (`hockeyvision.tracking.follow`) already handles loss, latching and re-acquisition on a new click. Do not re-implement any of that here. Frame indexes and `time_s` are absolute in the source video: `time_s = frame_index / video.fps`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/cli/test_cli_pipeline.py` | create | see Acceptance |
| `tests/cli/conftest.py` | create | `cli_video` fixture, a factory for a tiny synthetic video |
| `hockeyvision/app/pipeline.py` | create | `FrameSink`, `run_pipeline` |

### Do NOT touch
- `hockeyvision/app/__init__.py` and `hockeyvision/app/summary.py` (cli.01), `hockeyvision/app/clicks.py` (cli.03), `hockeyvision/app/options.py` (cli.04), `hockeyvision/cli.py` and `hockeyvision/__main__.py` (cli.05), `README.md` (cli.06)
- Everything under `hockeyvision/tracking/`, `hockeyvision/video/`, `tests/tracking/`, `tests/video/` (including `tests/video/conftest.py`; do not import from it), plus `pyproject.toml` and `package.json`
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/app/pipeline.py
from hockeyvision.tracking.detector import FrameTracker
from hockeyvision.tracking.follow import Follower
from hockeyvision.tracking.types import Click, FrameState
from hockeyvision.video.reader import FrameReader, VideoInfo
from hockeyvision.video.render import draw_marker

class FrameSink(Protocol):
    def write(self, frame: numpy.ndarray) -> None: ...

def run_pipeline(
    video: VideoInfo,
    start_frame: int,
    clicks: Mapping[int, Click],          # key == click.frame_index (absolute)
    tracker: FrameTracker,
    writer: FrameSink,
    follower: Follower | None = None,     # default: Follower() with default FollowConfig
    progress: Callable[[FrameState], None] | None = None,  # called after each frame is written
) -> list[FrameState]
# - Iterates FrameReader(video.path, start_frame) to end of file.
# - first_click = min(k for k in clicks if k >= start_frame), or None if there is none.
# - Frame index < first_click (or every frame when first_click is None):
#     state = FrameState(i, i / video.fps, False, None, None, "not_started");
#     the source frame is written unchanged; tracker.update is NOT called.
# - Frame index >= first_click:
#     dets = tracker.update(frame)
#     state = follower.step(i, i / video.fps, dets, clicks.get(i))
#     out = draw_marker(frame, state.box if state.tracked else None)
#     writer.write(out)
# - Clicks whose key < start_frame, or that are never reached, are ignored.
# - Never calls tracker.reset() and never closes the writer (the caller owns both).
# - Returns the states in frame order; len == number of frames written.
```
```python
# tests/cli/conftest.py
@pytest.fixture
def cli_video(tmp_path) -> Callable[..., Path]
# make(frame_count: int = 10, fps: float = 10.0, width: int = 64, height: int = 48,
#      name: str = "clip.avi") -> Path
# Writes an MJPG .avi with cv2.VideoWriter; frame i is filled uniformly with value 20*i
# (assert 1 <= frame_count <= 12). Same approach as tests/video/conftest.py, but
# written here independently.
```

## Constraints
- Python >= 3.10, `from __future__ import annotations`, type hints throughout.
- No new dependencies. Importing `hockeyvision.app.pipeline` must not import ultralytics or torch. Import `FrameTracker` from `hockeyvision.tracking.detector`, which is safe.
- Use the existing video and tracking APIs exactly as provided. Do not copy their logic.
- In tests, compare written frames with source frames decoded through `FrameReader`, not with the synthetic fill values, because MJPG is lossy.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/cli/test_cli_pipeline.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. On a 10-frame video with `start_frame=2` and one click at frame 4 that falls inside a `FakeTracker` detection: 8 states for frames 2..9 are returned and 8 frames are written; frames 2 and 3 have reason `"not_started"`; `tracker.update_count == 6`.
2. `not_started` frames and untracked frames are written identical to the source frame. A tracked frame is written different from the source frame (the marker is drawn).
3. `state.time_s == frame_index / fps` for every state.
4. When the followed detection disappears, the state becomes `lost_missing` and stays lost (this is the latched `Follower` behaviour). A second click on a later frame re-acquires the player and the state becomes tracked again.
5. With an empty `clicks` mapping, every state is `not_started`, every frame is written, and `tracker.update_count == 0`.
6. A click whose frame index is below `start_frame` is ignored.
7. `progress` is called once per frame, with that frame's state.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No ffmpeg, no real `VideoWriter` and no real tracker in tests.
- No click collection, argument parsing, track file writing or summary printing (those belong to other tasks).
- Do not add a stop time, frame skipping or a marker label.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
