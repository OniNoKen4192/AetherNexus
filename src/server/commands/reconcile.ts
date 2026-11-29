import fs from "node:fs";
import path from "node:path";
import { rowToEvent } from "../../db/events.js";
import { normalizePath } from "../../validate/match.js";
import { recordTreeWrite } from "../dispatch.js";
import { Refusal } from "../errors.js";
import type { Galaxy } from "../galaxy.js";
import { assignMoon } from "./assign.js";

/**
 * A conflict is work, and work is a task. When a transfer or a supply run meets a merge conflict it turns back, and the
 * server writes a reconciliation task for the planet: an ordinary task spec, assigned to a moon there, whose delivery
 * starts from a commit that holds both sides (`sendDelivery`) and may touch only the conflicting files.
 */

/** Conflicts in a row on one planet after which the server stops writing tasks and asks the owner. */
export const RECONCILE_CAP = 2;

export type ConflictFile = { path: string; kind: string };
export type Reconciles = { voyage_id: string; hq_sha: string; files: ConflictFile[] };

type PlanetRow = { id: string; system_id: string; name: string; stream_id: string | null; mission: string | null };
type VoyageRow = { id: string; planet_id: string | null; role: string; status: string; direction: string | null };
type MoonRow = { task_id: string | null; reconciles: string | null };

const KIND_WORDS: Record<string, string> = {
  both_modified: "both sides changed it",
  both_added: "both sides added it",
  deleted_by_us: "deleted on the planet, changed at Fleet HQ: decide whether it stays",
  deleted_by_them: "changed on the planet, deleted at Fleet HQ: decide whether it stays",
};
const kindWords = (kind: string): string => KIND_WORDS[kind] ?? "the two sides disagree";
const marker = (voyageId: string): string => `<!-- NEXUS-RECONCILE: ${voyageId} -->`;

export function parseReconciles(value: string | null | undefined): Reconciles | null {
  if (!value) return null;
  try {
    const v = JSON.parse(value) as Partial<Reconciles> | null;
    if (!v || typeof v !== "object" || typeof v.voyage_id !== "string" || typeof v.hq_sha !== "string" || !Array.isArray(v.files)) return null;
    return { voyage_id: v.voyage_id, hq_sha: v.hq_sha, files: v.files.filter((f): f is ConflictFile => !!f && typeof f.path === "string").map((f) => ({ path: f.path, kind: typeof f.kind === "string" ? f.kind : "other" })) };
  } catch { return null; }
}

/** The text of a reconciliation task's spec. It parses as any task spec does and passes the gate. */
export function reconcileSpec(p: {
  taskId: string; voyageId: string; streamId: string; mission: string; otherStreams: { id: string; mission: string }[];
  files: ConflictFile[]; tier: string | null; suiteCommand: string | null;
}): string {
  const others = p.otherStreams.length
    ? p.otherStreams.map((s) => `- Stream \`${s.id}\`: ${s.mission || "(no mission recorded)"}`).join("\n")
    : "- (the streams already at Fleet HQ; see the history of the conflicting files)";
  const rows = p.files.map((f) => `| \`${f.path}\` | modify | ${kindWords(f.kind)} |`).join("\n");
  const noMarkers = p.files.some((f) => f.kind === "both_modified" || f.kind === "both_added" || !Object.hasOwn(KIND_WORDS, f.kind));
  return `# TASK: reconcile ${p.streamId} with Fleet HQ
${marker(p.voyageId)}
## Meta
- **Task ID**: ${p.taskId}
- **Parent plan**: none (written by the server for voyage ${p.voyageId})
- **Depends on**: none
- **Estimated scope**: ${p.files.length <= 1 ? "S" : "M"}
${p.tier ? `- **Model hint**: ${p.tier}\n` : ""}
## Objective
The work of stream \`${p.streamId}\` and the work already at Fleet HQ changed the same ${p.files.length === 1 ? "file" : "files"} in ways git could not combine. Make ${p.files.length === 1 ? "it" : "them"} one coherent whole that keeps the intent of both sides.

This stream:
- Stream \`${p.streamId}\`: ${p.mission || "(no mission recorded)"}

At Fleet HQ:
${others}

## Context
Your worktree starts from a commit that already contains both sides: Fleet HQ's work has been merged into this stream's branch and committed as it stood.${noMarkers ? " Where both sides changed the same lines, the file holds git's conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`) around the two versions." : ""} Where one side deleted a file the other changed, the changed file is present and you decide whether it stays.

Keep what each side was trying to do. Do not simply pick one side unless the other's change is truly redundant. If the two intents cannot both be kept, do not guess: report BLOCKED and say exactly what conflicts and why.

## Files

### Touch
| Path | Action | Notes |
|------|--------|-------|
${rows}

### Do NOT touch
- everything else

## Acceptance
**Test command (must exit 0):**
\`\`\`bash
${p.suiteCommand ?? "node -e \"process.exit(0)\""}
\`\`\`

**Behavioral criteria:**
1. No conflict marker is left in any file above (the server checks this itself after the delivery).
2. Each file still does what stream \`${p.streamId}\` needed and what the work at Fleet HQ needed.
`;
}

