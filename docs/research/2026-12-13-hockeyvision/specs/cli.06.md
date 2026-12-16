# TASK: readme-windows-usage

## Meta
- **Task ID**: cli.06
- **Parent plan**: .nexus/plans/S-20261213-first-track-cli.md
- **Depends on**: cli.05
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
`README.md` (currently empty) explains how to set up and run HockeyVision on Windows:
- installing CUDA PyTorch and the package with its `gpu` extra;
- getting ffmpeg on PATH and checking it;
- an example command;
- how the click windows work;
- what the output video, the track file and the printed summary mean.

A small test guards that these sections exist.

## Context
The owner is a Windows user with an NVIDIA GPU. The tool is used as `python -m hockeyvision VIDEO --start TIME [--at TIME ...] [--out-video PATH] [--track PATH(.json|.csv)] [--model] [--device] [--codec]`. By default, `<video>_tracked.mp4` and `<video>_track.json` are written next to the input. Read `hockeyvision/app/options.py`, `hockeyvision/cli.py`, `hockeyvision/app/summary.py`, `hockeyvision/tracking/trackfile.py` and `hockeyvision/tracking/follow.py` (`FollowConfig`) so the README matches the code exactly. `pyproject.toml` declares the extras `gpu` (ultralytics) and `dev` (pytest).

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/cli/test_cli_readme.py` | create | see Acceptance |
| `README.md` | modify | full rewrite of the empty file |

### Do NOT touch
- All code files, including `hockeyvision/cli.py` and `hockeyvision/app/*`. If the README reveals a code bug, report it instead of fixing it.
- `pyproject.toml`, `package.json`, `tests/tracking/`, `tests/video/`, `tests/cli/conftest.py`
- `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
README sections (level-2 headings, exactly these titles, in this order):
```text
## Requirements
## Setup on Windows
## Usage
## Outputs
## Running the tests
```
Required content:
- **Setup on Windows**:
  - a PowerShell venv (`py -3.11 -m venv .venv`, `.venv\Scripts\Activate.ps1`);
  - a CUDA PyTorch install, `pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124`, with a note to check the pytorch.org selector for the CUDA version that fits the driver;
  - `pip install -e ".[gpu,dev]"`;
  - a check that `python -c "import torch; print(torch.cuda.is_available())"` prints True;
  - ffmpeg through `winget install Gyan.FFmpeg`, then opening a new terminal and checking `ffmpeg -version`.
- **Usage**:
  - one example command with a quoted Windows path, `--start` and two `--at` times;
  - the click window controls (left click marks, Enter/Space confirms, Esc skips);
  - a note that a skipped click is ignored and that all clicks are asked before processing;
  - an options table covering every flag with its default;
  - a note that `--codec h264_nvenc` uses the GPU encoder;
  - a note that `--device cpu` works but is slow;
  - a note that audio is kept only when `--start` is 0.
- **Outputs**:
  - `_tracked.mp4`: the segment from `--start` to the end, with a box drawn while the player is tracked and no box otherwise;
  - the track file, with its JSON and CSV fields and every `reason` value explained: `not_started`, `no_match_at_click`, `lost_missing`, `lost_low_score`, `lost_ambiguous`, `lost_jump`;
  - the note that once lost, tracking stays lost until the next `--at` click;
  - the summary lines.
- **Running the tests**: `npm test` or `python -m pytest`.

## Constraints
- Plain Markdown, English, no badges or images.
- Every command shown must match the real flags and defaults in the code.

## Acceptance

**Test command (must exit 0):**
```bash
python -m pytest tests/cli/test_cli_readme.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. README.md contains the five level-2 headings above, in that order.
2. It contains `python -m hockeyvision`, `--start`, `--at`, `download.pytorch.org/whl/cu`, `ffmpeg -version` and `.[gpu`.
3. It mentions `_tracked.mp4` and `_track.json`.
4. It mentions every reason value: `not_started`, `no_match_at_click`, `lost_missing`, `lost_low_score`, `lost_ambiguous` and `lost_jump`.
5. Every flag `--out-video`, `--track`, `--model`, `--device` and `--codec` appears in the README.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No Linux or macOS install guides beyond one line saying the steps are similar.
- No changelog, contributing guide or license section.
- Do not document features that do not exist (such as an end time or batch mode).

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
