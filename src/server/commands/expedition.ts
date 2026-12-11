import { landingSettings } from "../../config/schema.js";
import { appendAll, appendSteps, type NexusEvent, type Step } from "../../db/events.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { settleExpedition } from "./expedition-return.js";
import { expeditionView, prospectState, type ProspectState } from "./frontier-state.js";
import { landingNotIn } from "./shakedown-state.js";
import { createSystem, systemIdFor } from "./system.js";
import { stopCovering, stopMessage } from "./traffic.js";
import { viaOf, type Via } from "./via.js";

type ProspectRow = { id: string; title: string; purpose: string; builds_on: string; status: string; system_id: string | null; expedition_id: string | null };
type SystemRow = { id: string; base_sha: string; integration_branch: string };
type ExpeditionRow = { id: string };
type ExpeditionProspectRow = { prospect_id: string; put_back_event_id: number | null };

function frontierStateWords(state: ProspectState): string {
  if (state === "in_expedition") return "in the expedition";
  if (state === "opened") return "open";
  return state;
}

/** A return that was due and never written (a crash after the last landing) is written now: nothing else repeats it at `manual`. */
function settleFirst(g: Galaxy): void {
  try { settleExpedition(g); } catch { /* the command that follows says what stands */ }
}

export function setOutStep(g: Galaxy, input: { prospects: string[]; via?: Via }): Step {
  return () => {
    if (input.prospects.length === 0) throw new Refusal("an expedition needs at least one prospect");
    const seen = new Set<string>();
    for (const prospectId of input.prospects) {
      if (seen.has(prospectId)) throw new Refusal(`prospect '${prospectId}' is named more than once`);
      seen.add(prospectId);
      const prospect = g.db.get<ProspectRow>("prospects.byId", { id: prospectId });
      if (!prospect) throw new Refusal(`unknown prospect '${prospectId}'`);
      const state = prospectState(g, prospectId)!;
      if (state !== "sighted") throw new Refusal(`prospect '${prospectId}' is not on the frontier: it is ${frontierStateWords(state)}`);
    }
    const out = g.db.get<ExpeditionRow>("expeditions.out");
    if (out) throw new Refusal(`expedition '${out.id}' is out: one expedition at a time`);
    for (const prospectId of input.prospects) {
      const prospect = g.db.get<ProspectRow>("prospects.byId", { id: prospectId })!;
      for (const dependency of JSON.parse(prospect.builds_on) as string[]) {
        if (!seen.has(dependency) && prospectState(g, dependency) !== "landed") {
          throw new Refusal(`prospect '${prospectId}' builds on '${dependency}', which is not landed and not in this expedition`);
        }
      }
    }
    const count = g.db.get<{ n: number }>("expeditions.count")?.n ?? 0;
    const id = `E-${count + 1}`;
    return [{ kind: "expedition.set_out", payload: { id, prospects: input.prospects, via: viaOf(input) } }];
  };
}

export function setOutExpedition(g: Galaxy, input: { prospects: string[]; via?: Via }): { id: string; prospects: string[] } {
  settleFirst(g);
  const [row] = appendSteps(g.db, [setOutStep(g, input)]);
  return { id: row!.payload["id"] as string, prospects: input.prospects };
}

export function putBackProspect(g: Galaxy, input: { id: string; note: string; via?: Via }): { id: string; expeditionId: string; returned: boolean } {
  const note = input.note.trim();
  let expeditionId = "";
  appendAll(g.db, () => {
    if (note === "") throw new Refusal(`a note is needed to put '${input.id}' back`);
    const prospect = g.db.get<ProspectRow>("prospects.byId", { id: input.id });
    if (!prospect) throw new Refusal(`unknown prospect '${input.id}'`);
    const expedition = g.db.get<ExpeditionRow>("expeditions.out");
    if (!expedition) throw new Refusal("no expedition is out");
    expeditionId = expedition.id;
    const member = g.db.all<ExpeditionProspectRow>("expeditionProspects.byExpedition", { expedition_id: expedition.id })
      .find((row) => row.prospect_id === input.id && row.put_back_event_id === null);
    if (!member) throw new Refusal(`prospect '${input.id}' is not in expedition '${expedition.id}'`);
    if (prospectState(g, input.id) === "landed") throw new Refusal(`prospect '${input.id}' has landed`);
    return [{ kind: "prospect.put_back", payload: { id: input.id, expedition_id: expedition.id, note } }];
  });
  return { id: input.id, expeditionId, returned: settleExpedition(g) !== null };
}

