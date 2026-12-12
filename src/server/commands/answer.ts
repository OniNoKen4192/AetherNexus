import type { MoonStatus } from "../../core/transitions.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { answerDecision } from "./decision.js";
import { answerCourseTree, type CourseResult } from "./course.js";
import { answerMapTree, type MapResult } from "./map.js";
import { answerShakedownTree, treeVoyage, type ShakedownResult } from "./shakedown.js";
import { answerSurveyTree, type SurveyResult } from "./survey.js";
import type { Via } from "./via.js";

/** Requests for one of the owner's own acts: each is answered by that act's command, never by "mine" or "not mine". */
const OWN_COMMAND: Record<string, { what: string; command: (targetId: string) => string }> = {
  land: { what: "land the system", command: (id) => `nexus system land ${id}` },
  approve_map: { what: "approve the map", command: (id) => `nexus map approve ${id} (or map redraw, map split, map discard)` },
  set_course: { what: "set the course", command: () => "nexus course set (or course replot, course discard)" },
};

/**
 * Answer a main-tree question, whoever it was put to. A question about a moon's voyage is answered as it always was
 * (`answerDecision`); one about a planet was raised by a survey flight, and one about a system by a drawing of its map or by the reading of its shakedown: the
 * answer decides what happens to the reply that came back. This is the one place that knows all four, so `decision.ts`
 * need import none of `survey.ts`, `map.ts` and `shakedown.ts`.
 */
export function answerQuestion(g: Galaxy, input: { decisionId: number; answer: "mine" | "not_mine"; via?: Via }): { moonStatus: MoonStatus | null; parked: boolean; survey?: SurveyResult; map?: MapResult; shakedown?: ShakedownResult; course?: CourseResult } {
  const d = g.db.get<{ kind: string; target_kind: string; target_id: string; reasoning: string | null }>("decisions.byId", { id: input.decisionId });
  if (!d) throw new Refusal(`no decision ${input.decisionId}`);
  const own = OWN_COMMAND[d.kind];
  if (own) throw new Refusal(`decision ${input.decisionId} is not a main-tree question — it asks you to ${own.what}: ${own.command(d.target_id)}`);
  if (d.target_kind === "galaxy") return { moonStatus: null, parked: false, course: answerCourseTree(g, input) };
  if (d.target_kind === "planet") return { moonStatus: null, parked: false, survey: answerSurveyTree(g, input) };
  if (d.target_kind === "system") {
    // Which of the two voyages asked is read from the voyage the question names.
    const voyage = g.db.get<{ role: string }>("voyages.byId", { id: treeVoyage(d.reasoning) });
    if (voyage?.role === "shakedown") return { moonStatus: null, parked: false, shakedown: answerShakedownTree(g, input) };
    return { moonStatus: null, parked: false, map: answerMapTree(g, input) };
  }
  return answerDecision(g, input);
}
