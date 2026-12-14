# Survey of stream cli

The cli stream is cut into six tasks. Five build the tool and one writes the README. Each task has its own test file under `tests/cli/`. All test file names start with `test_cli_` so they cannot clash with the tracking and video test files, since none of the test folders has an `__init__.py`.

Order:
1. **cli.01 (summary)** creates the `hockeyvision/app` package and the pure summary module. It takes the per-frame states and the wall time and produces the numbers and the printed text: frames processed, wall time, processing fps against source fps, percent tracked, and the times the player was lost. It goes first only because it creates `hockeyvision/app/__init__.py`, which the next three tasks need.
2. **cli.02 (pipeline)**, **cli.03 (clicks)** and **cli.04 (options)** can then land in parallel. They share no files, and none calls another.
   - cli.02 is the core: `run_pipeline`. It takes an injected `FrameTracker` and an injected writer, writes the frames before the first click unmarked with state `not_started`, and then runs update, step, draw_marker and write on every later frame. It also owns `tests/cli/conftest.py`, which makes the tiny synthetic video.
   - cli.03 collects every click before the long pass. It opens `ask_click` at `--start` and then at each `--at` time, and drops skipped clicks. The window and frame reader are injected so it can be tested without a GUI.
   - cli.04 parses the arguments into an `Options` dataclass. It works out the default `<video>_tracked.mp4` and `<video>_track.json` paths, and checks the time strings and the track file suffix.
3. **cli.05 (main)** connects them in `hockeyvision/cli.py` and adds `hockeyvision/__main__.py`. The steps are: probe, collect clicks, build the tracker, open the writer, run the pipeline, write the track file and print the summary. The tracker factory, writer factory and click window are injected, so pytest runs the whole command end to end with `FakeTracker` and a recording writer. No GPU and no ffmpeg are needed.
4. **cli.06 (README)** comes last so it describes what was actually built: Windows setup (CUDA PyTorch, the `gpu` extra, ffmpeg on PATH), an example command, and what the outputs and loss reasons mean. A small test checks for those sections.

Why this cut: every piece of logic that can be tested on its own (summary, click collection, argument parsing, pipeline) gets its own reviewable diff. `cli.py` stays a thin layer that wires them together. Ultralytics is imported only when the real tracker is built, so importing any cli or app module never loads torch.

One limitation for you, decided rather than hidden: the video stream's `VideoWriter` copies audio from the start of the source and has no audio offset. The output begins at `--start`, so audio would be out of sync whenever `--start` is later than the first frame. The specs therefore keep the source audio only when the start frame is 0. Otherwise they write no audio and print a note. Proper audio alignment needs an offset option in `hockeyvision/video/render.py`, which is outside this stream's territory.

Two decisions the mission left open:
- If every click is skipped, the command exits with code 1 and writes nothing.
- "Percent tracked" is measured over the frames from the first click onward. The frames before the first click can never be tracked, so counting them would drag the number down.
