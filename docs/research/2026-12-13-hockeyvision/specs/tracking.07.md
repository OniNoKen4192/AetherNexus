# TASK: track-file-writer

## Meta
- **Task ID**: tracking.07
- **Parent plan**: .nexus/plans/S-20261213-first-track-tracking.md
- **Depends on**: tracking.02
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
`hockeyvision.tracking.trackfile.write_track` writes a sequence of `FrameState`s plus video metadata to a `.json` or `.csv` file in the exact shapes listed under Interfaces. Any other suffix raises `ValueError`.

## Context
The track file is the artifact later streams consume: the CLI writes it, and rendering or review reads it. Its shape is a cross-stream contract, so field names and order must match exactly. `FrameState` comes from `hockeyvision/tracking/types.py`. The writer only serialises the states: it does not judge them.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/tracking/test_tracking_trackfile.py` | create | uses pytest `tmp_path` |
| `hockeyvision/tracking/trackfile.py` | create | TrackMeta, write_track |

### Do NOT touch
- `hockeyvision/tracking/types.py`, `__init__.py`, `detector.py`, `fakes.py`, `follow.py`.
- Standing exclusions: `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```python
# hockeyvision/tracking/trackfile.py
@dataclass
class TrackMeta:
    video: str
    fps: float
    width: int
    height: int
    frame_count: int

def write_track(path: pathlib.Path, states: Sequence[FrameState], meta: TrackMeta) -> None
```
- **Format selection:** by `path.suffix.lower()`. `.json` and `.csv` are written. Anything else raises `ValueError` before any file is created. The parent directory must already exist (the writer does not create it). Write with UTF-8 encoding.
- **JSON** (`json.dump`, `indent=2`). The top-level keys, in this order: `video`, `fps`, `width`, `height`, `frame_count`, `frames`. Each frame object has these keys, in this order:
  - `"frame"`: frame_index, int
  - `"time"`: time_s, float
  - `"tracked"`: bool
  - `"box"`: `[x1, y1, x2, y2]` as floats, or `null`
  - `"score"`: float or `null`
  - `"reason"`: str or `null`
- **CSV** (`csv` module, `newline=""`):
  - Header row: `frame,time,tracked,x1,y1,x2,y2,score,reason`.
  - `tracked` is written as `true`/`false`.
  - A `None` box writes empty `x1..y2` cells, a `None` score writes an empty cell, and a `None` reason writes an empty cell.
  - Numbers are written via `str()` (ints as ints, floats as Python's float repr).
  - Metadata is NOT written to the CSV.

## Constraints
- Standard library only.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- tests/tracking/test_tracking_trackfile.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. JSON round-trip: writing one tracked and one lost state, then `json.load`, gives the exact metadata, frame dicts and key order described above. `box` and `score` are `null` for the lost frame, and `reason` is `null` for the tracked frame.
2. CSV: `csv.reader` gives the exact header, a tracked row with numeric cells and an empty reason, and an untracked row with empty `x1..score` and the reason filled in. `tracked` reads as `true`/`false`.
3. The suffix `.JSON` (upper case) is accepted.
4. `.txt` raises `ValueError`, and no file is created.
5. An empty `states` sequence gives `"frames": []` in JSON, and a header-only CSV.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- No reader/loader function.
- No extra columns or metadata fields, and no compression.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
