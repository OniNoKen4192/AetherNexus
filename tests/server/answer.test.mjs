// `decision answer` is for main-tree questions. A request for one of the owner's own acts says which command answers it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { worldWithStreams } from "../fixtures/waterfall.mjs";
import { answerQuestion } from "../../dist/server/commands/answer.js";
import { append } from "../../dist/db/events.js";
import { Refusal } from "../../dist/server/errors.js";

test("answering a request to land, to approve a map or to set a course names the command that answers it", async () => {
  const w = await worldWithStreams([]);
  try {
    const open = (kind, target_kind, target_id) => append(w.g.db, { kind: "decision.opened", ...(target_kind === "system" ? { system_id: target_id } : {}), payload: { kind, target_kind, target_id, reasoning: "" } });
    const pending = (kind) => w.g.db.all("decisions.pending").find((d) => d.kind === kind).id;
    const refusal = (id) => { try { answerQuestion(w.g, { decisionId: id, answer: "mine" }); } catch (e) { assert.ok(e instanceof Refusal); return e.message; } assert.fail("not refused"); };
    open("land", "system", w.systemId); open("approve_map", "system", w.systemId); open("set_course", "galaxy", "");
    assert.equal(refusal(pending("land")), `decision ${pending("land")} is not a main-tree question — it asks you to land the system: nexus system land ${w.systemId}`);
    assert.equal(refusal(pending("approve_map")), `decision ${pending("approve_map")} is not a main-tree question — it asks you to approve the map: nexus map approve ${w.systemId} (or map redraw, map split, map discard)`);
    assert.equal(refusal(pending("set_course")), `decision ${pending("set_course")} is not a main-tree question — it asks you to set the course: nexus course set (or course replot, course discard)`);
    assert.equal(w.g.db.all("decisions.pending").length, 3, "nothing was resolved");
  } finally { w.cleanup(); }
});
