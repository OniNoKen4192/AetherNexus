import { append, appendAll, rowToEvent, type NexusEvent } from "../../db/events.js";
import type { AgentEvent, MapReport } from "../../providers/adapter.js";
import { pipelineAllowlist } from "../../validate/gate.js";
import { keepRefusal, mapCheck, parseMap, renderMap, type MapCheckInput, type MapStream, type ParsedMap } from "../../validate/map-check.js";
import { promptPath, refuseIfAtCap, refuseIfSkyFull, renderPrompt, runVoyage, systemFailEvents } from "../dispatch.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { chooseProvider } from "../limiter/limiter.js";
import { pidAlive } from "../lock.js";
import { assignPlanet } from "./assign.js";
import { clearMapTrouble, mapHistory, mapView, pendingSystemTree, setMapAside } from "./map-state.js";
import { frontierView } from "./frontier-state.js";
import { streamClash } from "./survey.js";
import { refuseIfLanded } from "./landed.js";
import { mapActions } from "./system.js";
import { trackedAtHq } from "./territory.js";
import { hqWorktree } from "./transfer.js";
import { stopCovering, stopMessage } from "./traffic.js";
import { viaOf, type Via } from "./via.js";

/**
 * The orchestrator at Fleet HQ draws the map of a system: the streams the brief is cut into. A drawing is a voyage of
 * role `map` for the system, with no ship; it reads Fleet HQ's checkout read-only and its reply is text. The server
 * checks that text (the map check) and records `map.drawn`, which waits for the owner, or `map.rejected`. Nothing is
 * written to disk and no planet is assigned until the owner approves: the approval is on record first, then one planet
 * per stream is assigned.
 */

export type MapResult =
  | { outcome: "drawn"; voyageId: string; streams: number; notes: string[]; decisionId: number; /** set when a drawing flew for it; absent when a stored reply was recorded */ flew?: true }
  | { outcome: "rejected"; voyageId: string; kind: "check" | "questions"; findings: string[]; /** a decision was opened on the system */ decision: boolean }
  | { outcome: "failed" | "recalled" | "out_of_fuel"; voyageId: string; reason: string }
  /** The drawing is back, but the main tree changed meanwhile: nothing is recorded until the owner has answered. */
  | { outcome: "tree_question"; voyageId: string; decisionId: number };

type SystemRow = { id: string; title: string | null; brief: string | null; base_sha: string | null; map_event_id: number | null; status: string; prospect_id: string | null };
type ProspectRow = { id: string; title: string; purpose: string; sector_id: string | null; builds_on: string };
type SectorRow = { id: string; status: "open" | "closed" };
type VoyageRow = { id: string; system_id: string | null; role: string; status: string; provider: string; report: string | null; last_event_id: number | null };
type PlanetRow = { id: string; name: string; body_status: string; stream_id: string | null };
type DecisionRow = { id: number; kind: string; target_kind: string; target_id: string; reasoning: string | null; status: string };
type Scope = { system_id: string };

const TREE_FINDING = "the main tree changed while the map was drawn";

function loadSystem(g: Galaxy, systemId: string): SystemRow {
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId });
  if (!system) throw new Refusal(`system '${systemId}' does not exist`);
  return system;
}
const nameOf = (system: SystemRow): string => system.title || system.id;
const mapVoyages = (g: Galaxy, systemId: string): VoyageRow[] => g.db.all<VoyageRow>("voyages.mapBySystem", { system_id: systemId });
const mapEvents = (g: Galaxy, systemId: string) => g.db.all("events.mapBySystem", { system_id: systemId }).map(rowToEvent);
const assignedPlanets = (g: Galaxy, systemId: string): PlanetRow[] =>
  g.db.all<PlanetRow>("planets.bySystem", { system_id: systemId }).filter((planet) => planet.body_status === "assigned");
const lines = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter(Boolean);
const treeQuestion = (system: SystemRow, id: number): string =>
  `system ${nameOf(system)} has an unanswered main-tree question (decision ${id}) — answer it first: nexus decision answer ${id} --mine | --not-mine`;

/** Why no map can be drawn for this system right now, in the owner's words; null when one can. Asked before any fuel is spent. */
export function mapRefusal(g: Galaxy, systemId: string, opts: { redraw?: boolean } = {}): string | null {
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId });
  if (!system) return `system '${systemId}' does not exist`;
  if (system.status === "landed") return `system ${system.id} has landed`;
  const stop = stopCovering(g, { systemId });
  if (stop) return stopMessage(g, stop);
  if (!(system.brief ?? "").trim()) return `system ${nameOf(system)} has no brief — a map is drawn from one`;
  const view = mapView(g, systemId);
  if (view.status === "approved") return `the map of ${nameOf(system)} is approved`;
  if (assignedPlanets(g, systemId).length > 0) return "the system has planets assigned by hand — a map is drawn for an empty system";
  if (view.status === "drawing") return `the map of ${nameOf(system)} is being drawn (${view.voyage_id})`;
  if (view.status === "ready" && !opts.redraw) return "a map is waiting: approve it, redraw it with a note, or discard it";
  const tree = pendingSystemTree(g, systemId);
  if (tree) return treeQuestion(system, tree.id);
  return null;
}

