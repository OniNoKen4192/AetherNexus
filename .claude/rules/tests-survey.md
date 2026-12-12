---
paths:
  - "tests/**/*survey*"
---

# Gotchas: tests of surveys

- Tests: survey worlds are `worldWithStreams([{ id: "a", survey: true, moons: [] }])` (a stream without `survey: true` gets no territory and is assigned by hand); replies come from `tests/fixtures/survey.mjs` (`chart` writes the survey script and one implement script per charted task; `scriptSurvey`, `surveyReply`, `surveySpec` build others). The fake provider reads the stream from the prompt's first line (`SURVEY OF STREAM: <id>`) and runs `survey-<stream>.json`, else `survey.json`. An end-to-end test starts its server at `manual`, writes its scripts, then raises the rung, or the scheduler surveys with the default script first.
