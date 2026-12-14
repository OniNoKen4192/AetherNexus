

# HockeyVision

HockeyVision follows a selected hockey player through a video and writes an
annotated video plus a frame-by-frame track file.

## Requirements

- Windows with Python 3.10 or newer (the setup below uses Python 3.11).
- An NVIDIA GPU and a compatible NVIDIA driver for the default CUDA setup.
- ffmpeg available on `PATH`.

The installation steps are similar on Linux and macOS, but the commands below
are for Windows PowerShell.

## Setup on Windows

Create and activate a PowerShell virtual environment:

```powershell
py -3.11 -m venv .venv
.venv\Scripts\Activate.ps1
```

Install a CUDA build of PyTorch, then install HockeyVision with its GPU and
development dependencies:

```powershell
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124
pip install -e ".[gpu,dev]"
```

The `cu124` command is an example. Check the selector on pytorch.org and use
the CUDA version that fits your installed NVIDIA driver. Confirm that PyTorch
can use the GPU; this command should print `True`:

```powershell
python -c "import torch; print(torch.cuda.is_available())"
```

Install ffmpeg with winget:

```powershell
winget install Gyan.FFmpeg
```

Open a new terminal, reactivate the virtual environment, and confirm that
ffmpeg is on `PATH`:

```powershell
ffmpeg -version
```

## Usage

Run HockeyVision with the input video, a required start time, and any later
times at which you want to select the player again. Times accept `SS`,
`MM:SS`, or `HH:MM:SS`, with an optional decimal fraction on the seconds.

```powershell
python -m hockeyvision "C:\Videos\game 01.mp4" --start 0:30 --at 1:15 --at 2:05.5
```

A click window opens for `--start` and for each `--at` time before video
processing begins. Left-click the player to mark a point, then press Enter or
Space to confirm it. Press Esc to skip that window. A skipped click is ignored;
the remaining confirmed clicks are still used. Closing a window also skips it.
If every click is skipped, nothing is written.

| Argument | Default | Meaning |
| --- | --- | --- |
| `VIDEO` | none; required | Input video path. |
| `--start TIME` | none; required | First output time and the first requested player click. |
| `--at TIME` | none | Request another player click at this time; repeat the flag for more times. Each time must be at or after `--start`. |
| `--out-video PATH` | `<video>_tracked.mp4` next to the input | Annotated output video. It must not be the input path. |
| `--track PATH` | `<video>_track.json` next to the input | Track data; the path must end in `.json` or `.csv`. |
| `--model MODEL` | `yolo11m.pt` | Ultralytics model name or path. |
| `--device DEVICE` | `cuda:0` | Inference device. `--device cpu` works but is slow. |
| `--codec CODEC` | `libx264` | ffmpeg video encoder. `--codec h264_nvenc` uses the GPU encoder. |

Audio is kept only when `--start` is `0`. When processing starts later, the
output video has no audio.

## Outputs

By default, an input such as `game.mp4` produces `game_tracked.mp4` and
`game_track.json` beside the input.

The `_tracked.mp4` file contains the segment from `--start` through the end of
the source video. A box is drawn while the selected player is tracked; frames
have no box before tracking starts or whenever the player is not tracked.

The track file contains one record for every output frame. The default JSON
file has top-level fields `video`, `fps`, `width`, `height`, `frame_count`, and
`frames`. Each item in `frames` has `frame`, `time`, `tracked`, `box`, `score`,
and `reason`. A `box` is `[x1, y1, x2, y2]`; `box` and `score` are `null` when
the frame is not tracked, and `reason` is `null` on a tracked frame. When a
`.csv` track path is selected, its fields are `frame`, `time`, `tracked`, `x1`,
`y1`, `x2`, `y2`, `score`, and `reason`; unavailable values are empty.

The `reason` values for untracked frames mean:

- `not_started`: the frame is before the first confirmed click, so detection
  has not started.
- `no_match_at_click`: no tracked player detection matched the confirmed click.
- `lost_missing`: the selected track ID is missing from the current frame.
- `lost_low_score`: the selected detection's score is below `0.3`.
- `lost_ambiguous`: another non-exempt detection overlaps the selected
  detection with intersection-over-union of at least `0.3`.
- `lost_jump`: the selected box center moved by more than the larger dimension
  of its previous box.

Once tracking is lost, it stays lost until the next confirmed `--at` click.

After processing, the command prints these summary lines:

- `Frames processed:` gives the number of frames written from `--start` to the
  end.
- `Wall time:` gives processing time in seconds.
- `Processing speed:` gives processing frames per second, source frames per
  second, and the real-time multiplier.
- `Tracked:` gives the percentage and count of active frames tracked after the
  first confirmed click.
- `Lost at:` lists each transition from tracked to lost with its time and
  reason, or says `never`.
- `Click matched no player at:` appears when a confirmed click matched no
  player and lists those times.
- `Video:` and `Track:` give the two output paths.

## Running the tests

With the development dependencies installed, run either command:

```powershell
npm test
```

```powershell
python -m pytest
```