/** Which map form this system uses. */
function modeOf(g: Galaxy, systemId: string): "plain" | "prospect" | "split" {
  if (mapHistory(g, systemId).split !== null) return "split";
  return loadSystem(g, systemId).prospect_id === null ? "plain" : "prospect";
}

/** What the map check is told about this system as it stands now. */
function checkInput(g: Galaxy, systemId: string): MapCheckInput {
  const split = mapHistory(g, systemId).split;
  const mode = split !== null ? "split" : loadSystem(g, systemId).prospect_id === null ? "plain" : "prospect";
  return {
    maxStreams: g.config.planning.max_streams,
    takenStreams: assignedPlanets(g, systemId).map((planet) => planet.stream_id).filter((id): id is string => id !== null),
    tracked: trackedAtHq(g, systemId),
    unsurveyable: (streamId) => streamClash(g, systemId, streamId) ?? heldElsewhere(g, systemId, streamId),
    excluded: [...new Set([...pipelineAllowlist(g.config.pipeline), ...g.config.routing.security_routed, ...g.config.routing.do_not_touch])],
    mode,
    ...(mode === "split" && split ? { splitFrom: { kept: split.kept, patterns: split.patterns },
      prospectTaken: (id: string) => g.db.get("prospects.byId", { id }) !== undefined } : {}),
  };
}

/** Task ids are `<stream>.<nn>` across the whole galaxy, so a stream id that a planet of another system holds would chart the same ids. */
function heldElsewhere(g: Galaxy, systemId: string, streamId: string): string | null {
  for (const other of g.db.all<SystemRow>("systems.all")) {
    if (other.id === systemId) continue;
    if (assignedPlanets(g, other.id).some((planet) => planet.stream_id === streamId)) {
      return `a planet of system ${nameOf(other)} already holds stream ${streamId} — the tasks of both would start with '${streamId}.'`;
    }
  }
  return null;
}

/** What a drawing after the first is told: everything the system's history holds since the last discard. */
function historyText(g: Galaxy, systemId: string, note: string | undefined, plannedSplit?: { kept: string[]; note: string | null }): string {
  const history = mapHistory(g, systemId);
  const said = note ?? history.note;
  const parts: string[] = [];
  const split = plannedSplit ?? history.split;
  if (split) parts.push(`### The owner split this map\n\nKept streams: ${split.kept.join(", ")}${split.note ? `\n\n${split.note}` : ""}`);
  if (history.lastMap) parts.push(`### The last map that came back\n\n${renderMap({ status: "DRAWN", overview: history.lastMap.overview, streams: history.lastMap.streams, questions: "",
    ...(Object.hasOwn(history.lastMap, "brief") ? { brief: history.lastMap.brief! } : {}),
    ...(history.lastMap.prospect ? { prospect: history.lastMap.prospect } : {}) }).trim()}`);
  if (said) parts.push(`### The owner's note\n\n${said}`);
  if (history.findings.length) parts.push(`### Why the last map was turned away\n\n${history.findings.map((finding) => `- ${finding}`).join("\n")}`);
  if (history.questions.length) parts.push(`### The questions asked last time\n\n${history.questions.map((question) => `- ${question}`).join("\n")}\n\nThe owner's note, when there is one, is the answer to them.`);
  if (parts.length === 0) return "";
  return `## What came before\n\nThis is not the first drawing of this map. This map must answer all of it.\n\n${parts.join("\n\n")}\n`;
}

