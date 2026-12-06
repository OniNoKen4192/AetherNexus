import { useState } from "preact/hooks";
import type { Bridge } from "../store";
import type { MapAction, MapView, Row } from "../types";
import {
  mapActionsOf, mapButtons, mapCommand, mapHeading, mapNeedsAttention, mapStages,
  mapTreeQuestion, mapTrouble, refusalFindings,
} from "../map";

export function SystemMap({ b, system, map }: { b: Bridge; system: Row; map: MapView }) {
  const [busy, setBusy] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [findings, setFindings] = useState<string[]>([]);
  const systemId = typeof system["id"] === "string" ? system["id"] : "";
  const heading = mapHeading(system["hq_line"]);
  const buttons = mapButtons(mapActionsOf(system), map);
  const trouble = mapTrouble(map);
  const decisionId = mapTreeQuestion((b.snapshot?.decisions ?? []) as Record<string, unknown>[], systemId);
  const expanded = map.status === "ready" || (map.status === "approved" && map.assigned < map.streams.length);
  const complete = map.status === "approved" && map.assigned >= map.streams.length;

  const send = async (name: string, body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    setFindings([]);
    const result = await b.run(name, body);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      setFindings(refusalFindings(result.details));
    }
    return result.ok;
  };
  const act = async (action: MapAction) => {
    const command = mapCommand(action, systemId, note);
    if (await send(command.name, command.body) && action === "redraw_map") {
      setNote("");
      setNoteOpen(false);
    }
  };

  return <section className={`system-map${mapNeedsAttention(map) ? " attention" : ""}`}>
    <div className="system-map-heading">
      {heading !== null && <strong>{heading}</strong>}
      <div className="system-map-buttons">
        {buttons.map((button) => <button
          className={button.action === "discard_map" ? "btn danger" : "btn"}
          type="button"
          disabled={busy}
          key={button.action}
          onClick={() => button.needsNote ? setNoteOpen(true) : void act(button.action)}
        >{button.label}</button>)}
      </div>
    </div>
    {decisionId !== null && <div className="system-map-question">
      <span>The main tree changed while the map was drawn. Was that you?</span>
      <div className="system-map-buttons">
        <button className="btn" type="button" disabled={busy} onClick={() => void send("decision.answer", { decisionId, answer: "mine" })}>That was me</button>
        <button className="btn" type="button" disabled={busy} onClick={() => void send("decision.answer", { decisionId, answer: "not_mine" })}>Not me</button>
      </div>
    </div>}
    {trouble !== null && <div className="system-map-trouble">
      <strong>{trouble.heading}</strong>
      <ul>{trouble.items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>
    </div>}
    {expanded && <div className="system-map-drawing">
      {map.overview !== null && <pre>{map.overview}</pre>}
      {mapStages(map).map((stage) => <div className="system-map-stage" key={stage.label}>
        <h3>{stage.label}</h3>
        {stage.streams.map((stream) => <div className="system-map-stream" key={stream.id}>
          <strong>{stream.id}</strong>
          <div>{stream.mission}</div>
          <div>territory: {stream.territory.join(", ")}</div>
          {stream.dependsOn.length > 0 && <div>builds on: {stream.dependsOn.join(", ")}</div>}
          {stream.provides !== null && stream.provides !== "" && <div>provides: {stream.provides}</div>}
        </div>)}
      </div>)}
      {map.notes.length > 0 && <div>
        <strong>The orchestrator also noted:</strong>
        <ul>{map.notes.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>
      </div>}
    </div>}
    {complete && <details>
      <summary>The map</summary>
      {map.overview !== null && <pre>{map.overview}</pre>}
    </details>}
    {noteOpen && <div className="system-map-note">
      <textarea className="field" aria-label="Redraw note" value={note} disabled={busy} onInput={(event) => setNote(event.currentTarget.value)} />
      <div className="system-map-buttons">
        <button className="btn" type="button" disabled={busy || note.trim() === ""} onClick={() => void act("redraw_map")}>Send</button>
        <button className="btn" type="button" disabled={busy} onClick={() => { setNote(""); setNoteOpen(false); }}>Cancel</button>
      </div>
    </div>}
    {error !== null && <div className="msg-error">
      <div>{error}</div>
      {findings.length > 0 && <ul>{findings.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>}
    </div>}
  </section>;
}
