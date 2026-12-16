# The Start Program Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. DELEGATE tasks go through the Lanes pipeline (`/lanes-emit`, `/lanes-run`).

**Goal:** The owner opens Aether Nexus from a desktop icon, sees their galaxies, and opens or stops one, without a terminal.

**Architecture:** `nexus home` makes sure one small loopback server (the start program) is running in the background, opens the browser on it and exits. That server keeps a list of galaxies, starts each galaxy's `nexus serve` as its own hidden process, and reaches running ones through a record (port and token) that each server writes to a per-user folder.

**Tech Stack:** TypeScript (Node 22.14, `node:http`, `node:test`), Preact + Vite for the page. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-16-founding-design.md`, section 6.1 (and sections 3 and 4). Pieces B and C are not in this plan: the page shows no "New galaxy" and no "Bring in an existing project".

## Task/Lane Map

| task | lane | tier | depends-on |
|---|---|---|---|
| 1. A cookie per server; shared HTTP helpers | KEEP | — | — |
| 2. The per-user folder and the server's record; stopping a server; `serve --background` | KEEP | — | 1 |
| 3. The galaxy list and the folder browser's data | DELEGATE | terra | 2 |
| 4. The machine check | DELEGATE | terra | — |
| 5. Starting hidden; opening and stopping a galaxy | KEEP | — | 2, 3 |
| 6. The start program's server and `nexus home` | KEEP | — | 3, 4, 5 |
| 7. The page | DELEGATE | terra | 6 |
| 8. The desktop icon | DELEGATE | terra | 6 |
| 9. Records, the walk on the owner's PC, the full suite once, review | KEEP | — | 1–8 |

Why KEEP: 1 edits `src/server/http/auth.ts` (`security_routed`); 2 and 6 add endpoints behind access checks (ROUTING rule c) and 2 stores a token; 5 starts and stops processes.

## Decided by trial on 2026-12-16 (the owner's PC, Windows 11, Node 22.14)

- `spawn(..., { detached: true, windowsHide: true })` is **not** usable on Windows: the process outlives its launcher but has no console, so a child it starts without `windowsHide` opens a visible terminal window. `src/core/git.ts` starts git that way, and so may an agent.
- `powershell Start-Process -WindowStyle Hidden` works: no window for the process or its child, and it outlives its launcher.
- `claude auth status` (the program inside the Agent SDK's package) answers JSON with `loggedIn` and `authMethod`; `codex login status` answers by text and exit code. Claude's answer also holds an e-mail address and organisation names.

## Global Constraints

- Branch `feat/start-program`, cut from `main` after PR #40 and the design are merged. Never commit on `main`.
- Loopback only (`127.0.0.1`), and every `/api/` request goes through `checkRequest`.
- The access token never appears in a log, an event, the galaxy's repository, or a refusal.
- No account detail (e-mail, organisation) leaves `machine.ts`: not to the page, not to a log.
- Nothing depends on a terminal staying open or on one particular browser.
- Nothing in the app deletes a galaxy's files.
- Programs are started by full path through `program()` (`src/core/programs.ts`), except `codex`, which is npm's `codex.cmd` (`.claude/rules/programs-and-pids.md`).
- Tests never touch the owner's real per-user folder, never open a browser and never run the real `claude` or `codex`.
- Words a person reads: "in flight", "running", "stopped"; never a stored identifier. `tests/wording.test.mjs` must pass.
- The page is plain (it will be replaced): no styling work beyond the existing classes.
- A task runs only its own tests and `npm test -- "tests/wording.test.mjs"`. The full suite runs once, in Task 9.

## Review Focus

1. Two galaxies and the start page open in one browser: each stays signed in. (Task 1)
2. A galaxy in a folder with a space, an apostrophe and square brackets in its name starts and stops. (Task 5)
3. A listed galaxy whose folder was moved or whose drive is not connected: the row says so, the other rows still load, and nothing is removed by itself. (Task 5)
4. The PC was rebooted with galaxies running: leftover records read as stopped, also when the old pid now belongs to another program. (Task 2)
5. The icon double-clicked twice in a row: one start program, not two. (Task 6)

## File Structure

| File | Responsibility |
|---|---|
| `src/server/http/kit.ts` (new) | HTTP helpers moved out of `server.ts`: JSON answers, body reading, static files |
| `src/home/user-dir.ts` (new) | Where the per-user folder is; private JSON files in it |
| `src/home/records.ts` (new) | The record a running server leaves: pid, port, token |
| `src/home/background.ts` (new) | Log to a file; start a hidden process; open the browser |
| `src/home/list.ts` (new) | The galaxy list |
| `src/home/folders.ts` (new) | Folders for the page's folder browser |
| `src/home/machine.ts` (new) | Git, Claude, Codex: there and ready? |
| `src/home/galaxies.ts` (new) | State of each listed galaxy; open; stop |
| `src/home/server.ts` (new) | The start program's server |
| `src/home/shortcut.ts` (new) | The desktop icon |
| `web/home.html`, `web/src/home/` (new) | The start page |

---

### Task 1: A cookie per server; shared HTTP helpers (LANE: KEEP)

**Files:**
- Create: `src/server/http/kit.ts`
- Modify: `src/server/http/auth.ts`, `src/server/http/server.ts`
- Modify: every test that writes `nexus_token=` (`grep -rln "nexus_token=" tests`)
- Test: `tests/http/access.test.mjs`

**Interfaces produced:**

```ts
// auth.ts (replaces COOKIE_NAME)
export function cookieName(port: number): string;                                   // `nexus_token_${port}`
export function cookieToken(header: string | undefined, port: number): string | undefined;
// checkRequest(req, { port, token }) keeps its signature and reads the cookie for s.port

