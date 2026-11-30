-- 005: ground stops. Space traffic control can stop the traffic to a place, and a ship in flight there is recalled.
--   voyages.status gains 'recalled' — the ship was called back by a ground stop. It is not 'adrift' (nobody has to
--                                     look at it), not 'out_of_fuel' (no pool ran dry) and not 'turned_back' (that is
--                                     a transfer that met a conflict).
--   ground_stops is new: one row per stop ever issued. A stop stands while lifted_event_id is NULL.
--                 target_kind / target_id  what the stop is on: 'galaxy' with '', a system id, a planet id or a moon id
--                 task_id                  only for a moon: the task that was there when the stop was issued
--                 note                     what the person who issued it wrote ('' for none)
--                 since_ts                 the traffic.stopped event's time
--                 stop_event_id / lifted_event_id  the traffic.stopped event and the traffic.resumed event that lifted it
--   The partial unique index allows one standing stop per target; lifted stops stay as history.
-- Nothing else about any table changes: voyages below is 004's definition with only the status list widened.
--
-- voyages is rebuilt by 002's set-aside-and-refill method (SQLite cannot alter a CHECK in place). The migration runs
-- inside one transaction with foreign keys ON throughout: rows are set aside in holding tables, the child (verdicts) is
-- emptied first so no row ever points at a missing parent, voyages is dropped, created and refilled, then verdicts is
-- refilled. `ORDER BY rowid` keeps the row order the projection dump relies on. If any step fails the whole transaction
-- rolls back and the database stays at schema 4.

CREATE TABLE verdicts_hold AS SELECT * FROM verdicts ORDER BY rowid;
CREATE TABLE voyages_hold  AS SELECT * FROM voyages  ORDER BY rowid;

DELETE FROM verdicts;
DROP TABLE voyages;

CREATE TABLE voyages  (id TEXT PRIMARY KEY, ship_id TEXT NOT NULL REFERENCES ships(id),
                       moon_id TEXT REFERENCES moons(id), planet_id TEXT REFERENCES planets(id), task_id TEXT, assignment_id INTEGER,
                       role TEXT NOT NULL CHECK (role IN ('implement','review','carry','plan')), round INTEGER NOT NULL,
                       provider TEXT NOT NULL, model TEXT, session_id TEXT,
                       status TEXT NOT NULL CHECK (status IN ('launched','working','holding','cleared','en_route','docked','superseded','adrift','quarantined','out_of_fuel','turned_back','recalled')),
                       launched_ts TEXT NOT NULL, returned_ts TEXT, docked_ts TEXT,
                       report TEXT CHECK (report IS NULL OR json_valid(report)), cost TEXT CHECK (cost IS NULL OR json_valid(cost)),
                       last_event_id INTEGER NOT NULL REFERENCES events(id),
                       cargo TEXT CHECK (cargo IS NULL OR json_valid(cargo)),
                       direction TEXT CHECK (direction IS NULL OR direction IN ('hq','planet')));

INSERT INTO voyages  SELECT * FROM voyages_hold  ORDER BY rowid;
INSERT INTO verdicts SELECT * FROM verdicts_hold ORDER BY rowid;

DROP TABLE verdicts_hold;
DROP TABLE voyages_hold;

CREATE TABLE ground_stops (id INTEGER PRIMARY KEY, target_kind TEXT NOT NULL CHECK (target_kind IN ('galaxy','system','planet','moon')),
                           target_id TEXT NOT NULL, task_id TEXT, note TEXT NOT NULL, since_ts TEXT NOT NULL,
                           stop_event_id INTEGER NOT NULL REFERENCES events(id), lifted_event_id INTEGER REFERENCES events(id));
CREATE UNIQUE INDEX ground_stops_standing ON ground_stops(target_kind, target_id) WHERE lifted_event_id IS NULL;
