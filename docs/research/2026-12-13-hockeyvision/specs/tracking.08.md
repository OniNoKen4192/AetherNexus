# TASK: no-gpu-import-guard

## Meta
- **Task ID**: tracking.08
- **Parent plan**: .nexus/plans/S-20261213-first-track-tracking.md
- **Depends on**: tracking.03, tracking.04, tracking.06, tracking.07
- **Estimated scope**: S
- **Model hint**: luna
- **Gravity**:

## Objective
A test proves that importing every module of the tracking stream, in a fresh interpreter, imports neither `ultralytics` nor `torch`.

## Context
The stream contract says no module in this stream may require ultralytics, torch or a GPU at import time, so CPU-only CI and later streams can import freely. tracking.03 checked `detector.py` alone. This guard covers the whole stream, so a future edit that adds a top-level heavy import fails fast. The check must run in a subprocess (`sys.executable -c ...`), because other tests in the same session may have put stubs into `sys.modules`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/tracking/test_tracking_imports.py` | create | subprocess import check |

### Do NOT touch
- Every `hockeyvision/**` source file. This task only adds a test. If a module fails the guard, report BLOCKED rather than fixing it.
- Standing exclusions: `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```text
Modules checked: hockeyvision, hockeyvision.tracking, hockeyvision.tracking.types,
hockeyvision.tracking.detector, hockeyvision.tracking.fakes,
hockeyvision.tracking.follow, hockeyvision.tracking.trackfile
Subprocess: [sys.executable, "-c", <script>], cwd = repository root (derive from the
test file's path), asserts exit code 0; the script imports all modules then exits 1
if "ultralytics" or "torch" is in sys.modules.
```

## Constraints
- Standard library only (`subprocess`, `sys`, `pathlib`).
- Parametrise over the module list, or use a single subprocess. Either is fine, but a failure message must name the offending module.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- tests/tracking/test_tracking_imports.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. Each listed module imports successfully in a fresh interpreter.
2. After the imports, neither `ultralytics` nor `torch` is in `sys.modules`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not modify any source module.
- Do not check for GPU availability or CUDA.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