// kit.ts, moved from server.ts; behaviour unchanged except the new last parameter
export function sendJson(res, status, body): void;
export function sendText(res, status, text, extra?): void;
export function readJsonBody(req): Promise<{ tooLarge: true } | { tooLarge: false; body: unknown }>;
export function serveStatic(req, res, webRoot: string, pathname: string, index?: string): void;   // index defaults to "index.html"
```

`server.ts` keeps exporting `sendJson`. The 401 message becomes `missing or invalid token: open this galaxy from Aether Nexus, or use the URL nexus serve printed`.

- [ ] **Step 1: Write the failing test** in `access.test.mjs`, starting both worlds the way that file's other tests do:

```js
test("two servers in one browser do not sign each other out", async () => {
  const a = await startWorld(/* as the neighbouring tests */), b = await startWorld(/* same */);
  try {
    const jar = {};
    for (const s of [a, b]) {
      const r = await rawRequest(s.srv.port, { path: `/?token=${s.srv.token}` });
      const [name, value] = r.headers["set-cookie"][0].split(";")[0].split("=");
      jar[name] = value;                                   // a browser's jar for 127.0.0.1, which ignores the port
    }
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
    for (const s of [a, b]) assert.equal((await rawRequest(s.srv.port, { path: "/api/ping", headers: { cookie } })).status, 200);
  } finally { await a.close(); await b.close(); }
});
```

- [ ] **Step 2:** Run `npm test -- "tests/http/access.test.mjs"`. Expected: the new test FAILS (the first server answers 401).
- [ ] **Step 3:** Implement `cookieName` and `cookieToken`; set the cookie with the port actually bound (`state.port`), not the one asked for.
- [ ] **Step 4:** Change the tests' cookies from `nexus_token=${X.token}` to `nexus_token_${X.port}=${X.token}`. In `access.test.mjs` the wrong-token and wrong-name cases use the port's name too, so that they still test what they say.
- [ ] **Step 5:** Move the helpers to `kit.ts`.
- [ ] **Step 6:** Run `npm test -- "tests/http/*.test.mjs"`. Expected: PASS. (The three `tests/e2e` files changed in Step 4 run in Task 9.)
- [ ] **Step 7:** Commit: `fix(serve): the access cookie is named after the port, so two galaxies in one browser stay signed in`

---

### Task 2: The server's record, stopping, `serve --background` (LANE: KEEP)

**Files:**
- Create: `src/home/user-dir.ts`, `src/home/records.ts`, `src/home/background.ts`
- Modify: `src/server/http/server.ts`, `src/cli/run.ts`, `tests/guard.mjs`
- Test: `tests/home/records.test.mjs`, `tests/http/stop.test.mjs`

**Interfaces produced:**

```ts
// user-dir.ts
export function userDir(env?: NodeJS.ProcessEnv, platform?: string): string;
//   NEXUS_USER_DIR if set; win32 %LOCALAPPDATA%\AetherNexus; darwin ~/Library/Application Support/AetherNexus;
//   else $XDG_DATA_HOME/aether-nexus, or ~/.local/share/aether-nexus
export function readPrivate<T>(name: string): T | null;             // null when missing or not valid JSON
export function writePrivate(name: string, value: unknown): void;   // temp file + rename; folder 0700, file 0600
export function removePrivate(name: string): void;
export function galaxyKey(repoRoot: string): string;                // realpath, lower-cased on win32, sha256, first 16 hex characters

