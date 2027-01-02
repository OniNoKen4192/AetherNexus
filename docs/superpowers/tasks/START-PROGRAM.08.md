# TASK: desktop-icon

## Meta
- **Task ID**: START-PROGRAM.08
- **Parent plan**: docs/superpowers/plans/2026-12-16-start-program.md
- **Depends on**: START-PROGRAM.06
- **Estimated scope**: S
- **Model hint**: terra

## Objective
`nexus home --shortcut` puts an icon named `Aether Nexus` on the owner's Windows desktop; opening it runs `nexus home`.

## Context
Decisions the code cannot tell you:
- `nexus home` starts the start program hidden, opens the browser on it and exits. The icon runs it in a minimized console window that closes by itself.
- The desktop's folder is asked of Windows (`[Environment]::GetFolderPath('Desktop')`), because OneDrive may have moved it.
- The command needs no galaxy, like `nexus home` itself.
- Affected workflow IDs is none: this project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/home/shortcut.test.mjs` | create | first |
| `src/home/shortcut.ts` | create | |
| `src/home/background.ts` | modify | only: put `export` before `const literal` |
| `src/cli/run.ts` | modify | only: the boolean option `shortcut` in `parse`, the `home` branch of `run`, one import, one usage line |

### Do NOT touch
- Every other file in `src/home/`, `src/server/**`, `src/core/**`, `web/**`, `tests/guard.mjs`, `tests/helpers.mjs`, every existing test file.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

```ts
// consumed, as they stand
// src/core/programs.ts
export function program(name: string, env?: NodeJS.ProcessEnv, platform?: string): string;   // the full path of a program
// src/server/errors.ts
export class Refusal extends Error {}
// src/home/background.ts — exported by this task, otherwise unchanged
/** A PowerShell string that is only its text. PowerShell also takes the typographic quotes for a quote. */
const literal = (text: string): string => `'${text.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&")}'`;

// src/cli/run.ts, in run(), as it stands:
//   if (c0 === "home") {
//     if (o.background) return await runHome();
//     const r = await openHome();
//     return out(r, () => `Aether Nexus: ${r.url}`);
//   }

// produced: src/home/shortcut.ts
export type ScriptRan = { status: number | null; stdout: string; stderr: string };
export function shortcutScript(i: { desktop: string | null; node: string; main: string }): string;
export function createShortcut(deps?: { platform?: string; run?: (script: string) => ScriptRan }): { path: string };
```

Rules:
1. `shortcutScript` returns a PowerShell script that stops on the first error, writes `Aether Nexus.lnk` with `WScript.Shell`'s `CreateShortcut` in the folder `desktop`, or in the desktop's folder as Windows gives it when `desktop` is null, and prints the full path of the file and nothing else. It sets `TargetPath` to `node`, `Arguments` to `"<main>" home` with `main` in double quotes, and `WindowStyle` to 7. Every value goes into the script through `literal`. An existing icon of that name is replaced.
2. The script sets its output encoding to UTF-8, so that a path with letters outside ASCII is printed as it is.
3. `createShortcut` on a `platform` other than `win32` (default `process.platform`) throws the `Refusal` `the desktop icon is for Windows only so far: run nexus home` and runs nothing.
4. Otherwise it runs the script for `process.execPath` and the full path of `dist/cli/main.js` (found from `import.meta.url`, as `startHidden` in `background.ts` does) with `desktop` null, and returns the printed path, trimmed.
5. A status other than 0, or nothing printed, is the `Refusal` `the icon could not be made: <reason>`, where the reason is stderr trimmed, or `PowerShell did not answer` when stderr is empty.
6. The default `run` uses `spawnSync` with `program("powershell")`, `-NoProfile -NonInteractive -EncodedCommand` (UTF-16LE, base64), `windowsHide: true`, a limit of 30 seconds and UTF-8 output.
7. `nexus home --shortcut` calls `createShortcut()` before anything else of the `home` branch, prints `Icon on the desktop: <path>` (with `--json` the result object), and neither starts nor opens the start program. The usage text gets the line `  home --shortcut                          put an icon for it on the desktop (Windows)` directly under the `home` line.

## Constraints
- Node ≥ 22.13, TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ES modules with `.js` import suffixes. No new dependency.
- **No test writes to the real desktop**: no test calls `createShortcut` on win32 without its own `run`, and none runs `nexus home --shortcut`.
- Import `../helpers.mjs` in the test file so that the guard is loaded.
- **RED first:** write the tests before touching `src/`, run them, and say in the report what they failed on.
- If your sandbox cannot build (EPERM on `node_modules/.vite-temp`), say so; the implementer agent runs the commands outside it.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command (must exit 0)
```
npm test -- "tests/home/shortcut.test.mjs"
```

### Behavioral criteria
1. The script for `node` = `C:\Program Files\nodejs\node.exe` and `main` = `C:\it's here\dist\cli\main.js` holds `'C:\Program Files\nodejs\node.exe'` and `'"C:\it''s here\dist\cli\main.js" home'`. With `desktop` null it asks for `GetFolderPath('Desktop')`; with a folder it does not. **[RED today]**
2. `createShortcut({ platform: "linux", run })` refuses with rule 3's text and `run` is never called. **[RED today]**
3. With `platform: "win32"` and a fake `run`: a printed path with a line end comes back trimmed; status 1 with stderr `no access` refuses with `the icon could not be made: no access`; status 0 with nothing printed refuses with `the icon could not be made: PowerShell did not answer`. The script that `run` was given names `process.execPath` and a `main.js` that exists. **[RED today]**
4. On win32 only (skipped elsewhere): the script for a temporary folder whose name holds a space, an apostrophe and an `é`, run with the real PowerShell, prints the full path of a file that exists; read back through `WScript.Shell`, the icon has the same target, arguments and window style; running the script a second time with another `main` replaces it. The folder is removed at the end. **[RED today]**
5. `nexus --help` contains the line of rule 7. **[RED today]**

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/cli/home.test.mjs" "tests/wording.test.mjs"
```
Do not run the project's full suite (seven minutes, the whole CPU): the controller runs it once at review.

## Out of Scope
- No icon picture, no Start menu entry, no icon for macOS or Linux, no option beyond `--shortcut`.
- No documentation, notes or rule files (a later task does them).
- Do not fix unrelated failing tests or lint warnings; report them.

## Report Format
Return exactly this structure:

```
STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED | BACKEND_FAILURE | RATE_LIMITED
FILES_CHANGED: <list with one-line summary each>
TEST_OUTPUT: <last 20 lines of the acceptance command>
DEVIATIONS: <anything done differently than specified, and why — or "none".
  IMPLEMENTED requires "none"; IMPLEMENTED_WITH_DEVIATIONS requires a
  non-empty list>
