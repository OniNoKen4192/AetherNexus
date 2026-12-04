// Survey replies for tests: the text a survey ship brings back, and fake-provider scripts that return it.
import fs from "node:fs";
import path from "node:path";

const streamOf = (taskId) => taskId.slice(0, taskId.lastIndexOf("."));

/**
 * A complete task spec as a survey would chart it.
 *   touch   file paths (default: one file under src/<stream>/)
 *   deps    task ids for "Depends on"
 *   hint    a Model hint value; `hintLine` writes the whole line as given (for a malformed one)
 *   script  adds <!-- FAKE-SCRIPT: … --> so the fake provider's delivery runs that script
 *   drop    sections to leave out: "taskId", "objective", "files", "acceptance", "command", "report"
 *   taskIdInside  the Task ID written in Meta when it should differ from the block's
 */
export function surveySpec(taskId, { touch, deps = [], hint, hintLine, script, drop = [], taskIdInside } = {}) {
  const files = touch ?? [`src/${streamOf(taskId)}/${taskId}.js`];
  const has = (name) => !drop.includes(name);
  const lines = [
    `# TASK: ${taskId}`,
    ...(script ? [`<!-- FAKE-SCRIPT: ${script} -->`] : []),
    "",
    "## Meta",
    ...(has("taskId") ? [`- **Task ID**: ${taskIdInside ?? taskId}`] : []),
    "- **Parent plan**: none",
    `- **Depends on**: ${deps.length ? deps.join(", ") : "none"}`,
    "- **Estimated scope**: S",
    ...(hintLine !== undefined ? [hintLine] : hint !== undefined ? [`- **Model hint**: ${hint}`] : []),
    "",
    ...(has("objective") ? ["## Objective", `Build ${taskId}.`, ""] : []),
    ...(has("files") ? [
      "## Files", "", "### Touch", "| Path | Action | Notes |", "|------|--------|-------|",
      ...files.map((file) => `| \`${file}\` | create | charted |`), "", "### Do NOT touch", "- everything else", "",
    ] : []),
    ...(has("acceptance") ? [
      "## Acceptance", "**Test command (must exit 0):**",
      ...(has("command") ? ["```bash", "node -e \"process.exit(0)\"", "```"] : ["(to be decided)"]), "",
    ] : []),
    ...(has("report") ? ["## Report Format", "STATUS: IMPLEMENTED | IMPLEMENTED_WITH_DEVIATIONS | BLOCKED", ""] : []),
  ];
  return lines.join("\n");
}

/** The reply text. specs: { taskId, text }[] (text from surveySpec). */
export function surveyReply({ status = "CHARTED", overview = "Two tasks, in order.", specs = [], concerns } = {}) {
  return [
    ...(status ? [`SURVEY: ${status}`, ""] : []),
    "=== OVERVIEW ===", overview, "",
    ...specs.flatMap((spec) => [`=== SPEC ${spec.taskId} ===`, spec.text.trimEnd(), "=== END SPEC ===", ""]),
    ...(concerns !== undefined ? ["=== CONCERNS ===", concerns, ""] : []),
  ].join("\n");
}

/** Write a plan script that answers with `reply` into the world's own scripts folder (default name: survey-<stream>). */
export function scriptSurvey(w, streamId, reply, name = `survey-${streamId}`, extra = {}) {
  fs.writeFileSync(path.join(w.scriptsDir, `${name}.json`), JSON.stringify({
    name, role: "plan", steps: [{ usage: { input_tokens: 900, output_tokens: 400 } }, { done: { survey: reply } }], ...extra,
  }));
  return name;
}

/**
 * A survey that charts `tasks` ({ id, touch?, deps?, hint? }[]) for the stream, plus one implement script per task that
 * writes that task's files, so a delivery to a charted moon passes its audit. Returns the reply text.
 */
export function chart(w, streamId, tasks, name) {
  const specs = tasks.map((task) => {
    const touch = task.touch ?? [`src/${streamId}/${task.id}.js`];
    fs.writeFileSync(path.join(w.scriptsDir, `w-${task.id}.json`), JSON.stringify({
      name: `w-${task.id}`, role: "implement",
      steps: [...touch.map((file) => ({ write: { path: file, content: `export const v = "${task.id}";\n` } })), { done: { status: "IMPLEMENTED" } }],
    }));
    return { taskId: task.id, text: surveySpec(task.id, { touch, deps: task.deps ?? [], hint: task.hint, script: `w-${task.id}` }) };
  });
  const reply = surveyReply({ specs, overview: `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} for stream ${streamId}.` });
  scriptSurvey(w, streamId, reply, name);
  return reply;
}
