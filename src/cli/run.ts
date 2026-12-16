import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { openGalaxy, type Galaxy } from "../server/galaxy.js";
import { Refusal } from "../server/errors.js";
import { TransitionRefused } from "../core/transitions.js";
import { GitRefusal } from "../core/git.js";
import { initGalaxy } from "../server/commands/init.js";
import { createSystem, showSystem } from "../server/commands/system.js";
import { amendPlanet, assignPlanet, assignMoon } from "../server/commands/assign.js";
import { answerQuestion } from "../server/commands/answer.js";
import { sendDelivery } from "../server/commands/delivery.js";
import { recordVerdict, sendCustoms } from "../server/commands/customs.js";
import { dockCargo } from "../server/commands/dock.js";
import { sendSupplies, sendTransfer, type TransferResult } from "../server/commands/transfer.js";
import { replyMoon, cancelDelivery, retireShip, parkStaleMoon, recoverStrandedShips } from "../server/commands/park.js";
import { sendSurvey, type SurveyResult } from "../server/commands/survey.js";
import { approveMap, discardMap, drawMap, redrawMap, showMap, splitMap, type MapResult } from "../server/commands/map.js";
import { mapView } from "../server/commands/map-state.js";
import { runShakedown, showShakedown } from "../server/commands/shakedown.js";
import { landSystem } from "../server/commands/landing.js";
import { setAutomationLevel } from "../server/commands/config.js";
import { status, events, fleet } from "../server/commands/query.js";
import { addSector, amendProspect, amendSector, closeSector, dropProspect, orderFrontier, showFrontier, sightProspect } from "../server/commands/frontier.js";
import { openProspect, putBackProspect, setOutExpedition, showExpedition } from "../server/commands/expedition.js";
import { expeditionView, frontierView } from "../server/commands/frontier-state.js";
import { discardCourse, plotCourse, replotCourse, setCourse, showCourse } from "../server/commands/course.js";
import { resumeTraffic, stopCovering, stopMessage, stopTraffic, type StopKind, type StopView } from "../server/commands/traffic.js";
import { VIAS, type Via } from "../server/commands/via.js";
import { addNote, listNotes, type NoteTarget, type NoteView } from "../server/commands/notes.js";
import { rebuild } from "../db/rebuild.js";
import { STATEMENTS, type StatementName } from "../db/statements.js";
import { parseSpec } from "../validate/spec.js";
import { attentionMatches } from "../validate/attention.js";
import { matchesPattern } from "../validate/match.js";
import { resolveTarget } from "../validate/tokenize.js";
import { followEvents } from "../server/follow.js";
import { startServer } from "../server/http/server.js";
import { logToFile } from "../home/background.js";
import { openHome, runHome } from "../home/instance.js";
import { createShortcut } from "../home/shortcut.js";
import { addGalaxy } from "../home/list.js";
import { galaxyKey } from "../home/user-dir.js";
import type { AgentEvent } from "../providers/adapter.js";
import { append } from "../db/events.js";
import { courseLines, courseSetLine, eventsTable, fleetTable, landingLines, moonStatusWord, shakedownLines, statusTable, table, waterfallLines } from "./format.js";

const USAGE = `usage: nexus [--json] <command>

  home                                     open Aether Nexus: the page with your galaxies (from any folder)
  home --shortcut                          put an icon for it on the desktop (Windows)
  init [--force] [--with-fake]
  system create <slug> --title <t> (--brief <file> | --brief-text <text>) [--kind feature|bug] [--seed <n>] [--by-hand]
  system show <system-id>
  system land <system-id> [--overrule --note <text>]
  planet assign <system-id> --stream <id> [--mission <m> | --mission-file <path>] [--territory <glob>]... [--depends-on <stream>]... [--provides <text>] [--planet <name>] [--by-hand]
  planet amend <planet-id> [--mission <m> | --mission-file <path>] [--territory <glob>]... [--depends-on <stream>]... [--provides <text>] [--by-survey | --by-hand]
      (--depends-on replaces the list; --depends-on none clears it)
  moon assign <planet-id> <spec-path> [--moon <name>]
  delivery send <task-id> [--provider <p>] [--override] [--refuel] [--quiet]
  customs send <task-id> [--provider <p>] [--override] [--quiet]
  survey send <planet-id> [--provider <p>] [--override] [--quiet]
  map draw <system-id> [--provider <p>] [--override] [--quiet]
  map redraw <system-id> --note <text> [--provider <p>] [--override] [--quiet]
  map split <system-id> --keep <stream>... [--note <text>] [--provider <p>] [--override] [--quiet]
  map show <system-id> [--out <path>]
  shakedown run <system-id> [--provider <p>] [--override] [--quiet]
  shakedown show <system-id> [--out <path>]
  map approve <system-id> [--file <path>]
  map discard <system-id>
  course plot [--note <text> | --file <path>] [--provider <p>] [--override] [--quiet]
  course replot --note <text> [--provider <p>] [--override] [--quiet]
  course set [--file <path>]
  course discard
  course show [--out <path>]
  verdict record <task-id>                 record a verdict customs brought back before a crash; nothing flies
  moon reply <task-id> --note <text>
  delivery cancel <task-id>
  moon park <task-id> --reason <text>      for a voyage whose process died (crash, kill, reboot):
                                           parks it as 'stale:<text>' so a reply or a cancel can proceed
  decision answer <decision-id> --mine | --not-mine
                                           answer a main-tree question (was that change yours?)
  config set trust <manual|verdicts|roundabout|highways>
  cargo dock <task-id>
  transfer send <planet-id>                carry the planet's cargo to Fleet HQ
  supplies send <planet-id>                carry what the planet depends on from Fleet HQ to it
  sector add <id> --title <t> --goal <g>
  sector amend <id> [--title <t>] [--goal <g>]
  sector close <id>
  prospect sight <id> --title <t> (--purpose <p> | --purpose-file <path>) [--sector <id>] [--builds-on <id>]...
  prospect amend <id> [--title <t>] [--purpose <p> | --purpose-file <path>] [--sector <id>] [--builds-on <id>]...
      (--sector none takes it out of its sector; --builds-on replaces the list; --builds-on none clears it)
  prospect drop <id>
  prospect open <id>                       open a prospect as a system, once what it builds on has landed
  prospect put-back <id> --note <text>     take a prospect out of the expedition that is out
  frontier                                 the sectors and the prospects, in the frontier's order
  frontier order <id>...                   the named prospects go to the front, in the order given
  expedition                               the expedition that is out, or the last one that returned
  expedition set-out <prospect-id>...
  traffic stop <id> [--note <text>] | --all [--note <text>]
  traffic resume <id> | --all
  note add <id> | --galaxy (--text <t> | --file <path>)   write the orchestrator's note on a place into the log
  notes [<id> | --galaxy]                        the notes on a place and the places inside it, newest first
  status [<system-id>]
  events [--follow] [--since <id>] [--moon <id>]
  fleet [retire <ship-id> --reason <r>]
  fleet recover                                  release ships left assigned by a crash
  db rebuild | stats | explain <name> | analyze
  validate <spec-path> | --selftest
  serve [--port <n>] [--background]        run the local bridge server (127.0.0.1 only) until Ctrl-C
      (--background: for a process without a window; output goes to a log, and a taken port is replaced by a free one)

--json prints the result object as JSON. --quiet suppresses the event stream on stderr.
--via <command|page|conversation> says where an order came from (default command).
Ctrl-C (SIGINT/SIGTERM) during a delivery or an inspection parks the voyage as 'interrupted' and exits 2.
Env: NEXUS_FAKE_SCRIPTS overrides the fake adapter's scripts directory.
Exit codes: 0 ok, 2 refused (message only), 1 error or unknown command.`;