// records.ts
export type ServerRecord = { repoRoot: string; pid: number; port: number; started: string; token: string };
export function writeRecord(r: ServerRecord): void;                 // servers/<galaxyKey>.json
export function liveRecord(repoRoot: string): ServerRecord | null;  // null unless pidAlive(pid, started)
export function removeRecord(repoRoot: string, pid: number): void;  // only when the stored pid is this one

// background.ts (Task 5 adds to it)
export function logToFile(name: string): void;                      // stdout and stderr of this process go to logs/<name>.log, started afresh

// server.ts: new options of startServer
{ publish?: boolean; anyPort?: boolean; onStop?: () => void }
// new routes in API_ROUTES
// GET  /api/server      -> 200 { repoRoot, pid, inFlight }
// POST /api/server/stop -> body {} or { abortFlights: true }: 202 { stopping: true }, then onStop();
//                          409 { error, inFlight } when ships are in flight and abortFlights is not true
```

- `publish` writes the record once the port is bound and removes it in `close()`. Only the CLI's `serve` sets it.
- `anyPort`: when the wanted port is in use, listen on port 0 instead of refusing.
- The stop route answers 404 when the server was given no `onStop`. `inFlight` is `runner.inFlight()`. The 409 text: `2 ships are in flight: stopping ends their flights` (one: `1 ship is in flight: stopping ends its flight`).
- `nexus serve --background` sets `anyPort` and calls `logToFile(galaxyKey)`. It does not print the URL, because the URL holds the token. `--port` still works with it.
- `tests/guard.mjs` sets `NEXUS_USER_DIR` to a fresh temp folder when it is not set, and the process that set it removes it on exit. It also sets `NEXUS_NO_BROWSER=1`.

- [ ] **Step 1: Write the failing tests.**

`records.test.mjs`: a record round-trips; `liveRecord` is null for a missing file, for a file that is not JSON, for a dead pid, and for a live pid whose process started after `started` (use the live-child stranger from `tests/http/pid-reuse.test.mjs`); `removeRecord` with another pid leaves the file; `userDir` for the three platforms and the override; on Linux and macOS the file's mode is `0o600`.

`stop.test.mjs`, test names and what each asserts:

| Test | Asserts |
|---|---|
| a stop is refused without the token and from another origin | 401, 403; `/api/ping` still answers |
| a stop with nothing in flight calls onStop | 202; `onStop` called once |
| a stop with a ship in flight is refused with the count | 409, `inFlight` 1, `onStop` not called, the voyage still in flight |
| a stop that accepts it ends the flight and records it | 202; after `close()` the delivery is parked `interrupted`, as after Ctrl-C |
| a taken port refuses, and anyPort takes a free one | the existing refusal text; then a different port |
| serve --background leaves a record and no token in its log | child process: the record appears; `/api/server` answers with its token; stop ends the process with exit 0; the record is gone; the log does not hold the token |

- [ ] **Step 2:** Run `npm test -- "tests/home/*.test.mjs"` and `npm test -- "tests/http/stop.test.mjs"`. Expected: FAIL.
- [ ] **Step 3:** Implement. In the stop route, send the answer first and call `onStop` on the response's `finish`. In `run.ts` the waiting promise of `serve` resolves on SIGINT, SIGTERM or `onStop`.
- [ ] **Step 4:** Run both again, then `npm test -- "tests/http/access.test.mjs"`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(serve): a server leaves a private record of itself, can be asked to stop, and can run in the background`

---

### Task 3: The galaxy list and the folder browser's data (LANE: DELEGATE, tier terra)

**Files:**
- Create: `src/home/list.ts`, `src/home/folders.ts`
- Modify: `src/cli/run.ts` (the `serve` command adds its galaxy to the list)
- Test: `tests/home/list.test.mjs`, `tests/home/folders.test.mjs`

**Interfaces:**

