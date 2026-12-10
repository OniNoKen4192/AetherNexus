# The shakedown and landing a system

A system's work gathers at Fleet HQ, its integration branch, as each stream's transfer arrives. Two steps take it from there into the galaxy (your main branch): a **shakedown**, which tries the whole system once in the combination that will land, and a **landing**, which is always your decision.

## The shakedown

`nexus shakedown run <system-id>` (or `Run shakedown` on the Bridge) may run once every stream has delivered, every task is docked or cancelled, nothing is in flight in the system and no decision is open on it. It has three stages:

1. **Fleet HQ takes in the galaxy.** The galaxy's branch is merged into Fleet HQ, so what is tried is what `main` will hold. If the two conflict, nothing is merged and a decision opens on the system (see "A galaxy conflict" below).
2. **The suite runs once**, in a worktree of its own (`.nexus/worktrees/<system-id>/shakedown`), at exactly the commit stage 1 produced. One suite runs at a time in a galaxy, whatever the number of systems (two galaxies on one machine do not wait for each other).
3. **The orchestrator reads the system** at that commit, with the suite's result in hand, and reports findings. Each finding is `blocking` or a `note`, and says where it is, what is wrong, what follows from it and the ways forward.

The result is one of three:

| Result | Fleet HQ's line | What you can do |
|---|---|---|
| passed | `shakedown passed: ready to land` | land the system |
| problems | `shakedown found <n> blocking problems` | fix them and run it again, or land anyway with an overrule and a note |
| suite failed | `shakedown: the suite failed` | fix it and run it again; a red suite never lands |

`nexus shakedown show <system-id>` prints the newest recorded shakedown (`--out <path>` writes it to a file).

**Stale.** A recorded shakedown counts only while Fleet HQ's head and the galaxy's head are the two commits it tried. A transfer that arrives, a commit at Fleet HQ or another system landing makes it stale; a stale shakedown is still shown and offers nothing but running it again.

**When it does not end in a result.** A reply the server cannot read is rejected and the next run tells the orchestrator why; a second rejection in a row opens a decision. A wall hit ends the round out of fuel; the suite's result stands, and the next run for the same two commits goes straight to the reading. A ground stop recalls the round at whichever stage it is in. A crash is picked up by the next run. In every case, running the shakedown again is the reply.

**Who runs it.** You, at `manual`, `verdicts` and `roundabout`. At `highways` the scheduler runs it by itself once the last stream has delivered, once for each pair of commits. From `verdicts` up the scheduler also finishes a round that a dead process left open.

## Landing

`nexus system land <system-id>` (or `Land in the galaxy`). The scheduler never lands a system at any rung.

- A landing needs a recorded shakedown that is not stale.
- **passed** lands as it is.
- **problems** lands only with `--overrule --note <why>` (`Land anyway…` with a note). The findings you overruled and your note are kept on the landing's record.
- **suite failed** does not land, and an overrule does not change that.

A landed system is finished: nothing more is sent, docked, carried, surveyed, drawn or assigned there.

### By merge (the default)

The galaxy's branch is moved forward to Fleet HQ's head, and only forward: because stage 1 took the galaxy in, the move is always a fast-forward. Your decision is put on record first, then the branch moves; if the move is cut short, the system says so and landing it again finishes it. The scheduler never does that for you, at any rung. When the galaxy's branch is checked out in your folder, the folder moves with it. The landing is refused, before anything is recorded, when the galaxy has commits Fleet HQ does not hold, when you have uncommitted changes to a file the landing changes, or when your folder holds an untracked file that differs from the one the landing brings. Untracked files that are identical to what lands (the spec files a survey wrote) are removed first and come back tracked.

### By pull request

With `landing.via: "pull_request"` the server pushes Fleet HQ's branch to the remote and opens a pull request against the galaxy's branch with GitHub's `gh` command, under your own login. The body holds the shakedown's overview, the suite's result, each finding and what you overruled. The system then reads `awaiting merge: <url>`, and no shakedown, transfer into Fleet HQ, survey or delivery starts there until the pull request is merged or closed.

- **Merged:** the system has landed. The server never touches your local branch or folder on this path; it lists the untracked files you should remove before you pull.
- **Closed without a merge:** the system is open again with its shakedown as it was.
- **Who notices:** from `verdicts` up the scheduler asks every `landing.poll_minutes`; at `manual`, land the system again (`Check the pull request`) and the server asks.

This path needs a remote of that name and a `gh` that is logged in; the galaxy is then `<remote>/<branch>`, fetched at the start of every shakedown.

## A galaxy conflict

When the galaxy and Fleet HQ conflict in stage 1, nothing is merged and the decision names the files. The reply is by hand: in Fleet HQ's worktree (`.nexus/worktrees/<system-id>/hq`) merge the galaxy's branch into the system's integration branch, resolve the conflicts, commit, and run the shakedown again.

## Configuration

All optional, in `.nexus/config.json`:

```json
{
  "roles": { "shakedown": ["claude"] },
  "shakedown": { "suite_command": "npm test", "setup_command": "npm ci", "suite_timeout_minutes": 30, "suite_tail_lines": 200 },
  "landing": { "via": "merge", "branch": "main", "remote": "origin", "poll_minutes": 2 }
}
```

- `roles.shakedown`: who reads the system; the default is the review order. On a default config that order ends in the `fake` provider, so set it before running unattended.
- `shakedown.suite_command`: the default is `commands.test`. `setup_command` runs first in the suite's worktree (installing dependencies, for example). The suite is stopped after `suite_timeout_minutes` (default 30), and the last `suite_tail_lines` lines of its output (default 200) are kept and shown.
- `landing.via`: `merge` (default) or `pull_request`; `branch` is the galaxy's branch (default `main`); `remote` (default `origin`) and `poll_minutes` (default 2) matter only for a pull request.

## Not built yet

A repair loop that turns findings into tasks by itself, a map of the galaxy, and removing a landed system's worktrees.
