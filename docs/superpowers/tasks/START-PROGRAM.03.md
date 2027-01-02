# TASK: galaxy-list-and-folders

## Meta
- **Task ID**: START-PROGRAM.03
- **Parent plan**: docs/superpowers/plans/2026-12-16-start-program.md
- **Depends on**: START-PROGRAM.02
- **Estimated scope**: M
- **Model hint**: terra

## Objective
Aether Nexus keeps a per-user list of galaxies (add, remove, read), `nexus serve` puts its galaxy on that list, and a function lists folders so that a later page can offer a folder browser.

## Context
Decisions the code cannot tell you:
- A galaxy is a folder that holds `.nexus/config.json`. The list belongs to the user and lies in the per-user folder (`userDir()`), never in a repository.
- The list may be the owner's only record of where their projects are. So a list file that cannot be understood is never overwritten: every function refuses and names the file.
- `readPrivate` answers null both for a missing file and for a broken one, so it cannot be used to tell the two apart.
- Removing a galaxy from the list touches no file of the galaxy.
- Affected workflow IDs is none: this project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/home/list.test.mjs` | create | first |
| `tests/home/folders.test.mjs` | create | first |
| `src/home/list.ts` | create | |
| `src/home/folders.ts` | create | |
| `src/cli/run.ts` | modify | the `serve` branch of `dispatch` only, and one import |

### Do NOT touch
- `src/home/user-dir.ts`, `src/home/records.ts`, `src/home/background.ts` (task .02; call them, never edit them).
- `src/server/http/**` (tasks .01, .02), `src/home/machine.ts` (task .04), `src/home/galaxies.ts` (task .05), `src/home/server.ts` (task .06), `src/home/shortcut.ts` (task .08), `web/**` (task .07).
- `tests/guard.mjs`, `tests/helpers.mjs`, every fixture and every existing test file.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane (they may be called): `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

```ts
// consumed, as they stand
// src/home/user-dir.ts
export function userDir(env?: NodeJS.ProcessEnv, platform?: string): string;
export function writePrivate(name: string, value: unknown): void;   // atomic; makes the folder; JSON with a newline at the end
export function galaxyKey(repoRoot: string): string;                // 16 hex characters; the same for every spelling of an existing folder
// src/server/errors.ts
export class Refusal extends Error {}                               // constructor(message: string, details?)

// src/cli/run.ts, in the serve branch, as it stands:
//   const srv = await startServer(g, { ...(port === undefined ? {} : { port }), publish: true, anyPort: o.background === true, onStop: () => asked() });
//   g.repoRoot is the galaxy's folder

// produced
// src/home/list.ts — the file is galaxies.json in userDir(): { "version": 1, "galaxies": ListedGalaxy[] }
export type ListedGalaxy = { key: string; path: string; name: string; added: string };
export function listGalaxies(): ListedGalaxy[];
export function addGalaxy(folder: string): ListedGalaxy;
export function removeGalaxy(key: string): void;

// src/home/folders.ts
export type FolderView = { path: string; parent: string | null; folders: { name: string; path: string; galaxy: boolean }[] };
export function listFolders(folder?: string): FolderView;
export function drives(): string[];
```

Rules:
1. `ListedGalaxy`: `key` is `galaxyKey(path)`; `path` is the folder's real path (`fs.realpathSync.native`); `name` is the last part of that path; `added` is an ISO time.
2. `listGalaxies()` returns `[]` when the file does not exist. Otherwise the entries sorted by `name` with case ignored (ties by `path`).
3. `addGalaxy` refuses, each with a `Refusal` of exactly this text, and writes nothing:
   - a path that is not absolute: `give the full path of the galaxy's folder, not '<folder>'`
   - nothing there, or not a folder: `there is no folder <folder>`
   - no `.nexus/config.json` file in it: `<folder> is not a galaxy: it has no .nexus/config.json`
4. Adding a galaxy whose key is already listed returns the existing entry and does not write the file.
5. `removeGalaxy` removes the entry with that key and nothing else; an unknown key is the `Refusal` `that galaxy is not on the list`.
6. When `galaxies.json` exists and is not JSON, or its `version` is not 1, or `galaxies` is not an array of objects whose four fields are strings, all three functions refuse with a message that starts `the list of galaxies cannot be read: ` and contains the file's full path. The file is left as it is.
7. `listFolders(folder)`: `folder` omitted means `os.homedir()`; a path that is not absolute, not there, or not a folder is the `Refusal` `there is no folder <folder>`; a folder that cannot be read is the `Refusal` `the folder <folder> cannot be read`. `path` is the resolved path. `parent` is null when the folder is its own parent (a root). `folders` holds folders only (a link to a folder counts), sorted by name with case ignored, without names that start with `.`; an entry that cannot be examined is left out. `galaxy` is true when the folder holds a `.nexus/config.json` file.
8. `drives()`: on win32 the existing roots among `A:\` to `Z:\`, in that order; elsewhere `["/"]`.
9. `nexus serve` (with and without `--background`) adds `g.repoRoot` to the list once the server has started. When that fails it writes one line to stderr, `could not add this galaxy to the list: <message>`, and the server goes on.

## Constraints
- Node ≥ 22.13, TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ES modules with `.js` import suffixes. No new dependency.
- Words a person reads: places persist, ships move; never "hold", "pause" or "freeze".
- `tests/guard.mjs` gives every test run its own per-user folder through `NEXUS_USER_DIR` (read anew on each call of `userDir()`), shared by the whole run. A test that looks at the whole list, or breaks the file, first points `process.env.NEXUS_USER_DIR` at a fresh temporary folder and puts the old value back afterwards. Import `../helpers.mjs` in every test file so that the guard is loaded.
- Galaxy folders in tests come from `makeGalaxy()` or `makeRepo()` in `tests/helpers.mjs`, or are temporary folders with a hand-made `.nexus/config.json`. Each test removes what it makes.
- **RED first:** write the tests before touching `src/`, run the acceptance commands, and say in the report what each new test file failed on.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test commands (each must exit 0)
```
npm test -- "tests/home/list.test.mjs"
```
```
npm test -- "tests/home/folders.test.mjs"
```

### Behavioral criteria
`tests/home/list.test.mjs`:
1. With no file, `listGalaxies()` is `[]` and no file is made. **[RED today]**
2. After adding two galaxies whose folders are named `beta` and `Alpha`, the list reads `Alpha`, `beta`; each entry's `key`, `path` and `name` are as in rule 1. **[RED today]**
3. Each of the three refusals of rule 3, by its exact text; the list file does not exist afterwards. **[RED today]**
4. Adding the same galaxy again through another spelling (`<dir>/src/..`, and on win32 also the upper-cased path) returns the first entry, and the file's bytes are unchanged. **[RED today]**
5. `removeGalaxy` takes out one entry, leaves the other, and leaves the galaxy's `.nexus/config.json` in place; an unknown key refuses with the exact text. **[RED today]**
6. For each of `{ half`, `{"version":2,"galaxies":[]}` and `{"version":1,"galaxies":[{"key":1}]}` as the file's content: `listGalaxies`, `addGalaxy` (of a real galaxy) and `removeGalaxy` all refuse with rule 6's message, and the file's bytes are unchanged. **[RED today]**
7. A child process `nexus serve --background --port 0` in a `makeGalaxy()` galaxy puts that galaxy on the list (wait for it with a limit of 30 seconds, then end the child). With a broken list file the child still serves: its record appears (`liveRecord` from `dist/home/records.js`), and its log (`logs/<galaxyKey>.log` in the per-user folder) contains `could not add this galaxy to the list`. Spawn it as `tests/http/stop.test.mjs` does, with `NODE_TEST_CONTEXT` taken out of its environment. **[RED today]**

`tests/home/folders.test.mjs`:
8. A temporary folder holding the folders `b`, `A`, `.hidden`, a galaxy `g` and a file `f.txt` lists as `A`, `b`, `g`, with `galaxy` true for `g` only, each `path` absolute, and `parent` the temporary folder's parent. **[RED today]**
9. The root of the temporary folder's path has `parent` null; with no argument `path` is `os.homedir()`. **[RED today]**
10. A relative path, a missing path and a file each refuse with `there is no folder <folder>`. **[RED today]**
11. `drives()` contains the root of `process.cwd()` on win32, and is `["/"]` elsewhere. **[RED today]**

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/wording.test.mjs"
```
Do not run the project's full suite (seven minutes, the whole CPU): the controller runs it once at review. If the build cannot run inside your sandbox, say so in the report; the implementer agent reruns the commands outside it.

## Out of Scope
- Do not add options, commands, events or settings not specified above.
- Do not update documentation, notes or rule files (a later task does).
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

### A1 — 2026-12-16 — accepted deviation
- **Original sha256**: b0737dd70449abdf1bcce1754013f2084761cf776d04a39e6fc3894f0c410dac
- **Verdict ref**: FIX (round 1), upheld in APPROVE (round 2), START-PROGRAM.03, lanes-reviewer
- **Deviation**: The failing run before the code was written was not observed; the delegate's sandbox could not run the build (EPERM on node_modules/.vite-temp).
- **Reason accepted**: At the base commit the two modules the tests import do not exist, so both test files necessarily failed.
- **Affected paths**: tests/home/list.test.mjs, tests/home/folders.test.mjs
- **Acceptance criteria**: unchanged

### A2 — 2026-12-16 — accepted deviation
- **Original sha256**: b0737dd70449abdf1bcce1754013f2084761cf776d04a39e6fc3894f0c410dac
- **Verdict ref**: FIX (round 1), upheld in APPROVE (round 2), START-PROGRAM.03, lanes-reviewer
- **Deviation**: The task ran on gpt-5.6-sol instead of the terra tier, because no model was passed; the fix round continued on the same thread.
- **Reason accepted**: The model hint is advisory; the contract and the scope are unaffected.
- **Affected paths**: none
- **Acceptance criteria**: unchanged
