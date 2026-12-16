import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { append, appendAll, rowToEvent, type NexusEvent } from "../../db/events.js";
import type { AgentEvent, SurveyReport } from "../../providers/adapter.js";
import { pipelineAllowlist } from "../../validate/gate.js";
import { normalizePath } from "../../validate/match.js";
import { parseSurvey, planCheck, type ParsedSurvey } from "../../validate/plan-check.js";
import { specBody } from "../../validate/spec.js";
import { planetParkEvents, promptPath, recordTreeWrite, refuseIfAtCap, refuseIfSkyFull, renderPrompt, runVoyage } from "../dispatch.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { chooseProvider } from "../limiter/limiter.js";
import { pidAlive } from "../lock.js";
import { assignMoon } from "./assign.js";
import { planetState } from "./planets.js";
import { pendingPlanetTree, setSurveyAside, surveyView } from "./survey-state.js";
import { otherTerritories } from "./territory.js";
import { refuseIfAwaitingMerge } from "./landed.js";
import { stopCovering, stopMessage } from "./traffic.js";
import { viaOf, type Via } from "./via.js";

/**
 * A survey ship reads a planet's code and comes back with the task specs for its stream. It flies read-only and its
 * reply is text; the server checks that text (the plan check) and only then writes anything: the spec files and an
 * overview, uncommitted, then one moon per task, then `planet.surveyed`. A reply that does not pass writes nothing and is
 * recorded as `survey.rejected`. A planet is surveyed once.
 */

export type SurveyResult =
  | { outcome: "charted"; voyageId: string; tasks: string[]; overviewPath: string; /** false when a record cut short was finished and no ship flew */ flew: boolean;
      /** what a charted survey also said under CONCERNS: kept for the owner, it stops nothing */ notes?: string[] }
  | { outcome: "rejected"; voyageId: string; kind: "check" | "concerns"; findings: string[]; /** a decision was opened on the planet */ decision: boolean }
  /** The survey is back, but the main tree changed while it flew: nothing is recorded until the owner has answered. */
  | { outcome: "tree_question"; voyageId: string; decisionId: number }
  | { outcome: "out_of_fuel" | "recalled" | "adrift"; voyageId: string; reason: string };

type PlanetRow = {
  id: string; system_id: string; name: string; body_status: string; stream_id: string | null; mission: string | null;
  territory: string | null; depends_on: string | null; provides: string | null; worktree: string | null; branch: string | null; surveyed_event_id: number | null;
};
type VoyageRow = { id: string; ship_id: string; planet_id: string | null; role: string; status: string; report: string | null };
type MoonRow = { id: string; planet_id: string; task_id: string | null };
type DecisionRow = { id: number; kind: string; target_kind: string; target_id: string; reasoning: string | null; status: string };
type Scope = { system_id: string; planet_id: string };

const TEMPLATE_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "templates", "TEMPLATE.md");
const TREE_FINDING = "main tree changed during the survey";

function list(value: string | null): string[] {
  try { const v: unknown = JSON.parse(value ?? "[]"); return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []; }
  catch { return []; }
}
const eol = (text: string): string => text.replace(/\r\n?/g, "\n");
const folder = (dir: string): string => normalizePath(path.normalize(dir)).replace(/\/+$/, "");

function loadPlanet(g: Galaxy, planetId: string): PlanetRow & { stream_id: string } {
  const planet = g.db.get<PlanetRow>("planets.byId", { id: planetId });
  if (!planet) throw new Refusal(`planet '${planetId}' does not exist`);
  if (planet.body_status === "barren" || !planet.stream_id) throw new Refusal(`planet '${planet.name}' has no stream assigned`);
  return planet as PlanetRow & { stream_id: string };
}
const planVoyages = (g: Galaxy, planetId: string): VoyageRow[] => g.db.all<VoyageRow>("voyages.planByPlanet", { planet_id: planetId });
const rejections = (g: Galaxy, planetId: string) => g.db.all("events.kindByPlanet", { kind: "survey.rejected", planet_id: planetId }).map(rowToEvent);
const treeQuestion = (planet: PlanetRow, id: number): string =>
  `planet ${planet.name} has an unanswered main-tree question (decision ${id}) — answer it first: nexus decision answer ${id} --mine | --not-mine`;

