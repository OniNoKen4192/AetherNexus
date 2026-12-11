import { useState } from "preact/hooks";
import type { JSX } from "preact";
import type { Bridge } from "../store";
import { checkedIn, expeditionSummary, frontierRows, moved } from "../frontier";

type Section = "expedition" | "frontier" | "sight" | "sector";

export function Frontier({ b }: { b: Bridge }): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Section, string>>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [putBackId, setPutBackId] = useState<string | null>(null);
  const [putBackNote, setPutBackNote] = useState("");
  const [prospectId, setProspectId] = useState("");
  const [prospectTitle, setProspectTitle] = useState("");
  const [purpose, setPurpose] = useState("");
  const [sectorId, setSectorId] = useState("");
  const [buildsOn, setBuildsOn] = useState<string[]>([]);
  const [newSectorId, setNewSectorId] = useState("");
  const [sectorTitle, setSectorTitle] = useState("");
  const [goal, setGoal] = useState("");

  const snapshot = b.snapshot;
  if (snapshot === null || snapshot.frontier === undefined) return null;
  const view = snapshot.frontier;
  const expedition = expeditionSummary(snapshot.expedition ?? null);
  const rows = frontierRows(view);
  const order = rows.map((row) => row.id);
  const sending = checkedIn(order, selected);

  const run = async (section: Section, name: string, body: object): Promise<boolean> => {
    setBusy(true);
    setErrors({});
    const result = await b.run(name, body);
    setBusy(false);
    if (!result.ok) {
      setErrors((current) => ({ ...current, [section]: result.message }));
      return false;
    }
    return true;
  };
  const toggle = (values: string[], id: string, checked: boolean, update: (next: string[]) => void) =>
    update(checked ? [...values, id] : values.filter((value) => value !== id));
  const sight = async () => {
    const body: { id: string; title: string; purpose: string; sectorId?: string; buildsOn?: string[] } = {
      id: prospectId, title: prospectTitle, purpose,
    };
    if (sectorId !== "") body.sectorId = sectorId;
    const currentBuildsOn = checkedIn([...view.frontier, ...view.elsewhere].map((prospect) => prospect.id), buildsOn);
    if (currentBuildsOn.length > 0) body.buildsOn = currentBuildsOn;
    if (await run("sight", "prospect.sight", body)) {
      setProspectId(""); setProspectTitle(""); setPurpose(""); setSectorId(""); setBuildsOn([]);
    }
  };
  const addSector = async () => {
    if (await run("sector", "sector.add", { id: newSectorId, title: sectorTitle, goal })) {
      setNewSectorId(""); setSectorTitle(""); setGoal("");
    }
  };
  const allProspects = [...view.frontier, ...view.elsewhere];

  return <section className="system-map">
    {expedition !== null && <div className="system-map-stream">
      <strong>Expedition</strong>
      <div>{expedition.heading}</div>
      {expedition.waiting.length > 0 && <div><strong>Waiting for you</strong><ul>
        {expedition.waiting.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
      </ul></div>}
      {expedition.rows.map((row) => <div key={row.id}>
        <code>{row.id}</code> {row.title} — {row.state}
        {row.actions.includes("open") && <button className="btn" type="button" disabled={busy}
          onClick={() => void run("expedition", "prospect.open", { id: row.id })}>Open</button>}
        {row.actions.includes("put_back") && <button className="btn" type="button" disabled={busy}
          onClick={() => { setPutBackId(row.id); setPutBackNote(""); }}>Put back…</button>}
        {putBackId === row.id && row.actions.includes("put_back") && <div className="system-map-note">
          <textarea className="field" aria-label={`Put back note for ${row.id}`} value={putBackNote} disabled={busy}
            onInput={(event) => setPutBackNote(event.currentTarget.value)} />
          <button className="btn" type="button" disabled={busy || putBackNote.trim() === ""} onClick={() => void (async () => {
            if (await run("expedition", "prospect.put_back", { id: row.id, note: putBackNote })) {
              setPutBackId(null); setPutBackNote("");
            }
          })()}>Put back</button>
        </div>}
      </div>)}
      {errors.expedition !== undefined && <div className="msg-error">{errors.expedition}</div>}
    </div>}

    <div className="system-map-stream">
      <strong>The frontier</strong>
      {view.sectors.map((sector) => <div key={sector.id}>
        {sector.title} ({sector.landed} of {sector.prospects} landed){sector.status === "closed" && " — closed"}
      </div>)}
      {rows.map((row, index) => <div key={row.id}>
        <input type="checkbox" aria-label={`Select ${row.id}`} checked={selected.includes(row.id)} disabled={busy}
          onChange={(event) => toggle(selected, row.id, event.currentTarget.checked, setSelected)} />
        {index + 1}. <code>{row.id}</code> {row.title}{row.sector !== null && <> — {row.sector}</>}
        {row.waitsFor !== "" && <> — waits for: {row.waitsFor}</>}
        <button className="btn" type="button" disabled={busy || index === 0}
          onClick={() => void run("frontier", "frontier.order", { order: moved(order, row.id, -1) })}>↑</button>
        <button className="btn" type="button" disabled={busy || index === rows.length - 1}
          onClick={() => void run("frontier", "frontier.order", { order: moved(order, row.id, 1) })}>↓</button>
        {row.actions.includes("open") && <button className="btn" type="button" disabled={busy}
          onClick={() => void run("frontier", "prospect.open", { id: row.id })}>Open</button>}
        {row.actions.includes("drop") && <button className="btn" type="button" disabled={busy}
          onClick={() => void run("frontier", "prospect.drop", { id: row.id })}>Drop</button>}
      </div>)}
      {snapshot.frontier_actions?.includes("set_out") && <button className="btn" type="button" disabled={busy || sending.length === 0}
        onClick={() => void (async () => {
          if (await run("frontier", "expedition.set_out", { prospects: sending })) setSelected([]);
        })()}>Send expedition</button>}
      {errors.frontier !== undefined && <div className="msg-error">{errors.frontier}</div>}
    </div>

    <div className="system-map-stream">
      <strong>Sight a prospect</strong>
      <input className="field" aria-label="Prospect id" value={prospectId} disabled={busy} onInput={(event) => setProspectId(event.currentTarget.value)} />
      <input className="field" aria-label="Prospect title" value={prospectTitle} disabled={busy} onInput={(event) => setProspectTitle(event.currentTarget.value)} />
      <textarea className="field" aria-label="Prospect purpose" value={purpose} disabled={busy} onInput={(event) => setPurpose(event.currentTarget.value)} />
      <select className="field" aria-label="Prospect sector" value={sectorId} disabled={busy} onChange={(event) => setSectorId(event.currentTarget.value)}>
        <option value="">no sector</option>
        {view.sectors.filter((sector) => sector.status === "open").map((sector) => <option value={sector.id} key={sector.id}>{sector.title}</option>)}
      </select>
      <div>builds on:</div>
      {allProspects.map((prospect) => <label key={prospect.id}>
        <input type="checkbox" checked={buildsOn.includes(prospect.id)} disabled={busy}
          onChange={(event) => toggle(buildsOn, prospect.id, event.currentTarget.checked, setBuildsOn)} />
        <code>{prospect.id}</code> {prospect.title}
      </label>)}
      <button className="btn" type="button" disabled={busy || prospectId.trim() === "" || prospectTitle.trim() === "" || purpose.trim() === ""}
        onClick={() => void sight()}>Sight</button>
      {errors.sight !== undefined && <div className="msg-error">{errors.sight}</div>}
    </div>

    <div className="system-map-stream">
      <strong>Add a sector</strong>
      <input className="field" aria-label="Sector id" value={newSectorId} disabled={busy} onInput={(event) => setNewSectorId(event.currentTarget.value)} />
      <input className="field" aria-label="Sector title" value={sectorTitle} disabled={busy} onInput={(event) => setSectorTitle(event.currentTarget.value)} />
      <input className="field" aria-label="Sector goal" value={goal} disabled={busy} onInput={(event) => setGoal(event.currentTarget.value)} />
      <button className="btn" type="button" disabled={busy}
        onClick={() => void addSector()}>Add sector</button>
      {errors.sector !== undefined && <div className="msg-error">{errors.sector}</div>}
    </div>
  </section>;
}
