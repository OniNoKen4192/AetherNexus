-- 009: the frontier and expeditions. The galaxy keeps an ordered frontier of prospects (systems sighted and not yet
-- opened), grouped by sector; the owner sends an expedition by naming prospects.
--   sectors               a lasting goal that prospects are grouped under: added, amended, closed.
--   prospects             a system-to-be: sighted, amended, dropped. `position` is its place on the frontier (1 = first),
--                         `builds_on` the prospects whose landed work it needs (a JSON list of ids). `system_id` is set once
--                         it has been opened as a system; `expedition_id` while an expedition that names it is out, or
--                         after that expedition has returned with it (NULL again when it is put back).
--   expeditions           the prospects the owner sent together: out, then returned. `via` is where the order came from.
--   expedition_prospects  which prospects an expedition named, in the order given, and for one that was put back the
--                         event that did it and the owner's note.
--   systems gains  prospect_id  the prospect this system was opened from; NULL for a system made by hand.
--   decisions gains  via        where the answer came from ('command', 'page', 'conversation'); NULL on every decision
--                               resolved before this migration and on one still pending.
-- A prospect's state beyond `sighted` / `dropped` (in an expedition, opened, landed) is read from these columns and the
-- system's own row; nothing more is stored.
--
-- Adds tables and nullable columns, rebuilds nothing: no existing row changes.

CREATE TABLE sectors (id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL,
                      status TEXT NOT NULL CHECK (status IN ('open','closed')), added_ts TEXT NOT NULL,
                      last_event_id INTEGER NOT NULL REFERENCES events(id));

CREATE TABLE prospects (id TEXT PRIMARY KEY, title TEXT NOT NULL, purpose TEXT NOT NULL, sector_id TEXT REFERENCES sectors(id),
                        builds_on TEXT NOT NULL CHECK (json_valid(builds_on)), position INTEGER NOT NULL,
                        status TEXT NOT NULL CHECK (status IN ('sighted','dropped')), system_id TEXT REFERENCES systems(id),
                        expedition_id TEXT, sighted_ts TEXT NOT NULL,
                        last_event_id INTEGER NOT NULL REFERENCES events(id));

CREATE TABLE expeditions (id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK (status IN ('out','returned')),
                          set_out_ts TEXT NOT NULL, returned_ts TEXT, via TEXT,
                          last_event_id INTEGER NOT NULL REFERENCES events(id));

CREATE TABLE expedition_prospects (expedition_id TEXT NOT NULL REFERENCES expeditions(id),
                                   prospect_id TEXT NOT NULL REFERENCES prospects(id), position INTEGER NOT NULL,
                                   put_back_event_id INTEGER, put_back_note TEXT,
                                   PRIMARY KEY (expedition_id, prospect_id));

ALTER TABLE systems ADD COLUMN prospect_id TEXT;
ALTER TABLE decisions ADD COLUMN via TEXT;
