import type { FuelWait, RefuelOffer } from "./types";

/**
 * The words the page shows for stored identifiers. The server and the terminal have the same maps in
 * src/core/words.ts (this file is compiled without it); tests/words-parity.test.mjs keeps the two in step.
 */
export const WORDS: Record<"moon" | "voyage" | "ship" | "role" | "reason" | "prospect" | "expedition", Record<string, string>> = {
  moon: {
    emitted: "awaiting delivery",
    gated: "cleared for launch",
    implementing: "in flight",
    audited: "awaiting customs",
    reviewing: "in customs",
    merged: "docked",
    delivery_cancelled: "delivery cancelled",
    awaiting_pickup: "cargo awaiting pickup",
  },
  voyage: { working: "in flight", cleared: "cleared customs", superseded: "stood down" },
  ship: { idle: "in port", assigned: "on a voyage" },
  role: { implement: "delivery", review: "customs", carry: "transfer", plan: "survey", shakedown: "shakedown", course: "course" },
  reason: {
    carryover_violations: "contraband in the cargo",
    baseline_tampered: "raided by pirates",
    rate_limited: "out of fuel twice in a row",
    approve_map: "map awaiting approval",
    land: "ready to land",
    galaxy_conflict: "the galaxy conflicts with Fleet HQ",
    shakedown_rejected: "shakedown rejected",
    shakedown_failed: "shakedown failed",
    set_course: "set the course",
    course_rejected: "course rejected",
    course_questions: "questions about the course",
    course_failed: "plotting failed",
  },
  prospect: { sighted: "on the frontier", in_expedition: "in the expedition", opened: "open", landed: "landed", dropped: "dropped" },
  expedition: { out: "out", returned: "returned" },
};

const word = (words: Record<string, string>, value: string): string => words[value] ?? value.replaceAll("_", " ");

/** A moon's status: what its cargo or its ship is doing. */
export function statusText(status: string): string {
  return word(WORDS.moon, status);
}

/** "docked" means one thing: cargo was taken in at its destination. A customs, survey or map voyage carries none, so when it is back it has "returned". */
export function voyageStatusText(status: string, role: string): string {
  if (status === "docked" && (role === "review" || role === "plan" || role === "map" || role === "shakedown" || role === "course")) return "returned";
  return word(WORDS.voyage, status);
}

export function shipStatusText(status: string): string {
  return word(WORDS.ship, status);
}

export function roleText(role: string): string {
  return word(WORDS.role, role);
}

/** A park reason or a decision kind. One typed by a person has no underscores and is shown as typed. */
export function parkReasonText(reason: string): string {
  return word(WORDS.reason, reason);
}

/** A prospect's state as the snapshot gives it. */
export function prospectStateText(state: string): string {
  return word(WORDS.prospect, state);
}

export function expeditionStatusText(status: string): string {
  return word(WORDS.expedition, status);
}

export function parkReasonHint(reason: string): string | null {
  if (reason === "carryover_violations") return "clear the files outside the task's paths from its worktree, then reply — or cancel the delivery";
  if (reason === "baseline_tampered") return "put the gate's state file back exactly as it was, then reply — or cancel the delivery";
  return null;
}

export function needsAttention(reason: unknown): boolean {
  return reason === "carryover_violations" || reason === "baseline_tampered";
}

export function fuelWaitText(wait: FuelWait, formatTime: (iso: string) => string): string {
  const label = `waiting on ${wait.provider} fuel`;
  return wait.until === undefined ? label : `${label} · resets ${formatTime(wait.until)}`;
}

export function sendAnywayLabel(reason: string): string {
  return reason === "low" ? "Send anyway" : "Send anyway (probe)";
}

export function refuelLabel(offer: RefuelOffer): string {
  return `Refuel: ${offer.provider}/${offer.model}`;
}

export function refuelledText(voyage: Record<string, unknown>): string | null {
  if (typeof voyage["refuel_for"] !== "string") return null;
  const provider = typeof voyage["provider"] === "string" ? voyage["provider"] : "";
  const model = typeof voyage["model"] === "string" ? voyage["model"] : null;
  return `refuelled: ${provider}${model === null ? "" : `/${model}`}`;
}

export function overrideCommand(actions: string[], taskId: string): { name: "delivery.send" | "customs.send"; body: { taskId: string; override: true } } | null {
  if (actions.includes("send")) return { name: "delivery.send", body: { taskId, override: true } };
  if (actions.includes("inspect")) return { name: "customs.send", body: { taskId, override: true } };
  return null;
}

export function refuelCommand(actions: string[], taskId: string): { name: "delivery.send"; body: { taskId: string; refuel: true } } | null {
  return actions.includes("send") ? { name: "delivery.send", body: { taskId, refuel: true } } : null;
}

export function asFuelWait(value: unknown): FuelWait | null {
  if (typeof value !== "object" || value === null) return null;
  const wait = value as Record<string, unknown>;
  if (typeof wait["provider"] !== "string" || typeof wait["reason"] !== "string") return null;
  return typeof wait["until"] === "string"
    ? { provider: wait["provider"], reason: wait["reason"], until: wait["until"] }
    : { provider: wait["provider"], reason: wait["reason"] };
}

export function asRefuelOffer(value: unknown): RefuelOffer | null {
  if (typeof value !== "object" || value === null) return null;
  const offer = value as Record<string, unknown>;
  return typeof offer["provider"] === "string" && typeof offer["model"] === "string"
    ? { provider: offer["provider"], model: offer["model"] }
    : null;
}