function stateWords(state: ProspectState): string {
  if (state === "sighted") return "on the frontier";
  if (state === "in_expedition") return "waiting to be opened";
  if (state === "opened") return "open";
  return state;
}

export function showExpedition(g: Galaxy): string {
  settleFirst(g);
  const view = expeditionView(g);
  if (view === null) return "no expedition has set out";
  const lines = [view.line];
  view.prospects.forEach((prospect, index) => lines.push(`  ${index + 1}. ${prospect.id}  ${prospect.title}: ${prospect.put_back === null ? stateWords(prospect.state) : `put back — ${prospect.put_back}`}`));
  if (view.waiting_on_owner.length > 0) lines.push("Waiting for you", ...view.waiting_on_owner.map((entry) => `  ${entry}`));
  return lines.join("\n");
}

/**
 * Why `ref` cannot be the base of this prospect's system: it does not hold the landing of something the prospect builds
 * on (a landing on record whose branch has not moved, or a branch that went another way). Null when it holds them all.
 */
function baseGap(g: Galaxy, prospect: ProspectRow, ref: string, name: string): string | null {
  for (const dependency of JSON.parse(prospect.builds_on) as string[]) {
    const systemId = g.db.get<ProspectRow>("prospects.byId", { id: dependency })?.system_id;
    const system = systemId ? g.db.get<SystemRow>("systems.byId", { id: systemId }) : undefined;
    const gap = system ? landingNotIn(g, system.id, ref) : null;
    if (!system || !gap) continue;
    if (gap.behind) return `prospect '${prospect.id}' builds on '${dependency}', whose landing is on record but ${gap.branch} has not moved: land ${system.id} again`;
    return `prospect '${prospect.id}' builds on '${dependency}', but ${name} does not hold its landing: merge ${system.integration_branch} into ${name} yourself`;
  }
  return null;
}

/**
 * Why this prospect cannot be opened as a system now; null when it can. A prospect on the frontier may be opened while
 * no expedition is out (it then sets out as an expedition of one); while one is out, only its own prospects open, each
 * once what it builds on has landed, and no more at a time than `scheduler.max_concurrent_systems`.
 */
export function openRefusal(g: Galaxy, id: string): string | null {
  const prospect = g.db.get<ProspectRow>("prospects.byId", { id });
  if (!prospect) return `unknown prospect '${id}'`;
  if (prospect.status === "dropped") return `prospect '${id}' has been dropped`;
  if (prospect.system_id !== null) return `prospect '${id}' is already open as ${prospect.system_id}`;
  const stop = stopCovering(g, {});
  if (stop) return stopMessage(g, stop);
  for (const dependency of JSON.parse(prospect.builds_on) as string[]) {
    if (prospectState(g, dependency) !== "landed") return `prospect '${id}' builds on '${dependency}', which has not landed`;
  }
  // Landed on record is not enough: the system is cut from the galaxy's branch, which must hold that work. With a
  // landing by pull request the base is known only after a fetch, so `openProspect` asks there.
  const landing = landingSettings(g.config);
  if (landing.via !== "pull_request") {
    const gap = baseGap(g, prospect, `refs/heads/${landing.branch}`, landing.branch);
    if (gap !== null) return gap;
  }
  const out = g.db.get<ExpeditionRow>("expeditions.out");
  if (out) {
    if (prospect.expedition_id !== out.id) return `expedition ${out.id} is out: open '${id}' after it returns, or put it in the next one`;
    const max = g.config.scheduler.max_concurrent_systems;
    const open = g.db.all<ExpeditionProspectRow>("expeditionProspects.byExpedition", { expedition_id: out.id })
      .filter((row) => row.put_back_event_id === null && prospectState(g, row.prospect_id) === "opened").length;
    if (open >= max) return `${open} of ${max} systems of expedition ${out.id} are open: land or put one back first`;
  }
  const systemId = systemIdFor(id);
  if (g.db.get("systems.byId", { id: systemId })) return `system '${systemId}' already exists: prospect '${id}' cannot be opened under that id today`;
  return null;
}

