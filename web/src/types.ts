// The page's view of the server's JSON. Re-declared from src/server/commands/query.ts and
// src/db/events.ts; the page never imports from src/.

export type Row = Record<string, unknown>;

export type Owner = "server" | "other" | "stale";
export type SpecEntry = { path: string; taskId: string | null; touch: string[]; error: string | null };
export type Failure = { ts: string; taskId: string; voyageId: string | null; message: string };
export type Action = "send" | "inspect" | "record_verdict" | "dock" | "reply" | "cancel_delivery" | "park_stale" | "cancel" | "answer";

export type PoolView = {
  provider: string; kind: string; state: "dry" | "free" | "low" | "ok" | "unknown";
  remaining?: number; resets_at?: string; until?: string; reading_ts?: string;
  reserve_floor: number; refuel?: { provider: string; models: Record<string, string> };
  windows: { window: string; used: number; resets_at?: string; model_family?: string; ts: string }[];
};
export type FuelWait = { provider: string; reason: string; until?: string };
export type MapStreamView = {
  id: string; mission: string; territory: string[]; dependsOn: string[];
  provides: string | null; stage: number;
};
export type SplitChoice = { keep: string[]; why: "group" | "suggested"; reason: string | null };
export type MapProspectView = { id: string; title: string; purpose: string; buildsOnThis: boolean };
export type MapView = {
  status: "none" | "drawing" | "ready" | "rejected" | "questions" | "failed" | "approved";
  voyage_id: string | null; provider: string | null; streams: MapStreamView[];
  overview: string | null; findings: string[]; notes: string[]; note: string | null;
  edited: boolean; assigned: number; map_from: "orchestrator" | "hand";
  brief: string | null; split_choices: SplitChoice[];
  split: { kept: string[]; note: string | null; prospect: MapProspectView | null } | null;
};
export type MapAction = "draw_map" | "redraw_map" | "approve_map" | "split_map" | "discard_map";
export type Finding = {
  n: number; severity: "blocking" | "note" | null; title: string; where: string[];
  what: string; implications: string; waysForward: string[]; recommended: string;
};
export type SuiteView = {
  passed: boolean; exit_code: number | null; duration_ms: number; timed_out: boolean;
  command: string; tail: string;
};
export type ShakedownView = {
  status: "none" | "ready" | "taking_in" | "suite" | "reading" | "passed" | "problems" | "suite_failed" | "galaxy_conflict" | "rejected" | "failed";
  stale: boolean; round: number; hq_sha: string | null; galaxy_sha: string | null;
  suite: SuiteView | null; overview: string; findings: Finding[]; check_findings: string[];
  conflict: { path: string; kind: string }[]; reason: string | null; provider: string | null;
  voyage_id: string | null; owner_pid: number | null; started_ts: string | null; refusal: string | null;
};
export type LandingView = {
  status: "none" | "awaiting_merge" | "landed"; via: "merge" | "pull_request" | null;
  url: string | null; number: number | null; landed_ts: string | null; overruled: Finding[]; note: string | null;
};
export type SystemAction = "shakedown" | "land" | "land_anyway" | "check_landing";
export type RefuelOffer = { provider: string; model: string };
export type ProspectState = "sighted" | "in_expedition" | "opened" | "landed" | "dropped";
export type ProspectAction = "open" | "put_back" | "drop";
export type SectorView = {
  id: string; title: string; goal: string; status: "open" | "closed"; prospects: number; landed: number;
};
export type ProspectView = {
  id: string; title: string; purpose: string; sector_id: string | null; builds_on: string[]; position: number;
  state: ProspectState; system_id: string | null; expedition_id: string | null; waits_for: string[]; actions: ProspectAction[];
};
export type FrontierSnapshot = { sectors: SectorView[]; frontier: ProspectView[]; elsewhere: ProspectView[] };
export type ExpeditionSnapshot = {
  id: string; status: "out" | "returned"; set_out_ts: string; returned_ts: string | null;
  prospects: {
    id: string; title: string; state: ProspectState; system_id: string | null; put_back: string | null;
    waits_for: string[]; actions: ProspectAction[];
  }[];
  landed: number; waiting_on_owner: string[]; line: string;
};
export type CourseAction = "plot_course" | "replot_course" | "set_course" | "discard_course";
export type CourseView = {
  status: "none" | "plotting" | "ready" | "rejected" | "questions" | "failed" | "set" | "discarded";
  voyage_id: string | null;
  round: number;
  provider: string | null;
  course: {
    debrief: string;
    overview: string;
    sectors: { id: string; title: string; goal: string }[];
    prospects: { id: string; title: string; purpose: string; sector?: string | null; buildsOn?: string[] }[];
    drops: string[];
    order: string[];
    expedition: { prospects: string[]; why: string } | null;
  } | null;
  facts: {
    expedition_id: string;
    set_out: string;
    returned: string;
    prospects: ({
      id: string;
      title: string;
      outcome: "landed";
      landed: string;
      shakedown: "passed" | "problems";
      overruled: { finding: string; note: string }[];
      notes: number;
    } | {
      id: string;
      title: string;
      outcome: "put_back";
      note: string;
    })[];
    splits: { from: string; sighted: string; title: string }[];
    tokens: { provider: string; input: number; output: number }[];
  } | null;
  notes: string[];
  findings: string[];
  unrecorded: boolean;
  ended: string | null;
  stale: string | null;
  dead: boolean;
  debrief_due: string | null;
  counts: { sighted: number; changed: number; dropped: number; expedition: number };
};
export type ShipView = Row & { formation: { id: string; name: string; vessels: { hull: string; count: number; role: string }[] } };
export type SurveyView = {
  status: "none" | "in_flight" | "charted" | "rejected" | "adrift";
  voyage_id: string | null;
  tasks: string[];
  overview_path: string | null;
  findings: string[];
  kind: "check" | "concerns" | null;
  reason: string | null;
  ship: string | null;
  stale: boolean;
  unrecorded: boolean;
  rejectionsInARow: number;
};
export type PlanetSurvey = SurveyView & { overview: string | null };
export type PlanetAction = "transfer" | "supply" | "survey";
export type Stop = { target_kind: "galaxy" | "system" | "planet" | "moon"; target_id: string; task_id: string | null; note: string; since: string };
export type TrafficAction = "stop_traffic" | "resume_traffic";
export type PlanetState = {
  planetId: string; streamId: string; moons: { assigned: number; settled: number };
  holdsCargo: boolean; cargoUnits: number; cargoReady: boolean; delivered: boolean;
  waitingOn: { stream: string; reason: string }[]; supplyDue: boolean;
  reconciling: { taskId: string; files: number } | null;
  adrift: { voyageId: string; reason: string; to: "hq" | "planet" } | null;
  stopped: Stop | null;
  survey: SurveyView;
  tasksFrom: "survey" | "hand";
  territory: string[];
  line: string;
};
export type HqView = { delivered: number; streams: number };
export type CargoLore = { stream_id: string; label: string; description: string; manufacturer?: string; designation?: string };
export type PlanetRow = Row & {
  moons: Row[]; stage?: number | null; blocked?: string | null; state?: PlanetState; actions?: PlanetAction[];
  survey?: PlanetSurvey;
  traffic_actions?: TrafficAction[];
  cargo_lore?: { outgoing: CargoLore | null; incoming: CargoLore[] };
};
export type VoyageView = Row & {
  owner: Owner | null; refuel_for: string | null;
  cargo: { id: string; label: string } | null;
  cargo_lore?: CargoLore[];
  ship: { name: string; faction: string; weight: string; formation_name: string } | null;
  direction?: "hq" | "planet" | null;
};

