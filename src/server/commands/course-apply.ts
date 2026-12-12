import { trySteps, type Step } from "../../db/events.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { setOutStep } from "./expedition.js";
import {
  addSectorStep,
  amendProspectStep,
  amendSectorStep,
  dropProspectStep,
  orderFrontierStep,
  sightProspectStep,
} from "./frontier.js";
import { prospectState } from "./frontier-state.js";
import type { Via } from "./via.js";

export type CourseChanges = {
  sectors: { id: string; title: string; goal: string }[];
  prospects: { id: string; title: string; purpose: string; sector: string | null | undefined; buildsOn: string[] | undefined }[];
  drops: string[];
  order: string[];
  expedition: { prospects: string[]; why: string } | null;
};

export function courseSteps(g: Galaxy, course: CourseChanges, via: Via): { label: string; step: Step }[] {
  const steps: { label: string; step: Step }[] = [];
  for (const sector of course.sectors) {
    steps.push({
      label: `sector ${sector.id}`,
      step: () => {
        if (!g.db.get("sectors.byId", { id: sector.id })) return addSectorStep(g, sector)();
        const input: { id: string; title?: string; goal?: string } = { id: sector.id };
        if (sector.title !== "") input.title = sector.title;
        if (sector.goal !== "") input.goal = sector.goal;
        return amendSectorStep(g, input)();
      },
    });
  }
  for (const prospect of course.prospects) {
    steps.push({
      label: `prospect ${prospect.id}`,
      step: () => {
        if (!g.db.get("prospects.byId", { id: prospect.id })) {
          const input: { id: string; title: string; purpose: string; sectorId?: string; buildsOn: string[] } = {
            id: prospect.id, title: prospect.title, purpose: prospect.purpose, buildsOn: prospect.buildsOn ?? [],
          };
          if (typeof prospect.sector === "string") input.sectorId = prospect.sector;
          return sightProspectStep(g, input)();
        }
        const input: { id: string; title?: string; purpose?: string; sectorId?: string | null; buildsOn?: string[] } = { id: prospect.id };
        if (prospect.title !== "") input.title = prospect.title;
        if (prospect.purpose !== "") input.purpose = prospect.purpose;
        if (prospect.sector !== undefined) input.sectorId = prospect.sector;
        if (prospect.buildsOn !== undefined) input.buildsOn = prospect.buildsOn;
        // The amend's own refusal speaks first; a course changes only what still waits on the frontier.
        const events = amendProspectStep(g, input)();
        if (prospectState(g, prospect.id) !== "sighted") throw new Refusal(`prospect '${prospect.id}' is no longer on the frontier`);
        return events;
      },
    });
  }
  for (const id of course.drops) steps.push({ label: `drop ${id}`, step: dropProspectStep(g, { id }) });
  if (course.order.length > 0) steps.push({ label: "order", step: orderFrontierStep(g, { order: course.order }) });
  if (course.expedition !== null) steps.push({ label: "expedition", step: setOutStep(g, { prospects: course.expedition.prospects, via }) });
  return steps;
}

export function courseFindings(g: Galaxy, course: CourseChanges): string[] {
  return trySteps(g.db, courseSteps(g, course, "command"), (error) => error instanceof Refusal ? error.message : null);
}
