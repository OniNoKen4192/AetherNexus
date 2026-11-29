-- 004: transfers. A planet's work is carried to Fleet HQ by a ship of its own, so a voyage can belong to a planet.
--   voyages.task_id and voyages.assignment_id may be NULL — a transfer serves a planet, not a task.
--   voyages.status gains 'turned_back'   — a transfer met a conflict and came back; nobody has to look at it (the
--                                          conflict becomes a task). It is not 'adrift', which means "needs a person".
--   voyages gains direction ('hq' | 'planet', NULL for every voyage that is not a transfer).
--   planets gains what the cargo there is and where it has got to:
--                 cargo_event_id / cargo_sha         the newest delivery docked at the planet (a moon.merged event)
--                 delivered_event_id / delivered_sha the newest transfer docked at Fleet HQ (a planet.delivered event)
--                 supplied_event_id / supplied_hq_sha the newest supplies from Fleet HQ (a planet.supplied event)
--   moons gains reconciles (JSON, NULL for an ordinary task): the turned-back voyage a reconciliation task answers.
-- Nothing else about any table changes: voyages below is 002's definition plus 003's cargo column, with only the two
-- NOT NULLs dropped, the status list widened and direction added.
--
-- voyages is rebuilt by 002's set-aside-and-refill method (SQLite cannot alter a CHECK or a NOT NULL in place). The
-- migration runs inside one transaction with foreign keys ON throughout: rows are set aside in holding tables, the child
-- (verdicts) is emptied first so no row ever points at a missing parent, voyages is dropped, created and refilled, then
-- verdicts is refilled. `ORDER BY rowid` keeps the row order the projection dump relies on. planets and moons only gain
-- nullable columns. If any step fails the whole transaction rolls back and the database stays at schema 3.
--
-- The cargo columns are filled from the log for planets that already hold work, with the values the 'moon.merged'
-- reducer writes on a rebuild (tests/db/migration-004.test.mjs pins the two together).

CREATE TABLE verdicts_hold AS SELECT * FROM verdicts ORDER BY rowid;
CREATE TABLE voyages_hold  AS SELECT * FROM voyages  ORDER BY rowid;

DELETE FROM verdicts;
DROP TABLE voyages;

CREATE TABLE voyages  (id TEXT PRIMARY KEY, ship_id TEXT NOT NULL REFERENCES ships(id),
                       moon_id TEXT REFERENCES moons(id), planet_id TEXT REFERENCES planets(id), task_id TEXT, assignment_id INTEGER,
                       role TEXT NOT NULL CHECK (role IN ('implement','review','carry','plan')), round INTEGER NOT NULL,
                       provider TEXT NOT NULL, model TEXT, session_id TEXT,
                       status TEXT NOT NULL CHECK (status IN ('launched','working','holding','cleared','en_route','docked','superseded','adrift','quarantined','out_of_fuel','turned_back')),
                       launched_ts TEXT NOT NULL, returned_ts TEXT, docked_ts TEXT,
                       report TEXT CHECK (report IS NULL OR json_valid(report)), cost TEXT CHECK (cost IS NULL OR json_valid(cost)),
                       last_event_id INTEGER NOT NULL REFERENCES events(id),
                       cargo TEXT CHECK (cargo IS NULL OR json_valid(cargo)),
                       direction TEXT CHECK (direction IS NULL OR direction IN ('hq','planet')));

INSERT INTO voyages  SELECT *, NULL FROM voyages_hold  ORDER BY rowid;
INSERT INTO verdicts SELECT *       FROM verdicts_hold ORDER BY rowid;

DROP TABLE verdicts_hold;
DROP TABLE voyages_hold;

ALTER TABLE planets ADD COLUMN cargo_event_id INTEGER;
ALTER TABLE planets ADD COLUMN cargo_sha TEXT;
ALTER TABLE planets ADD COLUMN delivered_event_id INTEGER;
ALTER TABLE planets ADD COLUMN delivered_sha TEXT;
ALTER TABLE planets ADD COLUMN supplied_event_id INTEGER;
ALTER TABLE planets ADD COLUMN supplied_hq_sha TEXT;
ALTER TABLE moons   ADD COLUMN reconciles TEXT CHECK (reconciles IS NULL OR json_valid(reconciles));

UPDATE planets SET cargo_event_id = (SELECT MAX(e.id) FROM events e WHERE e.kind = 'moon.merged' AND e.planet_id = planets.id);
UPDATE planets SET cargo_sha = (SELECT json_extract(e.payload, '$.merge_sha') FROM events e WHERE e.id = planets.cargo_event_id)
 WHERE cargo_event_id IS NOT NULL;