/** Why no survey can be sent to this planet right now, in the owner's words; null when one can. */
export function surveyRefusal(g: Galaxy, planetId: string): string | null {
  const planet = g.db.get<PlanetRow>("planets.byId", { id: planetId });
  if (!planet) return `planet '${planetId}' does not exist`;
  if (planet.body_status === "barren" || !planet.stream_id) return `planet '${planet.name}' has no stream assigned`;
  if (g.db.get<{ status: string }>("systems.byId", { id: planet.system_id })?.status === "landed") return `system ${planet.system_id} has landed`;
  try { refuseIfAwaitingMerge(g, planet.system_id); } catch (error) { if (error instanceof Refusal) return error.message; throw error; }
  const stop = stopCovering(g, { systemId: planet.system_id, planetId });
  if (stop) return stopMessage(g, stop);
  const view = surveyView(g, planetId);
  if (view.status === "in_flight") return `a survey of planet ${planet.name} is already in flight (${view.voyage_id})`;
  if (view.status === "charted") return `planet ${planet.name} has been surveyed — its tasks are ${view.tasks.join(", ")}`;
  const assigned = g.db.all<MoonRow>("moons.byPlanet", { planet_id: planetId }).filter((m) => m.task_id !== null);
  if (assigned.length > 0) return `planet ${planet.name} already has moons assigned (${assigned.map((m) => m.task_id).join(", ")})`;
  if (list(planet.territory).length === 0) return `planet ${planet.name} has no territory — a survey needs one (nexus planet amend --territory)`;
  const state = planetState(g, planetId);
  if (state.waitingOn.length > 0) return `the dependencies of planet ${planet.name} have not arrived: stream ${state.waitingOn.map((w) => w.stream).join(", ")}`;
  if (state.supplyDue) return `planet ${planet.name} is waiting for supplies from Fleet HQ`;
  const tree = pendingPlanetTree(g, planetId);
  if (tree) return treeQuestion(planet, tree.id);
  return streamClash(g, planet.system_id, planet.stream_id);
}

/**
 * Why a survey of a stream with this id could not record what it charts: a task or a spec file already carries a name it
 * would use, or its overview file is there. Null when nothing clashes. It needs no planet, so a map is checked with it
 * before any planet exists.
 */
export function streamClash(g: Galaxy, systemId: string, streamId: string): string | null {
  // Task ids are unique across the galaxy and a spec file is named after its task: a clash is refused before any fuel is spent.
  // A survey of stream a charts a.<nn>, so only a name with a digit right after the prefix can clash: a.b.01 is stream a.b's.
  const prefix = `${streamId}.`;
  const numbered = (name: string): boolean => name.toLowerCase().startsWith(prefix.toLowerCase()) && /^\d/.test(name.slice(prefix.length));
  const clash = g.db.all<{ task_id: string }>("moons.taskIdsWithPrefix", { prefix }).find((row) => numbered(row.task_id));
  if (clash) return `task '${clash.task_id}' already exists — a survey of stream ${streamId} would chart ids that start with '${prefix}'`;
  let names: string[] = [];
  try { names = fs.readdirSync(g.paths.specs); } catch { /* no tasks folder yet: nothing can clash */ }
  const file = names.sort().find(numbered);
  if (file) return `'${folder(g.config.pipeline.tasks_dir)}/${file}' already exists in the tasks folder — a survey of stream ${streamId} would write specs whose names start with '${prefix}'`;
  // The same for the overview: found only after the flight, it would cost a survey whose record is then refused.
  const overview = `${folder(g.config.pipeline.plans_dir)}/${systemId}-${streamId}.md`;
  if (fs.existsSync(path.join(g.repoRoot, overview))) return `'${overview}' already exists — a survey of stream ${streamId} would write its overview there: move or delete that file first`;
  return null;
}

/** The spec form a survey ship is shown: the template block of templates/TEMPLATE.md. */
function specTemplate(): string {
  const text = eol(fs.readFileSync(TEMPLATE_PATH, "utf8"));
  const from = text.indexOf("## The Template"); const to = text.indexOf("## Planner Emission Rules");
  const part = text.slice(from < 0 ? 0 : from, to < 0 ? undefined : to);
  return (/^````markdown\n([\s\S]*?)\n````[ \t]*$/m.exec(part)?.[1] ?? part).trim().replaceAll(".lanes/config.json", ".nexus/config.json");
}

