export type GalaxyState = "running" | "stopped" | "missing" | "unreachable";
export type GalaxyRow = { key: string; path: string; name: string; added: string; state: GalaxyState; inFlight: number; note: string | null };
export type MachineRow = { id: "git" | "claude" | "codex"; name: string; state: "ready" | "attention" | "missing" | "not_checked"; detail: string };
export type FolderView = { path: string; parent: string | null; folders: { name: string; path: string; galaxy: boolean }[]; drives: string[] };

const NOT_ANSWERING = "Aether Nexus is not answering. Open it again from its icon.";

export class ApiError extends Error {
  constructor(readonly status: number, readonly body: { error?: string; inFlight?: number }) {
    super(body.error ?? NOT_ANSWERING);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(url, init);
    body = await response.json();
  } catch {
    throw new Error(NOT_ANSWERING);
  }
  if (!response.ok) throw new ApiError(response.status, typeof body === "object" && body !== null ? body as { error?: string; inFlight?: number } : {});
  return body as T;
}

const post = <T>(url: string, body: object = {}) => request<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

// no-store: Chrome lets a second read of the same address wait for the first, and a read after a stop must not wait.
export const listGalaxies = () => request<{ galaxies: GalaxyRow[] }>("/api/galaxies", { cache: "no-store", signal: AbortSignal.timeout(15_000) });
export const checkMachine = () => request<{ machine: MachineRow[] }>("/api/machine");
export const readFolders = (path?: string) => request<FolderView>(path ? `/api/folders?path=${encodeURIComponent(path)}` : "/api/folders");
export const addGalaxy = (path: string) => post<{ galaxy: { key: string; path: string; name: string; added: string } }>("/api/galaxies/add", { path });
export const removeGalaxy = (key: string) => post<{ removed: true }>("/api/galaxies/remove", { key });
export const openGalaxy = (key: string) => post<{ url: string }>("/api/galaxies/open", { key });
export const stopGalaxy = (key: string, abortFlights?: boolean) => post<{ stopped: true }>("/api/galaxies/stop", abortFlights ? { key, abortFlights: true } : { key });
export const closeHome = () => post<{ closing: true }>("/api/home/close");
