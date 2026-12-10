import type { Bridge } from "../store";
import type { Failure, PlanetRow, Row, VoyageView } from "../types";
import { timeText } from "../gauge";
import { asFuelWait, fuelWaitText, needsAttention, parkReasonText, refuelledText, statusText, voyageStatusText } from "../labels";
import { asPlanetState, asSurvey, groupByStage, hqText, surveyNeedsAttention, unstaged, voyagesOfMoon } from "../planets";
import { asCargo, asVoyageShip, voyageSentence } from "../ships";
import { asStop, stopMarker, trafficActionsOf } from "../traffic";
import { NewSystem } from "./NewSystem";
import { AssignStream, AssignSpec } from "./Assign";
import { PlanetActions } from "./PlanetActions";
import { CargoName } from "./CargoName";
import { GroundStop } from "./GroundStop";
import { PlanetSurvey } from "./PlanetSurvey";
import { asMap } from "../map";
import { SystemMap } from "./SystemMap";
import { Shakedown } from "./Shakedown";

const text = (value: unknown): string => typeof value === "string" ? value : "";
const strings = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
  : [];

function MoonRows({ b, planet, failures }: { b: Bridge; planet: PlanetRow; failures: Failure[] }) {
  const planetId = text(planet["id"]);
  return <div className="system-moons">
    {planet.moons.map((moon) => {
      const moonId = text(moon["id"]);
      const name = text(moon["name"]);
      const taskId = typeof moon["task_id"] === "string" ? moon["task_id"] : null;
      if (taskId === null) {
        return <div className="system-barren-moon" key={moonId}><span>{name}</span>{moon["body_status"] === "barren" && <span>barren</span>}{moon["body_status"] === "barren" && planet["body_status"] === "assigned" && <AssignSpec b={b} planetId={planetId} moonName={name} />}</div>;
      }
      let latestFailure = undefined;
      for (const failure of failures) if (failure.taskId === taskId) latestFailure = failure;
      const waitingOn = strings(moon["waiting_on"]);
      const waitingOnPlanets = strings(moon["waiting_on_planets"]);
      const fuelWait = asFuelWait(moon["waiting_on_fuel"]);
      const parkReason = text(moon["park_reason"]);
      const stopped = asStop(moon["stopped"]);
      const inFlight = voyagesOfMoon((b.snapshot?.voyages ?? []) as Row[], moon)
        .filter((voyage) => voyage["status"] === "launched" || voyage["status"] === "working");
      const refuelled = inFlight.map(refuelledText).filter((label): label is string => label !== null);
      const voyageShips = inFlight
        .map((voyage) => voyageSentence({ ship: asVoyageShip(voyage["ship"]), cargo: asCargo(voyage["cargo"]) }))
        .filter((sentence): sentence is string => sentence !== null);
      return <div className={`row${taskId === b.taskId ? " selected" : ""}`} key={moonId} onClick={() => b.openMoon(taskId)}>
        <span>{name}</span>
        <code>{taskId}</code>
        <span className="badge">{statusText(text(moon["status"]))}</span>
        {waitingOn.length > 0 && <span className="badge waiting-label">waiting on {waitingOn.join(", ")}</span>}
        {waitingOnPlanets.length > 0 && <span className="badge waiting-label">waiting on stream {waitingOnPlanets.join(", ")}</span>}
        {waitingOn.length === 0 && waitingOnPlanets.length === 0 && fuelWait !== null && <span className="badge waiting-label">{fuelWaitText(fuelWait, (iso) => timeText(iso, Date.now()))}</span>}
        {refuelled.map((label, index) => <span className="badge waiting-label" key={`${label}-${index}`}>{label}</span>)}
        {voyageShips.map((sentence, index) => <span className="voyage-ship" key={`${sentence}-${index}`}>{sentence}</span>)}
        {needsAttention(moon["park_reason"]) && <span className="badge attention-label">{parkReasonText(parkReason)}</span>}
        {latestFailure !== undefined && <span className="badge failure-badge" title={latestFailure.message}>failed</span>}
        {stopped !== null && <span className="badge stop-label">{stopMarker(stopped, "moon", moonId)}</span>}
        <GroundStop b={b} target="moon" id={taskId} actions={trafficActionsOf(moon)} />
      </div>;
    })}
  </div>;
}

function TransferManifest({ voyage }: { voyage: VoyageView }) {
  const cargo = voyage.cargo_lore;
  const ship = voyageSentence({ ship: asVoyageShip(voyage.ship), cargo: null });
  if (!cargo?.length || ship === null) return null;
  return <div className="voyage-ship">
    <span>{voyage.direction === "hq" ? "Transfer to Fleet HQ" : "Supply run from Fleet HQ"}</span>
    <span>{ship}, carrying {cargo.map((item, index) => <span key={item.stream_id}>
      {index > 0 && ", "}<CargoName cargo={item} showProducer />
    </span>)}</span>
    <span>{voyageStatusText(text(voyage["status"]), "carry")}</span>
  </div>;
}