function mapPrompt(g: Galaxy, system: SystemRow, note: string | undefined, plannedSplit?: { kept: string[]; note: string | null }): string {
  const exclusions = [...new Set([...pipelineAllowlist(g.config.pipeline), ...g.config.routing.security_routed, ...g.config.routing.do_not_touch])];
  const mode = plannedSplit ? "split" : modeOf(g, system.id);
  const prospect = mode !== "plain" ? g.db.all<ProspectRow>("prospects.bySystem", { system_id: system.id })[0] : undefined;
  const split = plannedSplit ?? mapHistory(g, system.id).split;
  const splitRules = mode === "prospect"
    ? `## Splitting the map\n\nWhen the kept streams are worth landing by themselves, you may add an \`=== SPLIT ===\` block after the streams with \`Keep: <stream ids>\` and \`Reason:\`. Every stream a kept stream depends on must be kept too. This is a suggestion the owner may take or leave.\n\n`
    : mode === "split" ? `## The split\n\nThe owner split this map. Draw only the kept streams (${split!.kept.join(", ")}), under their own ids. A territory may use only patterns those streams already had. The brief covers only what stays. Add exactly one \`=== PROSPECT <new id> ===\` block for everything left out, with \`Title:\`, \`Purpose:\` written for someone who has not seen this map, and \`Builds on: this\` when the rest needs this work landed first, or \`Builds on: none\` otherwise. Do not suggest another split.\n\n` : "";
  const splitShape = mode === "prospect"
    ? `[Optional, only when suggesting a split:]\n=== SPLIT ===\nKeep: first-stream-id\nReason: Why the kept streams are worth landing by themselves.\n\n`
    : mode === "split" ? `=== PROSPECT new-prospect-id ===\nTitle: The rest\nPurpose:\nWhat remains, written for someone who has not seen this map.\n\nBuilds on: none\n=== END PROSPECT ===\n\n` : "";
  return renderPrompt(promptPath("map.md"), {
    system_id: system.id,
    title: prospect?.title ?? nameOf(system),
    work_label: mode !== "plain" ? "Purpose" : "Brief",
    brief: mode !== "plain" ? (prospect?.purpose ?? "").trim() : (system.brief ?? "").trim(),
    brief_rules: mode !== "plain" ? `## Rules for the brief\n\nWrite a \`=== BRIEF ===\` block before the overview. State what is to be built and why, what the code holds today using real paths and names, what is in and what is out, and what \"done\" means for someone who later reads the whole system. Write about a page. The owner approves the brief together with the map. A map without it is rejected.\n\n` : "",
    brief_shape: mode === "split" ? "=== BRIEF ===\nThe brief for the kept streams.\n\n"
      : mode === "prospect" ? "=== BRIEF ===\nThe brief for the whole system.\n\n" : "",
    split_rules: splitRules,
    split_shape: splitShape,
    base_sha: system.base_sha ?? "(unknown)",
    exclusions: exclusions.map((entry) => `- ${entry}`).join("\n"),
    max_streams: String(g.config.planning.max_streams),
    history: historyText(g, system.id, note, plannedSplit),
  });
}

type DrawInput = {
  /** where the order to draw came from; it is stored on every decision this drawing answers */
  via?: Via;
  systemId: string; provider?: string; override?: boolean; note?: string; mapScript?: string;
  onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; onLaunched?: (voyageId: string) => void;
  timeoutMs?: number; recallPollMs?: number;
};

/** The newest drawing that came back and has not been recorded, when the view says there is one. */
function unrecordedVoyage(g: Galaxy, systemId: string): VoyageRow | undefined {
  const view = mapView(g, systemId);
  if (!view.unrecorded || view.status === "drawing") return undefined;
  return mapVoyages(g, systemId).filter((voyage) => voyage.status === "docked").at(-1);
}

async function draw(g: Galaxy, input: DrawInput, redraw: boolean, splitKeep?: string[]): Promise<MapResult> {
  const { systemId } = input;
  const system = loadSystem(g, systemId);
  const note = input.note?.trim() ? input.note.trim() : undefined;

  // A drawing whose process died is ended as failed first; this drawing is then the reply to it.
  // Under a ground stop nothing is touched: the scheduler recalls a dead drawing there, and this command is refused below.
  const before = mapView(g, systemId);
  if (before.status === "drawing" && before.stale && !stopCovering(g, { systemId })) failStaleMap(g, { systemId });

  const refusal = mapRefusal(g, systemId, { redraw });
  if (refusal) {
    const stop = stopCovering(g, { systemId });
    throw new Refusal(refusal, stop ? { stop } : undefined);
  }

  // A drawing starts new work: a low pool holds it as it holds a survey, and it never flies a cheaper model.
  const choice = chooseProvider(g, {
    role: "map", tier: null, mayRefuel: false,
    ...(input.provider !== undefined ? { requested: input.provider } : {}), override: input.override === true,
  });
  if (choice.kind === "held") {
    const reset = choice.until ? `, resets ${choice.until}` : "";
    throw new Refusal(`Fleet HQ is waiting on ${choice.provider} fuel (${choice.reason})${reset}`, {
      provider: choice.provider, reason: choice.reason, until: choice.until ?? null, can_refuel: null,
    });
  }
  if (choice.kind === "none") throw new Refusal(choice.message);
  const provider = choice.provider;
  if (!g.adapters[provider]) throw new Refusal(`provider '${provider}' is not configured`);
  refuseIfAtCap(g, provider);
  refuseIfSkyFull(g);

  // The frontier model of the provider: its first tier, through its models map. With no tiers the adapter's default draws.
  const tier = g.config.providers[provider]?.tiers?.[0];
  const model = tier ? g.config.providers[provider]?.models?.[tier] : undefined;

  // The orchestrator reads Fleet HQ's own checkout: the integration branch, recreated if it was deleted by hand.
  const worktree = hqWorktree(g, systemId);

  let prompt = mapPrompt(g, system, splitKeep ? undefined : note, splitKeep ? { kept: splitKeep, note: note ?? null } : undefined);
  if (input.mapScript) { const at = prompt.indexOf("\n"); prompt = `${prompt.slice(0, at)}\nFAKE-SCRIPT: ${input.mapScript}${prompt.slice(at)}`; }
  const scope: Scope = { system_id: systemId };
  if (choice.reroutedFrom) {
    append(g.db, { kind: "limiter.rerouted", ...scope, payload: { system_id: systemId, from: choice.reroutedFrom.provider, to: provider, reason: choice.reroutedFrom.reason } });
  }

  const outcome = await runVoyage(g, {
    role: "map", systemId, provider, worktree, touch: [], ...(model ? { model } : {}),
    ...(input.onEvent ? { onEvent: input.onEvent } : {}), ...(input.signal ? { signal: input.signal } : {}), ...(input.onLaunched ? { onLaunched: input.onLaunched } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}), ...(input.recallPollMs !== undefined ? { recallPollMs: input.recallPollMs } : {}),
    job: { role: "map", specPath: "", specText: "", prompt, round: mapVoyages(g, systemId).length + 1 },
    // Under the write lock: the map may still be drawn (two senders cannot both draw), and what this drawing answers is
    // settled with the launch. A note is written down here, so it outlives a drawing that never comes back.
    beforeLaunch: () => {
      if (splitKeep) {
        const splitRefusal = splitMapRefusal(g, system, splitKeep);
        if (splitRefusal) throw new Refusal(splitRefusal);
      }
      const again = mapRefusal(g, systemId, { redraw });
      if (again) throw new Refusal(again);
      if (splitKeep) {
        const view = mapView(g, systemId); const kept = new Set(splitKeep);
        const patterns = [...new Set(view.streams.filter((stream) => kept.has(stream.id)).flatMap((stream) => stream.territory))];
        return setMapAside(g, systemId, "split", viaOf(input), note, { kept: splitKeep, patterns });
      }
      return note !== undefined ? setMapAside(g, systemId, "redrawn", viaOf(input), note) : clearMapTrouble(g, systemId, "redrawn", viaOf(input));
    },
  });

  if (!outcome.done) {
    const reason = outcome.parkReason ?? "backend_failure";
    if (reason === "recalled" || reason === "out_of_fuel") return { outcome: reason, voyageId: outcome.voyageId, reason };
    return { outcome: "failed", voyageId: outcome.voyageId, reason };
  }
  // The main tree changed during the drawing: the reply is kept on the voyage and recorded once the owner has answered.
  const tree = pendingSystemTree(g, systemId);
  if (tree) return { outcome: "tree_question", voyageId: outcome.voyageId, decisionId: tree.id };
  const recorded = recordMap(g, systemId, outcome.voyageId);
  return recorded.outcome === "drawn" ? { ...recorded, flew: true } : recorded;
}

