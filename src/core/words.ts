/**
 * The words a person reads for stored identifiers. The log, the database and `--json` keep the stored words;
 * the terminal and every message the server writes for a person use these. The Bridge has its own copy
 * (web/src/labels.ts, compiled without this file); tests/words-parity.test.mjs keeps the two in step.
 */

const MOON_WORDS: Record<string, string> = {
  emitted: "awaiting delivery",
  gated: "cleared for launch",
  implementing: "in flight",
  audited: "awaiting customs",
  reviewing: "in customs",
  merged: "docked",
  delivery_cancelled: "delivery cancelled",
  awaiting_pickup: "cargo awaiting pickup",
};

const VOYAGE_WORDS: Record<string, string> = {
  working: "in flight",
  cleared: "cleared customs",
  superseded: "stood down",
};

const SHIP_WORDS: Record<string, string> = {
  idle: "in port",
  assigned: "on a voyage",
};

const ROLE_WORDS: Record<string, string> = {
  implement: "delivery",
  review: "customs",
  carry: "transfer",
  plan: "survey",
  shakedown: "shakedown",
  course: "course",
};

const REASON_WORDS: Record<string, string> = {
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
};

const PROSPECT_WORDS: Record<string, string> = {
  sighted: "on the frontier",
  in_expedition: "in the expedition",
  opened: "open",
  landed: "landed",
  dropped: "dropped",
};

const EXPEDITION_WORDS: Record<string, string> = {
  out: "out",
  returned: "returned",
};

const plain = (value: unknown): string => (value === null || value === undefined ? "-" : String(value).replaceAll("_", " "));
const word = (words: Record<string, string>, value: unknown): string => words[String(value)] ?? plain(value);

export const moonStatusWord = (status: unknown): string => word(MOON_WORDS, status);

/** "docked" means one thing: cargo was taken in at its destination. A customs, survey or map voyage carries none, so when it is back it has "returned". */
export const voyageStatusWord = (status: unknown, role: unknown): string =>
  status === "docked" && (role === "review" || role === "plan" || role === "map" || role === "shakedown" || role === "course") ? "returned" : word(VOYAGE_WORDS, status);

export const shipStatusWord = (status: unknown): string => word(SHIP_WORDS, status);
export const roleWord = (role: unknown): string => word(ROLE_WORDS, role);
/** A park reason or a decision kind. One typed by a person has no underscores and is shown as typed. */
export const reasonWord = (reason: unknown): string => word(REASON_WORDS, reason);

/** A line that starts with a stored reason ("backend_failure", "rate_limited: …"): the reason in words, the rest as it is. */
export const reasonLine = (text: string): string => text.replace(/^[a-z]+(?:_[a-z]+)+(?=$|:)/, (stored) => reasonWord(stored));

/** A prospect's state as the reads give it (`prospectState`). */
export const prospectStateWord = (state: unknown): string => word(PROSPECT_WORDS, state);
export const expeditionStatusWord = (status: unknown): string => word(EXPEDITION_WORDS, status);

export const WORDS = { moon: MOON_WORDS, voyage: VOYAGE_WORDS, ship: SHIP_WORDS, role: ROLE_WORDS, reason: REASON_WORDS, prospect: PROSPECT_WORDS, expedition: EXPEDITION_WORDS };