function Planet({ b, planet, systemId, failures, staged }: { b: Bridge; planet: PlanetRow; systemId: string; failures: Failure[]; staged: boolean }) {
  const planetName = text(planet["name"]);
  const state = staged ? asPlanetState(planet.state) : null;
  const blocked = planet.stage === null && typeof planet.blocked === "string" ? planet.blocked : null;
  const planetId = text(planet["id"]);
  const stateClass = state?.stopped ? " stop-label" : state?.adrift ? " attention-label" : state !== null && surveyNeedsAttention(state) ? " attention-label" : state?.reconciling ? " waiting-label" : "";
  const cargo = planet.cargo_lore;
  const transfers = (b.snapshot?.voyages ?? []).filter((voyage) => voyage["role"] === "carry" && voyage["planet_id"] === planet["id"] && voyage.cargo_lore?.length);
  return <div className="system-planet">
    <div className="planet-line">
      <h3>{planetName}{planet["body_status"] === "barren" && <span className="system-barren">barren</span>}</h3>
      {state !== null && <>
        <span className="planet-stream">{text(planet["stream_id"])}</span>
        {/* Under a stop the line says where the stop sits; the server's own line is the plain "ground stop". */}
        <span className={`planet-state${stateClass}`}>{state.stopped ? stopMarker(state.stopped, "planet", planetId) : blocked ?? state.line}</span>
        <PlanetActions b={b} planet={planet} />
        <GroundStop b={b} target="planet" id={planetId} actions={trafficActionsOf(planet)} />
      </>}
    </div>
    {staged && <PlanetSurvey survey={asSurvey(planet.survey)} />}
    {cargo?.outgoing && <div className="voyage-ship">Produces <CargoName cargo={cargo.outgoing} /></div>}
    {cargo && cargo.incoming.length > 0 && <div className="voyage-ship">Receives {cargo.incoming.map((item) =>
      <span key={item.stream_id}><CargoName cargo={item} /> <code>{item.stream_id}</code></span>)}</div>}
    {transfers.map((voyage) => <TransferManifest voyage={voyage} key={text(voyage["id"])} />)}
    {planet["body_status"] === "barren" && <AssignStream b={b} systemId={systemId} planetName={planetName} />}
    <MoonRows b={b} planet={planet} failures={failures} />
  </div>;
}

export function SystemView({ b }: { b: Bridge }) {
  const systems = b.snapshot?.systems;
  const failures = b.snapshot?.failures ?? [];
  const selected = systems?.find((system) => text(system["id"]) === b.systemId);
  return <section className="panel system-view">
    <h2>System</h2>
    {systems !== undefined && <NewSystem b={b} />}
    {systems === undefined ? <div>Loading</div> : systems.length === 0 ? <div>No systems yet.</div> : <>
      <select className="field" value={b.systemId ?? ""} onChange={(event) => b.selectSystem(event.currentTarget.value)}>
        {systems.map((system) => {
          const id = text(system["id"]);
          const title = system["title"];
          return <option key={id} value={id}>{typeof title === "string" ? title : id}</option>;
        })}
      </select>
      {selected && (() => {
        const systemId = text(selected["id"]);
        const headquarters = hqText(selected.hq);
        const systemMap = asMap(selected.map);
        const stopped = asStop(selected.stopped);
        return <div className="system-planets">
          <div className="system-traffic">
            {stopped !== null && <span className="badge stop-label">{stopMarker(stopped, "system", systemId)}</span>}
            <GroundStop b={b} target="system" id={systemId} actions={trafficActionsOf(selected)} />
          </div>
          {systemMap !== null ? <SystemMap key={systemId} b={b} system={selected} map={systemMap} /> : headquarters !== null && <div className="system-hq">{headquarters}</div>}
          <Shakedown key={systemId} b={b} system={selected} />
          {groupByStage(selected.planets).map((group) => <div className="system-stage" key={group.label}>
            <h3>{group.label}</h3>
            {group.planets.map((planet) => <Planet b={b} planet={planet} systemId={systemId} failures={failures} staged={true} key={text(planet["id"])} />)}
          </div>)}
          {unstaged(selected.planets).map((planet) => <Planet b={b} planet={planet} systemId={systemId} failures={failures} staged={false} key={text(planet["id"])} />)}
        </div>;
      })()}
    </>}
  </section>;
}