/**
 * Send for a drawing of the system's map. It is the reply to every map decision but `approve_map`. A reply that came
 * back and was never recorded (the process died in between) is recorded instead, and nothing is drawn.
 */
export async function drawMap(g: Galaxy, input: DrawInput): Promise<MapResult> {
  const system = loadSystem(g, input.systemId);
  // Finishing what had begun: no provider, no limiter, and a ground stop does not refuse it.
  const back = unrecordedVoyage(g, input.systemId);
  if (back) {
    const tree = pendingSystemTree(g, input.systemId);
    if (tree) throw new Refusal(treeQuestion(system, tree.id));
    return recordMap(g, input.systemId, back.id);
  }
  return draw(g, input, false);
}

/** Send the map back to be drawn again, with the owner's note: what the next map must do differently, or the answers to the orchestrator's questions. */
export async function redrawMap(g: Galaxy, input: DrawInput & { note: string }): Promise<MapResult> {
  const system = loadSystem(g, input.systemId);
  if (!input.note?.trim()) throw new Refusal("a redraw needs a note: say what the next map must do differently");
  const back = unrecordedVoyage(g, input.systemId);
  if (back) {
    const tree = pendingSystemTree(g, input.systemId);
    if (tree) throw new Refusal(treeQuestion(system, tree.id));
    recordMap(g, input.systemId, back.id);   // what came back is what the note is about
  }
  const history = mapHistory(g, input.systemId);
  if (!history.lastMap && history.findings.length === 0 && history.questions.length === 0) throw new Refusal("there is no map to redraw — draw one first");
  return draw(g, input, true);
}

function splitMapRefusal(g: Galaxy, system: SystemRow, keep: string[]): string | null {
  const name = nameOf(system);
  if (system.prospect_id === null) return `system ${name} was not opened from a prospect — only a prospect's map can be split`;
  if (mapHistory(g, system.id).split !== null) return `the map of ${name} is already split — discard it to start again from the whole prospect`;
  const view = mapView(g, system.id);
  if (view.status !== "ready") return `no map of ${name} is waiting — a split is the answer to a waiting map`;
  return keepRefusal(view.streams, keep);
}

