import { useState } from "preact/hooks";
import type { JSX } from "preact";
import type { Bridge } from "../store";
import type { CourseAction } from "../types";
import {
  asCourse,
  courseActionsOf,
  courseButtons,
  courseSummary,
  courseText,
  courseTreeQuestion,
  discardCommand,
  plotCommand,
  replotCommand,
  setCommand,
} from "../course";

export function Course({ b }: { b: Bridge }): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<"plot" | "replot" | null>(null);
  const [plotText, setPlotText] = useState("");
  const [replotNote, setReplotNote] = useState("");

  if (b.snapshot === null) return null;
  const view = asCourse(b.snapshot.course);
  const buttons = courseButtons(courseActionsOf(b.snapshot));
  const line = typeof b.snapshot.course_line === "string" ? b.snapshot.course_line : "";
  const treeQuestion = courseTreeQuestion(b.snapshot.decisions);

  const run = async (name: string, body: object): Promise<boolean> => {
    setBusy(true);
    setError(null);
    const result = await b.run(name, body);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    return true;
  };
  const send = async (action: CourseAction) => {
    const command = action === "plot_course" ? plotCommand(plotText)
      : action === "replot_course" ? replotCommand(replotNote)
      : action === "set_course" ? setCommand()
      : discardCommand();
    if (await run(command.name, command.body)) {
      setEditing(null);
      setPlotText("");
      setReplotNote("");
    }
  };
  const choose = (action: CourseAction) => {
    if (action === "plot_course") {
      setEditing("plot");
      setPlotText("");
      return;
    }
    if (action === "replot_course") {
      setEditing("replot");
      setReplotNote("");
      return;
    }
    void send(action);
  };

  return <section className="system-map">
    <div className="system-map-stream">
      <strong>Course</strong>
      {line !== "" && <div>{line}</div>}
      {view.course !== null && <>
        <div>{courseSummary(view)}</div>
        <pre>{courseText(view)}</pre>
      </>}
      {(["rejected", "questions", "failed"] as string[]).includes(view.status) && view.findings.length > 0 && <ul>
        {view.findings.map((finding, index) => <li key={`${finding}-${index}`}>{finding}</li>)}
      </ul>}
      {treeQuestion !== null && <div className="system-map-note">
        <div>The main tree changed while the course was plotted. Was that you?</div>
        <button className="btn" type="button" disabled={busy} onClick={() => void run("decision.answer", { decisionId: treeQuestion, answer: "mine" })}>That was me</button>
        <button className="btn" type="button" disabled={busy} onClick={() => void run("decision.answer", { decisionId: treeQuestion, answer: "not_mine" })}>Not me</button>
      </div>}
      {buttons.map(({ action, label }) => <button className="btn" type="button" key={action} disabled={busy}
        onClick={() => choose(action)}>{label}</button>)}
      {editing === "plot" && <div className="system-map-note">
        <textarea className="field" aria-label="Course request" placeholder="what the course should be about"
          value={plotText} disabled={busy} onInput={(event) => setPlotText(event.currentTarget.value)} />
        <button className="btn" type="button" disabled={busy} onClick={() => void send("plot_course")}>Send</button>
      </div>}
      {editing === "replot" && <div className="system-map-note">
        <textarea className="field" aria-label="Plot again note" value={replotNote} disabled={busy}
          onInput={(event) => setReplotNote(event.currentTarget.value)} />
        <button className="btn" type="button" disabled={busy || replotNote.trim() === ""}
          onClick={() => void send("replot_course")}>Send</button>
      </div>}
      {error !== null && <div className="msg-error">{error}</div>}
    </div>
  </section>;
}