function surveyPrompt(g: Galaxy, planet: PlanetRow & { stream_id: string }, previous: string[]): string {
  const depends = list(planet.depends_on).map((stream) => {
    const upstream = g.db.get<PlanetRow>("planets.byStream", { system_id: planet.system_id, stream_id: stream });
    const mission = `- ${stream}: ${upstream?.mission || "(no mission recorded)"}`;
    return upstream?.provides
      ? `${mission}\n  Provides:\n${upstream.provides.split("\n").map((line) => `    ${line}`).join("\n")}`
      : mission;
  });
  const implement = g.config.roles.implement[0];
  const tiers = (implement ? g.config.providers[implement]?.tiers : undefined) ?? [];
  const exclusions = [...new Set([...pipelineAllowlist(g.config.pipeline), ...g.config.routing.security_routed, ...g.config.routing.do_not_touch])];
  const commandPrefix = g.config.project.command_prefix;
  return renderPrompt(promptPath("plan.md"), {
    stream_id: planet.stream_id,
    mission: planet.mission || "(no mission recorded)",
    territory: list(planet.territory).map((glob) => `- ${glob}`).join("\n"),
    depends_on: depends.length ? depends.join("\n") : "none",
    provides: planet.provides ?? "nothing was specified",
    max_tasks: String(g.config.planning.max_tasks),
    tiers: tiers.length
      ? `one of ${tiers.map((t) => `\`${t}\``).join(", ")} (best first; the cheapest that can do the task well). Never \`keep\`.`
      : "this project has no tiers: leave the Model hint line out of every spec.",
    exclusions: exclusions.map((entry) => `- ${entry}`).join("\n"),
    spec_template: specTemplate(),
    previous_findings: previous.length ? `## Your last survey was rejected\n\nYour last survey was rejected for:\n${previous.map((f) => `- ${f}`).join("\n")}\n\nThis survey must not repeat any of them.\n` : "",
    test_command: `${commandPrefix}${commandPrefix ? " " : ""}${g.config.commands.test}`,
    acceptance_runner: `${commandPrefix}${commandPrefix ? " " : ""}${g.config.commands.acceptance_runner}`,
  });
}

