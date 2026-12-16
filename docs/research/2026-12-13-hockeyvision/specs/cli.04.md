# TASK: cli-options

## Meta
- **Task ID**: cli.04
- **Parent plan**: .nexus/plans/S-20261213-first-track-cli.md
- **Depends on**: cli.01
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
`hockeyvision.app.options.parse_options(argv)` turns the command line `VIDEO --start TIME [--at TIME ...] [--out-video PATH] [--track PATH] [--model M] [--device D] [--codec C]` into a frozen `Options`. The output paths are resolved to defaults next to the input video. Bad times, a bad track suffix, or an output path equal to the input are rejected through argparse's usage error (exit code 2).

## Context
The CLI entry point (cli.05) will call `parse_options` and pass the resulting `Options` to the rest of the run. Time strings are parsed with `hockeyvision.video.reader.parse_time`, which accepts `"SS"`, `"MM:SS"` and `"HH:MM:SS"` with optional decimals and raises `ValueError` otherwise. The track file format is chosen by suffix in `hockeyvision.tracking.trackfile.write_track` (`.json` or `.csv`). This task rejects any other suffix early, so the owner does not find out only after a long run. The model, device and codec defaults match `UltralyticsTracker` and `VideoWriter`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/cli/test_cli_options.py` | create | see Acceptance |
| `hockeyvision/app/options.py` | create | `Options`, `build_parser`, `parse_options` |

### Do NOT touch
- `hockeyvision/app/__init__.py` and `hockeyvision/app/summary.py` (cli.01), `hockeyvision/app/pipeline.py` and `tests/cli/conftest.py` (cli.02), `hockeyvision/app/clicks.py` (cli.03), `hockeyvision/cli.py` and `hockeyvision/__main__.py` (cli.05), `README.md` (cli.06)
- Everything under `hockeyvision/tracking/`, `hockeyvision/video/`, `tests/tracking/`, `tests/video/`, plus `pyproject.toml` and `package.json`
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/app/options.py
@dataclass(frozen=True)
class Options:
    video: Path
    start_s: float
    at_s: tuple[float, ...]     # in command-line order; () when no --at
    out_video: Path
    track: Path
    model: str                  # default "yolo11m.pt"
    device: str                 # default "cuda:0"
    codec: str                  # default "libx264" (help text mentions "h264_nvenc")

def build_parser() -> argparse.ArgumentParser   # prog="hockeyvision"
# positional: video
# --start TIME   required, type = a wrapper around parse_time that raises
#                argparse.ArgumentTypeError on ValueError
# --at TIME      action="append", same type; repeatable
# --out-video PATH, --track PATH, --model, --device, --codec

def parse_options(argv: Sequence[str] | None = None) -> Options
# Defaults: out_video = video.with_name(f"{video.stem}_tracked.mp4")
#           track     = video.with_name(f"{video.stem}_track.json")
# Error via parser.error(...) (SystemExit code 2) when:
#   - the track suffix (case-insensitive) is not .json or .csv;
#   - out_video resolves to the same path as video.
# Does NOT check that the video file exists (the CLI handles that after probing).
```

## Constraints
- Python >= 3.10, `from __future__ import annotations`, standard library `argparse` only. No new dependencies.
- Importing this module must not import cv2, ultralytics or torch at module level. Importing `parse_time` from `hockeyvision.video.reader` is allowed: it imports cv2, which is a core dependency, so that is acceptable.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/cli/test_cli_options.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. `parse_options(["games/g1.mp4", "--start", "1:30"])` gives `start_s == 90.0`, `at_s == ()`, `out_video == Path("games/g1_tracked.mp4")`, `track == Path("games/g1_track.json")`, and the default model, device and codec.
2. Repeated `--at 2:00 --at 1:02:03.5` gives `at_s == (120.0, 3723.5)` in that order.
3. Explicit `--out-video`, `--track x.csv`, `--model`, `--device cpu` and `--codec h264_nvenc` are kept as given.
4. A bad time (`--start abc`), a missing `--start`, and `--track out.txt` each raise `SystemExit` with code 2.
5. `--out-video` equal to the input path raises `SystemExit` with code 2.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No `--end`, `--conf`, `--imgsz` or any other option not listed.
- Do not call `probe` or touch the filesystem.
- No `main()` function (that is cli.05).

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
