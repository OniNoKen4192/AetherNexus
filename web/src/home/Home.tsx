import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { ApiError, addGalaxy, checkMachine, closeHome, listGalaxies, openGalaxy, readFolders, removeGalaxy, stopGalaxy } from "./api";
import type { FolderView, GalaxyRow, MachineRow } from "./api";
import { buttonsFor } from "./buttons";

type RowAction = "opening" | "stopping" | "removing";
type FlightQuestion = { error: string; inFlight: number };

const galaxyStateText = { running: "running", stopped: "stopped", missing: "folder not found", unreachable: "not reachable" } as const;
const machineStateText = { ready: "ready", attention: "needs attention", missing: "missing", not_checked: "not checked" } as const;

export function Home() {
  const [galaxies, setGalaxies] = useState<GalaxyRow[]>([]);
  const [listRead, setListRead] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [machine, setMachine] = useState<MachineRow[]>([]);
  const [machineError, setMachineError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [terminal, setTerminal] = useState<"none" | "unauthorized" | "closed">("none");
  const [actions, setActions] = useState<Record<string, RowAction>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [flightQuestions, setFlightQuestions] = useState<Record<string, FlightQuestion>>({});
  const [folderOpen, setFolderOpen] = useState(false);
  const [folder, setFolder] = useState<FolderView | null>(null);
  const [folderPath, setFolderPath] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);
  const [addingPath, setAddingPath] = useState<string | null>(null);
  const listReading = useRef(false);
  const listRequest = useRef(0);
  const folderRequest = useRef(0);
  const folderVisit = useRef(0);   // counts each opening and closing of the folder browser
  const terminalRef = useRef<"none" | "unauthorized" | "closed">("none");

  const enterTerminal = (next: "unauthorized" | "closed") => {
    terminalRef.current = next;
    setTerminal(next);
  };

  const stopForUnauthorized = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) {
      enterTerminal("unauthorized");
      return true;
    }
    return false;
  }, []);

  const readList = useCallback(async (now = false) => {
    if ((!now && listReading.current) || terminalRef.current !== "none") return;
    const request = ++listRequest.current;
    listReading.current = true;
    try {
      const result = await listGalaxies();
      if (request === listRequest.current && terminalRef.current === "none") {
        setGalaxies(result.galaxies);
        setListRead(true);
        setListError(null);
      }
    } catch (error) {
      if (stopForUnauthorized(error)) return;
      if (request === listRequest.current && terminalRef.current === "none") setListError(error instanceof Error ? error.message : "Aether Nexus is not answering. Open it again from its icon.");
    } finally {
      if (request === listRequest.current) listReading.current = false;
    }
  }, [stopForUnauthorized]);

  const readMachine = useCallback(async () => {
    if (terminalRef.current !== "none") return;
    setChecking(true);
    try {
      const result = await checkMachine();
      if (terminalRef.current === "none") {
        setMachine(result.machine);
        setMachineError(null);
      }
    } catch (error) {
      if (!stopForUnauthorized(error) && terminalRef.current === "none") setMachineError(error instanceof Error ? error.message : "Aether Nexus did not answer.");
    } finally {
      if (terminalRef.current === "none") setChecking(false);
    }
  }, [stopForUnauthorized]);

  useEffect(() => {
    void readList();
    void readMachine();
    const interval = window.setInterval(() => { void readList(); }, 3_000);
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setActions({});
        void readList(true);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [readList, readMachine]);

  const clearRowMessage = (key: string) => {
    setRowErrors((value) => { const { [key]: _, ...next } = value; return next; });
    setFlightQuestions((value) => { const { [key]: _, ...next } = value; return next; });
  };

  const open = async (row: GalaxyRow) => {
    clearRowMessage(row.key);
    setActions((value) => ({ ...value, [row.key]: "opening" }));
    try {
      const result = await openGalaxy(row.key);
      if (terminalRef.current === "none") window.location.assign(result.url);
    } catch (error) {
      if (!stopForUnauthorized(error)) setRowErrors((value) => ({ ...value, [row.key]: error instanceof Error ? error.message : "Aether Nexus did not answer." }));
      setActions((value) => { const { [row.key]: _, ...next } = value; return next; });
    }
  };

  const stop = async (row: GalaxyRow, abortFlights = false) => {
    clearRowMessage(row.key);
    setActions((value) => ({ ...value, [row.key]: "stopping" }));
    try {
      await stopGalaxy(row.key, abortFlights);
      setActions((value) => { const { [row.key]: _, ...next } = value; return next; });
      void readList(true);
    } catch (error) {
      setActions((value) => { const { [row.key]: _, ...next } = value; return next; });
      if (stopForUnauthorized(error)) return;
      if (error instanceof ApiError && error.status === 409 && typeof error.body.inFlight === "number") {
        const inFlight = error.body.inFlight;
        setFlightQuestions((value) => ({ ...value, [row.key]: { error: error.message, inFlight } }));
      } else setRowErrors((value) => ({ ...value, [row.key]: error instanceof Error ? error.message : "Aether Nexus did not answer." }));
    }
  };

  const remove = async (row: GalaxyRow) => {
    clearRowMessage(row.key);
    setActions((value) => ({ ...value, [row.key]: "removing" }));
    try {
      await removeGalaxy(row.key);
      setActions((value) => { const { [row.key]: _, ...next } = value; return next; });
      void readList(true);
    } catch (error) {
      setActions((value) => { const { [row.key]: _, ...next } = value; return next; });
      if (!stopForUnauthorized(error)) setRowErrors((value) => ({ ...value, [row.key]: error instanceof Error ? error.message : "Aether Nexus did not answer." }));
    }
  };

  const showFolder = async (path?: string) => {
    const request = ++folderRequest.current;
    try {
      const result = await readFolders(path);
      if (request === folderRequest.current && terminalRef.current === "none") {
        setFolder(result);
        setFolderPath(result.path);
        setFolderError(null);
      }
    } catch (error) {
      if (stopForUnauthorized(error)) return;
      if (request === folderRequest.current && terminalRef.current === "none") setFolderError(error instanceof Error ? error.message : "Aether Nexus is not answering. Open it again from its icon.");
    }
  };

  const openFolder = () => {
    ++folderRequest.current;
    ++folderVisit.current;
    setFolderOpen(true);
    setFolder(null);
    setFolderPath("");
    setFolderError(null);
    void showFolder();
  };

  const add = async (path: string) => {
    const visit = folderVisit.current;
    setAddingPath(path);
    setFolderError(null);
    try {
      await addGalaxy(path);
      void readList(true);
      if (visit !== folderVisit.current) return;   // the folder browser was closed, perhaps opened again, since the click
      ++folderRequest.current;
      setFolderOpen(false);
      setFolder(null);
    } catch (error) {
      if (!stopForUnauthorized(error) && visit === folderVisit.current) setFolderError(error instanceof Error ? error.message : "Aether Nexus did not answer.");
    } finally {
      if (terminalRef.current === "none") setAddingPath(null);
    }
  };

  const close = async () => {
    try {
      await closeHome();
      enterTerminal("closed");
    } catch (error) {
      if (!stopForUnauthorized(error)) setListError(error instanceof Error ? error.message : "Aether Nexus did not answer.");
    }
  };

  if (terminal === "unauthorized") return <div className="gate">Open Aether Nexus from its icon, or run nexus home.</div>;
  if (terminal === "closed") return <div className="gate">Aether Nexus is closed. Open it again from its icon.</div>;

  return <div className="gate">
    <section className="panel">
      <h2>Galaxies</h2>
      {listError !== null && <p className="msg-error">{listError}</p>}
      {listRead && galaxies.length === 0 && <p>No galaxies yet.</p>}
      {galaxies.map((row) => <Galaxy key={row.key} row={row} action={actions[row.key]} error={rowErrors[row.key]} question={flightQuestions[row.key]} onOpen={open} onStop={stop} onRemove={remove} onKeepRunning={() => clearRowMessage(row.key)} />)}
      <button className="btn" onClick={openFolder}>Open a galaxy folder</button>
    </section>
    {folderOpen && <FolderBrowser folder={folder} path={folderPath} error={folderError} addingPath={addingPath} onPath={setFolderPath} onGo={() => void showFolder(folderPath)} onBrowse={(path) => void showFolder(path)} onAdd={(path) => void add(path)} onCancel={() => { ++folderRequest.current; ++folderVisit.current; setFolderOpen(false); }} />}
    <section className="panel">
      <h2>Machine</h2>
      <button className="btn" disabled={checking} onClick={() => void readMachine()}>{checking ? "Checking…" : "Check again"}</button>
      {machineError !== null && <p className="msg-error">{machineError}</p>}
      {machine.map((row) => <div className="row" key={row.id}><span>{row.name}</span><span>{row.detail}</span><span className="badge">{machineStateText[row.state]}</span></div>)}
    </section>
    <section className="panel">
      <button className="btn danger" onClick={() => void close()}>Close Aether Nexus</button>
      <span> Running galaxies keep flying.</span>
    </section>
  </div>;
}

