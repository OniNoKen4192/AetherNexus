import { useEffect, useRef, useState } from "preact/hooks";
import type { Bridge } from "../store";
import type { Action, Row } from "../types";
import { asFuelWait, asRefuelOffer, parkReasonText, overrideCommand, refuelCommand, refuelLabel, sendAnywayLabel } from "../labels";

export function useCommand(b: Bridge): {
  busy: boolean;
  error: string | null;
  send(name: string, body: object): Promise<boolean>;
  clear(): void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  const request = useRef(0);

  useEffect(() => {
    mounted.current = true;
    const current = ++request.current;
    setBusy(false);
    setError(null);
    return () => {
      mounted.current = false;
      if (request.current === current) request.current++;
    };
    // Mount and unmount only. The request state belongs to the control that owns this hook: a control tied to the open
    // moon is keyed by the task id and remounts when it changes; any other control must keep its state across that change.
  }, []);

  const send = async (name: string, body: object): Promise<boolean> => {
    const current = ++request.current;
    setBusy(true);
    setError(null);
    const result = await b.run(name, body);
    if (mounted.current && request.current === current) {
      setBusy(false);
      if (!result.ok) setError(result.message);
    }
    return result.ok;
  };

  return { busy, error, send, clear: () => setError(null) };
}

type MainTreeChange = { appeared: string[]; vanished: string[] };

const stringValue = (value: unknown): string => typeof value === "string" ? value : "";
const numberValue = (value: unknown): number | null => typeof value === "number" ? value : null;

function mainTreeChange(reasoning: unknown): MainTreeChange | null {
  if (typeof reasoning !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(reasoning);
    if (typeof parsed !== "object" || parsed === null) return null;
    const value = parsed as Record<string, unknown>;
    if (!Array.isArray(value["appeared"]) || !value["appeared"].every((path) => typeof path === "string")) return null;
    if (!Array.isArray(value["vanished"]) || !value["vanished"].every((path) => typeof path === "string")) return null;
    return { appeared: value["appeared"] as string[], vanished: value["vanished"] as string[] };
  } catch {
    return null;
  }
}

function ChangeLists({ change }: { change: MainTreeChange }) {
  return <>
    {change.appeared.length > 0 && <div><div>Appeared</div><ul>{change.appeared.map((path) => <li key={path}>{path}</li>)}</ul></div>}
    {change.vanished.length > 0 && <div><div>Vanished</div><ul>{change.vanished.map((path) => <li key={path}>{path}</li>)}</ul></div>}
  </>;
}

function ErrorMessage({ error }: { error: string | null }) {
  return error === null ? null : <div className="msg-error">{error}</div>;
}

function ProviderAction({ b, action }: { b: Bridge; action: "send" | "inspect" }) {
  const [provider, setProvider] = useState("");
  const command = useCommand(b);
  const providers = action === "send" ? b.snapshot?.roles.implement ?? [] : b.snapshot?.roles.review ?? [];
  const label = action === "send" ? "Send delivery" : "Send customs";
  const name = action === "send" ? "delivery.send" : "customs.send";
  return <div className="action-group">
    <select className="field" aria-label="Provider" value={provider} disabled={command.busy} onChange={(event) => setProvider(event.currentTarget.value)}>
      <option value="">default order</option>
      {providers.map((id) => <option value={id} key={id}>{id}</option>)}
    </select>
    <button className="btn" type="button" disabled={command.busy} onClick={() => {
      const body = provider === "" ? { taskId: b.taskId } : { taskId: b.taskId, provider };
      void command.send(name, body);
    }}>{label}</button>
    <ErrorMessage error={command.error} />
  </div>;
}

/** Customs came back and its verdict was never recorded: one button, no provider, because nothing flies. */
function RecordVerdictAction({ b }: { b: Bridge }) {
  const command = useCommand(b);
  return <div className="action-group">
    <button className="btn" type="button" disabled={command.busy} onClick={() => void command.send("verdict.record", { taskId: b.taskId })}>Record verdict</button>
    <ErrorMessage error={command.error} />
  </div>;
}

function DockAction({ b }: { b: Bridge }) {
  const command = useCommand(b);
  return <div className="action-group">
    <button className="btn" type="button" disabled={command.busy} onClick={() => void command.send("cargo.dock", { taskId: b.taskId })}>Dock</button>
    <ErrorMessage error={command.error} />
  </div>;
}

function ReplyAction({ b }: { b: Bridge }) {
  const [note, setNote] = useState("");
  const command = useCommand(b);
  const reply = async () => {
    const value = note.trim();
    if (value !== "" && await command.send("moon.reply", { taskId: b.taskId, note: value })) setNote("");
  };
  return <div className="action-group action-stack">
    <textarea className="field" placeholder="Note for the next round" aria-label="Note for the next round" value={note} disabled={command.busy} onInput={(event) => setNote(event.currentTarget.value)} />
    <button className="btn" type="button" disabled={command.busy || note.trim() === ""} onClick={() => void reply()}>Reply</button>
    <ErrorMessage error={command.error} />
  </div>;
}

function CancelDeliveryAction({ b }: { b: Bridge }) {
  const [open, setOpen] = useState(false);
  const command = useCommand(b);
  return <div className="action-group">
    {!open ? <button className="btn danger" type="button" disabled={command.busy} onClick={() => setOpen(true)}>Cancel delivery</button> : <>
      <span>Cancel the delivery to {b.taskId}? This deletes its worktree and branch.</span>
      <button className="btn danger" type="button" disabled={command.busy} onClick={() => void command.send("delivery.cancel", { taskId: b.taskId })}>Confirm cancel</button>
      <button className="btn" type="button" disabled={command.busy} onClick={() => setOpen(false)}>Keep</button>
    </>}
    <ErrorMessage error={command.error} />
  </div>;
}

