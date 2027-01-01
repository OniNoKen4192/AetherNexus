# The start program: `nexus home`

Piece A of the founding design (`docs/superpowers/specs/2026-12-16-founding-design.md`, section 6.1), built on the branch `feat/start-program` from 2026-12-16 to 2027-01-01. The owner opens Aether Nexus from a desktop icon, sees their galaxies, and opens or stops one, without a terminal. The plan is `docs/superpowers/plans/2026-12-16-start-program.md`; tasks 3, 4, 7 and 8 were built by Codex through the Lanes roundabout, each reviewed before it merged, and the rest in the session.

Not in this piece: "New galaxy" and "Bring in an existing project" (they come with piece C, founding), and the conversation in the app (piece B).

## What was built

- **`nexus home`** makes sure one start program is running for this user, opens the default browser on its page and ends. The start program itself is `nexus home --background`: a loopback server on port 7340 (a free port when that one is taken) with no window, whose output goes to `logs/home.log`.
- **`nexus home --shortcut`** puts the icon `Aether Nexus` on the Windows desktop. It runs `node dist/cli/main.js home` minimised. Other systems run `nexus home`.
- **The per-user folder** (`src/home/user-dir.ts`): `%LOCALAPPDATA%\AetherNexus` on Windows, `~/Library/Application Support/AetherNexus` on macOS, `$XDG_DATA_HOME/aether-nexus` or `~/.local/share/aether-nexus` elsewhere; `NEXUS_USER_DIR` overrides it. It holds `galaxies.json` (the list), `home.json` (the running start program), `servers/<key>.json` (one record per running galaxy server) and `logs/`. Nothing of it is in a repository.
- **The galaxy list** (`list.ts`): a folder is added only when it holds `.nexus/config.json`. `Remove from list` never deletes a file. `nexus serve` puts its galaxy on the list by itself.
- **A server's record** (`records.ts`): pid, port, start time and access token, written when `nexus serve` starts and taken away by the same process when it ends. The start program reads it to show a galaxy as running, to open it signed in, and to stop it. A record whose process is gone, or whose pid now belongs to another program, reads as stopped (`pidAlive`, as everywhere).
- **Stopping** is a request to the server itself, `POST /api/server/stop`, behind the same access checks as every other: Windows has no gentle signal for another process. With ships in flight it answers 409 and the count; `abortFlights` lets it go on, and the flights are recorded adrift (`interrupted`) as after Ctrl-C.
- **`nexus serve --background`**: for a process without a window. Output goes to `logs/<key>.log`, and a taken port is replaced by a free one. `nexus serve` by hand still refuses a taken port.
- **A cookie per server**: the access cookie is named after the port (`nexus_token_<port>`). Browsers do not separate cookies by port, so before this two galaxies open in one browser signed each other out.
- **The machine check** (`machine.ts`): git (present, user name and e-mail set), Claude (`claude auth status` of the program inside the Agent SDK's package) and Codex (`codex login status`), each with its version. It reports and installs nothing. Claude's answer holds an e-mail address and organisation names: they do not leave `machine.ts`.
- **The start page** (`web/home.html`, `web/src/home/`): the list with `Open`, `Stop` and `Remove from list`, `Open a galaxy folder` with a folder browser, the machine check, and `Close Aether Nexus`. Plain on purpose: it will be replaced.
- **One start program per user** (`instance.ts`): `home.json` is written whole through a hard link, so two starts at the same moment leave one survivor.

## Choices

- **A hidden start goes through PowerShell on Windows** (`startHidden`, `background.ts`). Node's `detached: true` leaves the process without a console, and then every program it starts that is not told to hide (git, an agent's tools) opens a terminal window: seen by trial on 2026-12-16. It is `ProcessStartInfo` with a hidden window and not `Start-Process`, which reads square brackets in a folder's name as a pattern.
- **`nexus home` stays until the browser's launcher is done.** Node on Windows ends its children when it exits, and the first walk's icon opened no browser because `nexus home` had ended first (fixed in `c64906d`).
- **`GET /api/home` answers only the pid.** It is the "is it there" question of a second `nexus home`, and `GET /api/galaxies` can take seconds.
- **A lock younger than 30 seconds without a record reads as stopped**: the server is starting and will leave its record.
- **The row asks the server before it looks for the config** (`rowOf`, `galaxies.ts`; 2027-01-01). A server that runs on after its folder lost its config must stay stoppable; see the second walk.
- **The desktop icon is read back after it is saved**, and replaces an earlier one only when it is right: `WScript.Shell` turns letters outside the Windows code page into question marks without an error.

## The walks on the owner's PC

The first walk (2026-12-16) found that the icon opened no browser; fixed in `c64906d`.

The second walk (2027-01-01; Windows 11, Node 22.14, Chrome as the default browser) used two throwaway galaxies on the fake provider: `Walk One` at `manual`, and `Walk [Two] it's` at `roundabout` with a fake delivery of twenty minutes. Windows were watched by listing every process with a window several times a second, so a flash shorter than about 0.3 seconds would have been missed.