class Usage extends Error {}

const TOKENIZER_VECTORS: [string, unknown][] = [
  ["pnpm vitest run", { kind: "pm", runner: "pnpm", target: "vitest" }],
  ["npm run test", { kind: "pm", runner: "npm", target: "test" }],
  ["yarn test", { kind: "pm", runner: "yarn", target: "test" }],
  ["npx tsc --noEmit", { kind: "pm", runner: "npx", target: "tsc" }],
  ["bun run lint", { kind: "pm", runner: "bun", target: "lint" }],
  ["pnpm exec playwright test", { kind: "pm", runner: "pnpm", target: "playwright" }],
  ["cargo test", { kind: "bare", binary: "cargo" }],
  ["", { kind: "empty" }],
  ["pnpm", { kind: "pm", runner: "pnpm", target: null }],
];

function selftest(): string {
  const failures: string[] = [];
  let nMatch = 0;
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "tests", "fixtures", "match-vectors.json");
  if (fs.existsSync(file)) {
    const vectors = JSON.parse(fs.readFileSync(file, "utf8")) as [string, string, boolean][];
    for (const [pattern, p, want] of vectors) {
      nMatch++;
      if (matchesPattern(pattern, p) !== want) failures.push(`match(${JSON.stringify(pattern)}, ${JSON.stringify(p)}) != ${want}`);
    }
  }
  for (const [cmd, want] of TOKENIZER_VECTORS) {
    if (JSON.stringify(resolveTarget(cmd)) !== JSON.stringify(want)) failures.push(`resolveTarget(${JSON.stringify(cmd)})`);
  }
  if (failures.length) throw new Error(`selftest: ${failures.length} failure(s)\n${failures.join("\n")}`);
  return nMatch === 0 ? "selftest OK (0 vectors — fixtures not shipped)" : `selftest OK (${nMatch} match vectors + ${TOKENIZER_VECTORS.length} tokenizer vectors)`;
}

function streamEvent(e: AgentEvent): void {
  let summary: string;
  switch (e.kind) {
    case "text": summary = e.data.text.slice(0, 80); break;
    case "tool_use": summary = `${e.data.name} ${(JSON.stringify(e.data.input) ?? "").slice(0, 60)}`; break;
    case "tool_result": summary = e.data.ok ? "ok" : "failed"; break;
    case "file_changed": summary = e.data.path; break;
    case "usage": summary = `in=${e.data.input_tokens ?? 0} out=${e.data.output_tokens ?? 0}`; break;
    case "fuel": summary = `${e.data.window} ${Math.round(e.data.used * 100)}% used`; break;
    case "done": { const r = e.data.report as { status?: string; verdict?: string }; summary = r.status ?? r.verdict ?? ""; break; }
    case "error": summary = `${e.data.classification}: ${e.data.message}`; break;
  }
  console.error(`[${e.kind}] ${summary}`);
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv, allowPositionals: true, strict: true,
      options: {
        json: { type: "boolean" }, quiet: { type: "boolean" }, force: { type: "boolean" }, "with-fake": { type: "boolean" }, selftest: { type: "boolean" }, help: { type: "boolean", short: "h" }, follow: { type: "boolean" }, override: { type: "boolean" }, overrule: { type: "boolean" }, refuel: { type: "boolean" }, port: { type: "string" }, background: { type: "boolean" }, shortcut: { type: "boolean" }, mine: { type: "boolean" }, "not-mine": { type: "boolean" }, all: { type: "boolean" }, "by-hand": { type: "boolean" }, "by-survey": { type: "boolean" },
        title: { type: "string" }, brief: { type: "string" }, "brief-text": { type: "string" }, kind: { type: "string" }, seed: { type: "string" },
        stream: { type: "string" }, mission: { type: "string" }, "mission-file": { type: "string" }, territory: { type: "string", multiple: true }, "depends-on": { type: "string", multiple: true }, provides: { type: "string" }, moon: { type: "string" }, planet: { type: "string" },
        goal: { type: "string" }, purpose: { type: "string" }, "purpose-file": { type: "string" }, sector: { type: "string" }, "builds-on": { type: "string", multiple: true },
        provider: { type: "string" }, note: { type: "string" }, keep: { type: "string", multiple: true }, out: { type: "string" }, file: { type: "string" }, since: { type: "string" }, reason: { type: "string" }, via: { type: "string" }, text: { type: "string" }, galaxy: { type: "boolean" },
      },
    });
  } catch (e) { throw new Refusal((e as Error).message); }
}
type Opts = ReturnType<typeof parse>["values"];