```ts
// consumes: userDir, readPrivate, writePrivate, galaxyKey from ./user-dir.js; Refusal from ../server/errors.js
// list.ts, stored as galaxies.json: { version: 1, galaxies: ListedGalaxy[] }
export type ListedGalaxy = { key: string; path: string; name: string; added: string };   // name = the folder's own name
export function listGalaxies(): ListedGalaxy[];                  // by name, case ignored
export function addGalaxy(folder: string): ListedGalaxy;
export function removeGalaxy(key: string): void;
// folders.ts
export type FolderView = { path: string; parent: string | null; folders: { name: string; path: string; galaxy: boolean }[] };
export function listFolders(folder?: string): FolderView;        // no folder given: the user's home folder
export function drives(): string[];                              // win32: the roots that exist, "C:\\" and so on; elsewhere ["/"]
```

**Behaviour:**

1. `addGalaxy` refuses a relative path, a path that is not a folder (`there is no folder <path>`), and a folder without `.nexus/config.json` (`<path> is not a galaxy: it has no .nexus/config.json`). Adding a galaxy already listed, spelled differently or not, returns the existing entry and writes nothing.
2. `removeGalaxy` changes only the list. An unknown key is a refusal.
3. A `galaxies.json` that exists and cannot be read as version 1 is a refusal naming the file. It is never overwritten: it may be the owner's only list.
4. `listFolders` gives folders only, sorted by name with case ignored, leaves out names starting with `.`, marks `galaxy` by `.nexus/config.json`, and skips an entry it may not read. A folder that cannot be read at all is a refusal. `parent` is null at a root.
5. `nexus serve` adds its galaxy to the list. A failure to do so is one line on stderr and never stops the server.

**Constraints:** do not touch `src/server/http/**` or `src/home/user-dir.ts`. `readPrivate` gives null both for a missing file and for a bad one, so behaviour 3 must look at the file itself.
**Acceptance:** `npm test -- "tests/home/list.test.mjs"` and `npm test -- "tests/home/folders.test.mjs"`, at least one test per behaviour, with the file's bytes asserted unchanged in 3.

---

### Task 4: The machine check (LANE: DELEGATE, tier terra)

**Files:**
- Create: `src/home/machine.ts`
- Test: `tests/home/machine.test.mjs`

**Interfaces:**

```ts
// consumes: program(name) from ../core/programs.js
export type MachineRow = { id: "git" | "claude" | "codex"; name: string; state: "ready" | "attention" | "missing" | "not_checked"; detail: string };
export type Ran = { status: number | null; stdout: string; stderr: string };       // status null: could not start, or ran out of time
export type Runner = (file: string, args: string[], opts: { shell?: boolean; env?: NodeJS.ProcessEnv }) => Promise<Ran>;
export function claudeProgram(): string | null;                                     // the program inside the Agent SDK's platform package
export function checkMachine(deps?: { run?: Runner; env?: NodeJS.ProcessEnv; claude?: string | null }): Promise<MachineRow[]>;   // git, claude, codex, in that order
```

**Behaviour** (`detail` texts exactly as given; `<v>` is the version found):

| Case | state | detail |
|---|---|---|
| git answers; global `user.name` and `user.email` are set | ready | `<v>` |
| git answers; one of them is empty | attention | `<v>; no name or e-mail set, so nothing can be committed` |
| git does not start | missing | `not found: a galaxy cannot run without it` |
| `claude auth status` gives `loggedIn: true` | ready | `<v>, signed in` |
| `loggedIn: false`, `ANTHROPIC_API_KEY` set | attention | `<v>, not signed in; an API key is set` |
| `loggedIn: false`, no key | attention | `<v>, not signed in: sign in with Claude Code first` |
| `claudeProgram()` is null | missing | `not found: run npm install in the Aether Nexus folder` |
| the answer is not JSON, has no `loggedIn`, or ran out of time | not_checked | `<v>, sign-in not checked` |
| `codex --version` and `codex login status` exit 0 | ready | `<v>, signed in` |
| `codex login status` exits non-zero | attention | `<v>, not signed in: run codex login` |
| codex does not start | missing | `not found: deliveries need another provider` |

1. The three checks run at the same time, each command with a limit of 10 seconds. `checkMachine` never rejects.
2. `claude auth status` is asked with `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` taken out of its environment, because a galaxy on `login` flies that way.
3. Nothing from Claude's answer but `loggedIn` is kept. A test gives an answer with `email` and `orgName` and asserts that neither value appears anywhere in the rows.
4. `claudeProgram` resolves `@anthropic-ai/claude-agent-sdk-<platform>-<arch>/claude` (`.exe` on win32) with `createRequire`, trying the `-musl` package too on Linux.
5. `codex` is started with `shell: true` on win32 (it is `codex.cmd`), with fixed arguments only. There, exit code 1 with nothing on stdout for `--version` counts as does not start.

