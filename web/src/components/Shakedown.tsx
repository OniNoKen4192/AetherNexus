import { useState } from "preact/hooks";
import type { Bridge } from "../store";
import type { Row, SystemAction } from "../types";
import {
  asLanding, asShakedown, findingRows, landingNote, shakedownButtons, shakedownCommand,
  shakedownNeedsAttention, shakedownTrouble, suiteSummary,
} from "../shakedown";

export function Shakedown({ b, system }: { b: Bridge; system: Row }) {
  const [busy, setBusy] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const view = asShakedown(system["shakedown"]);
  const landing = asLanding(system["landing"]);
  if ((view === null || view.status === "none") && landing.status === "none") return null;

  const systemId = typeof system["id"] === "string" ? system["id"] : "";
  const buttons = shakedownButtons(system);
  const summary = view === null ? null : suiteSummary(view);
  const trouble = view === null ? null : shakedownTrouble(view);
  const decision = (b.snapshot?.decisions ?? []).find((row) => row["kind"] === "main_tree_changed" &&
    row["target_kind"] === "system" && row["target_id"] === systemId);
  const decisionId = decision !== undefined && typeof decision["id"] === "number" && Number.isFinite(decision["id"])
    ? decision["id"] : null;
  const attention = landing.status === "awaiting_merge" || (view !== null && shakedownNeedsAttention(view, landing));

  const send = async (action: SystemAction) => {
    setBusy(true);
    setError(null);
    const command = shakedownCommand(action, systemId, note);
    const result = await b.run(command.name, command.body);
    setBusy(false);
    if (!result.ok) setError(result.message);
    if (result.ok && action === "land_anyway") {
      setNote("");
      setNoteOpen(false);
    }
  };
  const answer = async (answerValue: "mine" | "not_mine") => {
    if (decisionId === null) return;
    setBusy(true);
    setError(null);
    const result = await b.run("decision.answer", { decisionId, answer: answerValue });
    setBusy(false);
    if (!result.ok) setError(result.message);
  };
  const noteText = landingNote(landing);
  const safeLandingUrl = landing.status === "awaiting_merge" && landing.url !== null &&
    (landing.url.startsWith("https://") || landing.url.startsWith("http://"));

  return <section className={`system-map${attention ? " attention" : ""}`}>
    <div className="system-map-heading">
      <strong>Shakedown</strong>
      <div className="system-map-buttons">
        {buttons.run !== null && <button className="btn" type="button" disabled={busy} onClick={() => void send("shakedown")}>{buttons.run}</button>}
        {buttons.land !== null && <button className="btn" type="button" disabled={busy} onClick={() => void send("land")}>{buttons.land}</button>}
        {buttons.landAnyway !== null && <button className="btn" type="button" disabled={busy} onClick={() => setNoteOpen(true)}>{buttons.landAnyway}</button>}
        {buttons.check !== null && <button className="btn" type="button" disabled={busy} onClick={() => void send("check_landing")}>{buttons.check}</button>}
      </div>
    </div>
    {view?.stale && <div className="voyage-ship">stale: Fleet HQ or the galaxy has moved since</div>}
    {view?.refusal !== null && view?.refusal !== undefined && view.status !== "taking_in" && view.status !== "suite" && view.status !== "reading" && landing.status === "none" &&
      <div className="voyage-ship">{view.refusal}</div>}
    {noteText !== null && <div className="voyage-ship">{safeLandingUrl
      ? <>awaiting merge: <a href={landing.url ?? undefined} target="_blank" rel="noreferrer">{landing.url}</a></>
      : noteText}</div>}
    {summary !== null && <details>
      <summary>{summary}</summary>
      <pre>{view?.suite?.tail ?? ""}</pre>
    </details>}
    {view !== null && view.overview !== "" && <div className="system-map-drawing"><pre>{view.overview}</pre></div>}
    {view !== null && findingRows(view).map((finding) => <div className="system-map-stream" key={`${finding.severity}-${finding.n}`}>
      <strong>{finding.severity}: {finding.title}</strong>
      {finding.where !== "" && <div>where: {finding.where}</div>}
      <div>{finding.what}</div>
      <div>implications: {finding.implications}</div>
      {finding.waysForward.length > 0 && <div>ways forward:<ul>{finding.waysForward.map((way, index) => <li key={`${way}-${index}`}>{way}</li>)}</ul></div>}
      <div>recommended: {finding.recommended}</div>
    </div>)}
    {trouble !== null && <div className="system-map-trouble">
      <strong>{trouble.heading}</strong>
      {trouble.items.length > 0 && <ul>{trouble.items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>}
    </div>}
    {decisionId !== null && <div className="system-map-question">
      <span>The main tree changed during the shakedown. Was that you?</span>
      <div className="system-map-buttons">
        <button className="btn" type="button" disabled={busy} onClick={() => void answer("mine")}>That was me</button>
        <button className="btn" type="button" disabled={busy} onClick={() => void answer("not_mine")}>Not me</button>
      </div>
    </div>}
    {noteOpen && <div className="system-map-note">
      <textarea className="field" aria-label="Overrule note" value={note} disabled={busy} onInput={(event) => setNote(event.currentTarget.value)} />
      <div className="system-map-buttons">
        <button className="btn" type="button" disabled={busy || note.trim() === ""} onClick={() => void send("land_anyway")}>Land anyway</button>
        <button className="btn" type="button" disabled={busy} onClick={() => { setNote(""); setNoteOpen(false); }}>Cancel</button>
      </div>
    </div>}
    {error !== null && <div className="msg-error">{error}</div>}
  </section>;
}