/** `--via`: where the order came from. Absent: the command's own default ("command"). */
function viaIn(o: Opts): { via?: Via } {
  if (o.via === undefined) return {};
  if (!(VIAS as readonly string[]).includes(o.via)) throw new Refusal(`--via must be one of: ${VIAS.join(", ")}`);
  return { via: o.via as Via };
}

function need(v: string | undefined, what: string): string {
  if (v === undefined || v === "") throw new Refusal(`missing ${what}`);
  return v;
}

/** A long text from the command line: the text itself, or a file's (a long text does not survive a shell's quoting). */
function textOrFile(text: string | undefined, file: string | undefined, what: "mission" | "purpose" | "note"): string | undefined {
  if (file === undefined) return text;
  if (text !== undefined) throw new Refusal(what === "note" ? "give at most one of --text or --file" : `give at most one of --${what} or --${what}-file`);
  let read: string;
  try { read = fs.readFileSync(path.resolve(file), "utf8"); }
  catch (e) { throw new Refusal(`cannot read the ${what} file '${file}': ${(e as Error).message}`); }
  read = read.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (read === "") throw new Refusal(`the ${what} file '${file}' is empty`);
  return read;
}

function courseOwnerText(note: string | undefined, file: string | undefined): string | undefined {
  if (note !== undefined && file !== undefined) throw new Refusal("give --note or --file, not both");
  if (file === undefined) return note;
  let read: string;
  try { read = fs.readFileSync(path.resolve(file), "utf8"); }
  catch { throw new Refusal(`cannot read ${file}`); }
  read = read.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (read === "") throw new Refusal(`${file} is empty`);
  return read;
}

function editedCourse(file: string | undefined): string | undefined {
  if (file === undefined) return undefined;
  try { return fs.readFileSync(path.resolve(file), "utf8"); }
  catch { throw new Refusal(`cannot read ${file}`); }
}

/** A planet's mission: `--mission` or `--mission-file`. */
const missionOf = (o: Opts): string | undefined => textOrFile(o.mission, o["mission-file"], "mission");
/** A prospect's purpose: `--purpose` or `--purpose-file`. */
const purposeOf = (o: Opts): string | undefined => textOrFile(o.purpose, o["purpose-file"], "purpose");

function transferMessage(result: TransferResult, kind: "transfer" | "supplies", planetName: string): string {
  switch (result.outcome) {
    case "docked": return kind === "transfer" ? `transfer ${result.voyageId} docked at Fleet HQ` : `supplies ${result.voyageId} arrived at ${planetName}`;
    case "already": return kind === "transfer" ? "nothing left to carry: already at Fleet HQ" : `nothing left to carry: ${planetName} already holds it`;
    case "turned_back": return `turned back: conflict — reconciliation task ${result.taskId} assigned`;
    case "adrift": return `transfer ship adrift: ${result.reason}`;
  }
}

async function run(argv: string[]): Promise<void> {
  const { values: o, positionals: pos } = parse(argv);
  const out = (result: unknown, human: () => string) => console.log(o.json ? JSON.stringify(result, null, 2) : human());
  const [c0, c1] = pos;
  if (o.help) { console.log(USAGE); return; }
  viaIn(o);
  if (c0 === undefined) throw new Usage();

  // Commands that need no galaxy.
  if (c0 === "validate" && o.selftest) { console.log(selftest()); return; }
  if (c0 === "init") {
    const r = initGalaxy(process.cwd(), { force: o.force === true, realRoles: o["with-fake"] !== true });
    out(r, () => [`initialized ${r.configPath} (${r.ships} ships); commit .nexus/config.json and .nexus/.gitignore`, ...r.warnings].join("\n"));
    return;
  }
  if (c0 === "home") {
    if (o.shortcut) { const r = createShortcut(); return out(r, () => `Icon on the desktop: ${r.path}`); }
    if (o.background) return await runHome();
    const r = await openHome();
    return out(r, () => `Aether Nexus: ${r.url}`);
  }
  if (!["system", "planet", "moon", "delivery", "customs", "survey", "map", "course", "shakedown", "verdict", "cargo", "transfer", "supplies", "traffic", "sector", "prospect", "frontier", "expedition", "status", "events", "fleet", "db", "validate", "decision", "config", "serve", "note", "notes"].includes(c0)) throw new Usage();

  if (c0 === "serve" && o.background) logToFile(galaxyKey(process.cwd()));   // before the galaxy opens: why it could not is the first thing to read there
  const g = openGalaxy(process.cwd(), process.env["NEXUS_FAKE_SCRIPTS"] ? { scriptsDir: process.env["NEXUS_FAKE_SCRIPTS"] } : {});
  try {
    await dispatch(g, pos, o, out);
  } finally { g.close(); }
}

