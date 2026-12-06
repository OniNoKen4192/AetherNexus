import type { PlanetAction, PlanetRow, PlanetState, PlanetSurvey, Row, Stop, SurveyView } from "./types";

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
const string = (value: unknown): string => typeof value === "string" ? value : "";
const number = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? value : 0;

export function asSurvey(value: unknown): PlanetSurvey | null {
  const survey = record(value);
  if (survey === null) return null;
  const status = survey["status"];
  if (status !== "none" && status !== "in_flight" && status !== "charted" && status !== "rejected" && status !== "adrift") return null;
  const strings = (candidate: unknown): string[] => Array.isArray(candidate)
    ? candidate.filter((entry): entry is string => typeof entry === "string")
    : [];
  const nullableString = (candidate: unknown): string | null => typeof candidate === "string" ? candidate : null;
  return {
    status,
    voyage_id: nullableString(survey["voyage_id"]),
    tasks: strings(survey["tasks"]),
    overview_path: nullableString(survey["overview_path"]),
    findings: strings(survey["findings"]),
    kind: survey["kind"] === "check" || survey["kind"] === "concerns" ? survey["kind"] : null,
    reason: nullableString(survey["reason"]),
    ship: nullableString(survey["ship"]),
    stale: typeof survey["stale"] === "boolean" ? survey["stale"] : false,
    unrecorded: typeof survey["unrecorded"] === "boolean" ? survey["unrecorded"] : false,
    rejectionsInARow: number(survey["rejectionsInARow"]),
    overview: nullableString(survey["overview"]),
  };
}

export function surveySummary(survey: PlanetSurvey | SurveyView): string | null {
  return survey.status === "charted"
    ? `Survey ▸ ${survey.tasks.join(" · ")} (${survey.tasks.length})${survey.findings.length ? ` — ${survey.findings.length} ${survey.findings.length === 1 ? "note" : "notes"}` : ""}`
    : null;
}

export function surveySection(survey: PlanetSurvey):
  | { kind: "charted"; summary: string; tasks: string[]; overview: string; /** what the survey also noted; it stopped nothing */ notes: string[] }
  | { kind: "rejected"; heading: "Survey rejected" | "Survey raised concerns"; findings: string[] }
  | null {
  if (survey.status === "charted") {
    return {
      kind: "charted",
      summary: surveySummary(survey) as string,
      tasks: survey.tasks,
      overview: survey.overview ?? "(the overview file is gone)",
      notes: survey.findings,
    };
  }
  if (survey.status === "rejected") {
    return {
      kind: "rejected",
      heading: survey.kind === "concerns" ? "Survey raised concerns" : "Survey rejected",
      findings: survey.findings,
    };
  }
  return null;
}

export function surveyNeedsAttention(state: PlanetState): boolean {
  return state.survey.status === "adrift" || state.survey.status === "rejected";
}

export function asPlanetState(value: unknown): PlanetState | null {
  const asStop = (candidate: unknown): Stop | null => {
    const stop = record(candidate);
    if (stop === null) return null;
    const kind = stop["target_kind"];
    if (kind !== "galaxy" && kind !== "system" && kind !== "planet" && kind !== "moon") return null;
    if (typeof stop["target_id"] !== "string" || typeof stop["note"] !== "string" || typeof stop["since"] !== "string") return null;
    if (stop["task_id"] !== undefined && stop["task_id"] !== null && typeof stop["task_id"] !== "string") return null;
    return { target_kind: kind, target_id: stop["target_id"], task_id: typeof stop["task_id"] === "string" ? stop["task_id"] : null, note: stop["note"], since: stop["since"] };
  };
  const state = record(value);
  if (state === null || typeof state["line"] !== "string") return null;
  const moons = record(state["moons"]);
  const waitingOn = Array.isArray(state["waitingOn"])
    ? state["waitingOn"].flatMap((entry) => {
      const wait = record(entry);
      return wait !== null && typeof wait["stream"] === "string" && typeof wait["reason"] === "string"
        ? [{ stream: wait["stream"], reason: wait["reason"] }]
        : [];
    })
    : [];
  const reconciling = record(state["reconciling"]);
  const adrift = record(state["adrift"]);
  const readSurvey = asSurvey(state["survey"]) ?? asSurvey({ status: "none" }) as PlanetSurvey;
  const { overview: _overview, ...survey } = readSurvey;
  return {
    planetId: string(state["planetId"]),
    streamId: string(state["streamId"]),
    moons: { assigned: number(moons?.["assigned"]), settled: number(moons?.["settled"]) },
    holdsCargo: typeof state["holdsCargo"] === "boolean" ? state["holdsCargo"] : false,
    cargoUnits: number(state["cargoUnits"]),
    cargoReady: typeof state["cargoReady"] === "boolean" ? state["cargoReady"] : false,
    delivered: typeof state["delivered"] === "boolean" ? state["delivered"] : false,
    waitingOn,
    supplyDue: typeof state["supplyDue"] === "boolean" ? state["supplyDue"] : false,
    reconciling: reconciling !== null && typeof reconciling["taskId"] === "string" && typeof reconciling["files"] === "number" && Number.isFinite(reconciling["files"])
      ? { taskId: reconciling["taskId"], files: reconciling["files"] }
      : null,
    adrift: adrift !== null && typeof adrift["voyageId"] === "string" && typeof adrift["reason"] === "string" && (adrift["to"] === "hq" || adrift["to"] === "planet")
      ? { voyageId: adrift["voyageId"], reason: adrift["reason"], to: adrift["to"] }
      : null,
    stopped: asStop(state["stopped"]),
    survey,
    tasksFrom: state["tasksFrom"] === "survey" ? "survey" : "hand",
    territory: Array.isArray(state["territory"])
      ? state["territory"].filter((entry): entry is string => typeof entry === "string")
      : [],
    line: state["line"],
  };
}

