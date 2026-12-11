import { sightProspect } from "../../dist/server/commands/frontier.js";
import { setOutExpedition } from "../../dist/server/commands/expedition.js";
import { worldWithStreams } from "./waterfall.mjs";

export function sight(w, id, extra = {}) {
  return sightProspect(w.g, { id, title: `Title ${id}`, purpose: `Purpose of ${id}.`, ...extra });
}

export async function sentWorld(ids = ["p1", "p2"], patch) {
  const w = await worldWithStreams([], patch);
  ids.forEach((id, index) => sight(w, id, index === 0 ? {} : { buildsOn: [ids[index - 1]] }));
  const expedition = setOutExpedition(w.g, { prospects: ids });
  return { ...w, expedition };
}