/** The first prospect of the expedition that is out, in its order, that may be opened now. */
export function nextToOpen(g: Galaxy): string | null {
  const out = g.db.get<ExpeditionRow>("expeditions.out");
  if (!out) return null;
  const rows = g.db.all<ExpeditionProspectRow>("expeditionProspects.byExpedition", { expedition_id: out.id });
  return rows.find((row) => row.put_back_event_id === null && openRefusal(g, row.prospect_id) === null)?.prospect_id ?? null;
}

const firstLine = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "git gave no reason";

/**
 * The commit a new system is cut from: the head of the galaxy's branch (`landing.branch`, where landings arrive; the
 * main tree's head when the owner's folder is on that branch), or after a landing by pull request the remote's branch.
 */
function openingBase(g: Galaxy): { baseSha: string; from: string } {
  const landing = landingSettings(g.config);
  if (landing.via !== "pull_request") {
    let baseSha: string;
    try { baseSha = g.git.revParse(`refs/heads/${landing.branch}`); }
    catch { throw new Refusal(`the galaxy's branch '${landing.branch}' does not exist, so no system is opened: set landing.branch to the branch systems land on`); }
    return { baseSha, from: g.git.currentBranch() === landing.branch ? "main tree" : landing.branch };
  }
  const from = `${landing.remote}/${landing.branch}`;
  try {
    g.git.fetchRemote(landing.remote);
    return { baseSha: g.git.revParse(`refs/remotes/${from}`), from };
  } catch (error) { throw new Refusal(`${from} could not be fetched, so no system is opened: ${firstLine(error)}`); }
}

/**
 * Open a prospect as a system: `system.created` and `prospect.opened` in one transaction (with `expedition.set_out`
 * for an expedition of one), then the integration branch. A call for a prospect whose system is on record without
 * its branch (a crash in between) creates the branch and opens nothing twice.
 */
export function openProspect(g: Galaxy, input: { id: string; via?: Via }): { id: string; systemId: string; baseSha: string; from: string } {
  const landing = landingSettings(g.config);
  const from = landing.via === "pull_request" ? `${landing.remote}/${landing.branch}` : "main tree";
  const before = g.db.get<ProspectRow>("prospects.byId", { id: input.id });
  if (before && before.system_id !== null) {
    const system = g.db.get<SystemRow>("systems.byId", { id: before.system_id });
    if (system && !g.git.branchExists(system.integration_branch)) {
      g.git.createBranch(system.integration_branch, system.base_sha);
      return { id: input.id, systemId: system.id, baseSha: system.base_sha, from };
    }
  }
  const refusal = openRefusal(g, input.id);
  if (refusal !== null) throw new Refusal(refusal);
  const prospect = before!;
  const base = openingBase(g);
  const gap = baseGap(g, prospect, base.baseSha, base.from);
  if (gap !== null) throw new Refusal(gap);
  const created = createSystem(g, {
    slug: prospect.id, title: prospect.title, brief: `${prospect.title}\n\n${prospect.purpose}`, prospectId: prospect.id, baseSha: base.baseSha,
    alsoAppend: (systemId) => {
      // Asked again under the write lock: another process may have opened it, sent an expedition or issued a stop.
      const again = openRefusal(g, prospect.id);
      if (again !== null) throw new Refusal(again);
      const events: NexusEvent[] = [];
      let expeditionId = g.db.get<ExpeditionRow>("expeditions.out")?.id;
      if (expeditionId === undefined) {
        expeditionId = `E-${(g.db.get<{ n: number }>("expeditions.count")?.n ?? 0) + 1}`;
        events.push({ kind: "expedition.set_out", payload: { id: expeditionId, prospects: [prospect.id], via: viaOf(input) } });
      }
      events.push({ kind: "prospect.opened", system_id: systemId, payload: { id: prospect.id, expedition_id: expeditionId, via: viaOf(input) } });
      return events;
    },
  });
  return { id: prospect.id, systemId: created.systemId, baseSha: created.baseSha, from: base.from };
}
