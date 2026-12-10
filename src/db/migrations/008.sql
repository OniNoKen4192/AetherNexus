-- 008: the shakedown and landing a system. Fleet HQ runs a shakedown of a whole system; the owner lands it in the galaxy.
--   voyages.role gains 'shakedown'       — the orchestrator's reading of the whole system: a voyage for a system, with
--                                          no ship, stored exactly as a 'map' voyage is.
--   systems gains what its shakedown and its landing stand at:
--                 shakedown_event_id  the newest system.reviewed event, NULL until a shakedown has been recorded.
--                 landing_event_id    the landing.opened event while a pull request awaits its merge, then the
--                                     system.landed event; NULL when no landing is open (never opened, or closed).
-- The stages of a round (shakedown.started, galaxy.taken_in, suite.ran, shakedown.stopped, shakedown.rejected) are read
-- from the log; nothing is projected from those. systems.status 'landed' and landed_ts exist since 001.
--
-- voyages is rebuilt by 002's set-aside-and-refill method, as in 007 (SQLite cannot alter a CHECK in place): rows are set
-- aside in holding tables, the child (verdicts) is emptied first, voyages is dropped, created and refilled, then verdicts
-- is refilled. `ORDER BY rowid` keeps the row order the projection dump relies on. The definition below is 007's with
-- the role list widened and nothing else changed. systems only gains nullable columns. If any step fails the whole
-- transaction rolls back and the database stays at schema 7.

CREATE TABLE verdicts_hold AS SELECT * FROM verdicts ORDER BY rowid;
CREATE TABLE voyages_hold  AS SELECT * FROM voyages  ORDER BY rowid;

DELETE FROM verdicts;
DROP TABLE voyages;

CREATE TABLE voyages  (id TEXT PRIMARY KEY, ship_id TEXT REFERENCES ships(id),
                       moon_id TEXT REFERENCES moons(id), planet_id TEXT REFERENCES planets(id), task_id TEXT, assignment_id INTEGER,
                       role TEXT NOT NULL CHECK (role IN ('implement','review','carry','plan','map','shakedown')), round INTEGER NOT NULL,
                       provider TEXT NOT NULL, model TEXT, session_id TEXT,
                       status TEXT NOT NULL CHECK (status IN ('launched','working','holding','cleared','en_route','docked','superseded','adrift','quarantined','out_of_fuel','turned_back','recalled')),
                       launched_ts TEXT NOT NULL, returned_ts TEXT, docked_ts TEXT,
                       report TEXT CHECK (report IS NULL OR json_valid(report)), cost TEXT CHECK (cost IS NULL OR json_valid(cost)),
                       last_event_id INTEGER NOT NULL REFERENCES events(id),
                       cargo TEXT CHECK (cargo IS NULL OR json_valid(cargo)),
                       direction TEXT CHECK (direction IS NULL OR direction IN ('hq','planet')),
                       system_id TEXT REFERENCES systems(id));

INSERT INTO voyages  SELECT * FROM voyages_hold  ORDER BY rowid;
INSERT INTO verdicts SELECT * FROM verdicts_hold ORDER BY rowid;

DROP TABLE verdicts_hold;
DROP TABLE voyages_hold;

ALTER TABLE systems ADD COLUMN shakedown_event_id INTEGER;
ALTER TABLE systems ADD COLUMN landing_event_id INTEGER;
