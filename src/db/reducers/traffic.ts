import type { Reducer } from "../events.js";
export const trafficReducers: Record<string, Reducer> = {
  // A ground stop is issued on a place. One standing stop per target: the unique index refuses a second.
  "traffic.stopped": (db, ev) => {
    const p = ev.payload as { target_kind: string; target_id: string; task_id?: string | null; note?: string };
    db.run("stops.insert", { target_kind: p.target_kind, target_id: p.target_id, task_id: p.task_id ?? null, note: p.note ?? "", since_ts: ev.ts, stop_event_id: ev.id });
  },
  // The stop is lifted. The row stays as history.
  "traffic.resumed": (db, ev) => {
    const p = ev.payload as { target_kind: string; target_id: string };
    const { changes } = db.run("stops.lift", { target_kind: p.target_kind, target_id: p.target_id, lifted_event_id: ev.id });
    if (changes === 0) throw new Error(`no ground stop stands on ${p.target_kind} '${p.target_id}'`);
  },
};