export function planetActionsOf(planet: PlanetRow): PlanetAction[] {
  return Array.isArray(planet.actions)
    ? planet.actions.filter((action): action is PlanetAction => action === "transfer" || action === "supply" || action === "survey")
    : [];
}

export function groupByStage(planets: PlanetRow[]): { label: string; planets: PlanetRow[] }[] {
  const stages = new Map<number, PlanetRow[]>();
  const blocked: PlanetRow[] = [];
  for (const planet of planets) {
    if (asPlanetState(planet.state) === null) continue;
    if (typeof planet.stage === "number" && Number.isFinite(planet.stage)) {
      const group = stages.get(planet.stage) ?? [];
      group.push(planet);
      stages.set(planet.stage, group);
    } else if (planet.stage === null) {
      blocked.push(planet);
    }
  }
  const groups = [...stages.entries()]
    .sort(([left], [right]) => left - right)
    .map(([stage, grouped]) => ({ label: `Stage ${stage}`, planets: grouped }));
  if (blocked.length > 0) groups.push({ label: "Blocked", planets: blocked });
  return groups;
}

export function unstaged(planets: PlanetRow[]): PlanetRow[] {
  const grouped = new Set(groupByStage(planets).flatMap((group) => group.planets));
  return planets.filter((planet) => !grouped.has(planet));
}

export function planetCommand(action: PlanetAction, planetId: string):
  | { name: "transfer.send"; body: { planetId: string }; label: "Send transfer" }
  | { name: "supplies.send"; body: { planetId: string }; label: "Send supplies" }
  | { name: "survey.send"; body: { planetId: string }; label: "Send survey" } {
  return action === "transfer"
    ? { name: "transfer.send", body: { planetId }, label: "Send transfer" }
    : action === "supply"
      ? { name: "supplies.send", body: { planetId }, label: "Send supplies" }
      : { name: "survey.send", body: { planetId }, label: "Send survey" };
}

export function hqText(hq: unknown): string | null {
  const value = record(hq);
  if (value === null || typeof value["delivered"] !== "number" || !Number.isFinite(value["delivered"]) || typeof value["streams"] !== "number" || !Number.isFinite(value["streams"])) return null;
  return `Fleet HQ: ${value["delivered"]} of ${value["streams"]} streams delivered`;
}

export function fleetHeading(fleet: string): string {
  return fleet === "hq" ? "Fleet HQ" : fleet;
}

export function decisionTarget(decision: Row):
  | { kind: "planet"; planetId: string; systemId: string }
  | { kind: "moon"; taskId: string }
  | { kind: "system"; systemId: string } {
  const targetId = string(decision["target_id"]);
  if (decision["target_kind"] === "planet") {
    const separator = targetId.lastIndexOf("/");
    return { kind: "planet", planetId: targetId, systemId: separator < 0 ? "" : targetId.slice(0, separator) };
  }
  if (decision["target_kind"] === "system") return { kind: "system", systemId: targetId };
  return { kind: "moon", taskId: targetId };
}

export function voyagesOfMoon(voyages: Row[], moon: Row): Row[] {
  const assignmentId = moon["assignment_id"];
  return typeof assignmentId === "number"
    ? voyages.filter((voyage) => voyage["assignment_id"] === assignmentId)
    : [];
}
