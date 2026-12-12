---
paths:
  - "tests/**/*course*"
---

# Gotchas: tests of the course

- Tests: course worlds use `returnedWorld(patch)` (expedition `E-1` returned: `p1` landed, `p2` put back) and `sentWorld` with the patch pinning `c.roles.course = ["fake"]`; replies come from `tests/fixtures/course.mjs` (`courseReply`, `courseProspect`, `courseSector`, `scriptCourse(w, reply, { round, extra })`). The fake provider reads the round from the prompt's first line (`COURSE FOR THE GALAXY: round <n>`) and runs `course-<round>.json`, else `course.json`. `courseProspect(id)` gives a default title and purpose: pass `purpose: null` for a block that only changes a title. An end-to-end test starts at `manual`, writes its scripts, then raises the rung, and goes back to `manual` before setting a course whose expedition it does not want the fleet to work.
