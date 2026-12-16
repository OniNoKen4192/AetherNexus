# TASK: start-page

## Meta
- **Task ID**: START-PROGRAM.07
- **Parent plan**: docs/superpowers/plans/2026-12-16-start-program.md
- **Depends on**: START-PROGRAM.06
- **Estimated scope**: M
- **Model hint**: terra

## Objective
The start program has its page: it lists the owner's galaxies, opens and stops them, adds one by choosing its folder, shows whether Git, Claude and Codex are ready, and closes the start program.

## Context
Decisions the code cannot tell you:
- The build gets a second page. `web/index.html` stays the Bridge (one galaxy's own page); `web/home.html` is the start page. Both are built into `dist/web`. The start program serves `home.html` at `/`.
- The page is plain on purpose: a later interface replaces it. Use the classes that `web/src/style.css` already has (`gate`, `panel`, `row`, `btn`, `btn danger`, `field`, `badge`, `msg-error`). No new styles, no design work.
- The page must work in a desktop window without a browser around it, so no `confirm(`, `alert(` or `prompt(`.
- A galaxy opens in the same tab. When the owner comes back with the browser's Back button, the browser may show the old page as it was, with `Opening…` still on the row. A `pageshow` event with `persisted` true must clear that and read the list again.
- The machine check runs real programs and can take 10 seconds. The list must not wait for it.
- Affected workflow IDs is none: this project has no `review_suite`.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
| `tests/home/page.test.mjs` | create | first |
| `web/home.html` | create | as `web/index.html`, with `/src/home/main.tsx` |
| `web/src/home/main.tsx` | create | as `web/src/main.tsx`; imports `../style.css` |
| `web/src/home/Home.tsx` | create | the page |
| `web/src/home/api.ts` | create | the types below and every `fetch` |
| `web/src/home/buttons.ts` | create | `buttonsFor`; imports types only |
| `web/vite.config.ts` | modify | two pages |
| `web/src/App.tsx` | modify | only the second paragraph of the `unauthorized` branch |

### Do NOT touch
- `src/**` (the server side is done: call its routes, never edit them), `web/index.html`, `web/src/style.css`, every other file under `web/src/`, every existing test file, `tests/guard.mjs`, `tests/helpers.mjs`.
- Any file not listed under Touch. If the objective seems to need one, STOP and report BLOCKED.

**Standing exclusions:**
- Security-routed files, never modified by this lane: `src/core/git.ts`, `src/validate/**`, `src/providers/claude-sdk/gate-hook.ts`, `src/server/dispatch.ts`, `src/db/migrations/**`, `src/server/http/auth.ts`, `src/server/lock.ts`
- Pipeline-owned paths: `docs/superpowers/plans/**`, `docs/superpowers/tasks/**`, `.superpowers/sdd/**`
- `package.json`, `package-lock.json` — no dependency changes

## Interfaces

The server's types, to be restated in `web/src/home/api.ts` (the page is compiled without the server's files):

```ts
export type GalaxyState = "running" | "stopped" | "missing" | "unreachable";
export type GalaxyRow = { key: string; path: string; name: string; added: string; state: GalaxyState; inFlight: number; note: string | null };
export type MachineRow = { id: "git" | "claude" | "codex"; name: string; state: "ready" | "attention" | "missing" | "not_checked"; detail: string };
export type FolderView = { path: string; parent: string | null; folders: { name: string; path: string; galaxy: boolean }[]; drives: string[] };
```

The routes, as built in `src/home/server.ts`. The sign-in cookie goes along by itself (same origin). Every POST needs `content-type: application/json` and a JSON object as its body (`{}` when there is nothing to say).

| Route | Answer |
|---|---|
| `GET /api/galaxies` | 200 `{ galaxies: GalaxyRow[] }` |
| `GET /api/machine` | 200 `{ machine: MachineRow[] }` |
| `GET /api/folders?path=<p>` | 200 `FolderView`; without `path`, or with an empty one, the owner's home folder |
| `POST /api/galaxies/add` `{ path }` | 200 `{ galaxy: { key, path, name, added } }` |
| `POST /api/galaxies/remove` `{ key }` | 200 `{ removed: true }` |
| `POST /api/galaxies/open` `{ key }` | 200 `{ url }`; may take up to 30 seconds |
| `POST /api/galaxies/stop` `{ key, abortFlights?: boolean }` | 200 `{ stopped: true }`; with ships in flight and without `abortFlights: true`, 409 `{ error, inFlight }`; may take up to a minute |
| `POST /api/home/close` | 202 `{ closing: true }` |

