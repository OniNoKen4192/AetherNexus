import { test } from "node:test";
import assert from "node:assert/strict";
import { nextMoonStatus, nextVoyageStatus, TransitionRefused, MOON_TRANSITIONS, VOYAGE_TRANSITIONS } from "../../dist/core/transitions.js";

const moonStates = ["barren", "emitted", "gated", "implementing", "audited", "reviewing", "merged", "adrift", "quarantined", "delivery_cancelled", "awaiting_pickup"];
const voyageStates = ["launched", "working", "holding", "cleared", "en_route", "docked", "superseded", "adrift", "quarantined", "out_of_fuel"];

test("fuel arrows accept every listed moon and voyage transition", () => {
  const moonArrows = {
    "moon.awaiting_pickup": { implementing: "awaiting_pickup", audited: "awaiting_pickup", gated: "awaiting_pickup" },
    "moon.review_abandoned": { reviewing: "audited" },
    "moon.gated": { awaiting_pickup: "gated" },
    "moon.adrift": { awaiting_pickup: "adrift" },
    "delivery.cancelled": { awaiting_pickup: "delivery_cancelled" },
  };
  for (const [event, arrows] of Object.entries(moonArrows)) for (const [from, to] of Object.entries(arrows)) assert.equal(nextMoonStatus(from, event, "m"), to, `${event} from ${from}`);
  const voyageArrows = {
    "voyage.out_of_fuel": { launched: "out_of_fuel", working: "out_of_fuel", holding: "out_of_fuel" },
    "voyage.superseded": { out_of_fuel: "superseded" },
  };
  for (const [event, arrows] of Object.entries(voyageArrows)) for (const [from, to] of Object.entries(arrows)) assert.equal(nextVoyageStatus(from, event, "v"), to, `${event} from ${from}`);
});

test("fuel-related moon event keys refuse every source absent from their tables", () => {
  const moonArrows = {
    "moon.awaiting_pickup": { implementing: "awaiting_pickup", audited: "awaiting_pickup", gated: "awaiting_pickup" },
    "moon.review_abandoned": { reviewing: "audited" },
    "moon.gated": { emitted: "gated", gated: "gated", adrift: "gated", quarantined: "gated", audited: "gated", awaiting_pickup: "gated" },
    "moon.adrift": { implementing: "adrift", audited: "adrift", reviewing: "adrift", emitted: "adrift", gated: "adrift", adrift: "adrift", quarantined: "quarantined", awaiting_pickup: "adrift" },
    // emitted, gated: a task no delivery has visited can be cancelled (surveys, 006)
    "delivery.cancelled": { adrift: "delivery_cancelled", quarantined: "delivery_cancelled", awaiting_pickup: "delivery_cancelled", emitted: "delivery_cancelled", gated: "delivery_cancelled" },
  };
  for (const [event, arrows] of Object.entries(moonArrows)) for (const from of moonStates) {
    const to = arrows[from];
    if (to) assert.equal(nextMoonStatus(from, event, "m"), to);
    else assert.throws(() => nextMoonStatus(from, event, "m"), TransitionRefused, `${event} from ${from}`);
  }
  assert.throws(() => nextMoonStatus("awaiting_pickup", "voyage.launched:implement", "m"), TransitionRefused);
});

test("fuel-related voyage event keys refuse every source absent from their tables", () => {
  const voyageArrows = {
    "voyage.out_of_fuel": { launched: "out_of_fuel", working: "out_of_fuel", holding: "out_of_fuel" },
    "voyage.superseded": { holding: "superseded", cleared: "superseded", en_route: "superseded", adrift: "superseded", quarantined: "superseded", out_of_fuel: "superseded" },
  };
  for (const [event, arrows] of Object.entries(voyageArrows)) for (const from of voyageStates) {
    const to = arrows[from];
    if (to) assert.equal(nextVoyageStatus(from, event, "v"), to);
    else assert.throws(() => nextVoyageStatus(from, event, "v"), TransitionRefused, `${event} from ${from}`);
  }
  for (const event of Object.keys(VOYAGE_TRANSITIONS).filter((event) => event !== "voyage.superseded")) assert.throws(() => nextVoyageStatus("out_of_fuel", event, "v"), TransitionRefused, event);
});