/** The streams whose delivered work touched any of these files, from the transfers recorded on the integration branch. */
function streamsAtHq(g: Galaxy, planet: PlanetRow, hqBranch: string, files: ConflictFile[]): { id: string; mission: string }[] {
  let subjects: string[];
  try { subjects = g.git.run(["log", "--first-parent", "--merges", "--format=%s", hqBranch, "--", ...files.map((f) => f.path)]).split(/\r?\n/); }
  catch { return []; }
  const seen = new Set<string>(); const out: { id: string; mission: string }[] = [];
  for (const subject of subjects) {
    const id = /^transfer (\S+) to Fleet HQ /.exec(subject)?.[1];
    if (!id || id === planet.stream_id || seen.has(id)) continue;
    seen.add(id);
    const upstream = g.db.get<PlanetRow>("planets.byStream", { system_id: planet.system_id, stream_id: id });
    out.push({ id, mission: upstream?.mission ?? "" });
  }
  return out;
}

/**
 * The reconciliation task for a turned-back voyage: written and assigned once, however often this is called (a process
 * can die between the turn-back and the task). The spec carries the voyage's marker, so a file written by an attempt
 * that died before the assignment is reused, not written again.
 */
export function ensureReconciliation(g: Galaxy, voyageId: string): { taskId: string; created: boolean } {
  const voyage = g.db.get<VoyageRow>("voyages.byId", { id: voyageId });
  if (!voyage || voyage.role !== "carry" || voyage.status !== "turned_back" || !voyage.planet_id) throw new Refusal(`voyage '${voyageId}' is not a transfer that turned back`);
  const planet = g.db.get<PlanetRow>("planets.byId", { id: voyage.planet_id });
  if (!planet?.stream_id) throw new Refusal(`planet '${voyage.planet_id}' has no stream assigned`);
  for (const moon of g.db.all<MoonRow>("moons.byPlanet", { planet_id: planet.id })) {
    if (moon.task_id && parseReconciles(moon.reconciles)?.voyage_id === voyageId) return { taskId: moon.task_id, created: false };
  }
  const turned = g.db.all("events.byVoyage", { voyage_id: voyageId }).map(rowToEvent).find((e) => e.kind === "voyage.turned_back");
  const payload = (turned?.payload ?? {}) as { hq_sha?: string; files?: ConflictFile[] };
  const files = (payload.files ?? []).filter((f) => f && typeof f.path === "string");
  if (!turned || typeof payload.hq_sha !== "string" || files.length === 0) throw new Refusal(`voyage '${voyageId}' recorded no conflicting files`);
  const system = g.db.get<{ integration_branch: string }>("systems.byId", { id: planet.system_id });

  const tasksDir = normalizePath(path.normalize(g.config.pipeline.tasks_dir)).replace(/\/+$/, "");
  let taskId = ""; let rel = ""; let reuse = false;
  for (let n = 1; ; n++) {
    taskId = `${planet.stream_id}-RECONCILE-${n}`; rel = `${tasksDir}/${taskId}.md`;
    const abs = path.join(g.repoRoot, rel);
    const taken = g.db.get("moons.byTask", { task_id: taskId }) !== undefined;
    if (!fs.existsSync(abs)) { if (taken) continue; break; }
    if (!taken && fs.readFileSync(abs, "utf8").includes(marker(voyageId))) { reuse = true; break; }
  }
  if (!reuse) {
    const implement = g.config.roles.implement[0];
    const tier = (implement ? g.config.providers[implement]?.tiers?.[0] : undefined) ?? null;
    const text = reconcileSpec({
      taskId, voyageId, streamId: planet.stream_id, mission: planet.mission ?? "", files, tier,
      otherStreams: system ? streamsAtHq(g, planet, system.integration_branch, files) : [],
      suiteCommand: g.config.review_suite?.suite_command ?? null,
    });
    // Recorded before the write, so no voyage in flight mistakes the new spec for a foreign change to the owner's tree.
    recordTreeWrite(g, [rel]);
    fs.mkdirSync(path.dirname(path.join(g.repoRoot, rel)), { recursive: true });
    fs.writeFileSync(path.join(g.repoRoot, rel), text);
  }
  assignMoon(g, { planetId: planet.id, specPath: rel, reconciles: { voyage_id: voyageId, hq_sha: payload.hq_sha, files } });
  return { taskId, created: true };
}

/**
 * If the planet's newest transfer turned back and its task was never written (the process died in between), write it.
 * Only the newest: an older conflict whose task the owner cancelled is not brought back.
 */
export function finishReconciliation(g: Galaxy, planetId: string): { taskId: string; created: boolean } | null {
  const newest = g.db.all<VoyageRow>("voyages.carryByPlanet", { planet_id: planetId }).at(-1);
  return newest?.status === "turned_back" ? ensureReconciliation(g, newest.id) : null;
}

/** Conflicts in a row on this planet since a transfer or supply run last docked there. */
export function conflictsInARow(g: Galaxy, planetId: string): number {
  let n = 0;
  for (const v of g.db.all<VoyageRow>("voyages.carryByPlanet", { planet_id: planetId })) {
    if (v.status === "docked") n = 0;
    else if (v.status === "turned_back") n++;
  }
  return n;
}
