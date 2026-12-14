# TASK: cli-main

## Meta
- **Task ID**: cli.05
- **Parent plan**: .nexus/plans/S-20261213-first-track-cli.md
- **Depends on**: cli.01, cli.02, cli.03, cli.04
- **Estimated scope**: M
- **Model hint**: sol
- **Gravity**:

## Objective
`python -m hockeyvision VIDEO --start TIME ...` and the `hockeyvision` console script (`hockeyvision.cli:main`, already declared in `pyproject.toml`) run the full flow:
1. Parse the arguments.
2. Probe the video.
3. Gather every click.
4. Build the tracker.
5. Open the writer.
6. Run the pipeline.
7. Write the track file.
8. Print the summary.

The tracker factory, writer factory and click function can be injected, so pytest runs the command end to end with `FakeTracker` and no GPU or ffmpeg.

## Context
This task only wires together pieces that already exist:
- `hockeyvision.app.options.parse_options` / `Options` (cli.04)
- `hockeyvision.app.clicks.gather_clicks` (cli.03)
- `hockeyvision.app.pipeline.run_pipeline` / `FrameSink` (cli.02)
- `hockeyvision.app.summary.summarize` / `format_summary` (cli.01)
- `hockeyvision.video.reader.probe` / `time_to_frame`
- `hockeyvision.video.render.VideoWriter` / `FfmpegNotFoundError`
- `hockeyvision.tracking.detector.UltralyticsTracker`, which imports ultralytics inside `__init__`
- `hockeyvision.tracking.trackfile.write_track` / `TrackMeta`

Clicks are gathered before the tracker is built, so the owner is not kept waiting on model loading. Audio decision: `VideoWriter` copies source audio from time 0 and has no offset. Pass the source as `audio_source` only when the start frame is 0. Otherwise pass None and print one note line to stderr saying audio is omitted because `--start` is after the beginning. If every click is skipped, nothing is written.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/cli/test_cli_main.py` | create | see Acceptance; uses the `cli_video` fixture from `tests/cli/conftest.py` |
| `hockeyvision/cli.py` | create | `main` |
| `hockeyvision/__main__.py` | create | `if __name__ == "__main__": raise SystemExit(main())` |

### Do NOT touch
- `hockeyvision/app/*` and `tests/cli/conftest.py`: use them as they are. If they are wrong, report it.
- `README.md` (cli.06)
- Everything under `hockeyvision/tracking/`, `hockeyvision/video/`, `tests/tracking/`, `tests/video/`, plus `pyproject.toml` and `package.json`
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/cli.py
TrackerFactory = Callable[[Options], FrameTracker]
WriterFactory = Callable[[Options, VideoInfo, Path | None], WriterLike]
# WriterLike: has write(frame) and close(), and supports the context-manager
# protocol (VideoWriter does). The third argument is audio_source.

def main(
    argv: Sequence[str] | None = None,
    *,
    tracker_factory: TrackerFactory | None = None,  # default: UltralyticsTracker(model=o.model, device=o.device)
    writer_factory: WriterFactory | None = None,    # default: VideoWriter(o.out_video, info.fps, info.width, info.height, audio_source=audio, codec=o.codec)
    ask: AskFn | None = None,                       # default: hockeyvision.video.clicker.ask_click
) -> int
# Flow and exit codes:
#  1. options = parse_options(argv)          (argparse errors exit 2 via SystemExit)
#  2. info = probe(options.video)            FileNotFoundError / ValueError -> message on stderr, return 1
#  3. start_frame = time_to_frame(options.start_s, info.fps)
#     clicks = gather_clicks(info, [options.start_s, *options.at_s], ask=...)
#     ValueError -> message on stderr, return 1
#     clicks == {} -> "No player selected; nothing written." on stderr, return 1
#                     (no video file and no track file are created)
#  4. tracker = tracker_factory(options)     ImportError -> hint on stderr that includes
#                                            'pip install -e ".[gpu]"', return 1
#  5. audio = options.video if start_frame == 0 else None (plus the stderr note when None)
#     writer = writer_factory(options, info, audio)   FfmpegNotFoundError -> its message on stderr, return 1
#  6. with writer: t0 = perf_counter(); states = run_pipeline(info, start_frame, clicks, tracker, writer,
#         progress=<prints "\rframe {i}/{info.frame_count}" to stderr every 50 frames>); wall = perf_counter() - t0
#  7. write_track(options.track, states,
#                 TrackMeta(str(options.video), info.fps, info.width, info.height, info.frame_count))
#  8. print(format_summary(summarize(states, wall, info.fps))) to stdout, followed by two lines:
#     "Video: {options.out_video}" and "Track: {options.track}"; return 0
```

## Constraints
- Python >= 3.10, `from __future__ import annotations`. No new dependencies.
- `import hockeyvision.cli` must not import ultralytics or torch. Build `UltralyticsTracker` only inside the default factory.
- Write all error and progress output to stderr and the summary to stdout. Do not call `sys.exit` inside `main`: return the code. Only `__main__.py` raises `SystemExit`.
- Tests inject a recording writer (a class with `write`, `close`, `__enter__` and `__exit__` that stores frames) and a `FakeTracker`, so they need neither ffmpeg nor a GPU. Use `capsys` for output.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/cli/test_cli_main.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. End to end on a 10-frame `cli_video` with `--start 0.2`, a fake `ask` returning a point inside the `FakeTracker` box, and a recording writer: `main` returns 0 and the writer receives 8 frames. `<video_stem>_track.json` exists next to the video with 8 entries in `frames`, the first reason is `null` (tracked), and stdout contains `"Frames processed: 8"`.
2. `--track <tmp>/t.csv` writes a CSV whose header is `frame,time,tracked,x1,y1,x2,y2,score,reason`.
3. When every ask returns None, `main` returns 1, the writer factory and tracker factory are never called, and no track file exists.
4. A missing video path returns 1 with a message on stderr.
5. The writer factory receives `audio_source == options.video` when the start time is 0, and None when the start frame is greater than 0.
6. A tracker factory raising `ImportError` makes `main` return 1, with `.[gpu]` in stderr.
7. A subprocess `[sys.executable, "-m", "hockeyvision", "--help"]` run from the repository root exits 0. A subprocess that imports `hockeyvision.cli` and every `hockeyvision.app.*` module leaves `"ultralytics"` and `"torch"` absent from `sys.modules`; follow the pattern in `tests/tracking/test_tracking_imports.py`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No logging framework, colour output or progress bar library.
- Do not change the default model, the `FollowConfig` thresholds or any app module.
- No README changes (cli.06).

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