/** Split a prospect's waiting map, then draw the kept streams again and name the prospect for the rest. */
export async function splitMap(g: Galaxy, input: DrawInput & { keep: string[] }): Promise<MapResult> {
  const system = loadSystem(g, input.systemId);
  if (system.prospect_id === null || mapHistory(g, input.systemId).split !== null) throw new Refusal(splitMapRefusal(g, system, input.keep)!);
  const back = unrecordedVoyage(g, input.systemId);
  if (back) {
    const tree = pendingSystemTree(g, input.systemId);
    if (tree) throw new Refusal(treeQuestion(system, tree.id));
    recordMap(g, input.systemId, back.id);
  }
  const refusal = splitMapRefusal(g, system, input.keep);
  if (refusal) throw new Refusal(refusal);
  return draw(g, input, true, input.keep);
}

/** What is already on record for this drawing, if anything. */
function recordedFor(g: Galaxy, systemId: string, voyageId: string): MapResult | null {
  const ev = mapEvents(g, systemId).find((e) => (e.kind === "map.drawn" || e.kind === "map.rejected") && e.payload["voyage_id"] === voyageId);
  if (!ev) return null;
  if (ev.kind === "map.rejected") return { outcome: "rejected", voyageId, kind: ev.payload["kind"] as "check" | "questions", findings: ev.payload["findings"] as string[], decision: false };
  const waiting = g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: systemId }).find((d) => d.kind === "approve_map" && d.target_kind === "system");
  return { outcome: "drawn", voyageId, streams: (ev.payload["streams"] as unknown[]).length, notes: (ev.payload["notes"] as string[] | undefined) ?? [], decisionId: waiting?.id ?? 0 };
}

/** Whether this drawing was set aside after it came back. */
function setAsideAfterDock(g: Galaxy, systemId: string, voyage: VoyageRow): boolean {
  return mapEvents(g, systemId).some((e) => e.kind === "map.set_aside" && e.id > (voyage.last_event_id ?? 0));
}

/**
 * One transaction: the rejection and, when the owner must look, the decision (questions at once; check findings the
 * second time in a row). Written once however often it is called. `also` is written with it (the answer to a tree question).
 */
function rejectMap(g: Galaxy, system: SystemRow, voyageId: string, kind: "check" | "questions", findings: string[], also: NexusEvent[] = []): MapResult {
  const scope: Scope = { system_id: system.id };
  let decision = false; let written = false;
  appendAll(g.db, () => {
    if (recordedFor(g, system.id, voyageId)) return [];
    const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
    if (voyage && setAsideAfterDock(g, system.id, voyage)) throw new Refusal(`the drawing '${voyageId}' was set aside before it was recorded`);
    written = true;
    const row = mapView(g, system.id).rejectionsInARow;
    const events: NexusEvent[] = [{ kind: "map.rejected", ...scope, voyage_id: voyageId, payload: { voyage_id: voyageId, kind, findings } }];
    if (kind === "questions") {
      decision = true;
      events.push({ kind: "decision.opened", ...scope, payload: { kind: "map_questions", target_kind: "system", target_id: system.id,
        reasoning: `the orchestrator could not draw the map of ${nameOf(system)} without an answer: ${findings.join("; ")}. Redrawing it with a note that answers the questions is the reply (nexus map redraw --note).` } });
    } else if (row >= 1) {
      decision = true;
      events.push({ kind: "decision.opened", ...scope, payload: { kind: "map_rejected", target_kind: "system", target_id: system.id,
        reasoning: `two maps of ${nameOf(system)} in a row were turned away at the map check: ${findings.join("; ")}. Drawing it again is the reply.` } });
    }
    return [...events, ...also];
  });
  return written ? { outcome: "rejected", voyageId, kind, findings, decision } : recordedFor(g, system.id, voyageId)!;
}

/**
 * Record what a drawing brought back: `map.drawn` with the decision `approve_map`, or `map.rejected`. Nothing is written
 * to disk and no planet is assigned. Safe to call again: a drawing that was recorded answers with that result.
 */
