# Talking to the orchestrator

The orchestrator at Fleet HQ is a Claude Code session. Open Claude Code in the galaxy's folder and type:

```
/nexus-hq [system-id | planet-id | task-id]
```

With no place it looks at the whole galaxy. You can also just ask ("why did the survey of planning raise concerns?"): the `orchestrator` skill loads by itself in a folder that has `.nexus/config.json`.

## What it does

- **It reads first.** `nexus status`, the notes on the place, the map, surveys, shakedown, the log, and the code in Fleet HQ's worktree. Reading costs you nothing and it does not ask.
- **It tells you what it read and what it infers**, separately.
- **It acts through `nexus` commands, and only on your yes.** Before a command that changes anything it shows the exact command and what it will do. Your yes covers the commands shown, as shown, and nothing later.
- **Where no command does the job, it may fix the galaxy's plumbing by hand, on the same yes**: git's ignore rules, `.nexus/config.json`, leftovers of a build or a test run in a worktree. It shows the file and the exact change first. It never writes product code or a spec (that work goes through customs) and never touches the database.
- **It hands off.** Once the commands are sent it writes a note and stops. It does not wait for the fleet. A command that is itself a flight (a delivery, customs, a survey, a map drawing, a shakedown, a course) is started in the background and left to finish: closing that Claude Code session while it flies ends the flight. If the result is not what you wanted, ask again: the next session starts from the note.

Every conversation starts fresh. What carries over is the record, not the chat.

## Notes

```
nexus note add <system-id | planet-id | task-id> (--text <t> | --file <path>)
nexus note add --galaxy (--text <t> | --file <path>)
nexus notes [<system-id | planet-id | task-id>]
```

A note is plain text, at most 4,000 characters, kept in the log (`hq.noted`). `nexus notes <system-id>` also lists the notes on that system's planets and moons; a task's notes stay with the task when its delivery is cancelled; `nexus notes` lists every note. `nexus system show` prints the newest note's first line under Fleet HQ's line. You can add notes yourself. A note is accepted under a ground stop and on a landed system: it changes nothing but the log.

## Where an order came from

Every command accepts `--via <command|page|conversation>`. The orchestrator passes `--via conversation`, so a decision it answered for you is on record as answered in conversation. Without the flag the terminal records `command`, as before.

## Not built yet

- A panel on the Bridge and a session hosted by `nexus serve`. Until then the orchestrator's model is whatever your Claude Code session runs.
- Notes on the Bridge.
- The orchestrator following a result through by itself (it hands off).
- Approval by button: here your yes is given in words.

Design: `docs/superpowers/specs/2026-12-12-orchestrator-conversation-design.md`.
