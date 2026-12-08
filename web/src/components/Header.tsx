import { useState } from "preact/hooks";
import type { Bridge } from "../store";
import { timeText } from "../gauge";
import { asStop, stopBanner, trafficActionsOf } from "../traffic";
import type { Stop } from "../types";
import { useCommand } from "./ActionBar";
import { GroundStop } from "./GroundStop";

export function Header({ b }: { b: Bridge }) {
  const snapshot = b.snapshot;
  const command = useCommand(b);
  const [pending, setPending] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const stops = (snapshot?.stops ?? []).map(asStop).filter((stop): stop is Stop => stop !== null);
  const readyToSend = snapshot !== null && typeof snapshot.ready_to_send === "number" ? snapshot.ready_to_send : 0;

  const changeRung = async (level: string) => {
    command.clear();
    setPending(level);
    setConfirming(false);
    if ((level === "roundabout" || level === "highways") && readyToSend > 0) {
      setConfirming(true);
      return;
    }
    await command.send("config.automation", { level });
    setPending(null);
  };

  const raise = async () => {
    await command.send("config.automation", { level: pending ?? "roundabout" });
    setConfirming(false);
    setPending(null);
  };

  return (
    <header className="panel bridge-header">
      <div className="bridge-header-line">
        <h1>Bridge</h1>
        <span className={`badge connection ${b.conn === "live" ? "live" : "waiting"}`}>
          {b.conn}
        </span>
      </div>
      {snapshot === null ? (
        <div>Loading</div>
      ) : (
        <>
          <div className="bridge-summary">
            <strong>{snapshot.repo}</strong>
            <label className="rung-control">
              <span>rung: </span>
              <select
                className="field"
                aria-label="Trust rung"
                value={pending ?? snapshot.rung}
                disabled={command.busy}
                onChange={(event) => void changeRung(event.currentTarget.value)}
              >
                <option value="manual">manual — you do every step</option>
                <option value="verdicts">verdicts — you send each delivery; the server inspects, docks and re-runs fixes</option>
                <option value="roundabout">roundabout — the server also sends a delivery to every ready moon</option>
                <option value="highways">highways — the server also draws the map of a new system; you approve it</option>
                {snapshot.rung === "autopilot" && (
                  <option value={snapshot.rung} disabled>{snapshot.rung}</option>
                )}
              </select>
            </label>
            <span>
              in flight {snapshot.limits.in_flight}/{snapshot.limits.max_concurrent_ships}
            </span>
            <GroundStop b={b} target="galaxy" id={null} actions={trafficActionsOf(snapshot as unknown as Record<string, unknown>).filter((action) => action === "stop_traffic")} />
            {confirming && (
              <span className="rung-confirmation">
                <span>
                  {pending === "highways" ? "Raising to highways sends " : "Raising to roundabout sends "}{readyToSend}{readyToSend === 1 ? " delivery now." : " deliveries now."}
                </span>
                <button className="btn" type="button" disabled={command.busy} onClick={() => void raise()}>Raise</button>
                <button className="btn" type="button" disabled={command.busy} onClick={() => {
                  command.clear();
                  setConfirming(false);
                  setPending(null);
                }}>Cancel</button>
              </span>
            )}
          </div>
          {command.error !== null && <div className="msg-error">{command.error}</div>}
          {/* One line per standing stop, each with its own Lift. A moon is lifted by its task id. */}
          {stops.map((stop) => <div className="stop-banner" key={`${stop.target_kind}:${stop.target_id}`}>
            <span>{stopBanner(stop, (iso) => timeText(iso, Date.now()))}</span>
            <GroundStop b={b} target={stop.target_kind} id={stop.target_kind === "galaxy" ? null : stop.target_kind === "moon" ? stop.task_id : stop.target_id} actions={["resume_traffic"]} />
          </div>)}
        </>
      )}
    </header>
  );
}