**Constraints:** no test reaches the default `run`. No other file changes.
**Acceptance:** `npm test -- "tests/home/machine.test.mjs"`, one test per row of the table, and one each for points 2, 3 and "never rejects".

---

### Task 5: Starting hidden; opening and stopping a galaxy (LANE: KEEP)

**Files:**
- Create: `src/home/galaxies.ts`
- Modify: `src/home/background.ts`
- Test: `tests/home/galaxies.test.mjs`

**Interfaces produced:**

```ts
// background.ts
export function startHidden(args: string[], cwd: string): void;   // node <dist/cli/main.js> ...args
export function openBrowser(url: string): void;                   // does nothing under NEXUS_NO_BROWSER

// galaxies.ts
export type GalaxyState = "running" | "stopped" | "missing" | "unreachable";
export type GalaxyRow = ListedGalaxy & { state: GalaxyState; inFlight: number; note: string | null };
export function galaxyRows(): Promise<GalaxyRow[]>;
export function openGalaxyServer(key: string): Promise<{ url: string }>;
export function stopGalaxyServer(key: string, opts: { abortFlights: boolean }): Promise<{ stopped: true } | { stopped: false; inFlight: number }>;
```

- **`startHidden` on Windows:** start `program("powershell")` with `cwd` as its working folder and `-NoProfile -NonInteractive -EncodedCommand <Start-Process -WindowStyle Hidden -FilePath … -ArgumentList …>`. The new process inherits the folder, so `-WorkingDirectory` is not used: it reads `[` and `]` as wildcards. Every value is a single-quoted PowerShell string with `'` doubled, and each argument is also wrapped in double quotes. Elsewhere: `spawn(..., { cwd, detached: true, stdio: "ignore" }).unref()`. `NODE_TEST_CONTEXT` is taken out of the child's environment on both.
- **`openBrowser`:** win32 `program("rundll32")` with `url.dll,FileProtocolHandler` and the URL; darwin `open`; else `xdg-open`.
- **State,** first match wins: the folder or its config is gone: `missing`, note `folder not found: <path>`. A live record whose `/api/server` answers with the same galaxy: `running`. A live record that does not answer within 2 seconds: `unreachable`, note `running, but not answering`. No live record, but `.nexus/server.json` names a live pid: `unreachable`, note `running, but not reachable from here: stop it where it was started`. Otherwise `stopped`. Rows are read at the same time, so one slow row does not hold up the others.
- **Open:** running: answer its URL. Stopped: `startHidden(["serve", "--background"], path)`, then wait up to 30 seconds for a record that answers. Two opens of one galaxy at the same time share one start. If it does not come up, refuse with the last 10 lines of its log. Missing or unreachable: refuse with the row's note.
- **Stop:** post to `/api/server/stop` with the record's cookie and origin. A 409 becomes `{ stopped: false, inFlight }`; otherwise wait up to 60 seconds for the record to go.

- [ ] **Step 1: Write the failing tests** with real child servers in fixture galaxies (`makeGalaxy`, roles on `fake`), each stopped in a `finally`:

| Test | Asserts |
|---|---|
| a stopped galaxy opens, reads as running, and stops | the three states in turn; the URL signs in |
| a galaxy in a folder named `it's a [test] galaxy` opens and stops | as above |
| a server outlives the process that started it | started from a child node process that exits; this process finds, opens and stops it |
| a server started with plain `nexus serve` reads as running and can be stopped | state `running`; the child exits 0 |
| a missing folder has its note, and the other rows still load | two rows; the list file is unchanged |
| a live server.json without a record is unreachable | the note; open refuses and starts nothing |
| two opens at the same moment start one server | same URL, one pid |
| a galaxy whose config is broken refuses with the reason | the refusal holds the config error from its log |
| with a ship in flight, stop answers the count | `{ stopped: false, inFlight: 1 }` and the flight goes on; with `abortFlights` it stops |

- [ ] **Step 2:** Run `npm test -- "tests/home/galaxies.test.mjs"`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it again. Expected: PASS, and no `node` process of a fixture galaxy is left.
- [ ] **Step 5:** Commit: `feat(home): a galaxy's server is started hidden, found again and stopped`