async function dispatch(g: Galaxy, pos: string[], o: Opts, out: (r: unknown, h: () => string) => void): Promise<void> {
  const [c0, c1] = pos;
  const onEvent = o.quiet ? undefined : streamEvent;
  const deliveryIn = (taskId: string) => ({ taskId, ...(o.provider ? { provider: o.provider } : {}), ...(o.override ? { override: true } : {}), ...(o.refuel ? { refuel: true } : {}), ...(onEvent ? { onEvent } : {}) });
  const customsIn = (taskId: string) => ({ taskId, ...(o.provider ? { provider: o.provider } : {}), ...(o.override ? { override: true } : {}), ...(onEvent ? { onEvent } : {}) });
  const stopLines = (stops: StopView[]) => stops.map((stop) => stopMessage(g, stop));
  const via = viaIn(o);

  if (c0 === "serve") {
    let port: number | undefined;
    if (o.port !== undefined) {
      port = Number(o.port);
      if (o.port === "" || !Number.isInteger(port) || port < 0 || port > 65535) throw new Refusal("--port must be an integer from 0 to 65535");
    }
    let asked!: () => void;
    const stopped = new Promise<void>((resolve) => { asked = resolve; });
    const srv = await startServer(g, { ...(port === undefined ? {} : { port }), publish: true, anyPort: o.background === true, onStop: () => asked() });
    try { addGalaxy(g.repoRoot); }
    catch (error) { console.error(`could not add this galaxy to the list: ${error instanceof Error ? error.message : String(error)}`); }
    const keepAlive = setInterval(() => {}, 0x7fffffff);
    try {
      // The URL holds the token, and a log is not the place for one.
      if (o.background) console.log(`serving on port ${srv.port}`);
      else { console.log(`Bridge: ${srv.url}`); console.log("Ctrl-C to stop"); }
      process.once("SIGINT", asked); process.once("SIGTERM", asked);
      await stopped;
    } finally {
      clearInterval(keepAlive);
      await srv.close();
    }
    return;
  }

  // Single-word commands take their argument from the second positional.
  if (c0 === "status") {
    const r = status(g, c1);
    return out(r, () => [...(r.course_line ? [r.course_line] : []), ...(r.expedition?.status === "out" ? [r.expedition.line] : []), ...stopLines(r.stops), statusTable(r, (id) => String(g.db.get("ships.byId", { id })?.["name"] ?? id)), ...r.systems.flatMap((system) => {
      const shown = showSystem(g, String(system["id"]));
      return ["", String(system["id"]), ...waterfallLines({ ...shown, systemId: String(system["id"]) })];
    })].join("\n"));
  }
  if (c0 === "events") {
    if (o.follow) {
      let tableHeaderPrinted = false;
      const follower = followEvents(g.db, {
        since: o.since === undefined ? 0 : Number(o.since),
        pollMs: 250,
        onEvents: (rows) => {
          const selected = o.moon ? rows.filter((row) => row.moon_id === o.moon) : rows;
          if (selected.length === 0) return;
          if (o.json) for (const row of selected) console.log(JSON.stringify(row));
          else {
            const lines = eventsTable(selected).split("\n");
            console.log(tableHeaderPrinted ? lines.slice(1).join("\n") : lines.join("\n"));
            tableHeaderPrinted = true;
          }
        },
      });
      const keepAlive = setInterval(() => {}, 0x7fffffff);
      try {
        await new Promise<void>((resolve) => process.once("SIGINT", resolve));
      } finally {
        clearInterval(keepAlive);
        follower.stop();
      }
      return;
    }
    const r = events(g, { ...(o.since !== undefined ? { since: Number(o.since) } : {}), ...(o.moon ? { moon: o.moon } : {}) });
    return out(r, () => eventsTable(r));
  }
  if (c0 === "notes") {
    if (o.galaxy && c1 !== undefined) throw new Refusal(`give either an id or --galaxy, not both (got '${c1}' and --galaxy)`);
    const place = c1 === undefined ? undefined : placeTarget(g, c1, "");
    const r = listNotes(g, o.galaxy ? { target: "galaxy" } : place === undefined ? {} : { target: place.kind, id: place.id });
    return out(r, () => r.length === 0 ? "no notes" : r.map((note) => [`[${note.ts}] ${notePlace(g, note)} (via ${note.via})`, ...note.text.split("\n").map((line) => `  ${line}`)].join("\n")).join("\n\n"));
  }
  if (c0 === "frontier" && c1 === undefined) return out(frontierView(g), () => showFrontier(g));
  if (c0 === "expedition" && c1 === undefined) return out(expeditionView(g), () => showExpedition(g));
  if (c0 === "course" && c1 === undefined) {
    const text = showCourse(g);
    return out({ text }, () => text);
  }
  if (c0 === "fleet" && c1 === undefined) { const r = fleet(g); return out(r, () => fleetTable(r)); }
  if (c0 === "validate") {
    if (c1 === undefined) throw new Refusal("usage: nexus validate <spec-path> | --selftest");
    const parsed = parseSpec(fs.readFileSync(path.resolve(c1), "utf8"));
    console.log(JSON.stringify({ ...parsed, attention: attentionMatches(parsed.touch, g.config.routing.attention) }, null, 2));
    return;
  }

  const rest = pos.slice(2);
  switch (`${c0} ${c1}`) {
    case "system create": {
      const brief = o["brief-text"] ?? (o.brief ? fs.readFileSync(path.resolve(o.brief), "utf8") : undefined);
      if (o.kind !== undefined && o.kind !== "feature" && o.kind !== "bug") throw new Refusal("--kind must be 'feature' or 'bug'");
      const r = createSystem(g, { slug: need(rest[0], "<slug>"), title: need(o.title, "--title"), brief: need(brief, "--brief <file> or --brief-text <text>"), ...(o.kind ? { kind: o.kind } : {}), ...(o.seed !== undefined ? { seed: Number(o.seed) } : {}), ...(o["by-hand"] ? { byHand: true } : {}) });
      return out(r, () => `created ${r.systemId} (${r.planets} planets, ${r.moons} moons) at ${r.baseSha.slice(0, 8)}`);
    }
    case "system show": {
      const r = showSystem(g, need(rest[0], "<system-id>"));
      const stops = status(g, String(r.system["id"])).stops;
      return out(r, () => {
        const newest = listNotes(g, { target: "system", id: String(r.system["id"]) })[0];
        const lines = waterfallLines({ ...r, systemId: String(r.system["id"]) }).flatMap((line) => line.startsWith("Fleet HQ: ") && newest
          ? [line, `newest note: ${shortLine(newest.text)} (nexus notes ${String(r.system["id"])})`] : [line]);
        return [...stopLines(stops), `${r.system["id"]}  ${r.system["title"]}`, ...r.planets.map((p) => `  ${p["id"]}  ${p["name"]}  moons: ${p.moons.length}`), ...lines].join("\n");
      });
    }
    case "system land": {
      const systemId = need(rest[0], "<system-id>");
      if (o.overrule && !o.note) throw new Refusal("give --note with --overrule");
      const r = await landSystem(g, { systemId, ...via, ...(o.overrule ? { overrule: true } : {}), ...(o.note ? { note: o.note } : {}) });
      out(r, () => landingLines(r).join("\n"));
      if (r.outcome === "closed") process.exitCode = 2;
      return;
    }
    case "planet assign": {
      const r = assignPlanet(g, { ...via, systemId: need(rest[0], "<system-id>"), streamId: need(o.stream, "--stream"), mission: missionOf(o) ?? "", territory: o.territory ?? [], dependsOn: o["depends-on"] ?? [], ...(o.provides !== undefined ? { provides: o.provides } : {}), ...(o.planet ? { planetName: o.planet } : {}), ...(o["by-hand"] ? { byHand: true } : {}) });
      return out(r, () => `assigned planet ${r.planetId} on ${r.branch}${r.discovered ? " (discovered)" : ""}`);
    }
    case "planet amend": {
      if (o["by-hand"] && o["by-survey"]) throw new Refusal("give at most one of --by-survey or --by-hand");
      const mission = missionOf(o);
      const dependsOn = o["depends-on"] === undefined ? undefined : o["depends-on"].filter((stream) => stream.toLowerCase() !== "none");
      const r = amendPlanet(g, { ...via, planetId: need(rest[0], "<planet-id>"), ...(mission !== undefined ? { mission } : {}), ...(o.territory !== undefined ? { territory: o.territory } : {}), ...(dependsOn !== undefined ? { dependsOn } : {}), ...(o.provides !== undefined ? { provides: o.provides } : {}), ...(o["by-hand"] ? { tasksFrom: "hand" as const } : o["by-survey"] ? { tasksFrom: "survey" as const } : {}) });
      return out(r, () => `amended planet ${r.planetId}: tasks by ${r.tasksFrom}, territory ${r.territory.length ? r.territory.join(", ") : "(none)"}, depends on ${r.dependsOn.length ? r.dependsOn.join(", ") : "nothing"}`);
    }
    case "moon assign": {
      const r = assignMoon(g, { planetId: need(rest[0], "<planet-id>"), specPath: need(rest[1], "<spec-path>"), ...(o.moon ? { moonName: o.moon } : {}) });
      return out(r, () => `assigned moon ${r.moonId} (task ${r.taskId})`);
    }
    case "delivery send": {
      const taskId = need(rest[0], "<task-id>");
      const r = await interruptible((signal) => sendDelivery(g, { ...deliveryIn(taskId), signal }));
      if (r.interrupted && interruptedPark(g, taskId)) return interruptedExit();
      if (g.db.get("voyages.byId", { id: r.value.voyageId })?.["status"] === "recalled") return recalledExit(g, taskId, "cargo awaits pickup", r.value, out);
      return out(r.value, () => `voyage ${r.value.voyageId}: moon ${moonStatusWord(r.value.moonStatus)}`);
    }
    case "customs send": {
      const taskId = need(rest[0], "<task-id>");
      const r = await interruptible((signal) => sendCustoms(g, { ...customsIn(taskId), signal }));
      if (r.interrupted && interruptedPark(g, taskId)) return interruptedExit();
      if (g.db.get("voyages.byId", { id: r.value.voyageId })?.["status"] === "recalled") return recalledExit(g, taskId, "the moon awaits customs again", r.value, out);
      return out(r.value, () => `voyage ${r.value.voyageId}: verdict ${r.value.verdict?.verdict ?? "none"}, moon ${moonStatusWord(r.value.moonStatus)}`);
    }
    case "survey send": {
      if (o.refuel) throw new Refusal("a survey never refuels");
      const planetId = need(rest[0], "<planet-id>");
      const r = await interruptible((signal) => sendSurvey(g, { planetId, ...via, ...(o.provider ? { provider: o.provider } : {}), ...(o.override ? { override: true } : {}), ...(onEvent ? { onEvent } : {}), signal }));
      out(r.value, () => surveyLines(g, planetId, r.value).join("\n"));
      if (r.value.outcome !== "charted") process.exitCode = 2;
      return;
    }
    case "map draw":
    case "map redraw":
    case "map split": {
      if (o.refuel) throw new Refusal("a drawing never refuels");
      const systemId = need(rest[0], "<system-id>");
      const input = { systemId, ...via, ...(o.provider ? { provider: o.provider } : {}), ...(o.override ? { override: true } : {}), ...(onEvent ? { onEvent } : {}) };
      const r = await interruptible((signal) => c1 === "redraw"
        ? redrawMap(g, { ...input, note: need(o.note, "--note"), signal })
        : c1 === "split"
          ? splitMap(g, { ...input, keep: [need(o.keep?.[0], "--keep"), ...(o.keep ?? []).slice(1), ...rest.slice(1)], ...(o.note ? { note: o.note } : {}), signal })
          : drawMap(g, { ...input, signal }));
      out(r.value, () => [...mapLines(systemId, r.value), ...(c1 === "split" && r.value.outcome === "drawn" && mapView(g, systemId).split?.prospect
        ? [`the rest would become prospect ${mapView(g, systemId).split!.prospect!.id}: approve the map to sight it`]
        : [])].join("\n"));
      if (r.value.outcome === "failed") process.exitCode = 1;
      else if (r.value.outcome !== "drawn") process.exitCode = 2;
      return;
    }
    case "map show": {
      const text = showMap(g, need(rest[0], "<system-id>"));
      if (o.out !== undefined) {
        const target = writeOut(g, need(o.out, "--out"), text);
        return out({ path: target }, () => `map written to ${target}`);
      }
      return out({ text }, () => text);
    }
    case "shakedown run": {
      if (o.refuel) throw new Refusal("a shakedown never refuels");
      const systemId = need(rest[0], "<system-id>");
      const r = await interruptible((signal) => runShakedown(g, { systemId, ...via, ...(o.provider ? { provider: o.provider } : {}), ...(o.override ? { override: true } : {}), ...(onEvent ? { onEvent } : {}), signal }));
      out(r.value, () => shakedownLines(systemId, r.value).join("\n"));
      if (r.value.outcome === "failed") process.exitCode = 1;
      else if (r.value.outcome !== "passed") process.exitCode = 2;
      return;
    }
    case "shakedown show": {
      const text = showShakedown(g, need(rest[0], "<system-id>"));
      if (o.out !== undefined) {
        const target = writeOut(g, need(o.out, "--out"), text);
        return out({ path: target }, () => `shakedown written to ${target}`);
      }
      return out({ text }, () => text);
    }
    case "map approve": {
      let text: string | undefined;
      if (o.file !== undefined) {
        try { text = fs.readFileSync(need(o.file, "--file"), "utf8"); }
        catch { throw new Refusal(`cannot read ${o.file}`); }
      }
      const systemId = need(rest[0], "<system-id>");
      const r = approveMap(g, { systemId, ...via, ...(text !== undefined ? { text } : {}) });
      return out(r, () => `${r.finished ? "assigning finished" : r.edited ? "map approved as edited" : "map approved"}: ${r.streams.join(", ")}${r.assigned.map((id) => `\n  planet assigned for stream ${id}`).join("")}${r.sighted ? `\n  prospect ${r.sighted} sighted, first on the frontier` : ""}`);
    }
    case "map discard": {
      const systemId = need(rest[0], "<system-id>");
      const r = discardMap(g, { systemId, ...via });
      return out(r, () => `map of ${systemId} discarded`);
    }
    case "course plot":
    case "course replot": {
      if (o.refuel) throw new Refusal("a course never refuels");
      const input = { ...via, ...(o.provider ? { provider: o.provider } : {}), ...(o.override ? { override: true } : {}), ...(onEvent ? { onEvent } : {}) };
      const text = c1 === "plot" ? courseOwnerText(o.note, o.file) : undefined;
      const r = await interruptible((signal) => c1 === "replot"
        ? replotCourse(g, { ...input, note: need(o.note, "--note"), signal })
        : plotCourse(g, { ...input, ...(text !== undefined ? { text } : {}), signal }));
      out(r.value, () => courseLines(r.value).join("\n"));
      if (r.value.outcome === "failed") process.exitCode = 1;
      else if (r.value.outcome !== "plotted") process.exitCode = 2;
      return;
    }
    case "course set": {
      const text = editedCourse(o.file);
      const r = setCourse(g, { ...via, ...(text !== undefined ? { text } : {}) });
      return out(r, () => courseSetLine(r));
    }
    case "course discard": {
      const r = discardCourse(g, { ...via });
      return out(r, () => "course discarded");
    }
    case "course show": {
      const text = showCourse(g);
      if (o.out !== undefined) {
        const target = writeOut(g, need(o.out, "--out"), text);
        return out({ path: target }, () => `course written to ${target}`);
      }
      return out({ text }, () => text);
    }
    case "verdict record": {
      const r = recordVerdict(g, { taskId: need(rest[0], "<task-id>") });
      return out(r, () => `recorded verdict ${r.verdict.verdict} from voyage ${r.voyageId}: moon ${moonStatusWord(r.moonStatus)}`);
    }
    case "moon park": {
      const r = parkStaleMoon(g, { taskId: need(rest[0], "<task-id>"), reason: need(o.reason, "--reason") });
      return out(r, () => `parked voyage ${r.voyageId} (${r.reason})`);
    }
    case "cargo dock": {
      const r = dockCargo(g, { taskId: need(rest[0], "<task-id>") });
      return out(r, () => `moon ${moonStatusWord(r.moonStatus)}${r.mergeSha ? ` at ${r.mergeSha.slice(0, 8)}` : ""} into ${r.planetBranch}`);
    }
    case "transfer send": {
      if (rest[0] === undefined) throw new Usage();
      const planetId = rest[0];
      const r = sendTransfer(g, { planetId, ...via });
      return out(r, () => transferMessage(r, "transfer", String(g.db.get("planets.byId", { id: planetId })?.["name"] ?? planetId)));
    }
    case "supplies send": {
      if (rest[0] === undefined) throw new Usage();
      const planetId = rest[0];
      const r = sendSupplies(g, { planetId, ...via });
      return out(r, () => transferMessage(r, "supplies", String(g.db.get("planets.byId", { id: planetId })?.["name"] ?? planetId)));
    }
    case "sector add": {
      const r = addSector(g, { id: need(rest[0], "<sector-id>"), title: need(o.title, "--title"), goal: need(o.goal, "--goal") });
      return out(r, () => `added sector ${r.id}`);
    }
    case "sector amend": {
      const r = amendSector(g, { id: need(rest[0], "<sector-id>"), ...(o.title !== undefined ? { title: o.title } : {}), ...(o.goal !== undefined ? { goal: o.goal } : {}) });
      return out(r, () => `amended sector ${r.id}`);
    }
    case "sector close": {
      const r = closeSector(g, { id: need(rest[0], "<sector-id>") });
      return out(r, () => `closed sector ${r.id}`);
    }
    case "prospect sight": {
      const id = need(rest[0], "<prospect-id>"); const title = need(o.title, "--title");
      const r = sightProspect(g, { id, title, purpose: need(purposeOf(o), "--purpose or --purpose-file"), ...(o.sector !== undefined ? { sectorId: o.sector } : {}), ...(o["builds-on"] !== undefined ? { buildsOn: o["builds-on"] } : {}) });
      return out(r, () => `sighted prospect ${r.id}: ${frontierView(g).frontier.findIndex((prospect) => prospect.id === r.id) + 1} on the frontier`);
    }
    case "prospect amend": {
      const id = need(rest[0], "<prospect-id>"); const purpose = purposeOf(o);
      const sectorId = o.sector === undefined ? undefined : o.sector.toLowerCase() === "none" ? null : o.sector;
      const buildsOn = o["builds-on"] === undefined ? undefined : o["builds-on"].filter((prospect) => prospect.toLowerCase() !== "none");
      const r = amendProspect(g, { id, ...(o.title !== undefined ? { title: o.title } : {}), ...(purpose !== undefined ? { purpose } : {}), ...(sectorId !== undefined ? { sectorId } : {}), ...(buildsOn !== undefined ? { buildsOn } : {}) });
      return out(r, () => `amended prospect ${r.id}`);
    }
    case "prospect drop": {
      const r = dropProspect(g, { id: need(rest[0], "<prospect-id>") });
      return out(r, () => `dropped prospect ${r.id}`);
    }
    case "prospect open": {
      const r = openProspect(g, { id: need(rest[0], "<prospect-id>"), ...via });
      return out(r, () => `opened prospect ${r.id} as system ${r.systemId}, cut from ${r.from === "main tree" ? "the main tree" : r.from} at ${r.baseSha.slice(0, 8)}`);
    }
    case "prospect put-back": {
      const r = putBackProspect(g, { id: need(rest[0], "<prospect-id>"), note: need(o.note, "--note"), ...via });
      return out(r, () => `put prospect ${r.id} back${r.returned ? `; expedition ${r.expeditionId} has returned` : ""}`);
    }
    case "frontier order": {
      need(rest[0], "<prospect-id>...");
      const r = orderFrontier(g, { order: rest });
      return out(r, () => `the frontier is ordered: ${r.order.join(", ")}`);
    }
    case "expedition set-out": {
      need(rest[0], "<prospect-id>...");
      const r = setOutExpedition(g, { prospects: rest, ...via });
      return out(r, () => `expedition ${r.id} has set out: ${r.prospects.join(", ")}`);
    }
    case "traffic stop": {
      const target = trafficTarget(g, rest[0], o.all === true, "stop");
      const r = stopTraffic(g, { target: target.kind, ...(target.id !== undefined ? { id: target.id } : {}), ...(o.note !== undefined ? { note: o.note } : {}) });
      return out(r, () => r.inFlight === 0 ? `ground stop issued on ${stopTarget(g, r.stop)} — no ship in flight`
        : r.inFlight === 1 ? `ground stop issued on ${stopTarget(g, r.stop)} — 1 ship in flight is being recalled`
        : `ground stop issued on ${stopTarget(g, r.stop)} — ${r.inFlight} ships in flight are being recalled`);
    }
    case "traffic resume": {
      const target = trafficTarget(g, rest[0], o.all === true, "lift a stop on");
      const r = resumeTraffic(g, { target: target.kind, ...(target.id !== undefined ? { id: target.id } : {}) });
      return out(r, () => `ground stop on ${stopTarget(g, r.lifted)} lifted`);
    }
    case "note add": {
      if (o.galaxy && rest[0] !== undefined) throw new Refusal(`give either an id or --galaxy, not both (got '${rest[0]}' and --galaxy)`);
      const place = o.galaxy ? { kind: "galaxy" as const } : placeTarget(g, need(rest[0], "<id> or --galaxy"), " to note");
      const r = addNote(g, { target: place.kind, ...("id" in place ? { id: place.id } : {}), text: need(textOrFile(o.text, o.file, "note"), "--text or --file"), ...via });
      return out(r, () => `noted on ${notePlace(g, r)}`);
    }
    case "moon reply": {
      const r = replyMoon(g, { taskId: need(rest[0], "<task-id>"), note: need(o.note, "--note"), ...via });
      return out(r, () => `recorded reply; the next delivery is round ${r.round}`);
    }
    case "delivery cancel": {
      const r = cancelDelivery(g, { taskId: need(rest[0], "<task-id>"), ...via });
      return out(r, () => `cancelled the delivery to ${r.moonId}`);
    }
    case "decision answer": {
      if (o.mine === o["not-mine"]) throw new Refusal("give exactly one of --mine or --not-mine");
      const id = Number(need(rest[0], "<decision-id>"));
      if (!Number.isInteger(id)) throw new Refusal("<decision-id> must be a number");
      const r = answerQuestion(g, { decisionId: id, answer: o.mine ? "mine" : "not_mine", ...via });
      if (r.survey) {
        const decision = g.db.get<{ target_id: string }>("decisions.byId", { id });
        return out(r, () => `resolved; ${surveyLines(g, decision?.target_id ?? "", r.survey!, false)[0]}`);
      }
      if (r.map) {
        const decision = g.db.get<{ target_id: string }>("decisions.byId", { id });
        return out(r, () => `resolved; ${r.map!.outcome === "rejected" ? `the drawing is set aside: ${r.map!.findings[0] ?? "the main tree changed"}` : r.map!.outcome !== "drawn" && r.map!.outcome !== "tree_question" ? "that drawing brought nothing back" : mapLines(decision?.target_id ?? "", r.map!, false)[0]}`);
      }
      if (r.course) { const course = r.course.outcome === "plotted" ? { ...r.course, flew: true } : r.course; return out(r, () => `resolved; ${courseLines(course)[0]}`); }
      return out(r, () => r.parked ? `resolved; moon parked (${moonStatusWord(r.moonStatus)})` : `resolved; moon ${moonStatusWord(r.moonStatus)}`);
    }
    case "config set": {
      if (rest[0] !== "trust" || rest[1] === undefined || rest.length !== 2) throw new Usage();
      const r = setAutomationLevel(g, { level: rest[1] });
      return out(r, () => r.changed ? `rung: ${r.from} -> ${r.level}` : `rung: ${r.level} (unchanged)`);
    }
    case "fleet recover": {
      const r = recoverStrandedShips(g);
      return out(r, () => r.released.length ? r.released.map((s) => `released ${s.name} (${s.shipId})${s.voyageId ? ` — its last voyage was ${s.voyageId}` : ""}`).join("\n") : "no stranded ships");
    }
    case "fleet retire": {
      const shipId = need(rest[0], "<ship-id>"); retireShip(g, { shipId, reason: need(o.reason, "--reason") });
      return out({ shipId, retired: true }, () => `retired ${shipId}`);
    }
    case "db rebuild": { const r = rebuild(g.db); return out(r, () => `rebuilt projections from ${r.events} events`); }
    case "db stats": {
      const r = g.db.all("stats.all");
      return out(r, () => r.length === 0 ? "no stats recorded (enable config.db.stats)"
        : table(["name", "calls", "total_ms", "max_ms", "last_rows"], r.map((x) => [String(x["name"]), String(x["calls"]), Number(x["total_ms"]).toFixed(2), Number(x["max_ms"]).toFixed(2), String(x["last_rows"])])));
    }
    case "db explain": {
      const name = need(rest[0], "<statement-name>");
      if (!Object.hasOwn(STATEMENTS, name)) throw new Refusal(`unknown statement '${name}'; available: ${Object.keys(STATEMENTS).join(", ")}`);
      // The one place SQL text is composed at runtime (exempt in tests/db/registry.test.mjs).
      const plan = g.db.raw.prepare("EXPLAIN QUERY PLAN " + STATEMENTS[name as StatementName]).all() as { detail: string }[];
      return out(plan, () => plan.map((p) => p.detail).join("\n"));
    }
    case "db analyze": { g.db.raw.exec("ANALYZE"); return out({ analyzed: true }, () => "analyzed"); }
    default: throw new Usage();
  }
}

