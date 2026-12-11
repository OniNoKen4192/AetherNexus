import { landingSettings, shakedownSettings } from "../../config/schema.js";
import { moonStatusWord, reasonWord } from "../../core/words.js";
import { append, appendAll, rowToEvent, type NexusEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import type { AgentEvent, ShakedownReport } from "../../providers/adapter.js";
import { pipelineAllowlist } from "../../validate/gate.js";
import { parseShakedown, renderShakedown, shakedownCheck, type Finding } from "../../validate/shakedown-check.js";
import { RECALL_POLL_MS, promptPath, refuseIfAtCap, refuseIfSkyFull, renderPrompt, runVoyage, systemFailEvents } from "../dispatch.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { chooseProvider } from "../limiter/limiter.js";
import { pidAlive } from "../lock.js";
import { runSuite, suiteBusy, suiteWorktree } from "../suite.js";
import { mapView, pendingSystemTree } from "./map-state.js";
import { clearShakedownTrouble, galaxyRef, openLand, shakedownView, type SuiteView } from "./shakedown-state.js";
import { hqWorktree } from "./transfer.js";
import { stopCovering, stopMessage } from "./traffic.js";
import { viaOf, type Via } from "./via.js";

/**
 * The shakedown of a system: one round in three stages. Fleet HQ takes in the galaxy (a merge at Fleet HQ, or nothing
 * when it already holds the galaxy's head); the server runs the project's suite once, in a worktree of its own at
 * exactly Fleet HQ's head; the orchestrator reads the whole system there, with the suite's result in front of it, and
 * its reply is checked and recorded. Every run writes `shakedown.started` first, which also says whose round it is, and
 * every run ends its round: `system.reviewed`, `shakedown.rejected` or `shakedown.stopped`. The one exception is a
 * main-tree question, which keeps the reply back until the owner has answered.
 *
 * A round whose suite ran on the two commits that still stand is not run again: the next run keeps the round and flies
 * only the reading. That is what follows a rejected reply, a failed or recalled reading and a wait for fuel.
 */

export type ShakedownResult =
  | { outcome: "passed" | "problems" | "suite_failed"; round: number; voyageId: string; suite: SuiteView; overview: string; findings: Finding[] }
  | { outcome: "galaxy_conflict"; round: number; files: { path: string; kind: string }[]; decisionId: number }
  | { outcome: "rejected"; round: number; voyageId: string; findings: string[]; decision: boolean }
  | { outcome: "failed" | "recalled" | "out_of_fuel"; round: number; reason: string }
  /** The reading is back, but the main tree changed meanwhile: nothing is recorded until the owner has answered. */
  | { outcome: "tree_question"; round: number; voyageId: string; decisionId: number };

export type ShakedownInput = {
  /** where the order to run came from; it is stored on every decision this run answers */
  via?: Via;
  systemId: string; provider?: string; override?: boolean; signal?: AbortSignal; recallPollMs?: number;
  onEvent?: (e: AgentEvent) => void; onLaunched?: (voyageId: string) => void; timeoutMs?: number;
  /** Called once the round is claimed (`shakedown.started` is written), before the galaxy is taken in: a caller that
   *  must not wait for the suite hears here that the round is under way. Not called when the run only records. */
  onStarted?: (round: number) => void;
};

type SystemRow = { id: string; title: string | null; brief: string | null; integration_branch: string };
type VoyageRow = { id: string; system_id: string | null; role: string; status: string; provider: string; round: number; report: string | null; last_event_id: number | null };
type PlanetRow = { id: string; body_status: string; stream_id: string | null; mission: string | null; territory: string | null; depends_on: string | null; provides: string | null };
type MoonRow = { id: string; task_id: string | null; status: string | null; round: number };
type DecisionRow = { id: number; kind: string; target_kind: string; target_id: string; reasoning: string | null; status: string };
type Event = ReturnType<typeof rowToEvent>;
type Stopped = "galaxy_conflict" | "recalled" | "error" | "deferred";

const TREE_FINDING = "the main tree changed while the orchestrator was reading";
const GONE = "the process that ran it is gone";

function loadSystem(g: Galaxy, systemId: string): SystemRow {
  const system = g.db.get<SystemRow>("systems.byId", { id: systemId });
  if (!system) throw new Refusal(`system '${systemId}' does not exist`);
  return system;
}
const nameOf = (system: SystemRow): string => system.title || system.id;
const eventsOf = (g: Galaxy, systemId: string): Event[] => g.db.all<Row>("events.shakedownBySystem", { system_id: systemId }).map(rowToEvent);
const voyagesOf = (g: Galaxy, systemId: string): VoyageRow[] => g.db.all<VoyageRow>("voyages.shakedownBySystem", { system_id: systemId });
const roundOf = (event: Event): number => (typeof event.payload["round"] === "number" ? event.payload["round"] : 0);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, 400);
const treeQuestion = (system: SystemRow, id: number): string =>
  `system ${nameOf(system)} has an unanswered main-tree question (decision ${id}) — answer it first: nexus decision answer ${id} --mine | --not-mine`;
