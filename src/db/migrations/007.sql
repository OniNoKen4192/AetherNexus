-- 007: the map. The orchestrator at Fleet HQ draws a system's map of streams; no ship leaves for it.
--   voyages.ship_id may be NULL          — a drawing is a voyage of role 'map' and takes no ship. Every other voyage
--                                          still has one (the 'voyage.launched' reducer refuses a launch without it).
--   voyages.role gains 'map'.
--   voyages gains system_id              — the system a 'map' voyage draws for. NULL on every voyage of another role:
--                                          those are found through their planet or their moon, as before.
--   planets gains provides               — what the planet's stream must hand to the streams that build on it, in the
--                                          owner's or the map's words. NULL when nothing was said.
--   systems gains who draws its map and whether one was approved:
--                 map_from      'orchestrator' — a map is drawn for it (at the highways rung, unasked);
--                               'hand'         — the owner assigns the planets.
--                               NULL reads as 'hand': a system created before this migration is never drawn unasked,
--                               so a new build spends no frontier fuel on work set up earlier.
--                 map_event_id  the map.approved event, NULL until a map has been approved. The planets are assigned
--                               from that event, so an approval cut short by a crash is finished from the record.
-- What was drawn, rejected or set aside is read from the log (map.drawn, map.rejected, map.set_aside); nothing is
-- projected from those. Nothing else about any table changes: voyages below is 005's definition with the NOT NULL on
-- ship_id dropped, the role list widened and system_id added as the last column.
--
-- voyages is rebuilt by 002's set-aside-and-refill method (SQLite cannot alter a CHECK or a NOT NULL in place). The
-- migration runs inside one transaction with foreign keys ON throughout: rows are set aside in holding tables, the child
-- (verdicts) is emptied first so no row ever points at a missing parent, voyages is dropped, created and refilled, then
-- verdicts is refilled. `ORDER BY rowid` keeps the row order the projection dump relies on. voyages has no index of its
-- own to recreate. planets and systems only gain nullable columns. If any step fails the whole transaction rolls back
-- and the database stays at schema 6.

CREATE TABLE verdicts_hold AS SELECT * FROM verdicts ORDER BY rowid;
CREATE TABLE voyages_hold  AS SELECT * FROM voyages  ORDER BY rowid;

DELETE FROM verdicts;
DROP TABLE voyages;

CREATE TABLE voyages  (id TEXT PRIMARY KEY, ship_id TEXT REFERENCES ships(id),
                       moon_id TEXT REFERENCES moons(id), planet_id TEXT REFERENCES planets(id), task_id TEXT, assignment_id INTEGER,
                       role TEXT NOT NULL CHECK (role IN ('implement','review','carry','plan','map')), round INTEGER NOT NULL,
                       provider TEXT NOT NULL, model TEXT, session_id TEXT,
                       status TEXT NOT NULL CHECK (status IN ('launched','working','holding','cleared','en_route','docked','superseded','adrift','quarantined','out_of_fuel','turned_back','recalled')),
                       launched_ts TEXT NOT NULL, returned_ts TEXT, docked_ts TEXT,
                       report TEXT CHECK (report IS NULL OR json_valid(report)), cost TEXT CHECK (cost IS NULL OR json_valid(cost)),
                       last_event_id INTEGER NOT NULL REFERENCES events(id),
                       cargo TEXT CHECK (cargo IS NULL OR json_valid(cargo)),
                       direction TEXT CHECK (direction IS NULL OR direction IN ('hq','planet')),
                       system_id TEXT REFERENCES systems(id));

INSERT INTO voyages  SELECT *, NULL FROM voyages_hold  ORDER BY rowid;
INSERT INTO verdicts SELECT *       FROM verdicts_hold ORDER BY rowid;

DROP TABLE verdicts_hold;
DROP TABLE voyages_hold;

ALTER TABLE planets ADD COLUMN provides TEXT;
ALTER TABLE systems ADD COLUMN map_from TEXT CHECK (map_from IS NULL OR map_from IN ('orchestrator','hand'));
ALTER TABLE systems ADD COLUMN map_event_id INTEGER;
