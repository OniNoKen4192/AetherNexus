import type { Reducer } from "../events.js";
import { systemReducers } from "./systems.js";
import { planetReducers } from "./planets.js";
import { moonReducers } from "./moons.js";
import { shipReducers } from "./ships.js";
import { voyageReducers } from "./voyages.js";
import { verdictReducers } from "./verdicts.js";
import { decisionReducers } from "./decisions.js";
import { trafficReducers } from "./traffic.js";
import { frontierReducers } from "./frontier.js";
const treeReducers: Record<string, Reducer> = {
  // tree.written only marks a path the system itself wrote into the main tree; nothing is projected from it.
  "tree.written": () => {},
  // scheduler.acted records scheduler activity for the event log; nothing is projected from it.
  "scheduler.acted": () => {},
  // fuel.reading records a provider fuel reading for the event log; nothing is projected from it.
  "fuel.reading": () => {},
  // fuel.exhausted records provider fuel exhaustion for the event log; nothing is projected from it.
  "fuel.exhausted": () => {},
  // limiter.held records limiter activity for the event log; nothing is projected from it.
  "limiter.held": () => {},
  // limiter.rerouted records limiter activity for the event log; nothing is projected from it.
  "limiter.rerouted": () => {},
  // limiter.refuelled records limiter activity for the event log; nothing is projected from it.
  "limiter.refuelled": () => {},
  // config.changed records configuration changes for the event log; nothing is projected from it.
  "config.changed": () => {},
  // Cargo lore is read from the event log by the Bridge and has no functional projection.
  "cargo.lore_recorded": () => {},
  // survey.rejected records what a survey was turned away for; a planet's survey state is read from the log.
  "survey.rejected": () => {},
  // map.drawn, map.rejected and map.set_aside record what happened to a system's map short of approval; what a map
  // stands at is read from the log.
  "map.drawn": () => {},
  "map.rejected": () => {},
  "map.set_aside": () => {},
  // The stages of a shakedown round short of its record: what a round stands at is read from the log.
  "shakedown.started": () => {},
  "galaxy.taken_in": () => {},
  "suite.ran": () => {},
  "shakedown.stopped": () => {},
  "shakedown.rejected": () => {},
  // A course short of its effects: asked for, plotted, rejected, set, set aside. What a course stands at is read from
  // the log; the changes a set course makes are the frontier's own events, written beside course.set.
  "course.requested": () => {},
  "course.plotted": () => {},
  "course.rejected": () => {},
  "course.set": () => {},
  "course.set_aside": () => {},
};
export const REDUCERS: Record<string, Reducer> = { ...treeReducers, ...systemReducers, ...planetReducers, ...moonReducers, ...shipReducers, ...voyageReducers, ...verdictReducers, ...decisionReducers, ...trafficReducers, ...frontierReducers };