const pendingOf = (g: Galaxy, systemId: string, kind: string): DecisionRow | undefined =>
  g.db.all<DecisionRow>("decisions.pendingByTarget", { target_id: systemId }).find((d) => d.kind === kind && d.target_kind === "system" && d.target_id === systemId);

/**
 * A round that ends with nothing for the owner to do leaves standing what stood before it. Its claim answered the
 * request to land, so when what stands is a passed shakedown that is not stale, the request is opened again.
 */
function landStandsAgain(g: Galaxy, systemId: string): void {
  appendAll(g.db, () => {
    const view = shakedownView(g, systemId);
    return view.status === "passed" && !view.stale ? openLand(g, systemId, view) : [];
  });
}

function stopped(systemId: string, round: number, kind: Stopped, extra: Record<string, unknown> = {}): NexusEvent {
  return { kind: "shakedown.stopped", system_id: systemId, payload: { round, kind, ...extra } };
}
/** The decision a round that could not be carried out opens when no voyage flew for it. */
function failedDecision(system: SystemRow, reason: string): NexusEvent {
  return { kind: "decision.opened", system_id: system.id, payload: { kind: "shakedown_failed", target_kind: "system", target_id: system.id,
    reasoning: `the shakedown of ${nameOf(system)} could not be carried out: ${reason}. Running it again is the reply.` } };
}

/** The newest round on record: its events, what it has reached, and whether it is still open. */
function newestRound(events: Event[]): { round: number; open: boolean; reviewed: boolean; takenIn: Event | undefined; suite: Event | undefined } | null {
  const start = events.filter((e) => e.kind === "shakedown.started").at(-1);
  if (!start) return null;
  const round = roundOf(start);
  const own = events.filter((e) => roundOf(e) === round);
  const closing = (e: Event): boolean => e.kind === "system.reviewed" || e.kind === "shakedown.stopped" || e.kind === "shakedown.rejected";
  return {
    round, open: !own.some((e) => e.id > start.id && closing(e)), reviewed: own.some((e) => e.kind === "system.reviewed"),
    takenIn: own.filter((e) => e.kind === "galaxy.taken_in").at(-1), suite: own.filter((e) => e.kind === "suite.ran").at(-1),
  };
}

function suiteOf(event: Event): SuiteView {
  const p = event.payload;
  return { passed: p["passed"] === true, exit_code: typeof p["exit_code"] === "number" ? p["exit_code"] : null,
    duration_ms: typeof p["duration_ms"] === "number" ? p["duration_ms"] : 0, timed_out: p["timed_out"] === true, command: text(p["command"]), tail: text(p["tail"]) };
}

/** What a round stands on: the two commits it is of, and its suite's result. Null while the round has no suite result. */
function standing(g: Galaxy, systemId: string, round: number): { takenIn: Event; suite: Event; hqSha: string; galaxySha: string } | null {
  const own = eventsOf(g, systemId).filter((e) => roundOf(e) === round);
  const takenIn = own.filter((e) => e.kind === "galaxy.taken_in").at(-1); const suite = own.filter((e) => e.kind === "suite.ran").at(-1);
  if (!takenIn || !suite || suite.id < takenIn.id) return null;
  return { takenIn, suite, hqSha: text(takenIn.payload["hq_sha"]), galaxySha: text(takenIn.payload["galaxy_sha"]) };
}

/** What was recorded for this reading, if anything. */
function recordedFor(g: Galaxy, systemId: string, voyageId: string): ShakedownResult | null {
  const events = eventsOf(g, systemId);
  const ev = events.find((e) => (e.kind === "system.reviewed" || e.kind === "shakedown.rejected") && e.payload["voyage_id"] === voyageId);
  if (!ev) return null;
  const round = roundOf(ev);
  if (ev.kind === "shakedown.rejected") return { outcome: "rejected", round, voyageId, findings: ev.payload["findings"] as string[], decision: false };
  const suite = events.filter((e) => e.kind === "suite.ran" && roundOf(e) === round && e.id < ev.id).at(-1);
  return { outcome: ev.payload["result"] as "passed" | "problems" | "suite_failed", round, voyageId, suite: suite ? suiteOf(suite) : { passed: false, exit_code: null, duration_ms: 0, timed_out: false, command: "", tail: "" },
    overview: text(ev.payload["overview"]), findings: ev.payload["findings"] as Finding[] };
}