/** Run a voyage with SIGINT/SIGTERM wired to abort it (the voyage then parks as 'interrupted' instead of wedging the moon). */
async function interruptible<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<{ value: T; interrupted: boolean }> {
  const ac = new AbortController();
  const onSignal = (): void => ac.abort();
  process.on("SIGINT", onSignal); process.on("SIGTERM", onSignal);
  try { return { value: await fn(ac.signal), interrupted: ac.signal.aborted }; }
  finally { process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal); }
}
const interruptedPark = (g: Galaxy, taskId: string): boolean => g.db.get<{ park_reason: string | null }>("moons.byTask", { task_id: taskId })?.park_reason === "interrupted";
function interruptedExit(): void { console.error("interrupted — voyage parked"); process.exitCode = 2; }

function stopTarget(g: Galaxy, stop: StopView): string {
  return stopMessage(g, stop).slice("ground stop on ".length).split(" since ", 1)[0]!;
}

function trafficTarget(g: Galaxy, id: string | undefined, all: boolean, action: "stop" | "lift a stop on"): { kind: StopKind; id?: string } {
  if (all && id !== undefined) throw new Refusal(`give either an id or --all, not both (got '${id}' and --all)`);
  if (all) return { kind: "galaxy" };
  return placeTarget(g, need(id, "<id> or --all"), ` to ${action}`);
}

