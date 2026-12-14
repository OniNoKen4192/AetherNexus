# TASK: project-scaffold

## Meta
- **Task ID**: tracking.01
- **Parent plan**: .nexus/plans/S-20261213-first-track-tracking.md
- **Depends on**: none
- **Estimated scope**: M
- **Model hint**: luna
- **Gravity**:

## Objective
The repository becomes an installable Python project named `hockeyvision`. `npm test` runs pytest over `tests/`, and `import hockeyvision` works from the repo root and exposes `__version__`.

## Context
The repository has no code yet. It holds only `README.md`, `.nexus/config.json` and `.nexus/.gitignore`. The Nexus pipeline runs tests through `npm test`, as configured in `.nexus/config.json`, so `package.json` must exist and forward to pytest. Later streams depend on the exact project setup listed under Interfaces. This includes a console script pointing at `hockeyvision.cli:main`. That module is created by a later stream: declare the script but do not create the module. Ultralytics/torch must be an optional extra named `gpu`, so CPU-only machines can install and test the package.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/tracking/test_tracking_project.py` | create | smoke test, see Acceptance |
| `pyproject.toml` | create | package metadata, deps, extras, script, pytest config |
| `package.json` | create | npm test script only |
| `.gitignore` | create | Python/Node/model-weight ignores |
| `hockeyvision/__init__.py` | create | only `__version__` |

### Do NOT touch
- `hockeyvision/cli.py`: owned by a later stream. Do not create it.
- `hockeyvision/tracking/**`: owned by tracking.02 and later tasks.
- `.nexus/**` (including `.nexus/.gitignore`, `.nexus/config.json`), `README.md`.
- Standing exclusions: `.nexus/specs`, `.nexus/plans`, `docs/nexus/manifest.md`.
- Any file not listed under Touch. If completing the objective seems to require touching an unlisted file, STOP and report BLOCKED.

## Interfaces
```text
# pyproject.toml
[build-system]   setuptools (>=68) + wheel, backend "setuptools.build_meta"
[project]
name = "hockeyvision"
version = "0.1.0"
requires-python = ">=3.10"
dependencies = ["numpy", "opencv-python"]
[project.optional-dependencies]
gpu = ["ultralytics>=8.3"]          # brings torch
dev = ["pytest>=8"]
[project.scripts]
hockeyvision = "hockeyvision.cli:main"
[tool.setuptools.packages.find]
include = ["hockeyvision*"]
[tool.pytest.ini_options]
testpaths = ["tests"]
pythonpath = ["."]

# package.json
{ "name": "hockeyvision", "private": true, "version": "0.1.0",
  "scripts": { "test": "python -m pytest" } }

# hockeyvision/__init__.py — exactly one statement:
__version__ = "0.1.0"
```

## Constraints
- Python >=3.10. The test must not use `tomllib` (it is absent on 3.10). Read `pyproject.toml` as text if needed.
- No dependencies beyond those listed above.
- `.gitignore` covers at least `__pycache__/`, `*.pyc`, `.pytest_cache/`, `*.egg-info/`, `build/`, `dist/`, `.venv/`, `node_modules/`, `*.pt`. It must NOT ignore `.nexus/` or anything under `tests/` or `hockeyvision/`.

## Acceptance

**Test command (must exit 0):**
```bash
npm test -- tests/tracking/test_tracking_project.py
```

**Behavioral criteria** (each must be covered by a test in this task):
1. `import hockeyvision` succeeds and `hockeyvision.__version__ == "0.1.0"`.
2. `package.json` parsed with `json` has `scripts.test == "python -m pytest"`.
3. The `pyproject.toml` text contains `hockeyvision = "hockeyvision.cli:main"`, `testpaths = ["tests"]`, `pythonpath = ["."]`, `requires-python = ">=3.10"`, and a `gpu` extra mentioning `ultralytics`.

**Affected workflow IDs**: none

**Regression guard (task level — implementer runs this):**
```bash
npm test
```

## Out of Scope
- Do not create `hockeyvision/cli.py` or any `hockeyvision/tracking` module.
- Do not add linters, formatters, CI config or extra npm scripts.
- Do not edit `README.md`.

## Report Format
Return exactly this structure:

STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