function Galaxy({ row, action, error, question, onOpen, onStop, onRemove, onKeepRunning }: { row: GalaxyRow; action?: RowAction; error?: string; question?: FlightQuestion; onOpen: (row: GalaxyRow) => void; onStop: (row: GalaxyRow, abortFlights?: boolean) => void; onRemove: (row: GalaxyRow) => void; onKeepRunning: () => void }) {
  const disabled = action !== undefined;
  return <div className="row">
    <span>{row.name}</span><span>{row.path}</span><span className="badge">{galaxyStateText[row.state]}</span>
    {row.note !== null && <span>{row.note}</span>}
    {row.inFlight > 0 && <span>{row.inFlight === 1 ? "1 ship in flight" : `${row.inFlight} ships in flight`}</span>}
    {action === "opening" && <span>Opening…</span>}{action === "stopping" && <span>Stopping…</span>}
    {buttonsFor(row).map((button) => button === "open" ? <button className="btn" disabled={disabled} onClick={() => void onOpen(row)}>Open</button> : button === "stop" ? <button className="btn danger" disabled={disabled} onClick={() => void onStop(row)}>Stop</button> : <><button className="btn danger" disabled={disabled} onClick={() => void onRemove(row)}>Remove from list</button><span>Files stay where they are.</span></>)}
    {error !== undefined && <p className="msg-error">{error}</p>}
    {question !== undefined && <p className="msg-error">{question.error} <button className="btn danger" onClick={() => void onStop(row, true)}>Stop anyway</button> <button className="btn" onClick={onKeepRunning}>Keep running</button></p>}
  </div>;
}