/** The newest reading that came back and was neither recorded nor left behind by a later run or a stop of its round. */
function unrecordedVoyage(g: Galaxy, systemId: string): VoyageRow | undefined {
  const voyage = voyagesOf(g, systemId).at(-1);
  if (!voyage || voyage.status !== "docked" || recordedFor(g, systemId, voyage.id)) return undefined;
  const later = eventsOf(g, systemId).some((e) => e.id > (voyage.last_event_id ?? 0) && (e.kind === "shakedown.started" || e.kind === "shakedown.stopped"));
  return later ? undefined : voyage;
}

/** How many replies in a row were turned away at the check, up to now. */
function rejectionsInARow(events: Event[]): number {
  let n = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind === "shakedown.rejected") n++;
    else if (e.kind === "system.reviewed") break;
    else if (e.kind === "shakedown.stopped" && (e.payload["kind"] === "error" || e.payload["kind"] === "galaxy_conflict")) break;
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------------------------
// The prompt

function list(json: string | null): string[] {
  try { const value: unknown = JSON.parse(json ?? "[]"); return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }
  catch { return []; }
}

function streamsText(g: Galaxy, systemId: string): string {
  const block = (s: { id: string; mission: string; territory: string[]; dependsOn: string[]; provides: string }): string =>
    [`### Stream ${s.id}`, `Mission: ${s.mission.trim() || "(none given)"}`, `Territory: ${s.territory.length ? s.territory.join(", ") : "(none given)"}`,
      `Depends on: ${s.dependsOn.length ? s.dependsOn.join(", ") : "none"}`, `Provides: ${s.provides.trim() || "(nothing said)"}`].join("\n");
  const map = mapView(g, systemId);
  if (map.status === "approved" && map.streams.length > 0) {
    return [`The orchestrator drew this map and the owner approved it.`, "", (map.overview ?? "").trim(), "", ...map.streams.map((s) => `${block(s)}\n`)].join("\n").trim();
  }
  const planets = g.db.all<PlanetRow>("planets.bySystem", { system_id: systemId }).filter((planet) => planet.body_status === "assigned");
  return ["The owner assigned these streams by hand.", "", ...planets.map((planet) => `${block({ id: planet.stream_id ?? planet.id, mission: planet.mission ?? "",
    territory: list(planet.territory), dependsOn: list(planet.depends_on), provides: planet.provides ?? "" })}\n`)].join("\n").trim();
}

function tasksText(g: Galaxy, systemId: string): string {
  const out: string[] = [];
  for (const planet of g.db.all<PlanetRow>("planets.bySystem", { system_id: systemId })) {
    for (const moon of g.db.all<MoonRow>("moons.byPlanet", { planet_id: planet.id })) {
      if (moon.task_id === null) continue;
      const verdict = g.db.all<{ verdict: string }>("verdicts.byTask", { task_id: moon.task_id }).at(-1)?.verdict;
      out.push(`- ${moon.task_id} (stream ${planet.stream_id ?? "?"}): ${moonStatusWord(moon.status)}, ${moon.round} ${moon.round === 1 ? "round" : "rounds"}, customs said ${verdict ?? "nothing"}`);
    }
  }
  return out.length ? out.join("\n") : "(no task is on record)";
}

function suiteText(suite: SuiteView): string {
  const result = suite.passed ? "passed" : suite.timed_out ? "FAILED (timed out)" : `FAILED (exit code ${suite.exit_code ?? "none"})`;
  const tail = suite.tail.trim() ? suite.tail.replace(/\r\n?/g, "\n").split("\n").map((line) => `    ${line}`).join("\n") : "    (no output)";
  return [`Command: ${suite.command}`, `Result: ${result}`, `Duration: ${Math.round(suite.duration_ms / 1000)} s`, "", "The last lines of its output:", "", tail].join("\n");
}

