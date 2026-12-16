import path from "node:path";
import { GitRefusal } from "../../core/git.js";
import { TransitionRefused } from "../../core/transitions.js";
import { amendPlanet, assignMoon, assignPlanet } from "../commands/assign.js";
import { answerQuestion } from "../commands/answer.js";
import { setAutomationLevel, setRoleOrder } from "../commands/config.js";
import { dockCargo } from "../commands/dock.js";
import { sendDelivery } from "../commands/delivery.js";
import { cancelDelivery, parkStaleMoon, replyMoon, retireShip } from "../commands/park.js";
import { recordVerdict, sendCustoms } from "../commands/customs.js";
import { createSystem } from "../commands/system.js";
import { runShakedown, showShakedown } from "../commands/shakedown.js";
import { landSystem } from "../commands/landing.js";
import { sendSurvey } from "../commands/survey.js";
import { approveMap, discardMap, drawMap, redrawMap, showMap, splitMap } from "../commands/map.js";
import { sendSupplies, sendTransfer } from "../commands/transfer.js";
import { resumeTraffic, stopTraffic } from "../commands/traffic.js";
import { addSector, amendProspect, amendSector, closeSector, dropProspect, orderFrontier, showFrontier, sightProspect } from "../commands/frontier.js";
import { openProspect, putBackProspect, setOutExpedition, showExpedition } from "../commands/expedition.js";
import { discardCourse, plotCourse, replotCourse, setCourse, showCourse } from "../commands/course.js";
import { loadMoon } from "../dispatch.js";
import { Refusal } from "../errors.js";
import { VIAS } from "../commands/via.js";
import { addNote, listNotes, type NoteTarget } from "../commands/notes.js";
import type { Galaxy } from "../galaxy.js";
import type { VoyageRunner } from "./runner.js";
import { BadRequest } from "./kit.js";

export { BadRequest } from "./kit.js";

export type CommandOutcome = { status: 200; body: { result: unknown } } | { status: 202; body: { voyageId: string } };
export class UnknownCommand extends Error {}

type Field = { type: "string" | "integer" | "strings" | "boolean"; optional?: true; nullable?: true; values?: readonly string[] };
type Definition = { fields: Record<string, Field>; run: (g: Galaxy, runner: VoyageRunner, input: Record<string, unknown>) => unknown | Promise<unknown> };
const s = (optional = false, values?: readonly string[]): Field => ({ type: "string", ...(optional ? { optional: true as const } : {}), ...(values ? { values } : {}) });
const strings = (optional = false): Field => ({ type: "strings", ...(optional ? { optional: true as const } : {}) });
const boolean = (optional = false): Field => ({ type: "boolean", ...(optional ? { optional: true as const } : {}) });
/** An optional string that may also be sent as `null`: the caller clears what the field holds. */
const stringOrNull: Field = { type: "string", optional: true, nullable: true };

/** Every command takes `via`: where the order came from. A command that answers a decision stores it; the others ignore it. */
const VIA: Field = s(true, VIAS);

