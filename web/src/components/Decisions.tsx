import type { Bridge } from "../store";
import { decisionTarget } from "../planets";

const text = (value: unknown): string => typeof value === "string" ? value : "";

export function Decisions({ b }: { b: Bridge }) {
  const snapshot = b.snapshot;

  return (
    <section className="panel">
      <h2>Decisions</h2>
      {snapshot === null ? (
        <div>Loading</div>
      ) : snapshot.decisions.length === 0 ? (
        <div>No decisions waiting.</div>
      ) : (
        snapshot.decisions.map((decision) => {
          const target = decisionTarget(decision);
          const targetId = target.kind === "planet" ? target.planetId : target.taskId;
          const reasoning = decision["reasoning"];
          const planetName = target.kind === "planet" ? target.planetId.slice(target.planetId.lastIndexOf("/") + 1) : "";
          return (
            <div
              className={`row${targetId === b.taskId ? " selected" : ""}`}
              key={String(decision["id"] ?? "")}
              onClick={() => target.kind === "planet" ? b.selectSystem(target.systemId) : b.openMoon(target.taskId)}
              title={reasoning === null || reasoning === undefined ? undefined : String(reasoning)}
            >
              <span className="badge">{text(decision["kind"])}</span>
              <span>{target.kind === "planet" ? <>{planetName} transfer</> : targetId}</span>
            </div>
          );
        })
      )}
    </section>
  );
}
