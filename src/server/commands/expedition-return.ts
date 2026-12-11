import { appendAll } from "../../db/events.js";
import type { Galaxy } from "../galaxy.js";
import { expeditionDue } from "./frontier-state.js";

export function settleExpedition(g: Galaxy): { id: string } | null {
  let returned: { id: string } | null = null;
  appendAll(g.db, () => {
    const id = expeditionDue(g);
    if (id === null) return [];
    returned = { id };
    return [{ kind: "expedition.returned", payload: { id } }];
  });
  return returned;
}
