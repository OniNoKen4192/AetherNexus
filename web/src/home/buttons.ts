import type { GalaxyState } from "./api";

export function buttonsFor(row: { state: GalaxyState }): ("open" | "stop" | "remove")[] {
  switch (row.state) {
    case "running": return ["open", "stop"];
    case "stopped": return ["open", "remove"];
    case "missing": return ["remove"];
    case "unreachable": return [];
  }
}