/**
 * `--out <path>`: write a read's text to a file. A file inside the repository is a change to the main tree the server
 * made itself, so it is put on record first (`tree.written`) and no voyage in flight asks the owner about it.
 */
function writeOut(g: Galaxy, target: string, text: string): string {
  const relative = path.relative(path.resolve(g.repoRoot), path.resolve(target));
  if (relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) append(g.db, { kind: "tree.written", payload: { paths: [relative.replaceAll("\\", "/")] } });
  fs.writeFileSync(target, text, "utf8");
  return target;
}

/** What an id names: a system, a planet, or a moon by its task id. `toDo` ends the refusal (" to stop", " to note", or nothing). */
function placeTarget(g: Galaxy, value: string, toDo: string): { kind: "system" | "planet" | "moon"; id: string } {
  if (g.db.get("systems.byId", { id: value })) return { kind: "system", id: value };
  if (g.db.get("planets.byId", { id: value })) return { kind: "planet", id: value };
  if (g.db.get("moons.byTask", { task_id: value })) return { kind: "moon", id: value };
  throw new Refusal(`nothing called '${value}'${toDo}`);
}

/** A note's first line, cut to fit one line of a terminal. */
function shortLine(text: string): string {
  const first = text.split("\n", 1)[0]!;
  return first.length > 100 ? `${first.slice(0, 99).trimEnd()}…` : first;
}

