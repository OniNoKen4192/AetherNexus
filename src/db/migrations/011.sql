-- 011: the stored words for a cancelled delivery. Places persist: a moon is never dropped, its delivery is cancelled.
--   moons.status       'dropped'       -> 'delivery_cancelled'
--   event kind         'moon.dropped'  -> 'delivery.cancelled'
--   outcome            'drop'          -> 'delivery_cancelled'   (decision.resolved and ship.released payloads, decisions.outcome)
-- The log is rewritten in the new words so that it reads as today's code would have written it; nothing else in an
-- event changes (json_set keeps the payload's key order and writes it without spaces, as the server does).
-- A prospect's own 'dropped' (prospects.status, prospect.dropped) is a different word and stays.
--
-- SQLite cannot alter a CHECK in place, so moons is rebuilt: 002's definition with the one status renamed, and 004's
-- `reconciles` as the last column, where ALTER TABLE had put it. Voyages and verdicts point at moons;
-- they are left alone. Their foreign keys are deferred for this transaction, so dropping moons is allowed and the
-- commit succeeds only if every row they point at is back. moons has no index beyond those its constraints make.

PRAGMA defer_foreign_keys = ON;

UPDATE events SET kind = 'delivery.cancelled' WHERE kind = 'moon.dropped';
UPDATE events SET payload = json_set(payload, '$.outcome', 'delivery_cancelled')
 WHERE kind IN ('decision.resolved', 'ship.released') AND json_extract(payload, '$.outcome') = 'drop';
UPDATE decisions SET outcome = 'delivery_cancelled' WHERE outcome = 'drop';

CREATE TABLE moons_hold AS SELECT * FROM moons ORDER BY rowid;
DROP TABLE moons;
CREATE TABLE moons    (id TEXT PRIMARY KEY, planet_id TEXT NOT NULL REFERENCES planets(id),
                       name TEXT NOT NULL, orbit_index INTEGER NOT NULL,
                       body_status TEXT NOT NULL CHECK (body_status IN ('barren','assigned','settled')),
                       task_id TEXT UNIQUE, assignment_id INTEGER,
                       spec_path TEXT, spec_sha TEXT, touch TEXT CHECK (touch IS NULL OR json_valid(touch)),
                       depends_on TEXT CHECK (depends_on IS NULL OR json_valid(depends_on)), tier TEXT, round INTEGER NOT NULL DEFAULT 0,
                       worktree TEXT, branch TEXT,
                       status TEXT CHECK (status IS NULL OR status IN ('emitted','gated','implementing','audited','reviewing','merged','adrift','quarantined','delivery_cancelled','awaiting_pickup')),
                       park_reason TEXT,
                       last_event_id INTEGER NOT NULL REFERENCES events(id), reconciles TEXT CHECK (reconciles IS NULL OR json_valid(reconciles)),
                       UNIQUE (planet_id, orbit_index));
INSERT INTO moons SELECT id, planet_id, name, orbit_index, body_status, task_id, assignment_id, spec_path, spec_sha, touch, depends_on, tier, round,
                         worktree, branch, CASE status WHEN 'dropped' THEN 'delivery_cancelled' ELSE status END, park_reason, last_event_id, reconciles
                    FROM moons_hold ORDER BY rowid;
DROP TABLE moons_hold;