export function recordMap(g: Galaxy, systemId: string, voyageId: string): MapResult {
  const system = loadSystem(g, systemId);
  const scope: Scope = { system_id: systemId };
  const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
  if (!voyage || voyage.role !== "map" || voyage.system_id !== systemId || voyage.status !== "docked") throw new Refusal(`voyage '${voyageId}' is not a drawing of the map of ${nameOf(system)} that came back`);
  const before = recordedFor(g, systemId, voyageId);
  if (before) return before;
  if (setAsideAfterDock(g, systemId, voyage)) throw new Refusal(`the drawing '${voyageId}' was set aside before it was recorded`);

  let raw = "";
  try { raw = String((JSON.parse(voyage.report ?? "null") as MapReport | null)?.raw ?? ""); } catch { raw = ""; }
  if (!raw.trim()) return rejectMap(g, system, voyageId, "check", ["the drawing came back empty"]);
  const parsed: ParsedMap = parseMap(raw);
  if (parsed.status === null) return rejectMap(g, system, voyageId, "check", parsed.findings.length ? parsed.findings : ["no status line"]);
  if (parsed.status === "QUESTIONS") {
    const questions = lines(parsed.questions);
    return rejectMap(g, system, voyageId, "questions", questions.length ? questions : ["the orchestrator has questions but named none"]);
  }
  const input = checkInput(g, systemId);
  const findings = mapCheck(parsed, input);
  if (findings.length > 0) return rejectMap(g, system, voyageId, "check", findings);

  // A reply that draws and still says something under QUESTIONS is drawn; what it said is kept beside the map.
  const notes = lines(parsed.questions);
  const mode = input.mode;
  let decisionId = 0;
  const rows = appendAll(g.db, () => {
    if (recordedFor(g, systemId, voyageId)) return [];
    if (setAsideAfterDock(g, systemId, voyage)) throw new Refusal(`the drawing '${voyageId}' was set aside before it was recorded`);
    const view = mapView(g, systemId);
    if (view.status === "approved" || view.status === "drawing") throw new Refusal(`the map of ${nameOf(system)} has moved on: the drawing '${voyageId}' is not recorded`);
    return [
      { kind: "map.drawn", ...scope, voyage_id: voyageId, payload: { voyage_id: voyageId, streams: parsed.streams, overview: parsed.overview, notes,
        ...(mode === "plain" ? {} : { brief: parsed.brief }),
        ...(mode === "prospect" && parsed.split ? { suggested: parsed.split } : {}),
        ...(mode === "split" && parsed.prospect ? { prospect: parsed.prospect } : {}) } },
      { kind: "decision.opened", ...scope, payload: { kind: "approve_map", target_kind: "system", target_id: systemId,
        reasoning: `the map of ${nameOf(system)} is drawn: ${parsed.streams.length} ${parsed.streams.length === 1 ? "stream" : "streams"} (${parsed.streams.map((stream) => stream.id).join(", ")})${mode === "split" ? `; the rest would become prospect ${parsed.prospect!.id}` : ""}. Approve it (nexus map approve), have it redrawn with a note, or discard it.` } },
    ];
  });
  if (rows.length === 0) return recordedFor(g, systemId, voyageId)!;
  decisionId = g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: systemId }).find((d) => d.kind === "approve_map" && d.target_kind === "system")?.id ?? 0;
  return { outcome: "drawn", voyageId, streams: parsed.streams.length, notes, decisionId };
}

const bare = (stream: MapStream): MapStream => ({ id: stream.id, mission: stream.mission, territory: stream.territory, dependsOn: stream.dependsOn, provides: stream.provides });

/** Assign a planet to every stream of the approved map that has none yet, in dependency order. Returns the stream ids it assigned. */
function assignRest(g: Galaxy, systemId: string): string[] {
  const view = mapView(g, systemId);
  const assigned: string[] = [];
  for (const stream of [...view.streams].sort((a, b) => a.stage - b.stage)) {
    const has = (): boolean => g.db.get("planets.byStream", { system_id: systemId, stream_id: stream.id }) !== undefined;
    if (has()) continue;
    try {
      assignPlanet(g, { systemId, streamId: stream.id, mission: stream.mission, territory: stream.territory, dependsOn: stream.dependsOn, provides: stream.provides, fromMap: true });
    } catch (e) {
      // Another process (the server's scheduler finishing the same approval) assigned this stream in the same instant.
      if (e instanceof Refusal && has()) continue;
      throw e;
    }
    assigned.push(stream.id);
  }
  return assigned;
}

type ApprovalResult = { systemId: string; streams: string[]; assigned: string[]; edited: boolean; finished: boolean; sighted?: string };

/**
 * Approve the waiting map, as drawn or as the owner edited it (`text`, in the reply form). The approval is written first,
 * in one transaction; then one planet per stream is assigned. Called again on a map whose planets are not all assigned
 * (a crash in between), it assigns the rest and nothing twice.
 */
