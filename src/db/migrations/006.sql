-- 006: surveys. A survey ship reads a planet's code and comes back with the task specs for its stream.
--   planets gains where the planet's tasks come from and whether it has been surveyed:
--                 tasks_from         'survey' — a survey ship charts them (the scheduler may send one unasked);
--                                    'hand'   — the owner writes and assigns the specs.
--                                    NULL reads as 'hand': a planet assigned before this migration is never surveyed
--                                    unasked, so a new build spends no frontier fuel on work set up earlier.
--                 surveyed_event_id  the planet.surveyed event, NULL until a survey has charted the planet's moons.
--                                    A planet is surveyed once, whatever happens to its moons afterwards.
-- No table is rebuilt: both columns are nullable additions. The voyage role 'plan' and the decision target 'planet'
-- have been in the schema since 001 and 004; a survey voyage is stored like a transfer, for a planet and without a moon.
-- What a survey was rejected for is read from the log (survey.rejected); nothing is projected from it.

ALTER TABLE planets ADD COLUMN tasks_from TEXT CHECK (tasks_from IS NULL OR tasks_from IN ('survey','hand'));
ALTER TABLE planets ADD COLUMN surveyed_event_id INTEGER;