const COMMANDS: Record<string, Definition> = {
  "system.create": { fields: { slug: s(), title: s(), brief: s(), kind: s(true, ["feature", "bug"]), seed: { type: "integer", optional: true }, byHand: boolean(true) }, run: (g, _r, i) => createSystem(g, i as Parameters<typeof createSystem>[1]) },
  "planet.assign": { fields: { systemId: s(), streamId: s(), mission: s(), territory: strings(), dependsOn: strings(true), provides: s(true), planetName: s(true), byHand: boolean(true) }, run: (g, _r, i) => assignPlanet(g, i as Parameters<typeof assignPlanet>[1]) },
  "planet.amend": { fields: { planetId: s(), mission: s(true), territory: strings(true), dependsOn: strings(true), provides: s(true), tasksFrom: s(true, ["survey", "hand"]) }, run: (g, _r, i) => amendPlanet(g, i as Parameters<typeof amendPlanet>[1]) },
  "moon.assign": { fields: { planetId: s(), specPath: s(), moonName: s(true) }, run: (g, _r, i) => {
    const target = path.resolve(g.repoRoot, i["specPath"] as string);
    const rel = path.relative(path.resolve(g.repoRoot), target);
    if (rel.startsWith("..") || path.isAbsolute(rel)) throw new BadRequest("specPath must be inside the repository");
    return assignMoon(g, i as Parameters<typeof assignMoon>[1]);
  } },
  "delivery.send": { fields: { taskId: s(), provider: s(true), override: boolean(true), refuel: boolean(true) }, run: (g, runner, i) => runner.start(i["taskId"] as string, ({ signal, onLaunched }) => sendDelivery(g, { ...(i as { taskId: string; provider?: string; override?: boolean; refuel?: boolean }), signal, onLaunched })) },
  "customs.send": { fields: { taskId: s(), provider: s(true), override: boolean(true) }, run: (g, runner, i) => runner.start(i["taskId"] as string, ({ signal, onLaunched }) => sendCustoms(g, { ...(i as { taskId: string; provider?: string; override?: boolean }), signal, onLaunched })) },
  "survey.send": { fields: { planetId: s(), provider: s(true), override: boolean(true) }, run: (g, runner, i) => runner.start(i["planetId"] as string, ({ signal, onLaunched }) => sendSurvey(g, { ...(i as { planetId: string; provider?: string; override?: boolean }), signal, onLaunched })) },
  "map.draw": { fields: { systemId: s(), provider: s(true), override: boolean(true) }, run: (g, runner, i) => runner.start(i["systemId"] as string, ({ signal, onLaunched }) => drawMap(g, { ...(i as { systemId: string; provider?: string; override?: boolean }), signal, onLaunched })) },
  "map.redraw": { fields: { systemId: s(), note: s(), provider: s(true), override: boolean(true) }, run: (g, runner, i) => runner.start(i["systemId"] as string, ({ signal, onLaunched }) => redrawMap(g, { ...(i as { systemId: string; note: string; provider?: string; override?: boolean }), signal, onLaunched })) },
  "map.split": { fields: { systemId: s(), keep: strings(), note: s(true), provider: s(true), override: boolean(true) }, run: (g, runner, i) => runner.start(i["systemId"] as string, ({ signal, onLaunched }) => splitMap(g, { ...(i as { systemId: string; keep: string[]; note?: string; provider?: string; override?: boolean }), signal, onLaunched })) },
  "map.approve": { fields: { systemId: s(), text: s(true) }, run: (g, _r, i) => approveMap(g, i as Parameters<typeof approveMap>[1]) },
  "map.discard": { fields: { systemId: s() }, run: (g, _r, i) => discardMap(g, i as Parameters<typeof discardMap>[1]) },
  "map.show": { fields: { systemId: s() }, run: (g, _r, i) => ({ text: showMap(g, i["systemId"] as string) }) },
  "course.plot": { fields: { text: s(true), provider: s(true), override: boolean(true) }, run: (g, runner, i) => runner.start("galaxy", ({ signal, onLaunched }) => plotCourse(g, { ...(i as { text?: string; provider?: string; override?: boolean }), signal, onLaunched })) },
  "course.replot": { fields: { note: s(), provider: s(true), override: boolean(true) }, run: (g, runner, i) => runner.start("galaxy", ({ signal, onLaunched }) => replotCourse(g, { ...(i as { note: string; provider?: string; override?: boolean }), signal, onLaunched })) },
  "course.set": { fields: { text: s(true) }, run: (g, _r, i) => setCourse(g, i as Parameters<typeof setCourse>[1]) },
  "course.discard": { fields: {}, run: (g, _r, i) => discardCourse(g, i as Parameters<typeof discardCourse>[1]) },
  "course.show": { fields: {}, run: (g) => ({ text: showCourse(g) }) },
  "shakedown.run": { fields: { systemId: s(), provider: s(true), override: boolean(true) }, run: (g, runner, i) => runner.start(i["systemId"] as string, ({ signal, onLaunched }) => runShakedown(g, { ...(i as { systemId: string; provider?: string; override?: boolean }), signal, onStarted: (round) => onLaunched(`${i["systemId"] as string}/shakedown/${round}`) })) },
  "shakedown.show": { fields: { systemId: s() }, run: (g, _r, i) => ({ text: showShakedown(g, i["systemId"] as string) }) },
  "sector.add": { fields: { id: s(), title: s(), goal: s() }, run: (g, _r, i) => addSector(g, i as Parameters<typeof addSector>[1]) },
  "sector.amend": { fields: { id: s(), title: s(true), goal: s(true) }, run: (g, _r, i) => amendSector(g, i as Parameters<typeof amendSector>[1]) },
  "sector.close": { fields: { id: s() }, run: (g, _r, i) => closeSector(g, i as Parameters<typeof closeSector>[1]) },
  "prospect.sight": { fields: { id: s(), title: s(), purpose: s(), sectorId: s(true), buildsOn: strings(true) }, run: (g, _r, i) => sightProspect(g, i as Parameters<typeof sightProspect>[1]) },
  "prospect.amend": { fields: { id: s(), title: s(true), purpose: s(true), sectorId: stringOrNull, buildsOn: strings(true) }, run: (g, _r, i) => amendProspect(g, i as Parameters<typeof amendProspect>[1]) },
  "prospect.drop": { fields: { id: s() }, run: (g, _r, i) => dropProspect(g, i as Parameters<typeof dropProspect>[1]) },
  "prospect.open": { fields: { id: s() }, run: (g, _r, i) => openProspect(g, i as Parameters<typeof openProspect>[1]) },
  "prospect.put_back": { fields: { id: s(), note: s() }, run: (g, _r, i) => putBackProspect(g, i as Parameters<typeof putBackProspect>[1]) },
  "frontier.order": { fields: { order: strings() }, run: (g, _r, i) => orderFrontier(g, i as Parameters<typeof orderFrontier>[1]) },
  "frontier.show": { fields: {}, run: (g) => ({ text: showFrontier(g) }) },
  "expedition.set_out": { fields: { prospects: strings() }, run: (g, _r, i) => setOutExpedition(g, i as Parameters<typeof setOutExpedition>[1]) },
  "expedition.show": { fields: {}, run: (g) => ({ text: showExpedition(g) }) },
  "system.land": { fields: { systemId: s(), overrule: boolean(true), note: s(true) }, run: (g, _r, i) => landSystem(g, i as Parameters<typeof landSystem>[1]) },
  "verdict.record": { fields: { taskId: s() }, run: (g, _r, i) => recordVerdict(g, i as Parameters<typeof recordVerdict>[1]) },
  "cargo.dock": { fields: { taskId: s() }, run: (g, _r, i) => dockCargo(g, i as Parameters<typeof dockCargo>[1]) },
  "transfer.send": { fields: { planetId: s() }, run: (g, _r, i) => sendTransfer(g, i as Parameters<typeof sendTransfer>[1]) },
  "supplies.send": { fields: { planetId: s() }, run: (g, _r, i) => sendSupplies(g, i as Parameters<typeof sendSupplies>[1]) },
  "traffic.stop": { fields: { target: s(false, ["galaxy", "system", "planet", "moon"]), id: s(true), note: s(true) }, run: (g, _r, i) => {
    if (i["target"] !== "galaxy" && i["id"] === undefined) throw new BadRequest("missing field 'id'");
    return stopTraffic(g, { target: i["target"] as Parameters<typeof stopTraffic>[1]["target"], ...(i["target"] !== "galaxy" && i["id"] !== undefined ? { id: i["id"] as string } : {}), ...(i["note"] !== undefined ? { note: i["note"] as string } : {}) });
  } },
  "traffic.resume": { fields: { target: s(false, ["galaxy", "system", "planet", "moon"]), id: s(true) }, run: (g, _r, i) => {
    if (i["target"] !== "galaxy" && i["id"] === undefined) throw new BadRequest("missing field 'id'");
    return resumeTraffic(g, { target: i["target"] as Parameters<typeof resumeTraffic>[1]["target"], ...(i["target"] !== "galaxy" && i["id"] !== undefined ? { id: i["id"] as string } : {}) });
  } },
  "note.add": { fields: { target: s(false, ["galaxy", "system", "planet", "moon"]), id: s(true), text: s() }, run: (g, _r, i) => {
    if (i["target"] !== "galaxy" && i["id"] === undefined) throw new BadRequest("missing field 'id'");
    return addNote(g, i as Parameters<typeof addNote>[1]);
  } },
  "note.list": { fields: { target: s(true, ["galaxy", "system", "planet", "moon"]), id: s(true) }, run: (g, _r, i) => {
    if (i["target"] !== undefined && i["target"] !== "galaxy" && i["id"] === undefined) throw new BadRequest("missing field 'id'");
    return { notes: listNotes(g, { ...(i["target"] !== undefined ? { target: i["target"] as NoteTarget } : {}), ...(i["id"] !== undefined ? { id: i["id"] as string } : {}) }) };
  } },
  "voyage.cancel": { fields: { voyageId: s() }, run: (_g, runner, i) => { runner.cancel(i["voyageId"] as string); return { cancelled: true }; } },
  "moon.reply": { fields: { taskId: s(), note: s() }, run: (g, _r, i) => replyMoon(g, i as Parameters<typeof replyMoon>[1]) },
  "delivery.cancel": { fields: { taskId: s() }, run: (g, _r, i) => cancelDelivery(g, i as Parameters<typeof cancelDelivery>[1]) },
  "moon.park": { fields: { taskId: s(), reason: s() }, run: (g, runner, i) => {
    const moon = loadMoon(g, i["taskId"] as string);
    for (const v of g.db.all("voyages.byAssignment", { assignment_id: moon.assignment_id })) {
      if ((v["status"] === "launched" || v["status"] === "working") && runner.tracks(String(v["id"]))) {
        throw new Refusal(`voyage ${String(v["id"])} is running in this server — cancel it instead of parking the moon`);
      }
    }
    return parkStaleMoon(g, i as Parameters<typeof parkStaleMoon>[1]);
  } },
  "fleet.retire": { fields: { shipId: s(), reason: s() }, run: (g, _r, i) => { retireShip(g, i as Parameters<typeof retireShip>[1]); return { retired: true }; } },
  "config.roles": { fields: { role: s(false, ["implement", "review", "plan", "map", "shakedown", "course"]), order: strings() }, run: (g, _r, i) => setRoleOrder(g, i as Parameters<typeof setRoleOrder>[1]) },
  "config.automation": { fields: { level: s() }, run: (g, _r, i) => setAutomationLevel(g, i as Parameters<typeof setAutomationLevel>[1]) },
  "decision.answer": { fields: { decisionId: { type: "integer" }, answer: s(false, ["mine", "not_mine"]) }, run: (g, _r, i) => answerQuestion(g, i as Parameters<typeof answerQuestion>[1]) },
};