export async function sendSurvey(g: Galaxy, input: {
  planetId: string; provider?: string; override?: boolean; surveyScript?: string;
  onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; onLaunched?: (voyageId: string) => void;
  timeoutMs?: number; recallPollMs?: number; via?: Via;
}): Promise<SurveyResult> {
  const { planetId } = input;
  const planet = loadPlanet(g, planetId);
  let view = surveyView(g, planetId);

  // A survey that came back and was never fully recorded (the process died in between) is finished from its stored reply.
  // Nothing flies: no ship, no provider, no limiter. It is finishing what had begun, so a ground stop does not refuse it.
  if (view.unrecorded && view.status !== "in_flight") {
    const tree = pendingPlanetTree(g, planetId);
    if (tree) throw new Refusal(treeQuestion(planet, tree.id));
    const back = planVoyages(g, planetId).filter((v) => v.status === "docked").at(-1)!;
    return recordSurvey(g, planetId, back.id);
  }
  // A survey ship whose process died is set adrift first; this send is then the reply to it.
  if (view.status === "in_flight" && view.stale) { parkStaleSurvey(g, { planetId }); view = surveyView(g, planetId); }

  const refusal = surveyRefusal(g, planetId);
  if (refusal) {
    const stop = stopCovering(g, { systemId: planet.system_id, planetId });
    throw new Refusal(refusal, stop ? { stop } : undefined);
  }

  // A survey starts new work: a low pool holds it as it holds a delivery, and it never flies a cheaper model.
  const choice = chooseProvider(g, {
    role: "plan", tier: null, mayRefuel: false,
    ...(input.provider !== undefined ? { requested: input.provider } : {}), override: input.override === true,
  });
  if (choice.kind === "held") {
    const reset = choice.until ? `, resets ${choice.until}` : "";
    throw new Refusal(`planet ${planet.name} is waiting on ${choice.provider} fuel (${choice.reason})${reset}`, {
      provider: choice.provider, reason: choice.reason, until: choice.until ?? null, can_refuel: null,
    });
  }
  if (choice.kind === "none") throw new Refusal(choice.message);
  const provider = choice.provider;
  if (!g.adapters[provider]) throw new Refusal(`provider '${provider}' is not configured`);
  refuseIfAtCap(g, provider);
  refuseIfSkyFull(g);

  // The frontier model of the provider: its first tier, through its models map. With no tiers the adapter's default flies.
  const tier = g.config.providers[provider]?.tiers?.[0];
  const model = tier ? g.config.providers[provider]?.models?.[tier] : undefined;

  // The ship reads the planet's own checkout: its branch, with everything the streams it depends on have supplied.
  if (!planet.worktree || !planet.branch) throw new Refusal(`planet '${planet.name}' has no branch`);
  const worktree = path.resolve(g.repoRoot, planet.worktree);
  g.git.worktreeAdd(worktree, planet.branch, g.git.revParse(planet.branch));   // recreated if it was deleted by hand

  const previous = view.status === "rejected" && view.kind === "check" ? view.findings : [];
  let prompt = surveyPrompt(g, planet, previous);
  if (input.surveyScript) { const at = prompt.indexOf("\n"); prompt = `${prompt.slice(0, at)}\nFAKE-SCRIPT: ${input.surveyScript}${prompt.slice(at)}`; }
  const scope: Scope = { system_id: planet.system_id, planet_id: planetId };
  if (choice.reroutedFrom) {
    append(g.db, { kind: "limiter.rerouted", ...scope, payload: { planet_id: planetId, from: choice.reroutedFrom.provider, to: provider, reason: choice.reroutedFrom.reason } });
  }

  const outcome = await runVoyage(g, {
    role: "plan", planetId, provider, worktree, touch: [], ...(model ? { model } : {}),
    ...(input.onEvent ? { onEvent: input.onEvent } : {}), ...(input.signal ? { signal: input.signal } : {}), ...(input.onLaunched ? { onLaunched: input.onLaunched } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}), ...(input.recallPollMs !== undefined ? { recallPollMs: input.recallPollMs } : {}),
    job: { role: "plan", specPath: "", specText: "", prompt, round: planVoyages(g, planetId).length + 1 },
    // Under the write lock: the planet may still be surveyed (two senders cannot both fly), a parked survey ship is
    // superseded, and the decisions this send answers are resolved.
    beforeLaunch: () => {
      const again = surveyRefusal(g, planetId);
      if (again) throw new Refusal(again);
      return setSurveyAside(g, planetId, scope, "resent", viaOf(input));
    },
  });

  if (!outcome.done) {
    const reason = outcome.parkReason ?? "backend_failure";
    if (reason === "recalled" || reason === "out_of_fuel") return { outcome: reason, voyageId: outcome.voyageId, reason };
    return { outcome: "adrift", voyageId: outcome.voyageId, reason };
  }
  // The main tree changed while the ship flew: its reply is kept on the voyage and recorded once the owner has answered.
  const tree = pendingPlanetTree(g, planetId);
  if (tree) return { outcome: "tree_question", voyageId: outcome.voyageId, decisionId: tree.id };
  const recorded = recordSurvey(g, planetId, outcome.voyageId);
  return recorded.outcome === "charted" ? { ...recorded, flew: true } : recorded;
}

/** The rejection already on record for this voyage, if any. */
function rejectedFor(g: Galaxy, planetId: string, voyageId: string): SurveyResult | null {
  const ev = rejections(g, planetId).find((e) => e.payload["voyage_id"] === voyageId);
  return ev ? { outcome: "rejected", voyageId, kind: ev.payload["kind"] as "check" | "concerns", findings: ev.payload["findings"] as string[], decision: false } : null;
}

/**
 * One transaction: the rejection and, when the owner must look, the decision (concerns at once; check findings the second
 * time in a row). Written once however often it is called. `also` is written with it (the answer to a tree question).
 */