/** A note's place in words, as a ground stop names its own. */
function notePlace(g: Galaxy, note: NoteView): string {
  const kind: NoteTarget = note.target_kind;
  if (kind === "galaxy") return "the galaxy";
  if (kind === "system") return `system '${note.target_id}'`;
  if (kind === "planet") return `planet '${String(g.db.get("planets.byId", { id: note.target_id })?.["name"] ?? note.target_id)}'`;
  return `moon ${note.target_id}`;
}

function recalledExit(g: Galaxy, taskId: string, suffix: string, result: unknown, out: (r: unknown, h: () => string) => void): void {
  const moon = g.db.get<{ id: string }>("moons.byTask", { task_id: taskId });
  const stop = moon ? stopCovering(g, { moonId: moon.id }) : null;
  out(result, () => stop ? `recalled: ${stopMessage(g, stop)} — ${suffix}` : `recalled — ${suffix}`);
  process.exitCode = 2;
}

function surveyLines(g: Galaxy, planetId: string, result: SurveyResult, recordPrefix = true): string[] {
  const name = String(g.db.get("planets.byId", { id: planetId })?.["name"] ?? planetId);
  switch (result.outcome) {
    case "charted": return [`${recordPrefix && !result.flew ? "record finished, no ship flew: " : ""}charted ${result.tasks.length} tasks for ${name}: ${result.tasks.join(", ")} — overview ${result.overviewPath}`,
      ...(result.notes?.length ? ["the survey also noted:", ...result.notes.map((note) => `  - ${note}`)] : [])];
    case "rejected": return [result.kind === "check" ? "survey rejected:" : "survey raised concerns:", ...result.findings.map((finding) => `  - ${finding}`), ...(result.decision ? ["a decision is open on the planet"] : [])];
    case "tree_question": return [`the survey is back; answer the main-tree question first: nexus decision answer ${result.decisionId} --mine | --not-mine`];
    case "out_of_fuel": return ["survey ship out of fuel — it is sent again after the reset"];
    case "recalled": return [`recalled: ${result.reason}`];
    case "adrift": return [`survey ship adrift: ${result.reason}`];
  }
}