function validate(body: unknown, fields: Record<string, Field>): Record<string, unknown> {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new BadRequest("body must be a plain object");
  const prototype = Object.getPrototypeOf(body);
  if (prototype !== Object.prototype && prototype !== null) throw new BadRequest("body must be a plain object");
  const source = body as Record<string, unknown>;
  const all: Record<string, Field> = { ...fields, via: VIA };
  for (const key of Object.keys(source)) if (!Object.hasOwn(all, key)) throw new BadRequest(`unexpected field '${key}'`);
  const input: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(all)) {
    if (!Object.hasOwn(source, key)) {
      if (!field.optional) throw new BadRequest(`missing field '${key}'`);
      continue;
    }
    const value = source[key];
    if (field.nullable && value === null) { input[key] = null; continue; }
    if (field.type === "string") {
      if (typeof value !== "string" || value.length === 0) throw new BadRequest(`field '${key}' must be a non-empty string${field.nullable ? " or null" : ""}`);
      if (field.values && !field.values.includes(value)) throw new BadRequest(`field '${key}' has an invalid value`);
    } else if (field.type === "integer") {
      if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) throw new BadRequest(`field '${key}' must be a finite integer`);
    } else if (field.type === "boolean") {
      if (typeof value !== "boolean") throw new BadRequest(`field '${key}' must be true or false`);
    } else if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.length === 0)) {
      throw new BadRequest(`field '${key}' must be an array of non-empty strings`);
    }
    input[key] = value;
  }
  return input;
}