export type Snapshot = {
  cursor: number; repo: string; rung: string; ready_to_send: number;
  limits: { max_concurrent_ships: number; per_provider_max: Record<string, number>; in_flight: number };
  roles: { implement: string[]; review: string[]; plan: string[]; map: string[]; shakedown?: string[]; course?: string[] };
  planning?: { max_streams: number; max_prospects?: number };
  systems: (Row & {
    hq?: HqView; planets: PlanetRow[]; stopped?: Stop | null; traffic_actions?: TrafficAction[];
    map?: MapView; map_actions?: MapAction[]; hq_line?: string; waiting_on_fuel?: FuelWait | null;
    shakedown?: ShakedownView; landing?: LandingView; system_actions?: SystemAction[];
  })[];
  landing?: { via: "merge" | "pull_request"; branch: string; remote: string };
  frontier?: FrontierSnapshot; expedition?: ExpeditionSnapshot | null; frontier_actions?: string[];
  course?: CourseView; course_actions?: CourseAction[]; course_line?: string;
  stops?: Stop[]; traffic_actions?: TrafficAction[];
  voyages: VoyageView[];
  weights: string[];
  fleet: ShipView[]; pools: PoolView[]; decisions: Row[]; specs: SpecEntry[]; failures: Failure[];
};

/** One event row with its payload parsed (as the feed sends it). */
export type FeedEvent = {
  id: number; ts: string; kind: string;
  system_id?: string | null; planet_id?: string | null; moon_id?: string | null;
  voyage_id?: string | null; ship_id?: string | null; task_id?: string | null;
  assignment_id?: number | null; provider?: string | null; payload: Record<string, unknown>;
};

export type MoonDetail = {
  moon: Row; spec: string | null;
  voyages: VoyageView[]; stopped: Stop | null; traffic_actions: TrafficAction[];
  verdicts: Row[]; events: FeedEvent[]; decisions: Row[]; actions: Action[];
};