function mapLines(systemId: string, result: MapResult, recordPrefix = true): string[] {
  switch (result.outcome) {
    case "drawn": return [`${recordPrefix && !result.flew ? "record finished, nothing flew: " : ""}map drawn: ${result.streams} ${result.streams === 1 ? "stream" : "streams"} — waiting for approval (nexus map show ${systemId})`,
      ...(result.notes.length ? ["the orchestrator also noted:", ...result.notes.map((note) => `  - ${note}`)] : [])];
    case "rejected": return [result.kind === "check" ? "map rejected:" : "the orchestrator has questions:", ...result.findings.map((finding) => `  - ${finding}`), ...(result.decision ? ["a decision is open on the system"] : [])];
    case "tree_question": return [`the drawing is back; answer the main-tree question first: nexus decision answer ${result.decisionId} --mine | --not-mine`];
    case "out_of_fuel": return ["out of fuel — draw it again after the reset"];
    case "recalled": return ["recalled: a ground stop covers the system"];
    case "failed": return [`the drawing failed: ${result.reason}`];
  }
}

export async function main(argv: string[]): Promise<void> {
  try {
    await run(argv);
  } catch (e) {
    if (e instanceof Usage) { console.error(USAGE); process.exitCode = 1; }
    else if (e instanceof Refusal || e instanceof TransitionRefused || e instanceof GitRefusal) {
      console.error(e.message);
      if (e instanceof Refusal && Array.isArray(e.details?.["findings"])) for (const finding of e.details["findings"]) console.error(`  - ${String(finding)}`);
      process.exitCode = 2;
    }
    else { console.error(e); process.exitCode = 1; }
  }
}
