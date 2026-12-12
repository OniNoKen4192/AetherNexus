export type MoonStatus = "emitted" | "gated" | "implementing" | "audited" | "reviewing" | "merged" | "adrift" | "quarantined" | "delivery_cancelled" | "awaiting_pickup";
export type VoyageStatus = "launched" | "working" | "holding" | "cleared" | "en_route" | "docked" | "superseded" | "adrift" | "quarantined" | "out_of_fuel" | "turned_back" | "recalled";

export class TransitionRefused extends Error {
  constructor(public entity: "moon" | "voyage", public id: string, public from: string, public event: string) {
    super(`${entity} ${id} is '${from}'; '${event}' is not allowed from there`);
  }
}

// Keys are event kinds, qualified as `kind:role` / `kind:verdict` where the payload decides the arrow.
export const MOON_TRANSITIONS: Record<string, Partial<Record<MoonStatus | "barren", MoonStatus>>> = {
  "moon.assigned": { barren: "emitted" },
  "moon.gated": { emitted: "gated", gated: "gated", adrift: "gated", quarantined: "gated", audited: "gated", awaiting_pickup: "gated" },
  "moon.gate_failed": { emitted: "adrift" },
  "voyage.launched:implement": { gated: "implementing" },
  "voyage.audited": { implementing: "audited" },
  "voyage.launched:review": { audited: "reviewing" },
  "verdict.issued:APPROVE": { reviewing: "reviewing" },
  "verdict.issued:FIX": { reviewing: "audited" },
  "verdict.issued:REJECT": { reviewing: "quarantined" },
  "moon.merged": { reviewing: "merged" },
  // gated: a pickup was gated and a ground stop then refused its launch; the cargo is back to waiting.
  "moon.awaiting_pickup": { implementing: "awaiting_pickup", audited: "awaiting_pickup", gated: "awaiting_pickup" },
  "moon.review_abandoned": { reviewing: "audited" },
  "moon.adrift": { implementing: "adrift", audited: "adrift", reviewing: "adrift", emitted: "adrift", gated: "adrift", adrift: "adrift", quarantined: "quarantined", awaiting_pickup: "adrift" },
  // emitted, gated: a task no delivery has visited can be cancelled (the command checks that none has)
  "delivery.cancelled": { adrift: "delivery_cancelled", quarantined: "delivery_cancelled", awaiting_pickup: "delivery_cancelled", emitted: "delivery_cancelled", gated: "delivery_cancelled" },
};

export const VOYAGE_TRANSITIONS: Record<string, Partial<Record<VoyageStatus, VoyageStatus>>> = {
  // holding/cleared/en_route: the dock's git commands are logged on the delivery voyage without changing its status
  "voyage.event": { launched: "working", working: "working", holding: "holding", cleared: "cleared", en_route: "en_route" },
  "voyage.returned:implement": { launched: "holding", working: "holding" },
  "voyage.returned:review": { launched: "docked", working: "docked" },
  // a survey ship has finished when it returns, whatever it brought back: like customs, it docks with its return
  "voyage.returned:plan": { launched: "docked", working: "docked" },
  // a drawing of a map is over when the orchestrator's reply is back
  "voyage.returned:map": { launched: "docked", working: "docked" },
  // the orchestrator's reading of a shakedown is over when its reply is back
  "voyage.returned:shakedown": { launched: "docked", working: "docked" },
  // the plotting of a course is over when the orchestrator's reply is back
  "voyage.returned:course": { launched: "docked", working: "docked" },
  "voyage.cleared": { holding: "cleared" },
  "voyage.departed": { cleared: "en_route" },
  "voyage.docked": { en_route: "docked" },
  // a transfer or a supply run is over in one step: it docks straight from the launch
  "voyage.docked:carry": { launched: "docked", working: "docked" },
  // a transfer that met a conflict comes back; the conflict becomes a task, so nobody has to look at the voyage
  "voyage.turned_back": { launched: "turned_back", working: "turned_back" },
  // a ground stop called the ship back mid-flight; the cargo awaits pickup (customs: the moon is audited again)
  "voyage.recalled": { launched: "recalled", working: "recalled" },
  "voyage.out_of_fuel": { launched: "out_of_fuel", working: "out_of_fuel", holding: "out_of_fuel" },
  "voyage.superseded": { holding: "superseded", cleared: "superseded", en_route: "superseded", adrift: "superseded", quarantined: "superseded", out_of_fuel: "superseded", recalled: "superseded" },
  // cleared -> adrift: the dock's pre-commit checks (re-audit, worktree registration) can still park an approved voyage
  "voyage.adrift": { launched: "adrift", working: "adrift", holding: "adrift", cleared: "adrift", en_route: "adrift" },
  "voyage.quarantined": { holding: "quarantined" },
};

export function nextMoonStatus(from: MoonStatus | "barren", event: string, id: string): MoonStatus {
  const to = MOON_TRANSITIONS[event]?.[from];
  if (!to) throw new TransitionRefused("moon", id, from, event);
  return to;
}
export function nextVoyageStatus(from: VoyageStatus, event: string, id: string): VoyageStatus {
  const to = VOYAGE_TRANSITIONS[event]?.[from];
  if (!to) throw new TransitionRefused("voyage", id, from, event);
  return to;
}
