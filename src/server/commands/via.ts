/**
 * Where an answer came from: typed as a command (the terminal, or any caller that does not say), clicked on the page, or
 * given in conversation with the orchestrator. It says how the answer arrived; the log already says who acted, so what
 * the scheduler resolves by itself carries "command" too. Stored on `decision.resolved` and in `decisions.via`.
 */
export type Via = "command" | "page" | "conversation";
export const VIAS: readonly Via[] = ["command", "page", "conversation"];
export const viaOf = (input: { via?: Via }): Via => input.via ?? "command";