function rejectSurvey(g: Galaxy, planet: PlanetRow, voyageId: string, kind: "check" | "concerns", findings: string[], also: NexusEvent[] = []): SurveyResult {
  const scope: Scope = { system_id: planet.system_id, planet_id: planet.id };
  let decision = false; let written = false;
  appendAll(g.db, () => {
    if (rejectedFor(g, planet.id, voyageId)) return [];
    written = true;
    const row = surveyView(g, planet.id).rejectionsInARow;
    const events: NexusEvent[] = [{ kind: "survey.rejected", ...scope, voyage_id: voyageId, payload: { voyage_id: voyageId, kind, findings } }];
    if (kind === "concerns") {
      decision = true;
      events.push({ kind: "decision.opened", ...scope, payload: { kind: "territory_concern", target_kind: "planet", target_id: planet.id,
        reasoning: `the survey of planet ${planet.name} came back with concerns — the mission does not fit the territory: ${findings.join("; ")}. Amend the planet (nexus planet amend) and send the survey again; sending it again is the reply.` } });
    } else if (row >= 1) {
      decision = true;
      events.push({ kind: "decision.opened", ...scope, payload: { kind: "survey_rejected", target_kind: "planet", target_id: planet.id,
        reasoning: `two surveys of planet ${planet.name} in a row were turned away at the plan check: ${findings.join("; ")}. Sending a survey again is the reply.` } });
    }
    return [...events, ...also];
  });
  return written ? { outcome: "rejected", voyageId, kind, findings, decision } : rejectedFor(g, planet.id, voyageId)!;
}

/** The spec as it is written down: its Parent plan line names the overview file. */
function withParentPlan(text: string, overviewRel: string): string {
  const line = /^(\s*-\s+\*\*Parent plan\*\*:).*$/m;
  if (line.test(text)) return text.replace(line, (_m, head: string) => `${head} ${overviewRel}`);
  return text.replace(/^(\s*-\s+\*\*Task ID\*\*:.*)$/m, (m) => `${m}\n- **Parent plan**: ${overviewRel}`);
}

/**
 * Record what a returned survey voyage brought back: the spec files, the overview, one moon per task and
 * `planet.surveyed` — or `survey.rejected`, with nothing written. Safe to call again: a file that is there is left alone,
 * a moon that is assigned is not assigned twice, and a voyage that was recorded or rejected answers with that result.
 */