function ParkAction({ b }: { b: Bridge }) {
  const [reason, setReason] = useState("");
  const command = useCommand(b);
  return <div className="action-group">
    <input className="field" placeholder="Reason" aria-label="Reason" value={reason} disabled={command.busy} onInput={(event) => setReason(event.currentTarget.value)} />
    <button className="btn" type="button" disabled={command.busy || reason.trim() === ""} onClick={() => {
      const value = reason.trim();
      if (value !== "") void command.send("moon.park", { taskId: b.taskId, reason: value });
    }}>Set adrift</button>
    <ErrorMessage error={command.error} />
  </div>;
}

function CancelAction({ b }: { b: Bridge }) {
  const command = useCommand(b);
  let voyage: Row | undefined;
  const voyages = b.detail?.voyages ?? [];
  for (let index = voyages.length - 1; index >= 0; index--) {
    const candidate = voyages[index];
    if (candidate && (candidate["status"] === "launched" || candidate["status"] === "working")) {
      voyage = candidate;
      break;
    }
  }
  const voyageId = stringValue(voyage?.["id"]);
  return <div className="action-group">
    <button className="btn" type="button" disabled={command.busy || voyageId === ""} onClick={() => void command.send("voyage.cancel", { voyageId })}>Cancel voyage</button>
    <ErrorMessage error={command.error} />
  </div>;
}

function AnswerAction({ b }: { b: Bridge }) {
  const command = useCommand(b);
  const decision = b.detail?.decisions.find((row) => row["kind"] === "main_tree_changed");
  const decisionId = numberValue(decision?.["id"]);
  const raw = stringValue(decision?.["reasoning"]);
  const change = mainTreeChange(decision?.["reasoning"]);
  return <div className="action-group action-stack">
    <strong>The main tree changed during this voyage.</strong>
    {change === null ? <div>{raw}</div> : <ChangeLists change={change} />}
    <div className="action-buttons">
      <button className="btn" type="button" disabled={command.busy || decisionId === null} onClick={() => decisionId !== null && void command.send("decision.answer", { decisionId, answer: "mine" })}>That was me</button>
      <button className="btn" type="button" disabled={command.busy || decisionId === null} onClick={() => decisionId !== null && void command.send("decision.answer", { decisionId, answer: "not_mine" })}>Not me</button>
    </div>
    <ErrorMessage error={command.error} />
  </div>;
}

function PendingDecision({ decision, answerShown }: { decision: Row; answerShown: boolean }) {
  const kind = stringValue(decision["kind"]);
  const reasoning = stringValue(decision["reasoning"]);
  const change = kind === "main_tree_changed" ? mainTreeChange(decision["reasoning"]) : null;
  return <div className="pending-decision">
    <span className="badge">{parkReasonText(kind)}</span>
    {change === null ? <div>{reasoning}</div> : answerShown ? null : <ChangeLists change={change} />}
  </div>;
}

function ActionControl({ action, b }: { action: Action; b: Bridge }) {
  switch (action) {
    case "send": return <ProviderAction b={b} action="send" />;
    case "inspect": return <ProviderAction b={b} action="inspect" />;
    case "record_verdict": return <RecordVerdictAction b={b} />;
    case "dock": return <DockAction b={b} />;
    case "reply": return <ReplyAction b={b} />;
    case "cancel_delivery": return <CancelDeliveryAction b={b} />;
    case "park_stale": return <ParkAction b={b} />;
    case "cancel": return <CancelAction b={b} />;
    case "answer": return <AnswerAction b={b} />;
  }
}

function RefuelAction({ b }: { b: Bridge }) {
  const command = useCommand(b);
  if (b.detail === null || b.taskId === null) return null;
  const offer = asRefuelOffer(b.detail.moon["can_refuel"]);
  const refuel = refuelCommand(b.detail.actions, b.taskId);
  if (offer === null || refuel === null) return null;
  return <div className="action-group">
    <button className="btn" type="button" disabled={command.busy} onClick={() => void command.send(refuel.name, refuel.body)}>{refuelLabel(offer)}</button>
    <ErrorMessage error={command.error} />
  </div>;
}

function OverrideAction({ b }: { b: Bridge }) {
  const command = useCommand(b);
  if (b.detail === null || b.taskId === null) return null;
  const wait = asFuelWait(b.detail.moon["waiting_on_fuel"]);
  const override = overrideCommand(b.detail.actions, b.taskId);
  if (wait === null || override === null) return null;
  return <div className="action-group">
    <button className="btn" type="button" disabled={command.busy} onClick={() => void command.send(override.name, override.body)}>{sendAnywayLabel(wait.reason)}</button>
    <ErrorMessage error={command.error} />
  </div>;
}

export function ActionBar({ b }: { b: Bridge }) {
  if (b.detail === null) return null;
  const answerShown = b.detail.actions.includes("answer");
  const elsewhere = b.detail.actions.length === 0 && b.detail.voyages.some((v) => (v["status"] === "launched" || v["status"] === "working") && v.owner === "other");
  return <div className="action-bar">
    {b.detail.decisions.map((decision, index) => <PendingDecision answerShown={answerShown} decision={decision} key={`${String(decision["id"])}-${index}`} />)}
    {b.detail.actions.map((action, index) => <ActionControl action={action} b={b} key={`${b.taskId}-${action}`} />)}
    <RefuelAction b={b} />
    <OverrideAction b={b} />
    {elsewhere && <div>This voyage is running in another process; stop it there (Ctrl-C) to act on this moon.</div>}
  </div>;
}
