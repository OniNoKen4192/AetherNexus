import type { JSX } from "preact";
import type { Bridge } from "../store";
import type { PlanetRow } from "../types";
import { planetActionsOf, planetCommand } from "../planets";
import { useCommand } from "./ActionBar";

export function PlanetActions({ b, planet }: { b: Bridge; planet: PlanetRow }): JSX.Element | null {
  const command = useCommand(b);
  const actions = planetActionsOf(planet);
  if (actions.length === 0) return null;
  const planetId = typeof planet["id"] === "string" ? planet["id"] : "";
  return <div className="planet-actions" onClick={(event) => event.stopPropagation()}>
    {actions.map((action, index) => {
      const offer = planetCommand(action, planetId);
      return <button className="btn" type="button" disabled={command.busy} key={`${action}-${index}`} onClick={(event) => {
        event.stopPropagation();
        void command.send(offer.name, offer.body);
      }}>{offer.label}</button>;
    })}
    {command.error !== null && <div className="msg-error">{command.error}</div>}
  </div>;
}
