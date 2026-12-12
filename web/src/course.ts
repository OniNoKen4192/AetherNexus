import type { CourseAction, CourseView } from "./types";

const zeroCounts = (): CourseView["counts"] => ({ sighted: 0, changed: 0, dropped: 0, expedition: 0 });

const emptyCourse = (): CourseView => ({
  status: "none",
  voyage_id: null,
  round: 0,
  provider: null,
  course: null,
  facts: null,
  notes: [],
  findings: [],
  unrecorded: false,
  ended: null,
  stale: null,
  dead: false,
  debrief_due: null,
  counts: zeroCounts(),
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nullableString = (value: unknown): string | null => typeof value === "string" ? value : null;

export function asCourse(value: unknown): CourseView {
  if (!isObject(value) || typeof value.status !== "string") return emptyCourse();
  const counts = isObject(value.counts) ? value.counts : {};
  return {
    status: value.status as CourseView["status"],
    voyage_id: nullableString(value.voyage_id),
    round: typeof value.round === "number" ? value.round : 0,
    provider: nullableString(value.provider),
    course: value.course === null || isObject(value.course) ? value.course as CourseView["course"] : null,
    facts: value.facts === null || isObject(value.facts) ? value.facts as CourseView["facts"] : null,
    notes: Array.isArray(value.notes) ? value.notes as string[] : [],
    findings: Array.isArray(value.findings) ? value.findings as string[] : [],
    unrecorded: typeof value.unrecorded === "boolean" ? value.unrecorded : false,
    ended: nullableString(value.ended),
    stale: nullableString(value.stale),
    dead: typeof value.dead === "boolean" ? value.dead : false,
    debrief_due: nullableString(value.debrief_due),
    counts: {
      sighted: typeof counts.sighted === "number" ? counts.sighted : 0,
      changed: typeof counts.changed === "number" ? counts.changed : 0,
      dropped: typeof counts.dropped === "number" ? counts.dropped : 0,
      expedition: typeof counts.expedition === "number" ? counts.expedition : 0,
    },
  };
}

const actionOrder: { action: CourseAction; label: string }[] = [
  { action: "plot_course", label: "Plot course…" },
  { action: "set_course", label: "Set course" },
  { action: "replot_course", label: "Plot again…" },
  { action: "discard_course", label: "Discard" },
];
const knownActions = new Set<CourseAction>(actionOrder.map(({ action }) => action));

export function courseActionsOf(snapshot: { course_actions?: unknown } | null): CourseAction[] {
  if (snapshot === null || !Array.isArray(snapshot.course_actions)) return [];
  return snapshot.course_actions.filter((action): action is CourseAction => knownActions.has(action as CourseAction));
}

export function courseButtons(actions: CourseAction[]): { action: CourseAction; label: string }[] {
  return actionOrder.filter(({ action }) => actions.includes(action));
}

export function plotCommand(text: string): { name: "course.plot"; body: { text?: string } } {
  const trimmed = text.trim();
  return { name: "course.plot", body: trimmed === "" ? {} : { text: trimmed } };
}

export function replotCommand(note: string): { name: "course.replot"; body: { note: string } } {
  return { name: "course.replot", body: { note: note.trim() } };
}

export function setCommand(): { name: "course.set"; body: {} } {
  return { name: "course.set", body: {} };
}

export function discardCommand(): { name: "course.discard"; body: {} } {
  return { name: "course.discard", body: {} };
}

export function courseSummary(view: CourseView): string {
  if (view.course === null) return "";
  const parts: string[] = [];
  if (view.counts.sighted > 0) parts.push(`${view.counts.sighted} new prospect${view.counts.sighted === 1 ? "" : "s"}`);
  if (view.counts.changed > 0) parts.push(`${view.counts.changed} changed`);
  if (view.counts.dropped > 0) parts.push(`${view.counts.dropped} dropped`);
  if (view.counts.expedition > 0) parts.push(`an expedition of ${view.counts.expedition}`);
  return parts.length === 0 ? "nothing changes" : parts.join(", ");
}

export function courseText(view: CourseView): string {
  if (view.course === null) return "";
  const sections: string[] = [];
  if (view.facts !== null) {
    const lines = [`Expedition ${view.facts.expedition_id} set out ${view.facts.set_out.slice(0, 10)} and returned ${view.facts.returned.slice(0, 10)}.`];
    for (const prospect of view.facts.prospects) {
      if (prospect.outcome === "put_back") {
        lines.push(`${prospect.title} (${prospect.id}) was put back: ${prospect.note}`);
      } else {
        const shakedown = prospect.shakedown === "passed"
          ? "the shakedown passed"
          : "the shakedown had findings overruled by the owner";
        // The same words as the server's own text of the facts (factsText), overruled findings included.
        const overruled = prospect.overruled.map((finding) => ` Overruled finding: ${finding.finding}. Note: ${finding.note}.`).join("");
        lines.push(`${prospect.title} (${prospect.id}) landed ${prospect.landed.slice(0, 10)}; ${shakedown};${overruled} ${prospect.notes} notes.`);
      }
    }
    for (const split of view.facts.splits) lines.push(`${split.title} (${split.sighted}) split from ${split.from}.`);
    for (const tokens of view.facts.tokens) lines.push(`${tokens.provider}: ${tokens.input} input tokens, ${tokens.output} output tokens.`);
    sections.push(lines.join("\n"));
  }
  if (view.course.debrief !== "") sections.push(`Debrief\n${view.course.debrief}`);
  if (view.course.overview !== "") sections.push(`Overview\n${view.course.overview}`);
  for (const sector of view.course.sectors) sections.push(`Sector ${sector.id}: ${sector.title} — ${sector.goal}`);
  for (const prospect of view.course.prospects) {
    const lines = [`Prospect ${prospect.id}: ${prospect.title}`];
    if (prospect.purpose !== "") lines.push(prospect.purpose);
    if (Object.hasOwn(prospect, "sector")) lines.push(`Sector: ${prospect.sector === null ? "none" : prospect.sector}`);
    if (Object.hasOwn(prospect, "buildsOn")) lines.push(`Builds on: ${prospect.buildsOn?.length === 0 ? "none" : prospect.buildsOn?.join(", ")}`);
    sections.push(lines.join("\n"));
  }
  if (view.course.drops.length > 0) sections.push(`Drop: ${view.course.drops.join(", ")}`);
  if (view.course.order.length > 0) sections.push(`Order: ${view.course.order.join(", ")}`);
  if (view.course.expedition !== null) {
    sections.push(`Expedition: ${view.course.expedition.prospects.join(", ")}\nWhy: ${view.course.expedition.why}`);
  }
  if (view.notes.length > 0) sections.push(`The orchestrator also noted:\n${view.notes.map((note) => `- ${note}`).join("\n")}`);
  return sections.join("\n\n");
}

/** The id of the galaxy's pending main-tree question (a plotted course kept back until the owner answers), or null. */
export function courseTreeQuestion(decisions: unknown): number | null {
  if (!Array.isArray(decisions)) return null;
  for (const row of decisions) {
    if (typeof row !== "object" || row === null) continue;
    const decision = row as Record<string, unknown>;
    if (decision["kind"] !== "main_tree_changed" || decision["target_kind"] !== "galaxy") continue;
    const id = decision["id"];
    if (typeof id === "number" && Number.isFinite(id)) return id;
  }
  return null;
}
