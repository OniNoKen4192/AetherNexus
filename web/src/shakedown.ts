import type { Finding, LandingView, ShakedownView, SuiteView, SystemAction } from "./types";

const statuses: ShakedownView["status"][] = [
  "none", "ready", "taking_in", "suite", "reading", "passed", "problems", "suite_failed",
  "galaxy_conflict", "rejected", "failed",
];
const landingStatuses: LandingView["status"][] = ["none", "awaiting_merge", "landed"];
const actions: SystemAction[] = ["shakedown", "land", "land_anyway", "check_landing"];
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
const string = (value: unknown): string => typeof value === "string" ? value : "";
const nullableString = (value: unknown): string | null => typeof value === "string" ? value : null;
const strings = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((entry): entry is string => typeof entry === "string")
  : [];
const number = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? value : 0;
const nullableNumber = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

function asFinding(value: unknown): Finding | null {
  const finding = record(value);
  if (finding === null) return null;
  const severity = finding["severity"] === "blocking" || finding["severity"] === "note" ? finding["severity"] : null;
  return {
    n: number(finding["n"]), severity, title: string(finding["title"]), where: strings(finding["where"]),
    what: string(finding["what"]), implications: string(finding["implications"]),
    waysForward: strings(finding["waysForward"]), recommended: string(finding["recommended"]),
  };
}

function findings(value: unknown): Finding[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const finding = asFinding(entry);
    return finding === null ? [] : [finding];
  });
}

function asSuite(value: unknown): SuiteView | null {
  const suite = record(value);
  return suite === null ? null : {
    passed: suite["passed"] === true, exit_code: nullableNumber(suite["exit_code"]),
    duration_ms: number(suite["duration_ms"]), timed_out: suite["timed_out"] === true,
    command: string(suite["command"]), tail: string(suite["tail"]),
  };
}

export function asShakedown(value: unknown): ShakedownView | null {
  const view = record(value);
  if (view === null || !statuses.includes(view["status"] as ShakedownView["status"])) return null;
  const conflicts = Array.isArray(view["conflict"]) ? view["conflict"].flatMap((entry) => {
    const conflict = record(entry);
    return conflict === null ? [] : [{ path: string(conflict["path"]), kind: string(conflict["kind"]) }];
  }) : [];
  return {
    status: view["status"] as ShakedownView["status"], stale: view["stale"] === true, round: number(view["round"]),
    hq_sha: nullableString(view["hq_sha"]), galaxy_sha: nullableString(view["galaxy_sha"]), suite: asSuite(view["suite"]),
    overview: string(view["overview"]), findings: findings(view["findings"]), check_findings: strings(view["check_findings"]),
    conflict: conflicts, reason: nullableString(view["reason"]), provider: nullableString(view["provider"]),
    voyage_id: nullableString(view["voyage_id"]), owner_pid: nullableNumber(view["owner_pid"]),
    started_ts: nullableString(view["started_ts"]), refusal: nullableString(view["refusal"]),
  };
}

export function asLanding(value: unknown): LandingView {
  const landing = record(value);
  const status = landing !== null && landingStatuses.includes(landing["status"] as LandingView["status"])
    ? landing["status"] as LandingView["status"] : "none";
  const via = landing?.["via"] === "merge" || landing?.["via"] === "pull_request" ? landing["via"] : null;
  return {
    status, via, url: nullableString(landing?.["url"]), number: nullableNumber(landing?.["number"]),
    landed_ts: nullableString(landing?.["landed_ts"]), overruled: findings(landing?.["overruled"]),
    note: nullableString(landing?.["note"]),
  };
}

export function systemActionsOf(system: Record<string, unknown>): SystemAction[] {
  return Array.isArray(system["system_actions"])
    ? system["system_actions"].filter((action): action is SystemAction => actions.includes(action as SystemAction))
    : [];
}

export function shakedownButtons(system: Record<string, unknown>): {
  run: "Run shakedown" | "Run again" | null; land: "Land in the galaxy" | null;
  landAnyway: "Land anyway…" | null; check: "Check the pull request" | null;
} {
  const offered = systemActionsOf(system);
  const view = asShakedown(system["shakedown"]);
  return {
    run: offered.includes("shakedown") ? view === null || view.status === "none" || view.status === "ready" ? "Run shakedown" : "Run again" : null,
    land: offered.includes("land") ? "Land in the galaxy" : null,
    landAnyway: offered.includes("land_anyway") ? "Land anyway…" : null,
    check: offered.includes("check_landing") ? "Check the pull request" : null,
  };
}

export function shakedownCommand(action: SystemAction, systemId: string, note?: string): { name: string; body: Record<string, unknown> } {
  if (action === "shakedown") return { name: "shakedown.run", body: { systemId } };
  if (action === "land_anyway") return { name: "system.land", body: { systemId, overrule: true, note: note?.trim() ?? "" } };
  return { name: "system.land", body: { systemId } };
}

export function suiteSummary(view: ShakedownView): string | null {
  if (view.suite === null) return null;
  const seconds = Math.max(1, Math.round(view.suite.duration_ms / 1000));
  if (view.suite.timed_out) return `suite timed out after ${seconds} s`;
  if (view.suite.passed) return `suite passed in ${seconds} s`;
  return `suite failed in ${seconds} s ${view.suite.exit_code === null ? "(no exit code)" : `(exit ${view.suite.exit_code})`}`;
}

export function findingRows(view: ShakedownView): {
  n: number; severity: "blocking" | "note"; title: string; where: string; what: string;
  implications: string; waysForward: string[]; recommended: string;
}[] {
  return view.findings.map((finding) => ({
    ...finding, severity: finding.severity === "blocking" ? "blocking" as const : "note" as const,
    where: finding.where.join(", "),
  })).sort((left, right) => left.severity === right.severity
    ? left.n - right.n : left.severity === "blocking" ? -1 : 1);
}

export function shakedownTrouble(view: ShakedownView): { heading: string; items: string[] } | null {
  if (view.status === "rejected") return { heading: "The shakedown's reply was rejected:", items: view.check_findings };
  if (view.status === "galaxy_conflict") return { heading: "The galaxy conflicts with Fleet HQ:", items: view.conflict.map((item) => `${item.path} (${item.kind.replace(/_/g, " ")})`) };
  if (view.status === "failed") return { heading: "The shakedown failed:", items: view.reason === null ? [] : [view.reason.replaceAll("_", " ")] };
  return null;
}

export function shakedownNeedsAttention(view: ShakedownView, landing: LandingView): boolean {
  if (landing.status === "landed") return false;
  if (landing.status === "awaiting_merge") return true;
  if (["problems", "suite_failed", "galaxy_conflict", "rejected", "failed"].includes(view.status)) return true;
  return view.status === "passed" && !view.stale;
}

export function landingNote(landing: LandingView): string | null {
  if (landing.status === "none") return null;
  if (landing.status === "awaiting_merge") return landing.url === null ? "awaiting merge" : `awaiting merge: ${landing.url}`;
  const date = landing.landed_ts?.split("T", 1)[0] ?? "";
  let note = `landed${date === "" ? "" : ` ${date}`}${landing.via === "pull_request" ? " by pull request" : ""}`;
  if (landing.overruled.length > 0) {
    const count = landing.overruled.length;
    note += `, ${count} ${count === 1 ? "finding" : "findings"} overruled${landing.note === null ? "" : `: ${landing.note}`}`;
  }
  return note;
}