export function approveMap(g: Galaxy, input: { systemId: string; text?: string; via?: Via }): ApprovalResult {
  const { systemId } = input;
  const system = loadSystem(g, systemId);
  refuseIfLanded(g, systemId);
  const view = mapView(g, systemId);

  // Finishing what was approved: allowed under a ground stop, like any assign.
  if (view.status === "approved") {
    if (view.assigned >= view.streams.length) throw new Refusal(`the map of ${nameOf(system)} is approved and every stream has its planet`);
    if (input.text !== undefined) throw new Refusal(`the map of ${nameOf(system)} is approved — a file cannot change it; approve again without one to assign the rest of its planets`);
    return { systemId, streams: view.streams.map((stream) => stream.id), assigned: assignRest(g, systemId), edited: view.edited, finished: true };
  }
  if (!mapActions(g, systemId).includes("approve_map")) {
    const stop = stopCovering(g, { systemId });
    if (stop) throw new Refusal(stopMessage(g, stop), { stop });
    throw new Refusal(`no map of ${nameOf(system)} is waiting for approval`);
  }

  const mode = modeOf(g, systemId);
  let streams: MapStream[]; let overview: string; let brief: string; let prospect = view.split?.prospect ?? null; let edited = false;
  if (input.text !== undefined) {
    // The owner's file is read and checked exactly like a reply. It need not carry the status line: a file with streams is a map.
    const parsed = parseMap(input.text);
    const asDrawn: ParsedMap = parsed.streams.length > 0
      ? { ...parsed, status: "DRAWN", findings: parsed.findings.filter((finding) => finding !== "no status line") }
      : parsed;
    const findings = mapCheck(asDrawn, checkInput(g, systemId));
    if (findings.length > 0) throw new Refusal(`the map in the file does not pass the map check: ${findings.join("; ")}`, { findings });
    streams = parsed.streams.map(bare); overview = parsed.overview; brief = mode === "plain" ? "" : parsed.brief; prospect = parsed.prospect;
    // A file that says what the orchestrator drew (`map show --out`, saved untouched) is no edit.
    edited = JSON.stringify(streams) !== JSON.stringify(view.streams.map(bare)) || overview.trim() !== (view.overview ?? "").trim()
      || (mode !== "plain" && brief.trim() !== (view.brief ?? "").trim())
      || (mode === "split" && JSON.stringify(prospect) !== JSON.stringify(view.split?.prospect ?? null));
  } else {
    // A planet or a file may have appeared since the map was drawn.
    streams = view.streams.map(bare); overview = view.overview ?? ""; brief = mode === "plain" ? "" : view.brief ?? "";
    const approvalInput = checkInput(g, systemId);
    const findings = mapCheck({ status: "DRAWN", overview, streams, questions: "", brief, split: null, prospect, findings: [], blockFindings: [], noDependsOn: [] },
      approvalInput.mode === "split" ? { ...approvalInput, prospectTaken: () => false } : approvalInput);
    if (findings.length > 0) throw new Refusal(`the map of ${nameOf(system)} no longer passes the map check: ${findings.join("; ")}`, { findings });
  }

  // The owner's decision, on record before anything is created. The view is read again under the write lock, so of two
  // approvals, or an approval and a redraw, only one wins.
  let sighted: string | undefined;
  appendAll(g.db, () => {
    const now = mapView(g, systemId);
    if (now.status !== "ready" || now.voyage_id !== view.voyage_id) throw new Refusal(`no map of ${nameOf(system)} is waiting for approval`);
    const original = prospect ? g.db.all<ProspectRow>("prospects.bySystem", { system_id: systemId })[0] : undefined;
    if (prospect && g.db.get("prospects.byId", { id: prospect.id })) {
      throw new Refusal(`prospect '${prospect.id}' already exists — approve with a file that gives the rest another id (nexus map show --out, nexus map approve --file)`);
    }
    if (prospect && !original) {
      throw new Refusal(`the map of ${nameOf(system)} names prospect '${prospect.id}' for the rest, but the prospect this system was opened from is not on record — nothing is approved`);
    }
    const buildsOn = original ? [...JSON.parse(original.builds_on) as string[], ...(prospect?.buildsOnThis ? [original.id] : [])] : [];
    const sector = original?.sector_id === null || original?.sector_id === undefined
      ? null : g.db.get<SectorRow>("sectors.byId", { id: original.sector_id });
    const sectorId = sector?.status === "open" ? sector.id : null;
    const split = prospect && now.split ? { kept: now.split.kept, note: now.split.note,
      prospect: { id: prospect.id, title: prospect.title, purpose: prospect.purpose, builds_on: buildsOn, sector_id: sectorId } } : undefined;
    const sightedProspect = prospect && original ? prospect : undefined;
    sighted = sightedProspect?.id;
    return [
      { kind: "map.approved", system_id: systemId, payload: { voyage_id: now.voyage_id, streams, overview, edited,
        ...(mode === "plain" ? {} : { brief }), ...(split ? { split } : {}) } },
      ...clearMapTrouble(g, systemId, "approved", viaOf(input)),
      ...(sightedProspect && original ? [
        { kind: "prospect.sighted", payload: { id: sightedProspect.id, title: sightedProspect.title, purpose: sightedProspect.purpose,
          sector_id: sectorId, builds_on: buildsOn, split_from: original.id } },
        { kind: "frontier.ordered", payload: { order: [sightedProspect.id, ...frontierView(g).frontier.map((entry) => entry.id)] } },
      ] : []),
    ];
  });
  return { systemId, streams: streams.map((stream) => stream.id), assigned: assignRest(g, systemId), edited, finished: false,
    ...(sighted !== undefined ? { sighted } : {}) };
}

/** Throw away whatever the system's map stands at short of approval. The system stays, empty; nothing is drawn for it unasked afterwards. */
export function discardMap(g: Galaxy, input: { systemId: string; via?: Via }): { systemId: string } {
  const system = loadSystem(g, input.systemId);
  appendAll(g.db, () => {
    const view = mapView(g, input.systemId);
    if (view.status === "drawing") throw new Refusal(`the map of ${nameOf(system)} is being drawn — issue a ground stop to end the drawing, then discard`);
    if (view.status === "approved") throw new Refusal(`the map of ${nameOf(system)} is approved — it cannot be discarded`);
    const events = setMapAside(g, input.systemId, "discarded", viaOf(input));
    if (events.length === 0) throw new Refusal("there is no map to discard");
    return events;
  });
  return { systemId: input.systemId };
}

