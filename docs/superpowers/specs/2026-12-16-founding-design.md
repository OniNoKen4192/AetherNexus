# Opening the app, talking in it, and founding a galaxy

Status: approved by the owner on 2026-12-16. Written that day from the design conversation.
Marking: **(owner)** = decided by the owner in conversation; **(accepted)** = proposed by the session and accepted by the owner; **(call)** = the designer's choice, never put to the owner, open to correction.
Raw material: `docs/notes/founding.md`. Builds approach 2 of `2026-12-12-orchestrator-conversation-design.md`, which was left for later.

## 1. Intent

The owner opens Aether Nexus, picks a galaxy or makes a new one, and talks to the orchestrator in the app, the way they talk to a Claude Code session today **(owner)**. A new galaxy starts with nothing decided: no stack, no problem statement. Creating it asks only for a name and a place to store it; the app makes the folder and whatever the orchestrator needs to start, and the founding conversation begins **(owner)**.

Why: on the second real project (HockeyVision) every stop was founding or environment, and each was fixed by hand, in a terminal or in an ordinary session.

## 2. Goals

- Start the app, create a galaxy and reach a first course without a terminal.
- Three ways in: open a galaxy, new galaxy, bring in an existing project (code that was never a galaxy) **(owner)**.
- The orchestrator's conversation happens in the app, for founding and for everything after it.
- A galaxy counts as founded only when its test command has run on this machine and passed, with any known-broken tests on record (6.5).
- A broken project can be brought in and refactored, landing in steps **(owner: a valid use)**.
- The app shows which agentic resources it has access to, and the owner says which ones a project uses **(owner)**.

## 3. Non-goals

- Adding a new kind of provider (Gemini, a local model). It is the next piece after these three: see section 10.
- Installing agentic resources from the app **(owner)**. It shows what is there.
- A desktop app, installers, updates, or release to the public **(accepted)**. See the anti-goals for what keeps that possible.
- The 3D UI. The pages here are plain and will be replaced: no layout or cosmetic work.
- New ship types for setup or scouting **(accepted)**.
- The repair loop. A reply that widens a task's scope. Folding `roles.map`, `roles.course` and `roles.shakedown` into one orchestrator setting.
- The conversation on any provider but Claude.

## 4. Anti-goals

- Anything that needs a terminal to stay open, or one particular browser. A desktop window must be able to wrap this later without redoing it **(accepted)**.
- Nexus handling Claude sign-in. It uses what is set up on the machine, a login or an API key, and never asks for, stores or passes on a credential **(accepted)**.
- An approval that covers more than what was shown.
- The app changing or committing the owner's existing work when a project is brought in.

## 5. Approaches

How the app is put together. In all three, the conversation is a Claude Agent SDK session run by Nexus's own server.

1. **One server for every galaxy.** One address. Rejected: the server, lock, scheduler and feed are built around one galaxy, and a crash would take down all of them.
2. **A small start program, plus one server per galaxy (chosen, owner).** Reuses today's server nearly as it is; one galaxy's crash leaves the others flying. Cost: several processes, so the start screen must show and stop them.
3. **A desktop app around 1 or 2.** Easiest for other people to install; needs packaging and updates, and 1 or 2 underneath. Left possible for later.

Who does the groundwork: the orchestrator itself (its output would fill the conversation), **a devops subagent (chosen, accepted)**, or a ship (a new job type for something done once per galaxy, with no tests to check it by).

## 6. What is built

Three pieces, built in this order **(accepted)**. Each is its own plan and PR.

| Piece | Usable by itself for |
|---|---|
| A. The start program | opening existing galaxies without a terminal |
| B. The conversation in the app | talking to the orchestrator in any founded galaxy |
| C. Founding | new galaxies and existing projects |

In piece A, "New galaxy" and "Bring in an existing project" are not shown yet **(call)**; they arrive with C.

### 6.1 A: the start program

`nexus home` **(call: the name)** runs a small loopback server with its own page and opens the default browser. If one is already running, it opens that one's page. `nexus home --shortcut` puts an icon on the desktop that does the same with no terminal window; Windows only for now **(call)**. Other systems run `nexus home`.

```
  AETHER NEXUS
  Galaxies
    HockeyVision     S:\HockeyVision       running    [Open] [Stop]
    Goblin Ledger    S:\GoblinLedger       stopped    [Open] [Remove from list]
  [New galaxy]  [Bring in an existing project]  [Open a galaxy folder]
  This machine:  git ok   Claude signed in   Codex not found
```