---

### Task 6: The start program's server and `nexus home` (LANE: KEEP)

**Files:**
- Create: `src/home/server.ts`
- Modify: `src/cli/run.ts` (the command, its usage text, the option `--background`)
- Test: `tests/home/server.test.mjs`, `tests/cli/home.test.mjs`

**Interfaces produced** (Task 7 is written against these routes):

```ts
export function startHome(opts?: { port?: number; webRoot?: string; onClose?: () => void }): Promise<{ port: number; token: string; url: string; close(): Promise<void> }>;
```

| Route | Answer |
|---|---|
| `GET /api/galaxies` | `{ galaxies: GalaxyRow[] }` |
| `GET /api/machine` | `{ machine: MachineRow[] }` (asked afresh each time) |
| `GET /api/folders?path=<p>` | `FolderView & { drives: string[] }` |
| `POST /api/galaxies/add` `{ path }` | `{ galaxy: ListedGalaxy }` |
| `POST /api/galaxies/remove` `{ key }` | `{ removed: true }`; while it runs, refused with `<name> is running: stop it first` |
| `POST /api/galaxies/open` `{ key }` | `{ url }` |
| `POST /api/galaxies/stop` `{ key, abortFlights? }` | `{ stopped: true }`, or 409 `{ error, inFlight }` |
| `POST /api/home/close` | 202; the start program ends and every galaxy keeps running |

A `Refusal` is 409 `{ error }`, a bad body 400, a wrong content type 415, anything else 500 `internal error`. Every route goes through `checkRequest`, with the same token-in-URL sign-in as the Bridge. `/` serves `home.html`.

**`nexus home`:** if a start program is running (`home.json` in the user folder: pid, port, started, token; alive, and `GET /api/galaxies` answers), open the browser on it. Otherwise `startHidden(["home", "--background"])`, wait up to 30 seconds for the record, then open the browser. Print `Aether Nexus: <url>` and exit 0. It needs no galaxy and runs from any folder.

**`nexus home --background`** is the start program itself. Port 7340, or a free one when that is taken. `home.json` is created with the exclusive flag, as in `acquireServerLock`: when two start at once the loser exits 0. Output goes to `logs/home.log`, without the URL.

