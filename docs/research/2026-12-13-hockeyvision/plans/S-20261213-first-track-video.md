# Survey of stream video

The repository is close to empty. The worktree has only `README.md` (blank), `.nexus/.gitignore` and `.nexus/config.json`. There is no `hockeyvision` package, no `pyproject.toml`, no `tests/` folder and no Python test setup. `.nexus/config.json` sets `npm test` as the test and acceptance command, but this is a Python project with no `package.json`, so that command can't run these tests. Every task therefore uses `python -m pytest <file> -q`, run from the repository root. `python -m` puts the working directory on `sys.path`, so `import hockeyvision.video...` works without any packaging.

Three assumptions, so the owner can check them:
- **Installed packages.** `numpy`, `opencv-python` and `pytest` must already be installed in the Python environment that runs the tests. Declaring them (`pyproject.toml` or `requirements.txt`) is outside this stream's territory, so no task declares them.
- **No top-level package file.** `hockeyvision/__init__.py` is also outside the territory. `hockeyvision` works as a namespace package, and `hockeyvision/video/__init__.py` is inside the territory. If another stream adds `hockeyvision/__init__.py`, nothing here changes.
- **No linter.** None is configured, so the acceptance commands only run tests.

Six tasks, in landing order:
1. **video.01: video package plus time helpers.** Creates `hockeyvision/video/__init__.py` (a docstring only, no eager imports) and starts `reader.py` with `parse_time` and `time_to_frame`. These are pure functions, so this is a small, safe first change that sets up the package.
2. **video.02: probe.** Adds `VideoInfo` and `probe` to `reader.py`. Also creates `tests/video/conftest.py` with the shared `synthetic_video` factory fixture. It writes a tiny MJPG `.avi` in which frame i is filled with gray value 20·i, so tests can identify frames even after compression.
3. **video.03: frame reading.** Adds `FrameReader` and `read_frame` to `reader.py`, using that fixture. Tasks 01 → 02 → 03 are chained because they all edit `reader.py`.
4. **video.04: click window.** `clicker.py`, with `ask_click`, `window_to_frame` and a `fit_scale` helper. Only the pure helpers are tested; the window itself is not tested interactively.
5. **video.05: marker drawing.** `render.py`, with `draw_marker`.
6. **video.06: ffmpeg writer.** Adds `find_ffmpeg`, `FfmpegNotFoundError` and `VideoWriter` to `render.py`. It depends on 05 because both edit `render.py`. Its tests skip when ffmpeg is not on PATH, and they build their own source clip with audio through ffmpeg.

After 01 lands, 02, 04 and 05 can run in parallel. They share no files and no interfaces; each depends on 01 only because 01 creates the package folder. 03 follows 02, and 06 follows 05. I split by file and by concern so each diff stays at 2–3 files and has one objective. The writer is its own task because it is the only part with subprocess and stream-handling risk, which is why it gets the strongest model hint.