- **The list** lives in a per-user app folder, not in any repository. `Open a galaxy folder` adds a folder that already has `.nexus/config.json`. `Remove from list` never deletes files.
- **Open** starts that galaxy's server if it is not running, then sends the browser to its Bridge. The server is its own process: closing the browser tab or the start program does not stop it **(accepted)**.
- **Stop** shuts the server down the way Ctrl-C does today, so its flights are aborted and recorded. If ships are flying, the page says how many and asks first **(call)**.
- A server started by hand with `nexus serve` is shown as running and can be opened and stopped in the same way **(call)**.
- **Machine check:** git present and its user name and e-mail set; Claude usable; Codex present. It says what is missing and what that prevents. Only git and Claude are needed for a new galaxy. It reports; it installs nothing. How Claude's sign-in is checked without spending fuel is the builder's to find; if it cannot be, the line reads `not checked` until the first conversation. The check also lists each provider's version and whether it is ready to fly.

Changes this forces in today's server:

- **Cookies.** Browsers do not separate cookies by port, and every galaxy server on 127.0.0.1 sets `nexus_token`. Two open galaxies would sign each other out. The cookie's name must be unique to each server.
- **Ports.** Every galaxy defaults to 7341. A server started from the start screen takes a free port when its configured one is in use. `nexus serve` by hand keeps refusing as it does now.
- **Reconnecting.** The start program must reach a server it did not start, or that outlived an earlier start program: to show it as running, open it signed in, and stop it. The access token therefore has to be stored somewhere only this user can read, outside the repository. It never appears in a log or an event.
- **Stopping.** Windows has no gentle signal for another process, so stopping needs a request to the server itself, behind the same access checks as every other.

### 6.2 B: the conversation

A panel on the Bridge beside what is there today: the messages, what the orchestrator is doing now, a text box, and a stop button that interrupts the reply.

- **One conversation per galaxy at a time (call).** It belongs to the server, not the tab: closing the tab does not end it, and reopening shows it. After a server restart it can be continued (the SDK can resume a session).
- **`New conversation`** starts fresh. The rule of the first piece stands: what carries over is the record and the notes, not the chat. The chat's text is kept on this machine under `.nexus/state/`, out of git, so the page can show it again; nothing else reads it.
- **Model:** a new optional config block `orchestrator: { provider, model }`. Default: the `claude` provider's `frontier` model **(call)**. A provider that is not `claude-sdk` is refused.
- **Instructions:** the text of `skills/orchestrator/SKILL.md`, split so the parts that differ (how to act, how flights are started) have one version for Claude Code and one for the app. `/nexus-hq` in Claude Code keeps working **(call)**.

**Acting.** In the app the orchestrator does not type `nexus` into a shell for changes. It gets a tool that runs the same commands the Bridge's buttons use (`src/server/http/commands.ts`), always passing `via: conversation`. What each command stores of that does not change. Why: a flight sent this way belongs to the server, so ending the conversation cannot lose it, which is a known weakness of the Claude Code version.

**Approval.**

- Reading is free: files, the read commands, the log.
- Anything that changes something stops and shows the exact command or file change, with `Approve` and `Decline`. Decline takes an optional line of text that goes back to the orchestrator.
- An approval covers that one act. There is no "always allow" **(call)**. The single exception is the groundwork list in 6.4.
- The server enforces this, not the instructions: an act that was not approved does not run. An approval pending when the server stops counts as declined.
- The existing limits stay: plumbing by hand on a yes; no product code, specs or database; no live tests. Ground stops refuse what they refuse today; the conversation itself stays open under one.

**Tools.** The orchestrator gets what the owner's Claude Code has: their subagents, skills and MCP servers, from their user settings and the project's **(owner: "anything Claude Code has access to")**. The owner keeps adding things where they do today, in Claude Code, and the app picks them up at the next conversation.

- The panel lists what the session reports having, with the status of each MCP server. The owner can switch one off for this galaxy **(call)**.
- The approval rule covers all of them. A tool the server does not know to be read-only asks first. "Always allow" rules in the owner's Claude Code settings do not count here, so approval is enforced by a hook that runs before every call, not by the permission prompt alone **(call)**.
- Ships are unchanged: they fly with a fixed, small set of tools and no MCP servers, so that a delivery does not depend on one machine's setup **(call)**.

**Fuel.** The conversation uses the same Claude pool as the ships. Its readings go to the limiter, and it is never held for the reserve **(call)**. Only the conversation gains this: today only customs is exempt, and a survey, map, shakedown or course is still held when the pool is low. When the pool is empty, the panel says so and says when it resets, and the owner's message is kept.

### 6.3 C: creating the galaxy

**New galaxy** asks for a name and a parent folder (the last one used is offered). The project folder is named after the galaxy; a character a folder name cannot hold is refused with the reason. In the background **(accepted, except as marked)**:

1. Create the folder. Refuse if it exists and is not empty **(call)**.
2. `git init` on the branch `main`.
3. The existing `initGalaxy`, without the `fake` provider.
4. If Codex is not on this machine, put `claude` in the implement role, and say so: otherwise no delivery could ever fly **(call)**.
5. Commit what that wrote. No stack files, since nothing is decided.
6. Add it to the list, start its server and open the page on the founding conversation, with the orchestrator speaking first.

**Who works on it.** The form lists the providers found on this machine, ticked when they are ready to fly, and the owner says which the project may use **(owner)**. Untouched, each does the jobs it has by default. It can be changed later on the Bridge and by the orchestrator on a yes; today the Bridge can only reorder a role's providers, so a command to add and remove one is needed. A choice that leaves a job with nobody to do it is refused **(call)**. Models follow the provider's existing config.

**Login or API key.** A new galaxy's config says `login`, and login mode ignores an API key. When the machine has a key in `ANTHROPIC_API_KEY`, the form offers the choice, and choosing the key asks for a spending limit, because the provider refuses to run without one (`max_budget_usd`, counted per flight and, for the conversation, per reply) **(call)**. The config stores the variable's name, never the key.

If a step fails, the page says which one and why, and leaves what was made where it is. Nothing is deleted.

Claude Code does not have to be installed for this: the Agent SDK's package carries the program it runs. Signing in still has to have been done on the machine.

**Bring in an existing project** asks for the folder.

- A folder that is already a galaxy is simply opened.
- `initGalaxy` runs, and only the files it wrote are committed, on the branch that is checked out. The owner's uncommitted changes are never added, committed or stashed. The landing branch is set to the repository's current branch instead of `main` **(call)**.
- In a folder without git, the page says so and asks before `git init`. The first commit would hold the owner's whole project, so it waits for the conversation, where the orchestrator first proposes ignore rules and shows what would go in **(call)**.

### 6.4 C: the founding conversation

| | New project | Existing project |
|---|---|---|
| 1. Purpose | What are we building, and for whom? The orchestrator asks, the owner talks. | The scout reads the code; the orchestrator says what it found and asks if it is right. |
| 2. Stack | It recommends, the owner approves. | Same: found, then confirmed. |
| 3. Record | It writes 1 and 2 down; the owner approves the text. | Same. |
| 4. Groundwork | Install what is needed; an empty project with one passing test; set the test command; run it. | Install what is missing; set the test command; run it. |
| 5. Founded | The fleet can fly. | Same. |

Steps, approvals and the end point **(accepted)**. The next step is a first course, in the same conversation; planning the first systems is not part of founding **(accepted)**.

- **The record** is `.nexus/founding.md`, committed **(call)**: the purpose, who it is for, the stack and why, and what was ruled out. The prompts for a course, a map and a survey point to it when it exists, so later flights know what was decided.
- **The groundwork list.** The orchestrator shows one list: every install command, every file to be created and every config value to be set. One approval covers that list as shown **(accepted)**. Anything not on it stops and asks. The work is done on a temporary branch in a worktree of its own, and committed there so the check can see it. The owner's branch moves to it only when the check has passed, or the owner has accepted known failures; until then their folder and branch are unchanged. If the owner's uncommitted changes are in the way of that move, it stops and asks **(call)**.
- **Where installs go:** one shared place per project, in the owner's folder and ignored by git (`.venv`, `node_modules`). Anything installed for the whole machine is marked as such on the list **(call)**.
- **How ships reach them.** A ship flies in its own worktree, where ignored folders do not exist, and nothing installs anything there. So a new optional config value lists folders inside the project (`.venv/Scripts`, `node_modules/.bin`), and the server puts them at the front of the PATH of everything it starts: ships on every provider, the shakedown's suite, the founding check **(call)**. A bare `python -m pytest` then finds the project's own Python. Rejected: installing again in every worktree (gigabytes and minutes per delivery for something like PyTorch), and an absolute path in the test command (it ends up in every committed spec).
- **To be proven first:** that this works from a worktree for a Python and a Node project, on both providers, including inside Codex's sandbox. Piece C's plan starts with that spike. If it fails, the fallback is an install command run once in each new worktree.
- **A dependency added after founding** still has to be installed in the shared place. The orchestrator does it on a yes, as plumbing; this widens its rule by that one thing **(call)**.
- **The exception to "no product code"** is the groundwork list, and it ends when the galaxy is founded **(accepted)**.
- **Leaving half-way** is normal. The galaxy's state says which steps are done, and the next conversation picks up there.

### 6.5 C: the founding check

The server runs the test command, not a model. It makes a fresh worktree from the groundwork's commit, runs the command there in the same environment a ship gets, and records the command, the result and the end of the output. Why a fresh worktree: ships fly from one, and HockeyVision lost two deliveries to a package that was not installed.

