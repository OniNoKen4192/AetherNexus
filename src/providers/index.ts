import type { NexusConfig } from "../config/schema.js";
import type { ProviderAdapter } from "./adapter.js";
import { createFakeAdapter } from "./fake/index.js";
import { createCodexAdapter } from "./codex-exec/index.js";
import { createClaudeAdapter } from "./claude-sdk/index.js";

function placeholder(id: string): ProviderAdapter {
  return {
    id, roles: ["implement", "review", "plan", "map", "shakedown", "course"],
    dispatch(): never { throw new Error(`adapter '${id}' not implemented yet`); },
    classify() { return "unknown"; },
  };
}

/** The suite's switch (tests/guard.mjs): with it set no real adapter flies, in this process or in a child that inherits the environment. */
function grounded(id: string, adapter: ProviderAdapter, kind: string): ProviderAdapter {
  const refuse = (): never => { throw new Error(`NEXUS_NO_REAL_ADAPTERS is set: provider '${id}' uses the real '${kind}' adapter and will not fly — in a test, pin c.roles to a fake provider`); };
  return { ...adapter, dispatch: refuse, ...(adapter.completeText ? { completeText: refuse } : {}) };
}

export function buildAdapters(config: NexusConfig, deps: { scriptsDir: string }): Record<string, ProviderAdapter> {
  const out: Record<string, ProviderAdapter> = {};
  const noReal = Boolean(process.env["NEXUS_NO_REAL_ADAPTERS"]);
  for (const [id, p] of Object.entries(config.providers)) {
    if (p.adapter === "fake") { out[id] = createFakeAdapter(deps.scriptsDir, { id }); continue; }
    const real = p.adapter === "claude-sdk" ? createClaudeAdapter(id, p) : p.adapter === "codex-exec" || p.adapter === "codex-mcp" ? createCodexAdapter(id, p) : placeholder(p.adapter);
    out[id] = noReal ? grounded(id, real, p.adapter) : real;
  }
  return out;
}