function FolderBrowser({ folder, path, error, addingPath, onPath, onGo, onBrowse, onAdd, onCancel }: { folder: FolderView | null; path: string; error: string | null; addingPath: string | null; onPath: (path: string) => void; onGo: () => void; onBrowse: (path: string) => void; onAdd: (path: string) => void; onCancel: () => void }) {
  return <section className="panel"><h2>Open a galaxy folder</h2>
    {error !== null && <p className="msg-error">{error}</p>}
    {folder !== null && <><p>{folder.path} <button className="btn" disabled={addingPath !== null} onClick={() => onAdd(folder.path)}>Add this folder</button></p><div>{folder.drives.map((drive) => <button className="btn" onClick={() => onBrowse(drive)}>{drive}</button>)}</div>{folder.parent !== null && <button className="btn" onClick={() => onBrowse(folder.parent!)}>Up</button>}{folder.folders.map((entry) => <div className="row"><button className="btn" onClick={() => onBrowse(entry.path)}>{entry.name}</button>{entry.galaxy && <button className="btn" disabled={addingPath !== null} onClick={() => onAdd(entry.path)}>Add this galaxy</button>}</div>)}</>}
    <label>Folder path <input className="field" value={path} onInput={(event) => onPath(event.currentTarget.value)} /></label><button className="btn" onClick={onGo}>Go</button><button className="btn" onClick={onCancel}>Cancel</button>
  </section>;
}
