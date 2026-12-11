export type Role = "implement" | "review" | "plan" | "map" | "shakedown" | "course";
export type AgentEventKind = "text" | "tool_use" | "tool_result" | "file_changed" | "usage" | "fuel" | "done" | "error";
export type ErrorClass = "rate_limited" | "capacity" | "backend_failure" | "unknown";
export type ImplementReport = { status: "IMPLEMENTED" | "IMPLEMENTED_WITH_DEVIATIONS" | "BLOCKED" | "BACKEND_FAILURE" | "RATE_LIMITED"; files_changed?: string[]; test_output?: string; deviations?: string; blocked_reason?: string; raw: string };
export type ReviewReport = { verdict: "APPROVE" | "FIX" | "REJECT"; reasoning: string; delta_spec?: string; raw: string };
export type SurveyReport = { status: "CHARTED" | "CONCERNS" | null; raw: string };
export type MapReport = { status: "DRAWN" | "QUESTIONS" | null; raw: string };
export type ShakedownReport = { status: "PASSED" | "PROBLEMS" | null; raw: string };
/** A course is read whole by the server (`parseCourse`): the adapter hands the reply over as it came. */
export type CourseReport = { raw: string };
export type AgentEvent =
  | { kind: "text"; ts: string; data: { text: string } }
  | { kind: "tool_use"; ts: string; data: { name: string; input: unknown; id?: string } }
  | { kind: "tool_result"; ts: string; data: { id?: string; ok: boolean; output?: string } }
  | { kind: "file_changed"; ts: string; data: { path: string } }
  | { kind: "usage"; ts: string; data: { input_tokens?: number; output_tokens?: number; cost_usd?: number } }
  | { kind: "fuel"; ts: string; data: { window: string; used: number; resets_at?: string; model_family?: string } }
  | { kind: "done"; ts: string; data: { report: ImplementReport | ReviewReport | SurveyReport | MapReport | ShakedownReport | CourseReport; session_id?: string } }
  | { kind: "error"; ts: string; data: { classification: ErrorClass; message: string; raw?: unknown; resets_at?: string; model_family?: string } };
export type Job = { voyageId: string; role: Role; specPath: string; specText: string; prompt: string; round: number; deltaSpec?: string; auditJson?: string; previousSessionId?: string; model?: string };
export type DispatchCtx = { cwd: string; touch: string[]; timeoutMs: number; signal: AbortSignal };
export type TextCompletion = (prompt: string, options: { model: string; signal: AbortSignal }) => Promise<string>;
export interface ProviderAdapter {
  readonly id: string; readonly roles: Role[];
  dispatch(job: Job, ctx: DispatchCtx): AsyncIterable<AgentEvent>;
  classify(err: unknown): ErrorClass;
  /** A single turn with no tools or project context. */
  completeText?: TextCompletion;
}

const STATUSES: ImplementReport["status"][] = ["IMPLEMENTED", "IMPLEMENTED_WITH_DEVIATIONS", "BLOCKED", "BACKEND_FAILURE", "RATE_LIMITED"];

function field(text: string, name: string): string | undefined {
  const v = text.match(new RegExp(`^${name}:[ \t]*(.*)$`, "m"))?.[1]?.trim();
  return v ? v : undefined;
}

export function parseImplementReport(text: string): ImplementReport {
  const s = text.match(/^STATUS:\s*(\w+)/m)?.[1] as ImplementReport["status"] | undefined;
  const report: ImplementReport = { status: s && STATUSES.includes(s) ? s : "BACKEND_FAILURE", raw: text };
  const files = field(text, "FILES_CHANGED");
  if (files) report.files_changed = files.split(",").map((f) => f.split(/\s+[—-]\s+/)[0]!.trim()).filter(Boolean);
  const t = field(text, "TEST_OUTPUT"); if (t) report.test_output = t;
  const d = field(text, "DEVIATIONS"); if (d) report.deviations = d;
  const b = field(text, "BLOCKED_REASON"); if (b) report.blocked_reason = b;
  return report;
}

export function parseReviewReport(text: string): ReviewReport {
  const m = text.match(/VERDICT:\s*(APPROVE|FIX|REJECT)\b/);
  if (!m) return { verdict: "FIX", reasoning: "no verdict line in report", raw: text };
  const verdict = m[1] as ReviewReport["verdict"];
  const after = text.slice((m.index ?? 0) + m[0].length);
  // Everything after a "DELTA SPEC:" line (or the text following the label on that line) is the delta; before it, reasoning.
  const d = /^[ \t]*DELTA SPEC:[ \t]*/m.exec(after);
  if (!d) return { verdict, reasoning: after.trim(), raw: text };
  const delta = after.slice(d.index + d[0].length).trim();
  return { verdict, reasoning: after.slice(0, d.index).trim(), ...(delta ? { delta_spec: delta } : {}), raw: text };
}

/** The status of a survey reply: the first line that is exactly `SURVEY: CHARTED` or `SURVEY: CONCERNS`
 *  (spaces or tabs allowed after the colon and at the line end; CRLF counts as a line end). None -> null.
 *  `raw` is the input, unchanged. */
export function parseSurveyReport(text: string): SurveyReport {
  const status = /^SURVEY:[ \t]*(CHARTED|CONCERNS)[ \t]*\r?$/m.exec(text)?.[1] as SurveyReport["status"] | undefined;
  return { status: status ?? null, raw: text };
}

/** The status of a map reply: the first line that is exactly `MAP: DRAWN` or `MAP: QUESTIONS` (spaces or tabs allowed
 *  after the colon and at the line end; CRLF counts as a line end). None -> null. `raw` is the input, unchanged. */
export function parseMapReport(text: string): MapReport {
  const status = /^MAP:[ \t]*(DRAWN|QUESTIONS)[ \t]*\r?$/m.exec(text)?.[1] as MapReport["status"] | undefined;
  return { status: status ?? null, raw: text };
}

/** The status of a shakedown reply: the first line that is exactly `SHAKEDOWN: PASSED` or `SHAKEDOWN: PROBLEMS` (spaces or
 *  tabs allowed after the colon and at the line end; CRLF counts as a line end). None -> null. `raw` is the input, unchanged. */
export function parseShakedownReport(text: string): ShakedownReport {
  const status = /^SHAKEDOWN:[ \t]*(PASSED|PROBLEMS)[ \t]*\r?$/m.exec(text)?.[1] as ShakedownReport["status"] | undefined;
  return { status: status ?? null, raw: text };
}

/** A course reply: `raw` is the input, unchanged. The status line and everything else are the server's to read. */
export function parseCourseReport(text: string): CourseReport {
  return { raw: text };
}
