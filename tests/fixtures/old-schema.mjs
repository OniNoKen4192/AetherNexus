// Database files as an older schema left them, for migration tests. Rows come from a galaxy built by today's code and are
// written back in the old shape, so these helpers are the one place that knows how today's columns map to yesterday's.
import { DatabaseSync } from "node:sqlite";
import { PROJECTION_TABLES } from "../../dist/db/rebuild.js";
import { read, tmpDb } from "../helpers.mjs";

export const migrationSql = (n) => read(`src/db/migrations/${String(n).padStart(3, "0")}.sql`);
// insert order respects foreign keys (the reverse of the delete order)
const COPY_ORDER = ["events", ...[...PROJECTION_TABLES].reverse()];
// tables a later schema added: absent from every schema before it
const ADDED_IN = { ground_stops: 5, sectors: 9, prospects: 9, expeditions: 9, expedition_prospects: 9 };
const FRONTIER_TABLES = ["sectors", "prospects", "expeditions", "expedition_prospects"];
const OLD_CLASS = { delivery: "freighter", customs: "customs", transfer: "carrier", survey: "surveyor" };

/**
 * A row of today's schema as schema `version` stored it. Before 009: a system had no prospect_id and a decision no via. Before 008: a system had no shakedown or landing column. Before 007: see the comment in the function. Before 006 a `planet.assigned` event carried no `tasks_from`. Before 006: a planet had no tasks_from or surveyed_event_id. Before 004: a voyage had no direction, a planet no cargo columns,
 * a moon no `reconciles`. Before 003: a ship had a class and nothing else, and a voyage had no cargo.
 */
function oldRow(table, row, version) {
  if (version >= 11) return row;
  // 011: a cancelled delivery was stored as a dropped moon (status, event kind, outcome)
  if (table === "moons" && row.status === "delivery_cancelled") row = { ...row, status: "dropped" };
  if (table === "decisions" && row.outcome === "delivery_cancelled") row = { ...row, outcome: "drop" };
  if (table === "events" && row.kind === "delivery.cancelled") row = { ...row, kind: "moon.dropped" };
  if (table === "events" && (row.kind === "decision.resolved" || row.kind === "ship.released") && row.payload.includes('"outcome":"delivery_cancelled"')) row = { ...row, payload: row.payload.replace('"outcome":"delivery_cancelled"', '"outcome":"drop"') };
  if (version >= 9) return row;
  // 009: systems had no prospect_id, decisions no via (and four tables did not exist: ADDED_IN)
  if (table === "systems") { const { prospect_id, ...s8 } = row; row = s8; }
  if (table === "decisions") { const { via, ...d8 } = row; row = d8; }
  if (version >= 8) return row;
  // 008: systems had no shakedown_event_id or landing_event_id (the role list of voyages widened; no column changed)
  if (table === "systems") { const { shakedown_event_id, landing_event_id, ...s7 } = row; row = s7; }
  if (version >= 7) return row;
  // 007: a system.created event carried no map_from and a planet.assigned event no provides; voyages had no system_id,
  // planets no provides, systems no map_from or map_event_id
  if (table === "events" && (row.kind === "planet.assigned" || row.kind === "system.created")) {
    const payload = JSON.parse(row.payload); const key = row.kind === "planet.assigned" ? "provides" : "map_from";
    if (Object.hasOwn(payload, key)) { delete payload[key]; row = { ...row, payload: JSON.stringify(payload) }; }
  }
  if (table === "voyages") { const { system_id, ...v6 } = row; row = v6; }
  if (table === "planets") { const { provides, ...p6 } = row; row = p6; }
  if (table === "systems") { const { map_from, map_event_id, ...s6 } = row; row = s6; }
  if (version >= 6) return row;
  if (table === "events" && row.kind === "planet.assigned") {
    const payload = JSON.parse(row.payload);
    if (Object.hasOwn(payload, "tasks_from")) { delete payload.tasks_from; row = { ...row, payload: JSON.stringify(payload) }; }
  }
  // 006 added two planet columns; 005 added a table and widened a CHECK (no column changed)
  if (table === "planets") { const { tasks_from, surveyed_event_id, ...p5 } = row; row = p5; }
  if (version >= 4) return row;
  if (table === "planets") { const { cargo_event_id, cargo_sha, delivered_event_id, delivered_sha, supplied_event_id, supplied_hq_sha, ...rest } = row; return rest; }
  if (table === "moons") { const { reconciles, ...rest } = row; return rest; }
  if (table === "voyages") { const { direction, ...v3 } = row; if (version >= 3) return v3; const { cargo, ...rest } = v3; return rest; }
  if (table === "ships" && version < 3) return { id: row.id, name: row.name, class: OLD_CLASS[row.job], fleet: row.fleet, status: row.status, voyage_count: row.voyage_count, last_event_id: row.last_event_id };
  return row;
}

/** A database file exactly as schema `version` (1, 2 or 3) left it, optionally filled by `fill(raw)`. */
export function oldSchemaFile(version, fill) {
  const file = tmpDb();
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA foreign_keys = ON");
  raw.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  for (let n = 1; n <= version; n++) raw.exec(migrationSql(n));
  raw.prepare("INSERT INTO meta VALUES ('schema_version', ?)").run(String(version));
  if (fill) fill(raw);
  raw.close(); return file;
}

/** Copy the log and every projection row of a current database (`from`, a raw handle) into one of schema `version` (default 2). */
export function copyRowsDown(from, to, version = 2) {
  for (const t of COPY_ORDER) {
    if ((ADDED_IN[t] ?? 0) > version) continue;
    for (const current of from.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()) {
      const r = oldRow(t, current, version); const cols = Object.keys(r);
      to.prepare(`INSERT INTO ${t} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...cols.map((c) => r[c]));
    }
  }
}

/** Every projection row of a raw handle, whatever its schema. */
export function rawDump(raw) {
  const out = {};
  const has = (t) => raw.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t) !== undefined;
  for (const t of [...PROJECTION_TABLES].sort()) if (has(t)) out[t] = raw.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all();
  return out;
}
export const tableSql = (raw, name) => raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name).sql;
export const indexes = (raw) => raw.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type='index' ORDER BY name").all();
export const schemaVersion = (raw) => raw.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value;
export const holdingTables = (raw) => raw.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%\\_hold' ESCAPE '\\'").all();

/**
 * A dump of a migrated database as it read before 009: the four frontier tables must be empty and are left out, and no
 * system has a prospect and no decision a `via`. Throws if 009 put anything there.
 */
export function before009(dump) {
  for (const t of FRONTIER_TABLES) { if (dump[t].length) throw new Error(`009 left rows in ${t}`); delete dump[t]; }
  for (const s of dump.systems) { if (s.prospect_id !== null) throw new Error("009 gave a system a prospect"); delete s.prospect_id; }
  for (const d of dump.decisions) { if (d.via !== null) throw new Error("009 gave a decision a via"); delete d.via; }
  return dump;
}
/** The indexes of a database without those of the tables 009 added (their primary keys' own). */
export const indexesBefore009 = (raw) => indexes(raw).filter((i) => !FRONTIER_TABLES.includes(i.tbl_name));
