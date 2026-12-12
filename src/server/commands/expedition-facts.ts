import { rowToEvent } from "../../db/events.js";
import type { Row } from "../../db/open.js";
import type { Galaxy } from "../galaxy.js";
import { prospectState } from "./frontier-state.js";
import { landingView, shakedownView } from "./shakedown-state.js";

export type ExpeditionFacts = {
  expedition_id: string; set_out: string; returned: string;
  prospects: ({ id: string; title: string; outcome: "landed"; landed: string; shakedown: "passed" | "problems";
    overruled: { finding: string; note: string }[]; notes: number }
    | { id: string; title: string; outcome: "put_back"; note: string })[];
  splits: { from: string; sighted: string; title: string }[];
  tokens: { provider: string; input: number; output: number }[];
};

type ExpeditionRow = { id: string; status: string; set_out_ts: string; returned_ts: string | null };
type MemberRow = { prospect_id: string; put_back_event_id: number | null; put_back_note: string | null };
type ProspectRow = { id: string; title: string; system_id: string | null };
type VoyageRow = { id: string; provider: string | null };

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function expeditionFacts(g: Galaxy, expeditionId: string): ExpeditionFacts {
  const expedition = g.db.get<ExpeditionRow>("expeditions.byId", { id: expeditionId });
  if (!expedition || expedition.status !== "returned" || expedition.returned_ts === null) {
    throw new Error(`expedition '${expeditionId}' has not returned`);
  }
  const members = g.db.all<MemberRow>("expeditionProspects.byExpedition", { expedition_id: expeditionId });
  const memberIds = new Set(members.map((member) => member.prospect_id));
  const memberRows = members.map((member) => ({ member, prospect: g.db.get<ProspectRow>("prospects.byId", { id: member.prospect_id }) }));
  const prospects: ExpeditionFacts["prospects"] = [];
  for (const { member, prospect } of memberRows) {
    if (!prospect) continue;
    if (member.put_back_event_id !== null) {
      prospects.push({ id: prospect.id, title: prospect.title, outcome: "put_back", note: member.put_back_note ?? "" });
      continue;
    }
    if (prospect.system_id !== null && prospectState(g, prospect.id) === "landed") {
      const landing = landingView(g, prospect.system_id);
      const shakedown = shakedownView(g, prospect.system_id);
      prospects.push({ id: prospect.id, title: prospect.title, outcome: "landed", landed: landing.landed_ts ?? "",
        shakedown: landing.overruled.length === 0 ? "passed" : "problems",
        overruled: landing.overruled.map((finding) => ({ finding: finding.title, note: landing.note ?? "" })),
        notes: shakedown.findings.filter((finding) => finding.severity === "note").length });
    }
  }

  const setOut = g.db.all<Row>("events.kindSince", { kind: "expedition.set_out", id: 0 }).map(rowToEvent)
    .find((event) => event.payload["id"] === expeditionId);
  const splits = g.db.all<Row>("events.kindSince", { kind: "prospect.sighted", id: setOut?.id ?? 0 }).map(rowToEvent).flatMap((event) => {
    const from = event.payload["split_from"];
    return typeof from === "string" && memberIds.has(from) && typeof event.payload["id"] === "string" && typeof event.payload["title"] === "string"
      ? [{ from, sighted: event.payload["id"], title: event.payload["title"] }] : [];
  });

  const totals = new Map<string, { input: number; output: number }>();
  for (const systemId of new Set(memberRows.flatMap(({ prospect }) => prospect?.system_id ? [prospect.system_id] : []))) {
    for (const voyage of g.db.all<VoyageRow>("voyages.ofSystem", { system_id: systemId })) {
      if (voyage.provider === null) continue;
      for (const event of g.db.all<Row>("events.byVoyage", { voyage_id: voyage.id }).map(rowToEvent)) {
        const feed = object(event.payload["event"]); const data = object(feed?.["data"]);
        if (event.kind !== "voyage.event" || feed?.["kind"] !== "usage") continue;
        const input = typeof data?.["input_tokens"] === "number" ? data["input_tokens"] : 0;
        const output = typeof data?.["output_tokens"] === "number" ? data["output_tokens"] : 0;
        const total = totals.get(voyage.provider) ?? { input: 0, output: 0 };
        total.input += input; total.output += output; totals.set(voyage.provider, total);
      }
    }
  }
  const tokens = [...totals].filter(([, total]) => total.input !== 0 || total.output !== 0)
    .sort(([a], [b]) => a.localeCompare(b)).map(([provider, total]) => ({ provider, ...total }));
  return { expedition_id: expedition.id, set_out: expedition.set_out_ts, returned: expedition.returned_ts, prospects, splits, tokens };
}

export function factsText(facts: ExpeditionFacts): string {
  const lines = [`Expedition ${facts.expedition_id} set out ${facts.set_out.slice(0, 10)} and returned ${facts.returned.slice(0, 10)}.`];
  for (const prospect of facts.prospects) {
    if (prospect.outcome === "put_back") lines.push(`${prospect.title} (${prospect.id}) was put back: ${prospect.note}`);
    else {
      const overruled = prospect.overruled.map((finding) => ` Overruled finding: ${finding.finding}. Note: ${finding.note}.`).join("");
      lines.push(`${prospect.title} (${prospect.id}) landed ${prospect.landed.slice(0, 10)}; the shakedown ${prospect.shakedown === "passed" ? "passed" : "had findings overruled by the owner"};${overruled} ${prospect.notes} notes.`);
    }
  }
  for (const split of facts.splits) lines.push(`${split.title} (${split.sighted}) split from ${split.from}.`);
  for (const token of facts.tokens) lines.push(`${token.provider}: ${token.input} input tokens, ${token.output} output tokens.`);
  return lines.join("\n");
}
