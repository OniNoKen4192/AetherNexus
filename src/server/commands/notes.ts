import type { Galaxy } from "../galaxy.js";
import { Refusal } from "../errors.js";
import { append, rowToEvent, type EventRow } from "../../db/events.js";
import { viaOf, type Via } from "./via.js";

/**
 * The orchestrator's notes. What it concluded in a conversation is written down here and never left in the chat:
 * one log-only event per note (`hq.noted`), read back from the log. A note changes nothing but the log, so it is
 * refused nowhere: not under a ground stop, not on a landed system.
 */
export type NoteTarget = "galaxy" | "system" | "planet" | "moon";
export type NoteView = { id: number; ts: string; target_kind: NoteTarget; target_id: string; text: string; via: Via };
export const NOTE_MAX = 4000;

type Scope = { system_id: string | null; planet_id: string | null; moon_id: string | null; task_id: string | null };

/** The scope columns of a place: a moon's carry its planet and system, the galaxy's carry none. `id` is a task id for a moon. */
function scopeOf(g: Galaxy, target: NoteTarget, id: string | undefined, toDo: string): Scope {
  const none: Scope = { system_id: null, planet_id: null, moon_id: null, task_id: null };
  if (target === "galaxy") return none;
  if (id === undefined || id === "") throw new Refusal(`a note on a ${target} needs its id`);
  const missing = new Refusal(`nothing called '${id}'${toDo}`);
  if (target === "system") {
    if (!g.db.get("systems.byId", { id })) throw missing;
    return { ...none, system_id: id };
  }
  let planetId = id; let moonId: string | null = null;
  if (target === "moon") {
    const moon = g.db.get<{ id: string; planet_id: string }>("moons.byTask", { task_id: id });
    if (!moon) throw missing;
    planetId = moon.planet_id; moonId = moon.id;
  }
  const planet = g.db.get<{ id: string; system_id: string }>("planets.byId", { id: planetId });
  if (!planet) throw missing;
  return { system_id: planet.system_id, planet_id: planet.id, moon_id: moonId, task_id: moonId === null ? null : id };
}

const view = (event: EventRow): NoteView => ({
  id: event.id, ts: event.ts, target_kind: event.payload["target_kind"] as NoteTarget, target_id: String(event.payload["target_id"]),
  text: String(event.payload["text"]), via: event.payload["via"] as Via,
});

export function addNote(g: Galaxy, input: { target: NoteTarget; id?: string; text: string; via?: Via }): NoteView {
  const text = input.text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trimEnd()).join("\n").trim();
  if (text === "") throw new Refusal("a note needs some text");
  if (text.length > NOTE_MAX) throw new Refusal(`a note is at most ${NOTE_MAX} characters (got ${text.length})`);
  const scope = scopeOf(g, input.target, input.id, " to note");
  return view(append(g.db, { kind: "hq.noted", ...scope, payload: { target_kind: input.target, target_id: input.target === "galaxy" ? "" : input.id!, text, via: viaOf(input) } }));
}

/** No target: every note. The galaxy: only the galaxy's own. A system: its own, its planets' and its moons'. A planet: its own and its moons'. A moon: its task's. Newest first. */
export function listNotes(g: Galaxy, input: { target?: NoteTarget; id?: string }): NoteView[] {
  const all = g.db.all("events.notes").map(rowToEvent);
  if (input.target === undefined) return all.map(view);
  if (input.target === "galaxy") return all.filter((event) => event.payload["target_kind"] === "galaxy").map(view);
  const scope = scopeOf(g, input.target, input.id, "");
  // A moon's notes are its task's: a cancel frees the moon for another task, and the earlier task's notes are not that one's.
  const key = input.target === "system" ? "system_id" : input.target === "planet" ? "planet_id" : "task_id";
  return all.filter((event) => event[key] === scope[key]).map(view);
}