/** The waiting or approved map in the reply form: what `nexus map show` prints and `nexus map approve --file` reads. */
export function showMap(g: Galaxy, systemId: string): string {
  const system = loadSystem(g, systemId);
  const view = mapView(g, systemId);
  if (view.status !== "ready" && view.status !== "approved") throw new Refusal(`system ${nameOf(system)} has no map to show`);
  return renderMap({ status: "DRAWN", overview: view.overview ?? "", streams: view.streams.map(bare), questions: view.notes.join("\n"),
    ...(view.brief === null ? {} : { brief: view.brief }), ...(view.split?.prospect ? { prospect: view.split.prospect } : {}) });
}

/** The system's drawing that is still open although the process that drew it is gone. Refuses anything else. */
function staleDrawing(g: Galaxy, systemId: string): VoyageRow {
  const system = loadSystem(g, systemId);
  const voyage = mapVoyages(g, systemId).at(-1);
  if (!voyage || (voyage.status !== "launched" && voyage.status !== "working")) throw new Refusal(`no map of ${nameOf(system)} is being drawn`);
  const launched = g.db.all("events.byVoyage", { voyage_id: voyage.id }).map(rowToEvent).find((e) => e.kind === "voyage.launched");
  const owner = Number(launched?.payload["owner_pid"]);
  if (owner === process.pid || pidAlive(owner, launched?.ts)) throw new Refusal(`the map of ${nameOf(system)} is being drawn in a live process (${voyage.id})`);
  return voyage;
}

/**
 * A drawing whose process died (crash, kill, reboot) would keep its flight slot and Fleet HQ's "drawing the map" for
 * ever. It is ended as failed (`stale`), with the usual decision on the system; drawing again is the reply.
 */
export function failStaleMap(g: Galaxy, input: { systemId: string }): { voyageId: string } {
  let voyageId = "";
  appendAll(g.db, () => {
    const voyage = staleDrawing(g, input.systemId);
    voyageId = voyage.id;
    return systemFailEvents(g, { systemId: input.systemId, voyageId: voyage.id, reason: "stale", details: "the drawing's process is gone" });
  });
  return { voyageId };
}

/** Under a ground stop a dead drawing is ended the way the stop would have ended it: recalled. No decision. */
export function recallStaleMap(g: Galaxy, input: { systemId: string }): { voyageId: string } {
  let voyageId = "";
  appendAll(g.db, () => {
    const voyage = staleDrawing(g, input.systemId);
    const stop = stopCovering(g, { systemId: input.systemId });
    if (!stop) throw new Refusal(`no ground stop covers system '${input.systemId}'`);
    voyageId = voyage.id;
    return [{ kind: "voyage.recalled", system_id: input.systemId, voyage_id: voyage.id, payload: { stop: { target_kind: stop.target_kind, target_id: stop.target_id }, stale: true } }];
  });
  return { voyageId };
}

/**
 * Answer the main-tree question a drawing raised. "mine": the question is resolved and the drawing's reply is recorded.
 * "not mine": the reply is discarded as a check rejection, written with the resolution in one transaction.
 */
export function answerMapTree(g: Galaxy, input: { decisionId: number; answer: "mine" | "not_mine"; via?: Via }): MapResult {
  const d = g.db.get<DecisionRow>("decisions.byId", { id: input.decisionId });
  if (!d) throw new Refusal(`no decision ${input.decisionId}`);
  if (d.status !== "pending") throw new Refusal(`decision ${d.id} is '${d.status}' — only a pending decision can be answered`);
  if (d.kind !== "main_tree_changed" || d.target_kind !== "system") throw new Refusal(`decision ${d.id} is not a main-tree question about a system's map`);
  const systemId = d.target_id;
  const system = loadSystem(g, systemId);
  let voyageId = "";
  try { voyageId = String((JSON.parse(d.reasoning ?? "{}") as { voyage_id?: unknown }).voyage_id ?? ""); } catch { voyageId = ""; }
  const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
  const resolved: NexusEvent = { kind: "decision.resolved", system_id: systemId, payload: { decision_id: d.id, outcome: input.answer, via: viaOf(input) } };
  const back = voyage?.status === "docked" && recordedFor(g, systemId, voyageId) === null && mapView(g, systemId).unrecorded;
  if (!voyage || !back) {
    // The drawing that raised the question brought nothing back (it failed, ran dry or was recalled): only the answer is recorded.
    append(g.db, resolved);
    const status = voyage?.status;
    return { outcome: status === "out_of_fuel" || status === "recalled" ? status : "failed", voyageId, reason: status ?? "unknown" };
  }
  if (input.answer === "mine") { append(g.db, resolved); return recordMap(g, systemId, voyageId); }
  return rejectMap(g, system, voyageId, "check", [TREE_FINDING], [resolved]);
}