BLOCKED_REASON: <only if BLOCKED: what was needed that the spec didn't provide>
```

## Amendments

### A1 — 2026-12-16 — contract change by the controller (rules 1, 2 and 5)
- **Original sha256**: 470055a4c71cb683dcece310b58b23d17568af0f7563ebeb5d093fb36a4d05cc
- **Verdict ref**: none yet; from the implementer's probes before the review
- **Deviation**:
  - Rule 5: a failure is caught inside the script. The script writes only the error's message to stderr, as plain UTF-8 text, and exits 1. Progress output is switched off. The owner never reads PowerShell's XML.
  - Rule 1: the icon is first saved under another name in the same folder, `Aether Nexus.<random>.lnk`, and takes the place of an existing `Aether Nexus.lnk` only when it is whole. After a failure the earlier icon is still there and nothing else is left in the folder.
  - Rule 2: before it takes that place, the saved icon is read back. When its target or arguments differ from what was asked, the script fails with the message `Windows cannot keep this path in an icon: <main>`.
- **Reason accepted**: with `-EncodedCommand` PowerShell writes errors as XML; `WScript.Shell` silently turns letters outside the Windows code page into question marks, which gives an icon that cannot work; and the first version deleted the old icon before the new one existed.
- **Affected paths**: src/home/shortcut.ts, tests/home/shortcut.test.mjs
- **Acceptance criteria**: added, 6 to 8 of the fix round's delta

### A2 — 2026-12-16 — accepted deviation
- **Original sha256**: 470055a4c71cb683dcece310b58b23d17568af0f7563ebeb5d093fb36a4d05cc
- **Verdict ref**: APPROVE, START-PROGRAM.08, lanes-reviewer
- **Deviation**: no failing run of the new tests was seen before the code was written. After the approval the controller applied the reviewer's tested change to the read-back: the saved target must exist (instead of being spelled as asked), and the arguments are compared with `[string]::Equals(…, Ordinal)`.
- **Reason accepted**: the module under test does not exist at the base commit, so the tests could not pass there. Windows gives a short path (`C:\PROGRA~1`) back in its long form, so comparing the spelling refused a good icon; PowerShell's own comparison takes a few different characters for equal.
- **Affected paths**: src/home/shortcut.ts, tests/home/shortcut.test.mjs
- **Acceptance criteria**: unchanged