export async function runCommand(g: Galaxy, runner: VoyageRunner, name: string, body: unknown): Promise<CommandOutcome> {
  if (!Object.hasOwn(COMMANDS, name)) throw new UnknownCommand(`unknown command '${name}'`);
  const command = COMMANDS[name]!;
  const result = await command.run(g, runner, validate(body, command.fields));
  if (name === "delivery.send" || name === "customs.send" || name === "survey.send" || name === "map.draw" || name === "map.redraw" || name === "map.split" || name === "shakedown.run" || name === "course.plot" || name === "course.replot") {
    const answer = result as { launched: boolean; voyageId?: string; result?: unknown };
    if (answer.launched) return { status: 202, body: { voyageId: answer.voyageId! } };
    return { status: 200, body: { result: answer.result } };
  }
  return { status: 200, body: { result } };
}

export function errorResponse(e: unknown): { status: number; body: { error: string; details?: unknown } } {
  if (e instanceof BadRequest) return { status: 400, body: { error: e.message } };
  if (e instanceof UnknownCommand) return { status: 404, body: { error: e.message } };
  if (e instanceof Refusal) return { status: 409, body: { error: e.message, ...(e.details ? { details: e.details } : {}) } };
  if (e instanceof TransitionRefused || e instanceof GitRefusal) return { status: 409, body: { error: e.message } };
  console.error(e);
  return { status: 500, body: { error: "internal error" } };
}
