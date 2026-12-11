import { sightProspect } from "../../dist/server/commands/frontier.js";

export function sight(w, id, extra = {}) {
  return sightProspect(w.g, { id, title: `Title ${id}`, purpose: `Purpose of ${id}.`, ...extra });
}
