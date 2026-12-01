import type { JSX } from "preact";
import { useState } from "preact/hooks";
import type { Bridge } from "../store";
import type { Stop, TrafficAction } from "../types";
import { trafficCommand } from "../traffic";
import { useCommand } from "./ActionBar";

/**
 * The stop control of one place: `Ground stop` asks for an optional note in the line itself (no browser dialog), `Lift`
 * lifts at once. It offers what the server sent in `traffic_actions` and nothing else. `id` is the system id, the planet
 * id, or a moon's task id; null for all traffic.
 */
export function GroundStop({ b, target, id, actions }: { b: Bridge; target: Stop["target_kind"]; id: string | null; actions: TrafficAction[] }): JSX.Element | null {
  const command = useCommand(b);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  // A place the server could not be told about (a moon with no task id) gets no control.
  if (actions.length === 0 || (target !== "galaxy" && (id === null || id === ""))) return null;

  const issue = async () => {
    const offer = trafficCommand("stop_traffic", target, id, note);
    if (await command.send(offer.name, offer.body)) { setAsking(false); setNote(""); }
  };
  const never = () => { command.clear(); setAsking(false); setNote(""); };

  return <div className="ground-stop" onClick={(event) => event.stopPropagation()}>
    {actions.map((action, index) => {
      if (action === "resume_traffic") {
        const offer = trafficCommand(action, target, id);
        return <button className="btn" type="button" disabled={command.busy} key={`${action}-${index}`}
          onClick={() => void command.send(offer.name, offer.body)}>{offer.label}</button>;
      }
      if (!asking) {
        return <button className="btn" type="button" disabled={command.busy} key={`${action}-${index}`}
          onClick={() => { command.clear(); setAsking(true); }}>Ground stop</button>;
      }
      return <form className="ground-stop-note" key={`${action}-${index}`} onSubmit={(event) => { event.preventDefault(); void issue(); }}>
        <input className="field" type="text" aria-label="Why (optional)" placeholder="why (optional)" maxLength={500} value={note}
          disabled={command.busy} onInput={(event) => setNote(event.currentTarget.value)}
          onKeyDown={(event) => { if (event.key === "Escape") never(); }} />
        <button className="btn" type="submit" disabled={command.busy}>Issue</button>
        <button className="btn" type="button" disabled={command.busy} onClick={never}>Never mind</button>
      </form>;
    })}
    {command.error !== null && <div className="msg-error">{command.error}</div>}
  </div>;
}