Any refusal is 409 `{ error }`, where `error` is a sentence for the owner. 401 means the browser is not signed in.

```ts
// produced: web/src/home/buttons.ts
export function buttonsFor(row: { state: GalaxyState }): ("open" | "stop" | "remove")[];
```

Rules (texts in backticks are exact):
1. The list and the machine check are read separately when the page loads. The list is read again every 3 seconds; a read is skipped while the one before it is still running. The check is read again only by the button `Check again`, and shows `Checking…` while it runs.
2. A row shows the name, the path, the state's word and the note if there is one. Words: running `running`, stopped `stopped`, missing `folder not found`, unreachable `not reachable`. With ships in flight also `1 ship in flight` or `<n> ships in flight`.
3. `buttonsFor`: running gives `["open", "stop"]`, stopped `["open", "remove"]`, missing `["remove"]`, unreachable `[]`. Labels: `Open`, `Stop`, `Remove from list`.
4. `Open` shows `Opening…` on that row with the row's buttons disabled, then goes to `url` in the same tab (`window.location.assign`).
5. `Stop` shows `Stopping…` with the row's buttons disabled. When the answer is 409 with a number `inFlight`, the row shows the server's `error` sentence with two buttons: `Stop anyway` (sends `abortFlights: true`) and `Keep running` (clears the sentence).
6. Beside `Remove from list` stands `Files stay where they are.`
7. Any other refusal of a row's action shows the server's sentence on that row (class `msg-error`) and stays until the next action on that row. Reading the list again does not clear it.
8. `Open a galaxy folder` shows the folder browser: the current path, a button per drive, `Up` (absent when `parent` is null), a button per folder that goes into it, and `Add this galaxy` on each folder whose `galaxy` is true. A text box labelled `Folder path` with the button `Go` shows the folder typed there. A refusal shows in the folder browser, and the folder shown before stays. After a successful add the folder browser closes and the list is read again. `Cancel` closes it.
9. `Close Aether Nexus` stands with the text `Running galaxies keep flying.` After the 202 the page shows only `Aether Nexus is closed. Open it again from its icon.` and sends no further request.
10. An empty list shows `No galaxies yet.`; the button `Open a galaxy folder` is there as always. There is no button for a new galaxy.
11. A 401 from any route shows only `Open Aether Nexus from its icon, or run nexus home.` and sends no further request.
12. When the list cannot be read for another reason (the start program does not answer), the page keeps the last list, shows `Aether Nexus is not answering. Open it again from its icon.` and goes on trying every 3 seconds; the text goes away with the next good answer.
13. The machine check shows per row the `name`, the `detail` and a word for the state: ready `ready`, attention `needs attention`, missing `missing`, not_checked `not checked`.
14. `web/src/App.tsx`: the paragraph that starts `Open the URL that` becomes `Open this galaxy from Aether Nexus, or use the URL nexus serve printed.` (`nexus serve` stays in a `<code>` element). The paragraph above it stays.
15. The page never shows or logs a galaxy's `url`: it holds an access token.

## Constraints
- Preact as the Bridge uses it; TypeScript `strict` with `noUncheckedIndexedAccess`. No new dependency.
- Words a person reads: places persist, ships move; never "hold", "pause" or "freeze"; never a stored identifier (`not_checked`, `unreachable`) as a word on the page.
- `tests/wording.test.mjs` checks page sources too: run it.
- **RED first:** write the test before touching `web/`, run it, and say in the report what it failed on.
- If your sandbox cannot build (EPERM on `node_modules/.vite-temp`), say so; the implementer agent runs the commands outside it.
- Leave the work uncommitted in the worktree; the controller commits.

## Acceptance

### Test command (must exit 0)
```
npm test -- "tests/home/page.test.mjs"
```

### Behavioral criteria
1. `dist/web/index.html` and `dist/web/home.html` both exist, and each refers to a script under `/assets/` that exists; the two scripts are different. **[RED today]**
2. The start page's script, together with the files it imports, contains each route of the table and each exact text of rules 1 to 12 that stands in one piece in the source. **[RED today]**
3. No file in `web/src/home/` contains `confirm(`, `alert(` or `prompt(`, and only `api.ts` contains `fetch(`. **[RED today]**
4. `buttonsFor` gives the arrays of rule 3 for all four states: compile `web/src/home/buttons.ts` into a temporary folder and import it, the way `tests/http/page-fuel.test.mjs` compiles a page module. **[RED today]**
5. `web/src/App.tsx` no longer contains `printed in your terminal` and contains `Open this galaxy from Aether Nexus`. **[RED today]**

