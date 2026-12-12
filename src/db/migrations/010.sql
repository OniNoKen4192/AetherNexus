-- 010: the course. The orchestrator plots a course for the galaxy: a voyage for no system, no planet and no moon, with
-- no ship.
--   voyages.role gains 'course'   — stored as a 'map' voyage is, with system_id NULL as well.
-- What a course stands at (course.requested, course.plotted, course.rejected, course.set, course.set_aside) is read from
-- the log; nothing is projected from those. A decision on the galaxy has target_kind 'galaxy' and target_id '', and
-- decisions.target_kind has no CHECK, so decisions is not touched.
--
-- voyages is rebuilt by 002's set-aside-and-refill method, as in 007 and 008 (SQLite cannot alter a CHECK in place): rows
-- are set aside in holding tables, the child (verdicts) is emptied first, voyages is dropped, created and refilled, then
-- verdicts is refilled. `ORDER BY rowid` keeps the row order the projection dump relies on. The definition below is 008's
-- with the role list widened and nothing else changed. If any step fails the whole transaction rolls back and the
-- database stays at schema 9.

CREATE TABLE verdicts_hold AS SELECT * FROM verdicts ORDER BY rowid;
CREATE TABLE voyages_hold  AS SELECT * FROM voyages  ORDER BY rowid;

DELETE FROM verdicts;
DROP TABLE voyages;

CREATE TABLE voyages  (id TEXT PRIMARY KEY, ship_id TEXT REFERENCES ships(id),
                       moon_id TEXT REFERENCES moons(id), planet_id TEXT REFERENCES planets(id), task_id TEXT, assignment_id INTEGER,
                       role TEXT NOT NULL CHECK (role IN ('implement','review','carry','plan','map','shakedown','course')), round INTEGER NOT NULL,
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
