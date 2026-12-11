import { appendAll } from "../../db/events.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { settleExpedition } from "./expedition-return.js";
import { expeditionView, prospectState, type ProspectState } from "./frontier-state.js";
import { viaOf, type Via } from "./via.js";

type ProspectRow = { id: string; builds_on: string; expedition_id: string | null };
type ExpeditionRow = { id: string };
type ExpeditionProspectRow = { prospect_id: string; put_back_event_id: number | null };

function frontierStateWords(state: ProspectState): string {
  if (state === "in_expedition") return "in the expedition";
  if (state === "opened") return "open";
  return state;
}

export function setOutExpedition(g: Galaxy, input: { prospects: string[]; via?: Via }): { id: string; prospects: string[] } {
  let id = "";
  appendAll(g.db, () => {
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
    id = `E-${count + 1}`;
    return [{ kind: "expedition.set_out", payload: { id, prospects: input.prospects, via: viaOf(input) } }];
  });
  return { id, prospects: input.prospects };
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
  const view = expeditionView(g);
  if (view === null) return "no expedition has set out";
  const lines = [view.line];
  view.prospects.forEach((prospect, index) => lines.push(`  ${index + 1}. ${prospect.id}  ${prospect.title}: ${prospect.put_back === null ? stateWords(prospect.state) : `put back — ${prospect.put_back}`}`));
  if (view.waiting_on_owner.length > 0) lines.push("Waiting for you", ...view.waiting_on_owner.map((entry) => `  ${entry}`));
  return lines.join("\n");
}