- The icon: one start program on 7340, and the browser on its page. The only new window was the launcher's own minimised one, gone within 2 seconds. Opened twice 250 ms apart: one start program.
- Opening a galaxy: no new window, also while the delivery launched and git made two worktrees. The second galaxy took a free port because 7341 was in use.
- Both Bridges and the start page were signed in at once in one browser.
- `Close Aether Nexus` left both servers running, and the icon's new start program showed them as running, with `1 ship in flight`.
- `Stop` with a ship in flight asked (`1 ship is in flight: stopping ends its flight`, `Stop anyway`, `Keep running`). `Stop anyway` recorded the delivery adrift (`interrupted`).
- The machine check agreed with `git --version`, the global name and e-mail, `codex --version` and `codex login status`. Claude's line was not checked a second way.
- **Found and fixed (`99aa1e5`):** the first walk's `Trial Two` server had run since 2026-12-16, and a cleanup of the temp folder had taken its config on 2026-12-23. The page said `folder not found` and offered only `Remove from list`, which would have left a server nobody could stop from the page. After the fix the page showed it as running, and `Stop` ended it.
- **Found and fixed (`99aa1e5`):** the two tests that stop a galaxy with a ship in flight removed their temp folder while the stopped server still held it (`EBUSY`, 3 runs in 4). They now wait for the process to end.

## What the review found

A fresh reviewer read the whole branch on 2027-01-01, by reading and two small experiments; it ran no tests. No blocker, and nothing it would hold the merge for. Found sound: the token's path (made with `randomBytes(32)`, written only to private files, never in a log, an event, a refusal or an answer to a request that is not signed in; compared in constant time), the access checks of both servers, the account details staying inside `machine.ts`, the cleanup of the machine check's and the icon's helper processes, the five points of the plan's Review Focus, and the change to `rowOf`. No code was changed after the review.

Known and left, all minor, none reproduced (each is the reviewer's reasoning from the code):

- **The tokens lie at a known path that a ship can read.** `home.json` and `servers/<key>.json` are readable by every program of this user, and an agent a galaxy flies is one. With the token it could answer a decision, raise the rung or stop another galaxy. Before this piece the token was only in the server's memory and on the terminal. The design accepts it ("somewhere only this user can read"); it is a question for the design of what a ship may reach.
- **Three starts at the same moment can orphan a start program** (`claim`, `instance.ts`): while one starter checks whether a moved-aside record is alive (a PowerShell start on Windows), a third can take the name, and the put-back is then lost. The survivor without a record runs hidden until the PC restarts or it is ended in Task Manager. The trial of 8 at once used a dead pid, which is the fast path.
- `claim` removes its temp file without trying again; a virus scanner holding it would end that start with an error. The next click recovers.
- `startHidden` puts no time limit on its PowerShell: if it hangs, that galaxy's row stays on "Opening…" until the start program is closed.
- Calls that wait block the whole start program: the drive letters A to Z on every folder request, and a look at each listed folder every 3 seconds. A galaxy on a network drive that is offline would make every row wait, which goes against "the other rows still load". A removed USB drive fails at once and is fine.
- Cookies pile up: each galaxy that takes a free port gets a cookie of its own name, and the browser sends them all to every server on 127.0.0.1. Roughly 180 such starts in one browser session reach Node's header limit, and every local server then answers 431. Clearing the cookies for 127.0.0.1 ends it.
- A second `serve --background` that is refused by the lock has already emptied the running server's log.
- A galaxy server stuck while it closes still reads as running, and the page has no forced end (as after Ctrl-C today).
- A free port is taken only when the wanted one is in use, not when Windows has reserved it (`EACCES`): the server then does not start.
- A start program that runs for days can read a crashed server as `running, but not answering` after its pid was given to another program, until the start program is closed.
- `codex` is started by bare name (the known exception in `.claude/rules/programs-and-pids.md`): `nexus home --background` typed by hand inside a repository would run a `codex.cmd` lying there. From the icon the folder is the user's home.
- The start program and every galaxy it starts keep the environment of whoever first ran `nexus home`: from a terminal with `ANTHROPIC_API_KEY` or `NEXUS_FAKE_SCRIPTS` set, they all fly with it until the start program is closed.
- Tests that say more than they check: "two opens at the same moment start one server" compares only the two addresses, not that one process started; "a record whose pid now belongs to another program is replaced" (`tests/cli/home.test.mjs`) uses a start time of 2020, which is answered by the boot time and never reaches the comparison of start times (that path is tested for galaxy records); the same file's cleanup leaves a hidden start program behind when a test fails before `home.json` exists.
- Not run anywhere yet: Linux and macOS (file modes, the detached start, ending a process group). Look at `machine.test.mjs` test 8 on the first push.

## Still open

- No icon outside Windows: macOS and Linux run `nexus home` in a terminal.
- Each walk is one sample, on one PC and one browser. Not seen by a second check: that a second click on the icon opens a second tab, and Claude's line of the machine check.
- The galaxy list is in name order and `Walk [Two] it's` sorts before `Walk One`: punctuation first.
- A throwaway galaxy in a temp folder stays on the list, and its server stays running, until the owner stops and removes it. The start page has no "stop all".
- `Open` loads the Bridge in the start page's own tab; the way back is the browser's back button or the icon.
- The icon points at this checkout's `dist/cli/main.js`: it runs whatever was last built here, and a server that is already running keeps the build it was started with.
- The task reviews' minors, unless the whole-branch review says otherwise above: two adds at the same moment can drop one new entry; a list file that is a link to a missing target counts as no list; a folder named like `%OS%` gives an icon that does not work; a Node path outside the code page gives an error text without the path; a 30 second timeout while the icon is made may leave a temporary icon; a refused close is cleared from the page by the next good read.
