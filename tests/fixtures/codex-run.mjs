// A stand-in for the `codex exec --json` process: what the Codex adapter is given as `deps.run` in tests.

/** The JSON lines of one ordinary flight: a session, one turn, one final message. */
export function flightLines(reply, threadId = "th-1") {
  return [
    ...(threadId ? [{ type: "thread.started", thread_id: threadId }] : []),
    { type: "turn.started" },
    { type: "item.completed", item: { id: "item_0", type: "agent_message", text: reply } },
    { type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5, reasoning_output_tokens: 0 } },
  ];
}

/**
 * `flights`: one entry per process started, each { lines?, reply?, threadId?, code?, stderr?, onRun?, hang?, throws? }
 * (the last entry is used again when more processes start). `lines` are objects (written as JSON) or raw strings.
 * Returns { run, calls }: `calls` records { args, cwd, prompt, killed } per process.
 */
export function codexRun(...flights) {
  if (flights.length === 0) flights = [{}];
  const calls = [];
  const run = (args, { cwd, prompt, onStderr }) => {
    const spec = flights[Math.min(calls.length, flights.length - 1)];
    const call = { args, cwd, prompt, killed: 0 }; calls.push(call);
    if (spec.throws) throw new Error(spec.throws);
    let release; const killed = new Promise((resolve) => { release = resolve; });
    const lines = spec.lines ?? flightLines(spec.reply ?? "STATUS: IMPLEMENTED", "threadId" in spec ? spec.threadId ?? null : "th-1");
    return {
      lines: (async function* () {
        spec.onRun?.(call);
        for (const line of spec.stderr ?? []) onStderr(line);
        for (const line of lines) yield typeof line === "string" ? line : JSON.stringify(line);
        if (spec.hang) await killed;
      })(),
      exited: spec.spawnError ? Promise.reject(new Error(spec.spawnError)) : Promise.resolve(spec.code ?? 0),
      kill() { call.killed++; release(); },
    };
  };
  return { run, calls };
}