export function recordSurvey(g: Galaxy, planetId: string, voyageId: string): SurveyResult {
  const planet = loadPlanet(g, planetId);
  const scope: Scope = { system_id: planet.system_id, planet_id: planetId };
  const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
  if (!voyage || voyage.role !== "plan" || voyage.planet_id !== planetId || voyage.status !== "docked") throw new Refusal(`voyage '${voyageId}' is not a survey of planet ${planet.name} that came back`);

  const surveyed = g.db.all("events.kindByPlanet", { kind: "planet.surveyed", planet_id: planetId }).map(rowToEvent).at(-1);
  if (surveyed) {
    if (surveyed.payload["voyage_id"] !== voyageId) throw new Refusal(`planet ${planet.name} has been surveyed by another voyage (${String(surveyed.payload["voyage_id"])})`);
    const noted = Array.isArray(surveyed.payload["notes"]) ? (surveyed.payload["notes"] as unknown[]).filter((x): x is string => typeof x === "string") : [];
    return { outcome: "charted", voyageId, tasks: surveyed.payload["tasks"] as string[], overviewPath: String(surveyed.payload["overview_path"]), flew: false, ...(noted.length ? { notes: noted } : {}) };
  }
  const before = rejectedFor(g, planetId, voyageId);
  if (before) return before;
  const reject = (kind: "check" | "concerns", findings: string[]): SurveyResult => rejectSurvey(g, planet, voyageId, kind, findings);

  let raw = "";
  try { raw = String((JSON.parse(voyage.report ?? "null") as SurveyReport | null)?.raw ?? ""); } catch { raw = ""; }
  const parsed: ParsedSurvey = parseSurvey(raw);
  if (parsed.status === null) return reject("check", parsed.findings.length ? parsed.findings : ["no status line"]);
  if (parsed.status === "CONCERNS") {
    const concerns = parsed.concerns.split("\n").map((line) => line.trim()).filter(Boolean);
    return reject("concerns", concerns.length ? concerns : ["the survey raised concerns but named none"]);
  }
  const implement = g.config.roles.implement[0];
  const findings = planCheck(parsed, {
    streamId: planet.stream_id, territory: list(planet.territory),
    others: otherTerritories(g, planet.system_id, planetId).map((o) => ({ streamId: o.streamId, territory: o.territory })),
    maxTasks: g.config.planning.max_tasks,
    tiers: (implement ? g.config.providers[implement]?.tiers : undefined) ?? [],
    // a task this planet already holds is the same survey being finished, not a clash
    taken: (id) => { const moon = g.db.get<MoonRow>("moons.byTask", { task_id: id }); return moon !== undefined && moon.planet_id !== planetId; },
    routing: g.config.routing, pipeline: g.config.pipeline,
  });
  if (findings.length > 0) {
    // The same reply passed when its record began (a moon holds one of its tasks, or one of its spec files is written), so
    // what changed is the planet or the config since the cut. Rejecting now would leave those files and moons behind on a
    // planet that reads "rejected" and can never be surveyed again: refuse instead, and write nothing.
    const begun = parsed.specs.some((spec) => /^[\w.-]+$/.test(spec.taskId) && (
      g.db.get<MoonRow>("moons.byTask", { task_id: spec.taskId })?.planet_id === planetId
      || fs.existsSync(path.join(g.repoRoot, folder(g.config.pipeline.tasks_dir), `${spec.taskId}.md`))));
    if (begun) throw new Refusal(`the record of the survey of planet ${planet.name} was begun and no longer passes the plan check: ${findings.join("; ")} — undo what changed since (nexus planet amend, or the config) and send the survey again`);
    return reject("check", findings);
  }

  // It passed. In this order: tree.written and the files, the moons, then planet.surveyed (design §4.4).
  const overviewRel = `${folder(g.config.pipeline.plans_dir)}/${planet.system_id}-${planet.stream_id}.md`;
  const specs = [...parsed.specs].sort((a, b) => a.taskId.localeCompare(b.taskId, "en", { numeric: true }));
  const files = [
    { rel: overviewRel, text: `# Survey of stream ${planet.stream_id}\n\n${parsed.overview}\n`, spec: false },
    ...specs.map((s) => ({ rel: `${folder(g.config.pipeline.tasks_dir)}/${s.taskId}.md`, text: withParentPlan(s.text, overviewRel), spec: true })),
  ];
  // A file that is already there was written by a record that was cut short. The owner may have amended a spec since
  // (an Amendments section is not a difference); a changed body is not overwritten, and nothing else is written either.
  const missing = files.filter((file) => {
    const abs = path.join(g.repoRoot, file.rel);
    if (!fs.existsSync(abs)) return true;
    const there = eol(fs.readFileSync(abs, "utf8"));
    const same = file.spec ? specBody(there) === specBody(eol(file.text)) : there.trimEnd() === eol(file.text).trimEnd();
    if (!same) throw new Refusal(`'${file.rel}' was changed since the survey came back — nothing was overwritten`);
    return false;
  });
  if (missing.length > 0) {
    // Recorded before the write, so no voyage in flight mistakes the new files for a foreign change to the owner's tree.
    recordTreeWrite(g, missing.map((file) => file.rel));
    for (const file of missing) {
      const abs = path.join(g.repoRoot, file.rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, file.text);
    }
  }
  for (const file of files.filter((f) => f.spec)) {
    const taskId = path.basename(file.rel, ".md");
    if (!g.db.get<MoonRow>("moons.byTask", { task_id: taskId })) assignMoon(g, { planetId, specPath: file.rel });
  }
  const tasks = specs.map((s) => s.taskId);
  // A reply that charts and still says something under CONCERNS is charted (what a concern could break, a file outside the
  // territory, the plan check has already refused); what it said is kept with the survey so the owner reads it.
  const notes = parsed.concerns.split("\n").map((line) => line.trim()).filter(Boolean);
  append(g.db, { kind: "planet.surveyed", ...scope, voyage_id: voyageId, payload: { voyage_id: voyageId, tasks, overview_path: overviewRel, ...(notes.length ? { notes } : {}) } }, () => {
    if (g.db.get<PlanetRow>("planets.byId", { id: planetId })?.surveyed_event_id != null) throw new Refusal(`planet ${planet.name} has been surveyed`);
  });
  return { outcome: "charted", voyageId, tasks, overviewPath: overviewRel, flew: false, ...(notes.length ? { notes } : {}) };
}

