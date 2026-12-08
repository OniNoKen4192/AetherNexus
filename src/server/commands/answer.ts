import type { MoonStatus } from "../../core/transitions.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { answerDecision } from "./decision.js";
import { answerMapTree, type MapResult } from "./map.js";
import { answerSurveyTree, type SurveyResult } from "./survey.js";

/**
 * Answer a main-tree question, whoever it was put to. A question about a moon's voyage is answered as it always was
 * (`answerDecision`); one about a planet was raised by a survey flight, and one about a system by a drawing of its map: the
 * answer decides what happens to the reply that came back. This is the one place that knows all three, so `decision.ts`
 * need import neither `survey.ts` nor `map.ts`.
 */
export function answerQuestion(g: Galaxy, input: { decisionId: number; answer: "mine" | "not_mine" }): { moonStatus: MoonStatus | null; parked: boolean; survey?: SurveyResult; map?: MapResult } {
  const d = g.db.get<{ target_kind: string }>("decisions.byId", { id: input.decisionId });
  if (!d) throw new Refusal(`no decision ${input.decisionId}`);
  if (d.target_kind === "planet") return { moonStatus: null, parked: false, survey: answerSurveyTree(g, input) };
  if (d.target_kind === "system") return { moonStatus: null, parked: false, map: answerMapTree(g, input) };
  return answerDecision(g, input);
}