The other rules (timers, the `pageshow` reset, the 401 state, the messages on rows) have no browser to run in here: the reviewer checks them by reading, and the controller by hand in a browser. Build them as carefully as if they were tested.

### Affected workflow IDs
none

## Regression guard
```
npm test -- "tests/http/static.test.mjs" "tests/http/page-actions.test.mjs" "tests/wording.test.mjs"
```
Do not run the project's full suite (seven minutes, the whole CPU): the controller runs it once at review.

## Out of Scope
- No option, route, setting or button that is not named above.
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

### A1 — 2026-12-16 — contract change by the controller (rule 8)
- **Original sha256**: 5209dc56b9c6297a4d9c466da6a858b8667808377be6a0b7f967dcb1caad30b1
- **Verdict ref**: FIX round 1, START-PROGRAM.07, lanes-reviewer
- **Deviation**: Beside the folder browser's current path stands a button `Add this folder`. It sends `POST /api/galaxies/add` with the shown path (not the text box). A folder that is no galaxy gets the server's refusal in the folder browser.
- **Reason accepted**: Gap in the spec: a galaxy whose own path is typed into `Folder path` shows only its subfolders and could not be added.
- **Affected paths**: web/src/home/Home.tsx, tests/home/page.test.mjs
- **Acceptance criteria**: criterion 2 also covers the text `Add this folder`.

### A2 — 2026-12-16 — clarification of rules 7, 8, 10, 12 and 13
- **Original sha256**: 5209dc56b9c6297a4d9c466da6a858b8667808377be6a0b7f967dcb1caad30b1
- **Verdict ref**: FIX round 1, START-PROGRAM.07, lanes-reviewer
- **Deviation**: (a) When a request gets no usable answer, every place that shows a refusal shows `Aether Nexus is not answering. Open it again from its icon.`, never the browser's own error text. (b) When the server answers the list read with an error other than 401, the page shows the server's sentence instead of that text; the last list stays and reading goes on every 3 seconds. (c) A list read without an answer after 15 seconds counts as not answered. (d) `No galaxies yet.` shows only after a list was read and was empty.
- **Reason accepted**: The spec did not say what a lost connection or a damaged list file shows; the built page showed `Failed to fetch` and a false "not answering".
- **Affected paths**: web/src/home/api.ts, web/src/home/Home.tsx, tests/home/page.test.mjs
- **Acceptance criteria**: added, 6: `api.ts`, compiled and imported with a stubbed `fetch`, gives the sentence of (a) for a rejected fetch and for an answer that is no JSON, gives the list read (and not the open request) an abort signal, and keeps the status, sentence and `inFlight` of a 409.

### A3 — 2026-12-16 — accepted deviation
- **Original sha256**: 5209dc56b9c6297a4d9c466da6a858b8667808377be6a0b7f967dcb1caad30b1
- **Verdict ref**: FIX round 1, START-PROGRAM.07, lanes-reviewer
- **Deviation**: The implementer saw no assertion fail before the code existed (its sandbox cannot build).
- **Reason accepted**: The reviewer ran the test on a copy of base commit 2a2f5ee: 5 of 5 tests fail there.
- **Affected paths**: tests/home/page.test.mjs
- **Acceptance criteria**: unchanged

### A4 — 2026-12-16 — accepted deviation
- **Original sha256**: 5209dc56b9c6297a4d9c466da6a858b8667808377be6a0b7f967dcb1caad30b1
- **Verdict ref**: APPROVE after fix round 1, START-PROGRAM.07, lanes-reviewer
- **Deviation**: (a) An answer with an error status but no `error` sentence shows `Aether Nexus is not answering. Open it again from its icon.` (b) An add whose folder browser was cancelled, or cancelled and opened again, no longer closes the folder browser or shows its refusal there; the list is still read after every successful add. (c) The list read asks with `cache: "no-store"`.
- **Reason accepted**: (a) No usable sentence counts as no usable answer (A2); the server's error answers all carry one. (b) A late answer must not act on a folder browser the owner opened afterwards. (c) Chrome holds a second read of the same address until the first is answered.
- **Affected paths**: web/src/home/api.ts, web/src/home/Home.tsx
- **Acceptance criteria**: unchanged
