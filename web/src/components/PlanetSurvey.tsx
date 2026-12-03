import type { JSX } from "preact";
import type { PlanetSurvey as PlanetSurveyView } from "../types";
import { surveySection } from "../planets";

export function PlanetSurvey({ survey }: { survey: PlanetSurveyView | null }): JSX.Element | null {
  if (survey === null) return null;
  const section = surveySection(survey);
  if (section === null) return null;
  if (section.kind === "charted") {
    return <details className="planet-survey">
      <summary>{section.summary}</summary>
      <pre>{section.overview}</pre>
      <ul>{section.tasks.map((task) => <li key={task}>{task}</li>)}</ul>
    </details>;
  }
  return <details className="planet-survey attention" open>
    <summary>{section.heading}</summary>
    <ul>{section.findings.map((finding, index) => <li key={`${finding}-${index}`}>{finding}</li>)}</ul>
  </details>;
}