type FlyingSurvey = { planet: PlanetRow & { stream_id: string }; voyage: VoyageRow };
/** The planet's survey voyage that is still open although the process that flew it is gone. Refuses anything else. */
function staleSurvey(g: Galaxy, planetId: string): FlyingSurvey {
  const planet = loadPlanet(g, planetId);
  const voyage = planVoyages(g, planetId).at(-1);
  if (!voyage || (voyage.status !== "launched" && voyage.status !== "working")) throw new Refusal(`planet ${planet.name} has no survey in flight`);
  const launched = g.db.all("events.byVoyage", { voyage_id: voyage.id }).map(rowToEvent).find((e) => e.kind === "voyage.launched");
  const owner = Number(launched?.payload["owner_pid"]);
  if (owner === process.pid || pidAlive(owner, launched?.ts)) throw new Refusal(`the survey of planet ${planet.name} is flying in a live process (${voyage.id})`);
  return { planet, voyage };
}

/**
 * A survey ship whose process died (crash, kill, reboot) would keep its flight slot and the planet's "survey in flight"
 * for ever. It is set adrift as `stale`, with the usual decision on the planet; sending a survey again is the reply.
 */
export function parkStaleSurvey(g: Galaxy, input: { planetId: string }): { voyageId: string } {
  let voyageId = "";
  appendAll(g.db, () => {
    const { voyage } = staleSurvey(g, input.planetId);
    voyageId = voyage.id;
    return planetParkEvents(g, { planetId: input.planetId, voyageId: voyage.id, shipId: voyage.ship_id, reason: "stale", details: "the survey's process is gone" });
  });
  return { voyageId };
}

/** Under a ground stop a dead survey ship is ended the way the stop would have ended it: recalled. No park, no decision. */
export function recallStaleSurvey(g: Galaxy, input: { planetId: string }): { voyageId: string } {
  let voyageId = "";
  appendAll(g.db, () => {
    const { planet, voyage } = staleSurvey(g, input.planetId);
    const stop = stopCovering(g, { systemId: planet.system_id, planetId: planet.id });
    if (!stop) throw new Refusal(`no ground stop covers planet ${planet.name}`);
    voyageId = voyage.id;
    const vscope = { system_id: planet.system_id, planet_id: planet.id, voyage_id: voyage.id, ship_id: voyage.ship_id };
    return [
      { kind: "voyage.recalled", ...vscope, payload: { stop: { target_kind: stop.target_kind, target_id: stop.target_id }, stale: true } },
      { kind: "ship.released", ...vscope, payload: { voyage_id: voyage.id, outcome: "recalled" } },
    ];
  });
  return { voyageId };
}

/**
 * Answer the main-tree question a survey flight raised. "mine": the question is resolved and the survey's reply is
 * recorded. "not mine": the reply is discarded as a check rejection, written with the resolution in one transaction.
 */
export function answerSurveyTree(g: Galaxy, input: { decisionId: number; answer: "mine" | "not_mine"; via?: Via }): SurveyResult {
  const d = g.db.get<DecisionRow>("decisions.byId", { id: input.decisionId });
  if (!d) throw new Refusal(`no decision ${input.decisionId}`);
  if (d.status !== "pending") throw new Refusal(`decision ${d.id} is '${d.status}' — only a pending decision can be answered`);
  if (d.kind !== "main_tree_changed" || d.target_kind !== "planet") throw new Refusal(`decision ${d.id} is not a main-tree question about a planet`);
  const planetId = d.target_id;
  const planet = loadPlanet(g, planetId);
  const scope: Scope = { system_id: planet.system_id, planet_id: planetId };
  let voyageId = "";
  try { voyageId = String((JSON.parse(d.reasoning ?? "{}") as { voyage_id?: unknown }).voyage_id ?? ""); } catch { voyageId = ""; }
  const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
  const resolved: NexusEvent = { kind: "decision.resolved", ...scope, payload: { decision_id: d.id, outcome: input.answer, via: viaOf(input) } };
  const back = voyage?.status === "docked" && surveyView(g, planetId).unrecorded;
  if (!voyage || !back) {
    // The flight that raised the question brought nothing back (it went adrift, ran dry or was recalled): only the answer is recorded.
    append(g.db, resolved);
    const status = voyage?.status;
    return { outcome: status === "out_of_fuel" || status === "recalled" ? status : "adrift", voyageId, reason: status ?? "unknown" };
  }
  if (input.answer === "mine") { append(g.db, resolved); return recordSurvey(g, planetId, voyageId); }
  return rejectSurvey(g, planet, voyageId, "check", [TREE_FINDING], [resolved]);
}