function shakedownPrompt(g: Galaxy, system: SystemRow, on: { takenIn: Event; suite: Event; hqSha: string; galaxySha: string }, previous: string[]): string {
  const exclusions = [...new Set([...pipelineAllowlist(g.config.pipeline), ...g.config.routing.security_routed, ...g.config.routing.do_not_touch])];
  const commits = typeof on.takenIn.payload["commits"] === "number" ? on.takenIn.payload["commits"] : 0;
  const takenIn = on.takenIn.payload["merged"] === true
    ? `Before this, Fleet HQ took in ${commits} ${commits === 1 ? "commit" : "commits"} of the galaxy in one merge commit ("Take in the galaxy"). Those commits are not this system's work, and the range leaves them out.`
    : "The galaxy held nothing that Fleet HQ did not already have.";
  const before = previous.length === 0 ? "" :
    `## Your last reply was turned away\n\nThe program that reads your reply could not read the last one for certain. It said:\n\n${previous.map((finding) => `- ${finding}`).join("\n")}\n\nRead the system again and reply in the exact shape below.\n\n`;
  return renderPrompt(promptPath("shakedown.md"), {
    system_id: system.id, title: nameOf(system), brief: (system.brief ?? "").trim() || "(no brief was given)",
    streams: streamsText(g, system.id), range: `\`${on.galaxySha}..${on.hqSha}\``, taken_in: takenIn, tasks: tasksText(g, system.id),
    suite: suiteText(suiteOf(on.suite)), exclusions: exclusions.map((entry) => `- ${entry}`).join("\n"), previous_findings: before,
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Recording

/**
 * One transaction: the rejection and, the second time in a row, the decision. Written once however often it is called.
 * `also` is written with it (the answer to a main-tree question).
 */
function rejectShakedown(g: Galaxy, system: SystemRow, voyage: VoyageRow, findings: string[], also: NexusEvent[] = []): ShakedownResult {
  let decision = false; let written = false;
  appendAll(g.db, () => {
    if (recordedFor(g, system.id, voyage.id)) return [];
    written = true;
    const events: NexusEvent[] = [{ kind: "shakedown.rejected", system_id: system.id, voyage_id: voyage.id, payload: { round: voyage.round, voyage_id: voyage.id, kind: "check", findings } }];
    if (rejectionsInARow(eventsOf(g, system.id)) >= 1) {
      decision = true;
      events.push({ kind: "decision.opened", system_id: system.id, payload: { kind: "shakedown_rejected", target_kind: "system", target_id: system.id,
        reasoning: `two replies in a row to the shakedown of ${nameOf(system)} could not be read: ${findings.join("; ")}. Running it again is the reply; the suite is not run again while Fleet HQ and the galaxy stand where they are.` } });
    }
    return [...events, ...also];
  });
  return written ? { outcome: "rejected", round: voyage.round, voyageId: voyage.id, findings, decision } : recordedFor(g, system.id, voyage.id)!;
}

/**
 * Record what a reading brought back: `system.reviewed` with the result, or `shakedown.rejected`. The result is the
 * suite's first: a red suite is `suite_failed` whatever the reply said. Safe to call again.
 */
/** Whether the orchestrator's reading came back and has not been recorded: running the shakedown records it with no flight. */
export function shakedownReturned(g: Galaxy, systemId: string): boolean { return unrecordedVoyage(g, systemId) !== undefined; }

export function recordShakedown(g: Galaxy, systemId: string, voyageId: string): ShakedownResult {
  const system = loadSystem(g, systemId);
  const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
  if (!voyage || voyage.role !== "shakedown" || voyage.system_id !== systemId || voyage.status !== "docked") throw new Refusal(`voyage '${voyageId}' is not a reading of the shakedown of ${nameOf(system)} that came back`);
  const before = recordedFor(g, systemId, voyageId);
  if (before) return before;
  const moved = (): boolean => unrecordedVoyage(g, systemId)?.id !== voyageId;
  if (moved()) throw new Refusal(`the shakedown of ${nameOf(system)} has moved on: the reading '${voyageId}' is not recorded`);
  const on = standing(g, systemId, voyage.round);
  if (!on) throw new Refusal(`round ${voyage.round} of the shakedown of ${nameOf(system)} has no suite result: the reading '${voyageId}' is not recorded`);

  let raw = "";
  try { raw = String((JSON.parse(voyage.report ?? "null") as ShakedownReport | null)?.raw ?? ""); } catch { raw = ""; }
  if (!raw.trim()) return rejectShakedown(g, system, voyage, ["the reading came back empty"]);
  const parsed = parseShakedown(raw);
  const problems = shakedownCheck(parsed);
  if (problems.length > 0 || parsed.status === null) return rejectShakedown(g, system, voyage, problems.length ? problems : ["no status line"]);

  const suite = suiteOf(on.suite);
  const blocking = parsed.findings.some((finding) => finding.severity === "blocking");
  const result = !suite.passed ? "suite_failed" : blocking ? "problems" : "passed";
  const rows = appendAll(g.db, () => {
    if (recordedFor(g, systemId, voyageId)) return [];
    if (moved()) throw new Refusal(`the shakedown of ${nameOf(system)} has moved on: the reading '${voyageId}' is not recorded`);
    return [{ kind: "system.reviewed", system_id: systemId, voyage_id: voyageId, payload: { round: voyage.round, voyage_id: voyageId, hq_sha: on.hqSha, galaxy_sha: on.galaxySha,
      suite_passed: suite.passed, status: parsed.status, result, overview: parsed.overview, findings: parsed.findings } },
      // A shakedown that passed asks the owner to land the system.
      ...(result === "passed" ? openLand(g, systemId, { round: voyage.round, hq_sha: on.hqSha, galaxy_sha: on.galaxySha }) : [])];
  });
  if (rows.length === 0) return recordedFor(g, systemId, voyageId)!;
  return { outcome: result, round: voyage.round, voyageId, suite, overview: parsed.overview, findings: parsed.findings };
}

/** The newest recorded shakedown as text: the suite's result, then the orchestrator's reply in the reply form. */
export function showShakedown(g: Galaxy, systemId: string): string {
  const system = loadSystem(g, systemId);
  const events = eventsOf(g, systemId);
  const ev = events.filter((e) => e.kind === "system.reviewed").at(-1);
  if (!ev) throw new Refusal(`system ${nameOf(system)} has no recorded shakedown to show`);
  const round = roundOf(ev); const p = ev.payload;
  const ran = events.filter((e) => e.kind === "suite.ran" && roundOf(e) === round && e.id < ev.id).at(-1);
  const suite = ran ? suiteOf(ran) : null;
  const result = p["result"] === "passed" ? "passed" : p["result"] === "problems" ? "found blocking problems" : "the suite failed";
  const view = shakedownView(g, systemId);
  const head = [
    `Shakedown of ${nameOf(system)}, round ${round}: ${result}${view.round === round && view.stale ? " (stale: Fleet HQ or the galaxy has moved since; run the shakedown again)" : ""}`,
    suite ? `Suite: ${suite.passed ? "passed" : suite.timed_out ? "failed (timed out)" : `failed (exit code ${suite.exit_code ?? "none"})`} in ${Math.round(suite.duration_ms / 1000)} s: ${suite.command}` : "Suite: no result on record",
    `Fleet HQ ${text(p["hq_sha"]).slice(0, 10)}, the galaxy ${text(p["galaxy_sha"]).slice(0, 10)}`,
  ];
  const status = p["status"] === "PROBLEMS" ? "PROBLEMS" : "PASSED";
  return `${head.join("\n")}\n\n${renderShakedown({ status, overview: text(p["overview"]), findings: (p["findings"] as Finding[] | undefined) ?? [] })}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The round

/** Choose who reads, or refuse in the limiter's words. Asked before anything is written, and again before the reading. */
function chooseReader(g: Galaxy, input: ShakedownInput): { provider: string; model: string | undefined; reroutedFrom?: { provider: string; reason: string } } {
  const choice = chooseProvider(g, { role: "shakedown", tier: null, mayRefuel: false, ...(input.provider !== undefined ? { requested: input.provider } : {}), override: input.override === true });
  if (choice.kind === "held") {
    const reset = choice.until ? `, resets ${choice.until}` : "";
    throw new Refusal(`Fleet HQ is waiting on ${choice.provider} fuel (${choice.reason})${reset}`, { provider: choice.provider, reason: choice.reason, until: choice.until ?? null, can_refuel: null });
  }
  if (choice.kind === "none") throw new Refusal(choice.message);
  const provider = choice.provider;
  if (!g.adapters[provider]) throw new Refusal(`provider '${provider}' is not configured`);
  refuseIfAtCap(g, provider);
  refuseIfSkyFull(g);
  const tier = g.config.providers[provider]?.tiers?.[0];
  return { provider, model: tier ? g.config.providers[provider]?.models?.[tier] : undefined, ...(choice.reroutedFrom ? { reroutedFrom: choice.reroutedFrom } : {}) };
}

/**
 * Run the shakedown of a system, or finish the round that was cut short. It is the reply to every shakedown decision.
 * A reading that came back and was never recorded is recorded instead, with no flight and also under a ground stop.
 */
export async function runShakedown(g: Galaxy, input: ShakedownInput): Promise<ShakedownResult> {
  const { systemId } = input;
  const system = loadSystem(g, systemId);

  const back = unrecordedVoyage(g, systemId);
  if (back) {
    const tree = pendingSystemTree(g, systemId);
    if (tree) throw new Refusal(treeQuestion(system, tree.id));
    return recordShakedown(g, systemId, back.id);
  }

  // A reading whose process died is ended as failed first; this run is then the reply to it. Under a ground stop
  // nothing is touched: the scheduler recalls a dead round there, and this command is refused below.
  const stop = stopCovering(g, { systemId });
  const first = shakedownView(g, systemId);
  if (!stop && first.owner_pid !== null && !pidAlive(first.owner_pid, first.started_ts ?? undefined)
    && voyagesOf(g, systemId).some((v) => v.status === "launched" || v.status === "working")) failStaleShakedown(g, { systemId });

  const before = shakedownView(g, systemId);
  if (before.refusal) throw new Refusal(before.refusal, stop ? { stop } : undefined);
  const previous = before.status === "rejected" ? before.check_findings : [];

  // Nothing is written until all of this has passed.
  const hq = hqWorktree(g, systemId);
  const dirty = g.git.statusPaths(hq).length > 0;
  chooseReader(g, input);

  const landing = landingSettings(g.config); const ref = galaxyRef(g);
  let trouble: string | null = null; let galaxySha = "";
  if (landing.via === "pull_request") {
    try { g.git.fetchRemote(landing.remote); } catch (error) { trouble = `fetching '${landing.remote}' failed: ${message(error)}`; }
  }
  if (trouble === null) {
    try { galaxySha = g.git.revParse(ref); } catch { trouble = `the galaxy's branch '${ref}' does not exist`; }
  }

  // The claim: one transaction says whose round it is, sets aside what this run replies to, and decides whether the
  // newest round's suite result still stands. Read again under the write lock, so of two senders one is refused.
  const busy = trouble === null ? suiteBusy(g) : null;   // asked outside the transaction: it may have to ask the system about a pid
  let round = 0; let reuse = false; let hqBefore = "";
  appendAll(g.db, () => {
    const now = shakedownView(g, systemId);
    if (now.refusal) throw new Refusal(now.refusal);
    hqBefore = g.git.revParse(system.integration_branch);
    const newest = newestRound(eventsOf(g, systemId));
    const on = newest && !newest.reviewed ? standing(g, systemId, newest.round) : null;
    // The suite's result stands for the same two commits and the same command; a changed command is run.
    reuse = trouble === null && on !== null && on.hqSha === hqBefore && on.galaxySha === galaxySha && on.suite.payload["command"] === shakedownSettings(g.config).suiteCommand;
    // A reading alone merges nothing, so only a whole round needs Fleet HQ's worktree clean.
    if (!reuse && dirty) throw new Refusal(`Fleet HQ's worktree at ${hq} has uncommitted changes — commit or remove them first; nothing was merged`);
    if (!reuse && busy) throw new Refusal(`the suite of system ${busy.systemId} is running; one suite runs at a time`);
    const events: NexusEvent[] = [];
    // A round a dead process left open and that cannot be carried on is ended before the next one starts.
    if (newest && newest.open && !reuse) events.push(stopped(systemId, newest.round, "deferred", { reason: GONE }));
    round = reuse ? newest!.round : (newest?.round ?? 0) + 1;
    events.push({ kind: "shakedown.started", system_id: systemId, payload: { round, hq_sha: hqBefore, owner_pid: process.pid, ...(reuse ? { reading_only: true } : {}) } });
    events.push(...clearShakedownTrouble(g, systemId, "rerun", viaOf(input)));
    if (trouble !== null) events.push(stopped(systemId, round, "error", { reason: trouble }), failedDecision(system, trouble));
    return events;
  });
  if (trouble !== null) return { outcome: "failed", round, reason: trouble };
  input.onStarted?.(round);

  /** End the round because it could not be carried out: the owner must look. */
  const fail = (reason: string): ShakedownResult => {
    appendAll(g.db, () => [stopped(systemId, round, "error", { reason }), ...(pendingOf(g, systemId, "shakedown_failed") ? [] : [failedDecision(system, reason)])]);
    return { outcome: "failed", round, reason };
  };
  /** End the round with nothing for the owner to do: what stood before it stands, and the next run carries on. */
  const leave = (kind: "recalled" | "deferred", reason: string): void => { append(g.db, stopped(systemId, round, kind, { reason })); landStandsAgain(g, systemId); };

  try {
    if (!reuse) {
      // Stage 1: Fleet HQ takes in the galaxy.
      let hqSha = hqBefore; let merged = false; let commits = 0;
      const stoppedNow = (): ShakedownResult | null => {
        const standingStop = stopCovering(g, { systemId });
        if (!standingStop) return null;
        leave("recalled", "a ground stop was issued");
        return { outcome: "recalled", round, reason: stopMessage(g, standingStop) };
      };
      const early = stoppedNow(); if (early) return early;
      if (!g.git.isAncestor(galaxySha, hqBefore)) {
        commits = g.git.commitsBetween(hqBefore, galaxySha);
        // The commit that was read, not the branch's name: what is merged is what is recorded.
        const merge = g.git.mergeNoFF(hq, galaxySha, "Take in the galaxy");
        if (!merge.ok) {
          const files = merge.kinds.map((c) => ({ path: c.path, kind: c.kind }));
          appendAll(g.db, () => [
            stopped(systemId, round, "galaxy_conflict", { files }),
            { kind: "decision.opened", system_id: systemId, payload: { kind: "galaxy_conflict", target_kind: "system", target_id: systemId,
              reasoning: `the galaxy (${ref}) conflicts with Fleet HQ of ${nameOf(system)} in ${files.length} ${files.length === 1 ? "file" : "files"}: ${files.map((f) => f.path).join(", ")}. Nothing was merged. Merge ${ref} into ${system.integration_branch} by hand in Fleet HQ's worktree (${hq}), commit, and run the shakedown again: that is the reply.` } },
          ]);
          return { outcome: "galaxy_conflict", round, files, decisionId: pendingOf(g, systemId, "galaxy_conflict")?.id ?? 0 };
        }
        hqSha = merge.sha; merged = true;
      }
      append(g.db, { kind: "galaxy.taken_in", system_id: systemId, payload: { round, galaxy_ref: ref, galaxy_sha: galaxySha, hq_sha: hqSha, merged, commits } });

      // Stage 2: the suite, once, at exactly that commit. A ground stop issued meanwhile ends it.
      const late = stoppedNow(); if (late) return late;
      const ac = new AbortController(); let recalled = false;
      const onAbort = (): void => ac.abort();
      if (input.signal?.aborted) ac.abort(); else input.signal?.addEventListener("abort", onAbort, { once: true });
      // A failed check must never break the round: the next tick asks again.
      const poll = setInterval(() => { try { if (stopCovering(g, { systemId })) { recalled = true; ac.abort(); } } catch { /* asked again on the next tick */ } }, input.recallPollMs ?? RECALL_POLL_MS);
      let ran;
      try { ran = await runSuite(g, { systemId, sha: hqSha, signal: ac.signal }); }
      catch (error) {
        if (error instanceof Refusal) { leave("deferred", error.message); throw error; }
        return fail(`the suite could not be started: ${message(error)}`);
      } finally { clearInterval(poll); input.signal?.removeEventListener("abort", onAbort); }
      if (ran.aborted) {
        const reason = recalled || stopCovering(g, { systemId }) ? "a ground stop was issued while the suite ran" : "the run was interrupted while the suite ran";
        leave(recalled || stopCovering(g, { systemId }) ? "recalled" : "deferred", reason);
        return { outcome: "recalled", round, reason };
      }
      append(g.db, { kind: "suite.ran", system_id: systemId, payload: { round, command: ran.command, exit_code: ran.exitCode, duration_ms: ran.durationMs,
        timed_out: ran.timedOut, passed: ran.passed, tail: ran.tail, hq_sha: hqSha } });
    }

    // Stage 3: the orchestrator reads, in the suite's worktree, brought back to exactly the commit the suite ran on.
    const on = standing(g, systemId, round);
    if (!on) return fail("the round has no suite result to read against");
    const worktree = suiteWorktree(g, systemId);
    g.git.worktreeAddDetached(worktree, on.hqSha);
    g.git.resetWorktreeTo(worktree, on.hqSha);

    let reader;
    try { reader = chooseReader(g, input); }
    catch (error) {
      if (!(error instanceof Refusal)) throw error;
      leave("deferred", error.message);
      // A wait for fuel is an outcome the scheduler acts on; anything else (no flight slot) is the refusal it would have been.
      if (error.details?.["provider"] === undefined) throw error;
      return { outcome: "out_of_fuel", round, reason: error.message };
    }
    if (reader.reroutedFrom) append(g.db, { kind: "limiter.rerouted", system_id: systemId, payload: { system_id: systemId, from: reader.reroutedFrom.provider, to: reader.provider, reason: reader.reroutedFrom.reason } });

    let outcome;
    try {
      outcome = await runVoyage(g, {
        role: "shakedown", systemId, provider: reader.provider, worktree, touch: [], ...(reader.model ? { model: reader.model } : {}),
        ...(input.onEvent ? { onEvent: input.onEvent } : {}), ...(input.signal ? { signal: input.signal } : {}), ...(input.onLaunched ? { onLaunched: input.onLaunched } : {}),
        ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}), ...(input.recallPollMs !== undefined ? { recallPollMs: input.recallPollMs } : {}),
        job: { role: "shakedown", specPath: "", specText: "", prompt: shakedownPrompt(g, system, on, previous), round },
      });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      // The launch itself was refused (a ground stop in that instant, no flight slot): nothing flew.
      const stopNow = stopCovering(g, { systemId });
      leave(stopNow ? "recalled" : "deferred", error.message);
      if (stopNow) return { outcome: "recalled", round, reason: stopMessage(g, stopNow) };
      throw error;
    }

    if (!outcome.done) {
      const reason = outcome.parkReason ?? "backend_failure";
      if (reason === "recalled") { leave("recalled", "a ground stop was issued while the orchestrator was reading"); return { outcome: "recalled", round, reason }; }
      if (reason === "out_of_fuel") { leave("deferred", `the ${reader.provider} pool ran dry while the orchestrator was reading`); return { outcome: "out_of_fuel", round, reason }; }
      // The voyage's own failure opened the decision; the round is ended with it.
      append(g.db, stopped(systemId, round, "error", { reason: reasonWord(reason) }));
      return { outcome: "failed", round, reason };
    }
    const tree = pendingSystemTree(g, systemId);
    if (tree) return { outcome: "tree_question", round, voyageId: outcome.voyageId, decisionId: tree.id };
    return recordShakedown(g, systemId, outcome.voyageId);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    return fail(message(error));
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// A round whose process is gone, and the main-tree question

/** The system's open round whose process is gone, with the reading that was flying for it, if one was. Refuses anything else. */
function staleRound(g: Galaxy, systemId: string): { system: SystemRow; round: number; voyage: VoyageRow | undefined } {
  const system = loadSystem(g, systemId);
  const view = shakedownView(g, systemId);
  if (view.owner_pid === null) throw new Refusal(`no shakedown of ${nameOf(system)} is under way`);
  if (pidAlive(view.owner_pid, view.started_ts ?? undefined)) throw new Refusal(`the shakedown of ${nameOf(system)} is running in a live process`);
  // A reading that came back is not thrown away with the round: running the shakedown records it, with no flight.
  if (unrecordedVoyage(g, systemId)) throw new Refusal(`a reading of the shakedown of ${nameOf(system)} came back and waits to be recorded: run the shakedown to record it`);
  return { system, round: view.round, voyage: voyagesOf(g, systemId).filter((v) => v.status === "launched" || v.status === "working").at(-1) };
}

/**
 * A round whose process died (crash, kill, reboot) would read "running the suite" or "the orchestrator is reading" for
 * ever, and its reading would keep a flight slot. It is ended as failed, with the decision on the system; running the
 * shakedown again is the reply, and a suite result that still stands is not run again.
 */
export function failStaleShakedown(g: Galaxy, input: { systemId: string }): { round: number } {
  let round = 0;
  appendAll(g.db, () => {
    const stale = staleRound(g, input.systemId);
    round = stale.round;
    return [
      ...(stale.voyage ? systemFailEvents(g, { systemId: input.systemId, voyageId: stale.voyage.id, reason: "stale", details: "the reading's process is gone" }) : [failedDecision(stale.system, GONE)]),
      stopped(input.systemId, round, "error", { reason: GONE }),
    ];
  });
  return { round };
}

/** Under a ground stop a dead round is ended the way the stop would have ended it: recalled. No decision. */
export function recallStaleShakedown(g: Galaxy, input: { systemId: string }): { round: number } {
  let round = 0;
  appendAll(g.db, () => {
    const stale = staleRound(g, input.systemId);
    const stop = stopCovering(g, { systemId: input.systemId });
    if (!stop) throw new Refusal(`no ground stop covers system '${input.systemId}'`);
    round = stale.round;
    return [
      ...(stale.voyage ? [{ kind: "voyage.recalled", system_id: input.systemId, voyage_id: stale.voyage.id, payload: { stop: { target_kind: stop.target_kind, target_id: stop.target_id }, stale: true } }] : []),
      stopped(input.systemId, round, "recalled", { reason: GONE }),
    ];
  });
  landStandsAgain(g, input.systemId);
  return { round };
}

/**
 * Answer the main-tree question a reading raised. "mine": the question is resolved and the reply is recorded.
 * "not mine": the reply is discarded as a check rejection, written with the resolution in one transaction.
 */
export function answerShakedownTree(g: Galaxy, input: { decisionId: number; answer: "mine" | "not_mine"; via?: Via }): ShakedownResult {
  const d = g.db.get<DecisionRow>("decisions.byId", { id: input.decisionId });
  if (!d) throw new Refusal(`no decision ${input.decisionId}`);
  if (d.status !== "pending") throw new Refusal(`decision ${d.id} is '${d.status}' — only a pending decision can be answered`);
  if (d.kind !== "main_tree_changed" || d.target_kind !== "system") throw new Refusal(`decision ${d.id} is not a main-tree question about a system's shakedown`);
  const systemId = d.target_id;
  const system = loadSystem(g, systemId);
  const voyageId = treeVoyage(d.reasoning);
  const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
  const resolved: NexusEvent = { kind: "decision.resolved", system_id: systemId, payload: { decision_id: d.id, outcome: input.answer, via: viaOf(input) } };
  if (!voyage || unrecordedVoyage(g, systemId)?.id !== voyageId) {
    // The reading that raised the question brought nothing back (it failed, ran dry or was recalled): only the answer is recorded.
    append(g.db, resolved);
    const status = voyage?.status;
    return { outcome: status === "out_of_fuel" || status === "recalled" ? status : "failed", round: voyage?.round ?? 0, reason: status ?? "unknown" };
  }
  if (input.answer === "mine") { append(g.db, resolved); return recordShakedown(g, systemId, voyageId); }
  return rejectShakedown(g, system, voyage, [TREE_FINDING], [resolved]);
}

/** The voyage a main-tree question names in its reasoning; empty when it names none. */
export function treeVoyage(reasoning: string | null): string {
  try { return String((JSON.parse(reasoning ?? "{}") as { voyage_id?: unknown }).voyage_id ?? ""); } catch { return ""; }
}