- Passed: the galaxy is founded.
- Failed in a new project: not founded. The orchestrator reads the output and proposes a fix.
- An existing project with no tests: the orchestrator offers to add a first one.
- An existing project whose tests fail: the orchestrator says which. The scale decides, on the orchestrator's recommendation and the owner's choice **(the owner's point; the mechanism is the designer's call)**:
  - **A few:** the first system fixes them. Until it does, nothing else lands.
  - **Many, or a refactor of a broken project:** the tests that pass today become the bar for landing, and the failing ones go on a known-broken list. Each repair system takes tests off the list.

**The known-broken list.** A system whose suite fails cannot land, and an overrule does not change that (`landing.ts`). That rule stays. The shakedown already runs `shakedown.suite_command` when it is set, instead of `commands.test`; founding sets it to a command that leaves out the known-broken tests, written for the project's own test tool. The check runs that command and must pass, so the bar is real from the first day. The list is shown on the Bridge. Putting a test on it, or changing that command, is the owner's act alone; no ship may touch it, so a failure cannot be landed by hiding it. Taking one off when it passes is proposed by the orchestrator.

**No usable tests in a project to be refactored:** the groundwork adds a few that pin down what the project does today, so that there is something to check a refactor against.

Until a galaxy is founded, the server refuses to send any ship, survey, map or course, and says why **(call)**. This applies only to galaxies created by piece C: a galaxy with no founding on record behaves as it does today.

### 6.6 C: the two subagents

Both run inside the orchestrator's session, not as ships **(accepted)**.

- **devops** does the groundwork from the approved list and reports what it did. It runs on a cheaper model: the provider's `fast` model **(call)**. It has no access to `nexus` commands.
- **scout** reads an existing project and returns a summary: purpose, stack, how it is built and tested, what it needs installed, and anything that would trouble a ship. Read-only tools.

**Skins (owner).** The owner may want to rename or dress them later. The log stores the plain names `devops` and `scout`; the words shown come from the same place as every other shown word (`src/core/words.ts`, `web/src/labels.ts`). Their start, finish and result are events, so the 3D UI can show them as anything without a change to how they work.

### 6.7 What is recorded

Events for: founding started (new or existing), record approved, groundwork approved (with the list), groundwork finished, check run (with its result), galaxy founded (with any known failures), subagent started and finished. The conversation's text is not in the log.

## 7. Left to the builder

- Event names, tables, migrations, routes, file layout and the tool's exact shape, within the naming rules in `docs/notes/command-names.md` and `shown-words.md`.
- How a folder is chosen on a page that cannot read paths: a small folder browser served by the start program, or the system's own dialog.
- How the groundwork list is matched to what devops runs, provided that a mismatch asks and never passes.
- Whether the known-broken list is a file the test command reads or config values, provided that ships cannot change it.
- Where the token and the galaxy list are stored per user on each system.
- The SDK's tool helpers need `zod` and `@modelcontextprotocol/sdk`, which are its peer dependencies. Declare whichever is imported directly. The second was removed as a direct dependency in PR #38; build from a `main` that has it.

## 8. Testing

- No test uses a real provider; the conversation is tested against a scripted stand-in, as the ships are.
- Must be shown by a test: two galaxies open in one browser; a server that outlives the start program is found, opened and stopped; an unapproved act does not run, including one from a subagent; an act outside the groundwork list asks; a failed check leaves the owner's branch where it was; bringing in a project leaves uncommitted changes untouched; a failing check does not found a new galaxy; an "always allow" rule in the owner's settings does not skip an approval; a change to the known-broken list from a ship is refused.
- One live check per piece B and C, on the owner's yes.

## 9. How it will be judged

The owner starts the next real project from the desktop icon and reaches its first course without opening a terminal or editing a config file.

## 10. The next piece: new providers

Not designed here; recorded so that these three pieces leave room for it. The owner wants to add Gemini or a local model, and today does it all in Claude Code.

Two different things are meant by "adding Gemini":

1. **A tool the orchestrator can use**, as in Claude Code today. Covered by 6.2: set it up in Claude Code and the app picks it up.
2. **A ship that flies on it.** This needs an adapter in Nexus: how to start it, read its report, notice that it ran out of fuel.

Direction for 2 **(call)**: the devops subagent does not write adapters. Nexus gets one general adapter for any agent that runs from a command line, described by config. Devops works out the settings for the one the owner wants, sets them on a yes, and proves them with a trial flight on a throwaway task; only then does the provider show as ready to fly. Adding a provider is then a checked setup job and not new code in Nexus. What a ship changed is audited from git whoever flew it, so that safeguard does not depend on the provider.

Known so far: the installed Codex (0.153.4) has `--oss` with `--local-provider` for Ollama or LM Studio, so a local model may need only config on the existing Codex adapter. Not tried.
