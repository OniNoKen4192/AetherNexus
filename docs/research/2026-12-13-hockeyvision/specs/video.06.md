# TASK: video-ffmpeg-writer

## Meta
- **Task ID**: video.06
- **Parent plan**: .nexus/plans/S-20261213-first-track-video.md
- **Depends on**: video.05
- **Estimated scope**: M
- **Model hint**: sol
- **Gravity**:

## Objective
`hockeyvision.video.render` gains `find_ffmpeg()` / `FfmpegNotFoundError` and a `VideoWriter` context manager. `VideoWriter` pipes raw BGR frames into ffmpeg and produces a playable video. When an `audio_source` with an audio stream is given, that audio is copied into the output.

## Context
`render.py` already contains `draw_marker` from video.05; keep it unchanged. Downstream streams write the annotated hockey video with this writer, and the owner expects the original game sound in the output. OpenCV's own `VideoWriter` cannot carry audio, which is why ffmpeg is used through a pipe. Users with an NVIDIA GPU may pass `codec="h264_nvenc"`; the writer just forwards the codec name. Tests must skip themselves when ffmpeg is not on PATH, and must build their own source clip with ffmpeg's lavfi inputs.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/video/test_writer.py` | create | ffmpeg-dependent tests skip without ffmpeg |
| `hockeyvision/video/render.py` | modify | add FfmpegNotFoundError, find_ffmpeg, VideoWriter |

### Do NOT touch
- `tests/video/test_marker.py` and the behaviour of `draw_marker`.
- `hockeyvision/video/reader.py`, `hockeyvision/video/clicker.py`, `hockeyvision/video/__init__.py`, `tests/video/conftest.py`.
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`, `.nexus/config.json`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/video/render.py
class FfmpegNotFoundError(RuntimeError):
    """Message includes an install hint, e.g. 'install ffmpeg
    (winget install ffmpeg / brew install ffmpeg / apt install ffmpeg)
    and make sure it is on PATH'."""

def find_ffmpeg() -> str:
    """shutil.which("ffmpeg") or raise FfmpegNotFoundError."""

class VideoWriter:
    def __init__(self, path: str | Path, fps: float, width: int, height: int,
                 audio_source: str | Path | None = None,
                 codec: str = "libx264") -> None: ...
        # ValueError if fps <= 0 or width/height <= 0.
        # FfmpegNotFoundError if ffmpeg is missing (via find_ffmpeg).
        # FileNotFoundError if audio_source is given but does not exist.
        # Starts the ffmpeg subprocess (stdin=PIPE).
    def write(self, frame: numpy.ndarray) -> None: ...
        # frame must be uint8 with shape (height, width, 3) BGR, else ValueError.
        # Writing after close() raises RuntimeError.
    def close(self) -> None: ...
        # Idempotent. Closes stdin, waits for ffmpeg; on non-zero exit raises
        # RuntimeError containing the tail of ffmpeg's stderr.
    def __enter__(self) -> "VideoWriter": ...
    def __exit__(self, *exc) -> None: ...   # calls close(); never suppresses
```

## Constraints
- The ffmpeg command line is built by a private helper that returns `list[str]`, so it can be unit-tested without ffmpeg. Required shape:
  - Video input: `-y -f rawvideo -pix_fmt bgr24 -s {W}x{H} -r {fps} -i -`.
  - With `audio_source`: `-i <audio_source> -map 0:v:0 -map 1:a:0? -c:a copy -shortest`. The `?` makes a source without audio work.
  - Output: `-c:v {codec} -pix_fmt yuv420p <path>`.
- Never pipe stderr without draining it, because that deadlocks. Send stderr to a temporary file, or drain it on a thread, and use it for the error message.
- Pass the command as a list, never with `shell=True`. Use only the standard library, `numpy` and `cv2`.
- Do not change `draw_marker`.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/video/test_writer.py -q
```

**Behavioral criteria** (each must be covered by a test in this task):
1. With `shutil.which` patched to return None, `find_ffmpeg()` raises `FfmpegNotFoundError`, and its message mentions installing ffmpeg. This test runs without ffmpeg.
2. The command builder, called with and without `audio_source`, contains the parts listed in Constraints: the `-map 1:a:0?` and `-c:a copy` parts only with audio, and the given codec (also `"h264_nvenc"`). This test runs without ffmpeg.
3. *(skip if ffmpeg not on PATH)* Writing 10 frames of 64x48 at 10 fps with no audio produces a non-empty file. `cv2.VideoCapture` reads it back with width 64, height 48 and about 10 frames (±1).
4. *(skip if ffmpeg not on PATH)* Make a 1 s source clip with an audio stream using `ffmpeg -f lavfi -i testsrc=size=64x48:rate=10 -f lavfi -i sine=frequency=440 -t 1 -c:v libx264 -pix_fmt yuv420p -c:a aac src.mp4`. Write 10 frames with `audio_source=src.mp4`. `ffmpeg -i out.mp4` stderr then lists an `Audio:` stream.
5. *(skip if ffmpeg not on PATH)* Using a source clip with no audio as `audio_source` still succeeds, and the output has no `Audio:` stream.
6. `write` with a wrong shape or dtype raises `ValueError`, and `write` after `close` raises `RuntimeError` (skip if ffmpeg not on PATH). A second `close()` does not raise.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
python -m pytest tests/video -q
```

## Out of Scope
- Do not test `h264_nvenc` encoding for real; only check that it is passed through.
- No audio re-encoding, bitrate or CRF options, and no progress reporting.
- Do not fall back to `cv2.VideoWriter` when ffmpeg is missing; raise `FfmpegNotFoundError`.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