- [ ] **Step 1: Write the failing tests.** `server.test.mjs`: each route's success; 401 without the cookie and 403 from another origin on **every** POST route (loop over the table); a folder that is not a galaxy is refused with its reason; `remove` of a running galaxy is refused; `close` ends the server and leaves a galaxy running. `home.test.mjs`: `nexus home` twice gives the same URL and one pid; two at the same moment leave one start program; a leftover `home.json` from a dead pid is replaced; the log does not hold the token.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement with the helpers in `kit.ts`.
- [ ] **Step 4:** Run both again, and `npm test -- "tests/cli/cli.test.mjs"`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(home): nexus home, the start program`

---

### Task 7: The page (LANE: DELEGATE, tier terra)

**Files:**
- Create: `web/home.html`, `web/src/home/main.tsx`, `web/src/home/Home.tsx`, `web/src/home/api.ts`, `web/src/home/buttons.ts`
- Modify: `web/vite.config.ts` (two pages: `index.html` and `home.html`), `web/src/App.tsx` (the text shown when not signed in)
- Test: `tests/home/page.test.mjs`

**Interfaces:** the routes of Task 6, copied into the task's spec from `src/home/server.ts` as built. The types `GalaxyRow`, `MachineRow` and `FolderView` are restated in `web/src/home/api.ts`, as `web/src/types.ts` does for the Bridge (the page is compiled without the server's files).

```ts
// buttons.ts
export function buttonsFor(row: { state: GalaxyState }): ("open" | "stop" | "remove")[];
```

**Behaviour:**

1. Galaxies and the machine check load separately, so the list shows before the check is done (`Checking…`). The list is read again every 3 seconds, the check only on load and on `Check again`.
2. A row shows name, path, state word (`running`, `stopped`, `folder not found`, `not reachable`), ships in flight when there are any, and the note. Buttons: running: `Open`, `Stop`. Stopped: `Open`, `Remove from list`. Missing: `Remove from list`. Unreachable: none.
3. `Open` shows `Opening…` with the row's buttons off, then goes to the URL in the same tab. A refusal shows on that row and stays until the next action on it.
4. `Stop` with ships in flight shows the server's sentence with `Stop anyway` and `Keep running`. No browser dialogs (`confirm`, `alert`): a desktop window may not have them.
5. `Remove from list` says `Files stay where they are.` beside it.
6. `Open a galaxy folder` opens the folder browser: the drives, `Up`, the folders, a box to paste a path, and `Add this galaxy` on folders marked as one.
7. `Close Aether Nexus`, with the text `Running galaxies keep flying.` Afterwards the page says `Aether Nexus is closed. Open it again from its icon.` and stops asking the server.
8. An empty list says `No galaxies yet.` and offers `Open a galaxy folder`. There is no `New galaxy` button yet.
9. Not signed in (401): `Open Aether Nexus from its icon, or run nexus home.` The Bridge's text in `App.tsx` becomes `Open this galaxy from Aether Nexus, or use the URL nexus serve printed.`

**Constraints:** existing classes of `web/src/style.css` only. No new dependency.
**Acceptance:** `npm test -- "tests/home/page.test.mjs"`: the build has both pages; the built files hold each route and each fixed text above; there is no `confirm(` or `alert(` in `web/src/home/`; `buttonsFor` gives the buttons of point 2 for all four states (compile and import it as `tests/http/page-actions.test.mjs` does for the Bridge). Also `npm test -- "tests/http/static.test.mjs"`.

---

### Task 8: The desktop icon (LANE: DELEGATE, tier terra)

**Files:**
- Create: `src/home/shortcut.ts`
- Modify: `src/cli/run.ts` (`home --shortcut` calls it)
- Test: `tests/home/shortcut.test.mjs`

**Interfaces:**

```ts
// consumes: program(name) from ../core/programs.js; Refusal from ../server/errors.js
export function shortcutScript(i: { desktop: string | null; node: string; main: string }): string;   // the PowerShell text
export function createShortcut(deps?: { platform?: string; run?: (script: string) => { status: number | null; stdout: string; stderr: string } }): { path: string };
```

**Behaviour:**

1. On Windows: `WScript.Shell.CreateShortcut` writes `Aether Nexus.lnk` on the user's desktop. Target `process.execPath`, arguments the quoted full path of `dist/cli/main.js` and `home`, window style 7 (minimized: `nexus home` hands over and exits). The folder comes from `[Environment]::GetFolderPath('Desktop')`, because OneDrive may have moved it; `desktop` overrides it for tests. The script prints the path it wrote.
2. An existing `Aether Nexus.lnk` is replaced. The command prints `Icon on the desktop: <path>`.
3. Elsewhere: refuse with `the desktop icon is for Windows only so far: run nexus home`.
4. A value with `'` in it is escaped. A failure is a refusal with PowerShell's message.

**Acceptance:** `npm test -- "tests/home/shortcut.test.mjs"`: the script's text for a path with a space and an apostrophe; the refusal elsewhere; and, on Windows only, a real shortcut made in a temp folder and read back with the same arguments. No test writes to the real desktop.

---

### Task 9: Records, the walk, the full suite, review (LANE: KEEP)

- [ ] **Step 1: The walk on the owner's PC**, with two throwaway galaxies on fake providers. Say before starting that windows will open. Check and write down each: the icon opens the page with at most a moment's taskbar flicker; opening a galaxy shows no terminal window, also while a delivery flies and git runs; both galaxies and the start page stay signed in; `Close Aether Nexus` leaves the galaxies running, and the icon finds them again; `Stop` with a ship in flight asks; the machine check is right about git, Claude and Codex.
- [ ] **Step 2: Records.** New `docs/notes/start-program.md` (what was built, the choices, the trial results above, what stays open) and its line in `CLAUDE.md`'s index; `nexus home` under Commands in `CLAUDE.md`; a section in `docs/USER-GUIDE.md`; in `docs/OPEN.md`, the line "No founding step on the Bridge" updated, and added: no icon outside Windows, the walk is one sample. New `.claude/rules/home.md`: the per-user folder in tests, `startHidden` instead of `detached`, no token in logs.
- [ ] **Step 3: The full suite once**, with nothing else running: `npm test`. Expected: 0 fail.
- [ ] **Step 4: Whole-branch review** by a fresh reviewer, with this plan and section 6.1. Ask in particular about the token's path, processes left behind, and the Review Focus.
- [ ] **Step 5:** Commit the records. Ask the owner before pushing or opening a PR.
