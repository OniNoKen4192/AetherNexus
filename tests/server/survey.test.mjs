// survey.send: a survey ship charts a planet's moons. What passes the plan check is written down (uncommitted) and
// assigned; what does not is rejected with nothing written. Sending again is the reply to every survey decision.
import { test } from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { worldWithStreams, landMoon } from "../fixtures/waterfall.mjs";
import { chart, scriptSurvey, surveyReply, surveySpec } from "../fixtures/survey.mjs";
import { idleShip } from "../fixtures/world.mjs";
import { append, rowToEvent } from "../../dist/db/events.js";
import { rebuild, dumpProjections } from "../../dist/db/rebuild.js";
import { openGalaxy } from "../../dist/server/galaxy.js";
import { Refusal } from "../../dist/server/errors.js";
import { createFakeAdapter } from "../../dist/providers/fake/index.js";
import { sendSurvey, surveyRefusal, parkStaleSurvey, recallStaleSurvey } from "../../dist/server/commands/survey.js";
import { answerQuestion } from "../../dist/server/commands/answer.js";
import { amendPlanet, assignMoon } from "../../dist/server/commands/assign.js";
import { planetActions, planetState } from "../../dist/server/commands/planets.js";
import { sendDelivery } from "../../dist/server/commands/delivery.js";
import { sendSupplies, sendTransfer } from "../../dist/server/commands/transfer.js";
import { resumeTraffic, stopTraffic } from "../../dist/server/commands/traffic.js";
import { pendingTreeDecision } from "../../dist/server/commands/decision.js";
import { parseSpec } from "../../dist/validate/spec.js";

const A = { id: "a", survey: true, moons: [] };
const world = (streams = [A], patch) => worldWithStreams(streams, patch);
const two = [{ id: "a.01" }, { id: "a.02", deps: ["a.01"] }];
const maxId = (w) => w.g.db.get("events.maxId").id;
const since = (w, id) => w.g.db.all("events.since", { id }).map(rowToEvent);
const kinds = (w, id = 0) => since(w, id).map((e) => e.kind).filter((k) => k !== "voyage.event");
const pending = (w) => w.g.db.all("decisions.pending");
const planVoyages = (w, stream = "a") => w.g.db.all("voyages.planByPlanet", { planet_id: w.planetOf(stream) });
const moonsOf = (w, stream = "a") => w.g.db.all("moons.byPlanet", { planet_id: w.planetOf(stream) }).filter((m) => m.task_id !== null);
const untracked = (w) => w.git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean);
const exists = (w, rel) => fs.existsSync(path.join(w.dir, rel));
const specRel = (id) => `.nexus/specs/${id}.md`;
const overviewRel = (w, stream = "a") => `.nexus/plans/${w.systemId}-${stream}.md`;
function finish(w) {
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before, "rebuild leaves the projections byte-equal");
  w.cleanup();
}
const refused = (re) => (e) => e instanceof Refusal && re.test(e.message);
/** Wrap the world's fake adapter: `seen` collects every plan job it is given. */
function watch(w) {
  const real = w.g.adapters.fake; const seen = [];
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { if (job.role === "plan") seen.push({ job, ctx }); return real.dispatch(job, ctx); } };
  return seen;
}
const reading = (w, provider, used) => append(w.g.db, { kind: "fuel.reading", provider, payload: { window: "five_hour", used, source: "reported" } });
const windowPools = (c) => { c.providers.fake.pool = { kind: "window", reserve_floor: 0.2 }; c.providers.spare = { adapter: "fake", pool: { kind: "window", reserve_floor: 0.2 } }; };

// ---- a survey that passes ----

test("a survey charts a planet", async () => {
  const w = await world(); chart(w, "a", two);
  const head = w.g.git.headSha(); const start = maxId(w);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([r.outcome, r.tasks, r.overviewPath, r.flew], ["charted", ["a.01", "a.02"], overviewRel(w), true]);

  // files: on disk, uncommitted, HEAD unmoved
  for (const rel of [specRel("a.01"), specRel("a.02"), overviewRel(w)]) assert.ok(exists(w, rel), rel);
  assert.equal(w.g.git.headSha(), head);
  assert.deepEqual(untracked(w).sort(), [`?? ${overviewRel(w)}`, `?? ${specRel("a.01")}`, `?? ${specRel("a.02")}`].sort());
  assert.match(fs.readFileSync(path.join(w.dir, overviewRel(w)), "utf8"), /^# Survey of stream a\n\n2 tasks for stream a\.\n$/);
  for (const id of ["a.01", "a.02"]) assert.match(fs.readFileSync(path.join(w.dir, specRel(id)), "utf8"), new RegExp(`^- \\*\\*Parent plan\\*\\*: ${overviewRel(w).replaceAll(".", "\\.")}$`, "m"));

  // the log, in order
  const k = kinds(w, start);
  assert.deepEqual(k.slice(0, 4), ["ship.commissioned", "voyage.launched", "voyage.returned", "ship.released"]);
  const rest = k.slice(4).filter((x) => x !== "moon.discovered");
  assert.deepEqual(rest, ["tree.written", "moon.assigned", "moon.assigned", "planet.surveyed"]);
  const events = since(w, start);
  assert.deepEqual(events.find((e) => e.kind === "tree.written").payload.paths.sort(), [overviewRel(w), specRel("a.01"), specRel("a.02")].sort());
  assert.deepEqual(events.filter((e) => e.kind === "moon.assigned").map((e) => e.payload.task_id), ["a.01", "a.02"]);
  const surveyed = events.find((e) => e.kind === "planet.surveyed");
  assert.deepEqual(surveyed.payload, { voyage_id: r.voyageId, tasks: ["a.01", "a.02"], overview_path: overviewRel(w) });

  // the moons carry what the specs say
  const [m1, m2] = moonsOf(w);
  assert.deepEqual([m1.task_id, m1.status, m1.spec_path, JSON.parse(m1.touch), JSON.parse(m1.depends_on), m1.tier], ["a.01", "emitted", specRel("a.01"), ["src/a/a.01.js"], [], ""]);
  assert.deepEqual([m2.task_id, JSON.parse(m2.depends_on)], ["a.02", ["a.01"]]);

  // the ship, the voyage, the planet
  const v = w.g.db.get("voyages.byId", { id: r.voyageId }); const ship = w.g.db.get("ships.byId", { id: v.ship_id });
  assert.deepEqual([v.status, v.role, ship.job, ship.status], ["docked", "plan", "survey", "idle"]);
  assert.equal(planetState(w.g, w.planetOf("a")).line, "0 of 2 moons settled");
  assert.deepEqual(planetActions(w.g, w.planetOf("a")), []);
  assert.deepEqual(pending(w), []);

  // the pipeline takes it from here unchanged
  const landed = await landMoon(w, "a.01");
  assert.equal(landed.moonStatus, "merged");
  finish(w);
});

test("a delivery in flight on another planet during the survey is not asked about the new files", async () => {
  const w = await world([A, { id: "b", moons: [{ id: "B1" }] }]); chart(w, "a", two);
  // make B1's delivery outlast the survey
  const script = path.join(w.scriptsDir, "w-B1.json"); const b1 = JSON.parse(fs.readFileSync(script, "utf8"));
  b1.steps[0].delay_ms = 400; fs.writeFileSync(script, JSON.stringify(b1));
  const delivery = sendDelivery(w.g, { taskId: "B1" }); await sleep(60);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "charted");
  const d = await delivery;
  assert.equal(d.moonStatus, "audited");
  assert.equal(pendingTreeDecision(w.g, "B1"), undefined); assert.deepEqual(pending(w), []);
  finish(w);
});

test("a charted task in restricted space is assigned and parked with its restricted decision; the planet is still surveyed", async () => {
  const w = await world([A], (c) => { c.routing.attention = { billing: ["src/a/billing/**"] }; });
  chart(w, "a", [{ id: "a.01" }, { id: "a.02", touch: ["src/a/billing/invoice.js"] }]);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "charted");
  const [m1, m2] = moonsOf(w);
  assert.deepEqual([m1.status, m2.status], ["emitted", "adrift"]);
  assert.deepEqual(pending(w).map((d) => [d.kind, d.target_id]), [["restricted", "a.02"]]);
  finish(w);
});

// ---- refusals (design §4.1) ----

test("refused: an unknown planet, a barren planet, a planet with no territory", async () => {
  const w = await world([A, { id: "h", territory: [], moons: [] }]); chart(w, "a", two);
  const start = maxId(w);
  await assert.rejects(sendSurvey(w.g, { planetId: "nope" }), refused(/planet 'nope' does not exist/));
  const barren = w.g.db.all("planets.bySystem", { system_id: w.systemId }).find((p) => p.body_status === "barren");
  await assert.rejects(sendSurvey(w.g, { planetId: barren.id }), refused(/has no stream assigned/));
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("h") }), refused(/has no territory — a survey needs one \(nexus planet amend --territory\)/));
  assert.equal(maxId(w), start, "nothing was appended");
  finish(w);
});

test("refused: a planet with a moon assigned, and a planet that has been surveyed, whatever happened to its moons since", async () => {
  const w = await world([A, { id: "b", survey: true, moons: [{ id: "B1" }] }]); chart(w, "a", two); chart(w, "b", [{ id: "b.01" }]);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("b") }), refused(/already has moons assigned \(B1\)/));
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const start = maxId(w);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), refused(/has been surveyed — its tasks are a\.01, a\.02/));
  assert.equal(maxId(w), start);
  assert.equal(surveyRefusal(w.g, w.planetOf("a")), `planet ${w.g.db.get("planets.byId", { id: w.planetOf("a") }).name} has been surveyed — its tasks are a.01, a.02`);
  finish(w);
});

test("refused: dependencies that have not arrived, and supplies that are due", async () => {
  const w = await world([{ id: "a", moons: [{ id: "A1" }] }, { id: "b", survey: true, dependsOn: ["a"], moons: [] }]); chart(w, "b", [{ id: "b.01" }]);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("b") }), refused(/the dependencies of planet \S+ have not arrived: stream a/));
  await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("a") });
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("b") }), refused(/is waiting for supplies from Fleet HQ/));
  assert.equal(planVoyages(w, "b").length, 0);
  sendSupplies(w.g, { planetId: w.planetOf("b") });
  const seen = watch(w);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("b") });
  assert.equal(r.outcome, "charted");
  // the ship read the planet's own checkout, which holds what stream a delivered
  assert.ok(fs.existsSync(path.join(seen[0].ctx.cwd, "src", "a", "A1.js")));
  finish(w);
});

test("refused: a task id or a spec file that already starts with the stream's prefix", async () => {
  const w = await world([A, { id: "b", moons: [{ id: "a.07", writes: [{ path: "src/b/x.js", content: "x\n" }] }] }]); chart(w, "a", two);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), refused(/task 'a\.07' already exists — a survey of stream a would chart ids that start with 'a\.'/));
  finish(w);
  const v = await world(); chart(v, "a", two);
  fs.mkdirSync(path.join(v.dir, ".nexus", "specs"), { recursive: true }); fs.writeFileSync(path.join(v.dir, ".nexus", "specs", "A.99.md"), "left over\n");
  const start = maxId(v);
  await assert.rejects(sendSurvey(v.g, { planetId: v.planetOf("a") }), refused(/'\.nexus\/specs\/A\.99\.md' already exists in the tasks folder/));
  assert.equal(maxId(v), start);
  finish(v);
});

test("a stream nested under another by a dot does not block the survey of the outer one; a numbered leftover still does", async () => {
  const w = await world([A, { id: "a.b", moons: [{ id: "a.b.01", writes: [{ path: "src/ab/x.js", content: "x\n" }] }] }]); chart(w, "a", two);
  assert.equal(surveyRefusal(w.g, w.planetOf("a")), null);
  assert.equal((await sendSurvey(w.g, { planetId: w.planetOf("a") })).outcome, "charted");
  finish(w);
  const v = await world(); chart(v, "a", two);
  fs.mkdirSync(path.join(v.dir, ".nexus", "specs"), { recursive: true });
  fs.writeFileSync(path.join(v.dir, ".nexus", "specs", "a.b.01.md"), "another stream's\n");
  assert.equal(surveyRefusal(v.g, v.planetOf("a")), null);
  fs.writeFileSync(path.join(v.dir, ".nexus", "specs", "a.01-FIX1.md"), "left over\n");
  assert.match(surveyRefusal(v.g, v.planetOf("a")), /'\.nexus\/specs\/a\.01-FIX1\.md' already exists in the tasks folder/);
  finish(v);
});

test("refused before the flight: the overview file is already there; with the file gone the survey charts", async () => {
  const w = await world(); chart(w, "a", two);
  const abs = path.join(w.dir, overviewRel(w));
  fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, "someone else's notes\n");
  const start = maxId(w);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), refused(/'\.nexus\/plans\/[^']+-a\.md' already exists — a survey of stream a would write its overview there: move or delete that file first/));
  assert.equal(maxId(w), start, "no ship flew");
  assert.equal(fs.readFileSync(abs, "utf8"), "someone else's notes\n");
  fs.rmSync(abs);
  assert.equal((await sendSurvey(w.g, { planetId: w.planetOf("a") })).outcome, "charted");
  finish(w);
});

test("refused under a ground stop, even with override", async () => {
  const w = await world(); chart(w, "a", two);
  stopTraffic(w.g, { target: "planet", id: w.planetOf("a") });
  const start = maxId(w);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a"), override: true }), (e) => e instanceof Refusal && e.message.startsWith("ground stop on planet") && e.details.stop.target_kind === "planet");
  assert.equal(maxId(w), start);
  resumeTraffic(w.g, { target: "planet", id: w.planetOf("a") });
  assert.equal((await sendSurvey(w.g, { planetId: w.planetOf("a") })).outcome, "charted");
  finish(w);
});

// ---- the prompt ----

test("the prompt carries the mission, territory, dependencies with their missions, the cap, the tiers, the exclusions and the template", async () => {
  const w = await world([{ id: "a", moons: [{ id: "A1" }] }, { id: "b", survey: true, dependsOn: ["a"], territory: ["src/b/**", "docs/b/**"], moons: [] }], (c) => {
    c.planning = { max_tasks: 7 }; c.routing.security_routed = ["src/auth.ts"]; c.routing.do_not_touch = [".env"];
  });
  chart(w, "b", [{ id: "b.01" }]);
  await landMoon(w, "A1"); sendTransfer(w.g, { planetId: w.planetOf("a") }); sendSupplies(w.g, { planetId: w.planetOf("b") });
  amendPlanet(w.g, { planetId: w.planetOf("b"), mission: "Build the cache.\nKeep it small." });
  const seen = watch(w);
  await sendSurvey(w.g, { planetId: w.planetOf("b") });
  const { job, ctx } = seen[0];
  assert.equal(job.prompt.split("\n")[0], "SURVEY OF STREAM: b");
  assert.deepEqual([job.role, job.specPath, job.specText, job.round, ctx.touch], ["plan", "", "", 1, []]);
  for (const part of ["Build the cache.\nKeep it small.", "- src/b/**\n- docs/b/**", "- a: a", "At most 7 tasks", "this project has no tiers", "- src/auth.ts", "- .env", "- .nexus/specs", "- .nexus/plans",
    "=== SPEC b.01 ===", "# TASK: <short-slug>", "## Report Format", "SURVEY: CONCERNS"]) assert.ok(job.prompt.includes(part), part);
  assert.ok(!/\{\{\w+\}\}/.test(job.prompt), "no placeholder is left");
  assert.ok(!job.prompt.includes("Your last survey was rejected"));
  finish(w);
});

test("the prompt names the galaxy's acceptance runner and regression guard", async () => {
  const w = await world([A], (c) => { c.commands.test = "python -m pytest"; c.commands.acceptance_runner = "python -m pytest"; });
  chart(w, "a", two);
  const seen = watch(w);
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const prompt = seen[0].job.prompt;
  assert.ok(prompt.includes("A task's acceptance command is `python -m pytest` followed by that task's test file."));
  assert.ok(prompt.includes("The regression guard is `python -m pytest`."));
  assert.ok(!/\{\{\w+\}\}/.test(prompt), "no placeholder is left");
  finish(w);
});

test("the prompt prefixes the galaxy's acceptance runner and regression guard", async () => {
  const w = await world([A], (c) => {
    c.commands.test = "python -m pytest"; c.commands.acceptance_runner = "python -m pytest"; c.project.command_prefix = "cd app &&";
  });
  chart(w, "a", two);
  const seen = watch(w);
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const prompt = seen[0].job.prompt;
  assert.ok(prompt.includes("A task's acceptance command is `cd app && python -m pytest` followed by that task's test file."));
  assert.ok(prompt.includes("The regression guard is `cd app && python -m pytest`."));
  assert.ok(!/\{\{\w+\}\}/.test(prompt), "no placeholder is left");
  finish(w);
});

test("the prompt's spec template names the nexus config", async () => {
  const w = await world(); chart(w, "a", two);
  const seen = watch(w);
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const prompt = seen[0].job.prompt;
  assert.ok(prompt.includes(".nexus/config.json"));
  assert.ok(!prompt.includes(".lanes/config.json"));
  assert.ok(!/\{\{\w+\}\}/.test(prompt), "no placeholder is left");
  finish(w);
});

test("the prompt uses the galaxy handle's commands", async () => {
  const w = await world(); chart(w, "a", two);
  w.g.config.commands.test = "make check";
  const seen = watch(w);
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const prompt = seen[0].job.prompt;
  assert.ok(prompt.includes("The regression guard is `make check`."));
  assert.ok(!/\{\{\w+\}\}/.test(prompt), "no placeholder is left");
  finish(w);
});

test("with tiers configured the prompt names them, and the ship flies the provider's first tier", async () => {
  const w = await world([A], (c) => { c.providers.fake.tiers = ["sol", "luna"]; c.providers.fake.models = { sol: "m-sol", luna: "m-luna" }; });
  chart(w, "a", [{ id: "a.01", hint: "luna" }]);
  const seen = watch(w);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "charted");
  assert.ok(seen[0].job.prompt.includes("one of `sol`, `luna`"));
  assert.equal(seen[0].job.model, "m-sol"); assert.equal(w.g.db.get("voyages.byId", { id: r.voyageId }).model, "m-sol");
  assert.equal(moonsOf(w)[0].tier, "luna");
  finish(w);
});

// ---- rejections (design §6.1) ----

const badReply = (w) => scriptSurvey(w, "a", surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01", { touch: ["docs/outside.md"] }) }, { taskId: "a.02", text: surveySpec("a.02", { drop: ["report"] }) }] }));

test("a failed check writes nothing, assigns nothing and says why", async () => {
  const w = await world(); badReply(w);
  const start = maxId(w);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual(r, { outcome: "rejected", voyageId: r.voyageId, kind: "check", decision: false,
    findings: ["a.02: no Report Format", "a.01: 'docs/outside.md' is outside the territory of stream a"] });
  assert.deepEqual(kinds(w, start), ["ship.commissioned", "voyage.launched", "voyage.returned", "ship.released", "survey.rejected"]);
  assert.deepEqual(untracked(w), [], "no file was written"); assert.deepEqual(moonsOf(w), []);
  const v = w.g.db.get("voyages.byId", { id: r.voyageId });
  assert.equal(v.status, "docked", "the ship did its job; what it brought is not usable");
  assert.equal(w.g.db.get("ships.byId", { id: v.ship_id }).status, "idle");
  assert.deepEqual(pending(w), []);
  assert.equal(planetState(w.g, w.planetOf("a")).line, "survey rejected: a.02: no Report Format");
  assert.deepEqual(planetActions(w.g, w.planetOf("a")), ["survey"]);
  finish(w);
});

test("the second survey's prompt carries the findings; a second check rejection in a row opens survey_rejected; sending again is the reply", async () => {
  const w = await world(); badReply(w);
  const seen = watch(w);
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const second = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(seen[1].job.round, 2);
  assert.ok(seen[1].job.prompt.includes("Your last survey was rejected for:\n- a.02: no Report Format\n- a.01: 'docs/outside.md' is outside the territory of stream a"));
  assert.deepEqual([second.outcome, second.decision], ["rejected", true]);
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["survey_rejected", "planet", w.planetOf("a")]);
  assert.match(decision.reasoning, /^two surveys of planet \S+ in a row were turned away at the plan check: a\.02: no Report Format; a\.01: .*Sending a survey again is the reply\.$/);
  assert.deepEqual(planetActions(w.g, w.planetOf("a")), ["survey"], "sending again is still on offer");

  chart(w, "a", two);
  const start = maxId(w);
  const third = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(third.outcome, "charted");
  const first3 = since(w, start).filter((e) => e.kind !== "voyage.event").slice(0, 2);
  assert.deepEqual(first3.map((e) => e.kind), ["decision.resolved", "voyage.launched"], "resolved in the launch transaction (the idle survey ship is reused)");
  assert.deepEqual([first3[0].payload.decision_id, first3[0].payload.outcome], [decision.id, "resent"]);
  assert.deepEqual(pending(w), []);
  finish(w);
});

test("no status line, and a reply cut short, are check rejections", async () => {
  const w = await world();
  scriptSurvey(w, "a", "I looked around and it all seems fine.\n");
  const none = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([none.outcome, none.kind, none.findings], ["rejected", "check", ["no status line"]]);
  const whole = surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01") }] });
  scriptSurvey(w, "a", whole.slice(0, whole.lastIndexOf("=== END SPEC ===")));
  const cut = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual(cut.findings, ["spec block a.01 has no end marker (the reply was cut short)", "the survey charted no task"]);
  assert.deepEqual(untracked(w), []);
  finish(w);
});

test("concerns open territory_concern at once and write nothing, whatever else the reply holds; amend, then survey again, charts the planet", async () => {
  const w = await world();
  scriptSurvey(w, "a", surveyReply({ status: "CONCERNS", specs: [{ taskId: "a.01", text: surveySpec("a.01") }], concerns: "The mission needs src/shared/api.js.\n\nIt is outside the territory." }));
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual(r, { outcome: "rejected", voyageId: r.voyageId, kind: "concerns", decision: true, findings: ["The mission needs src/shared/api.js.", "It is outside the territory."] });
  assert.deepEqual(untracked(w), []); assert.deepEqual(moonsOf(w), []);
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["territory_concern", "planet", w.planetOf("a")]);
  assert.match(decision.reasoning, /came back with concerns — the mission does not fit the territory: The mission needs src\/shared\/api\.js\.; It is outside the territory\.\. Amend the planet/);
  assert.equal(planetState(w.g, w.planetOf("a")).line, "survey raised concerns: The mission needs src/shared/api.js.");

  amendPlanet(w.g, { planetId: w.planetOf("a"), territory: ["src/a/**", "src/shared/**"] });
  const seen = watch(w);
  chart(w, "a", [{ id: "a.01", touch: ["src/shared/api.js"] }]);
  const again = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(again.outcome, "charted"); assert.deepEqual(pending(w), []);
  assert.ok(seen[0].job.prompt.includes("- src/shared/**"));
  assert.ok(!seen[0].job.prompt.includes("Your last survey was rejected"), "concerns are not check findings");
  finish(w);
});

// ---- a charted reply that also says something under CONCERNS (review finding 5) ----

test("a reply that charts and also raises concerns is charted, and what it said is kept with the survey", async () => {
  const w = await world();
  scriptSurvey(w, "a", surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01") }], concerns: "src/a/old.js looks unused.\n\n  The mission says nothing about it.  " }));
  const notes = ["src/a/old.js looks unused.", "The mission says nothing about it."];
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([r.outcome, r.tasks, r.notes], ["charted", ["a.01"], notes]);
  assert.deepEqual(pending(w), []);
  const surveyed = since(w, 0).find((e) => e.kind === "planet.surveyed");
  assert.deepEqual(surveyed.payload.notes, notes);
  const state = planetState(w.g, w.planetOf("a"));
  assert.deepEqual([state.survey.status, state.survey.findings], ["charted", notes]);
  // asked again, the recorded survey answers with the same notes
  assert.deepEqual((await sendSurvey(w.g, { planetId: w.planetOf("a") }).catch((e) => e)) instanceof Refusal, true);
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before);
  finish(w);
});

// ---- taking the tasks in hand (review finding 4) ----

test("amending a planet to by-hand resolves its survey decision and the planet stops reading as rejected", async () => {
  const w = await world();
  scriptSurvey(w, "a", surveyReply({ status: "CONCERNS", specs: [], concerns: "The mission needs src/shared/api.js." }));
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const [decision] = pending(w);
  assert.equal(decision.kind, "territory_concern");
  const from = maxId(w);
  amendPlanet(w.g, { planetId: w.planetOf("a"), tasksFrom: "hand" });
  assert.deepEqual(kinds(w, from), ["planet.amended", "decision.resolved"]);
  assert.deepEqual(pending(w), []);
  const row = w.g.db.get("decisions.byId", { id: decision.id });
  assert.deepEqual([row.status, row.outcome], ["resolved", "by_hand"]);
  const state = planetState(w.g, w.planetOf("a"));
  assert.deepEqual([state.line, state.survey.status, state.tasksFrom], ["no moons assigned", "none", "hand"]);
  // back to a survey: the planet is ready for one, not still "rejected"
  amendPlanet(w.g, { planetId: w.planetOf("a"), tasksFrom: "survey" });
  assert.equal(planetState(w.g, w.planetOf("a")).line, "ready for survey");
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before);
  finish(w);
});

test("an amend that keeps the planet on surveys leaves its decision standing", async () => {
  const w = await world();
  scriptSurvey(w, "a", surveyReply({ status: "CONCERNS", specs: [], concerns: "The mission needs src/shared/api.js." }));
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  amendPlanet(w.g, { planetId: w.planetOf("a"), mission: "A smaller mission." });
  assert.equal(pending(w).length, 1);
  assert.match(planetState(w.g, w.planetOf("a")).line, /^survey raised concerns: /);
  finish(w);
});

test("amending to by-hand supersedes an adrift survey ship, releases it and resolves its decision", async () => {
  const w = await world();
  fs.writeFileSync(path.join(w.scriptsDir, "survey-a.json"), JSON.stringify({ name: "survey-a", role: "plan", steps: [{ crash: "socket hang up" }] }));
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "adrift");
  const from = maxId(w);
  amendPlanet(w.g, { planetId: w.planetOf("a"), tasksFrom: "hand" });
  assert.deepEqual(kinds(w, from), ["planet.amended", "voyage.superseded", "ship.released", "decision.resolved"]);
  assert.deepEqual(pending(w), []);
  const [voyage] = planVoyages(w);
  assert.equal(voyage.status, "superseded");
  assert.equal(w.g.db.get("ships.byId", { id: voyage.ship_id }).status, "idle");
  assert.equal(planetState(w.g, w.planetOf("a")).line, "no moons assigned");
  const before = dumpProjections(w.g.db); rebuild(w.g.db); assert.equal(dumpProjections(w.g.db), before);
  finish(w);
});

// ---- the limiter (design §4.1) ----

test("held at low and at dry; override flies it; no refuel is ever taken", async () => {
  const w = await world([A], (c) => { windowPools(c); c.providers.fake.pool.refuel = { provider: "spare", models: { terra: "m-cheap" }, min_wait_minutes: 0 }; });
  chart(w, "a", two);
  reading(w, "fake", 0.9);
  const start = maxId(w);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), (e) => e instanceof Refusal && /^planet \S+ is waiting on fake fuel \(low\)/.test(e.message)
    && e.details.provider === "fake" && e.details.reason === "low" && e.details.can_refuel === null);
  assert.equal(maxId(w), start, "a held survey writes nothing");
  append(w.g.db, { kind: "fuel.exhausted", provider: "fake", payload: { until: new Date(w.g.now() + 600_000).toISOString(), voyage_id: "x" } });
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), refused(/is waiting on fake fuel \(dry\), resets /));
  assert.equal(planVoyages(w).length, 0);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a"), override: true });
  assert.equal(r.outcome, "charted");
  assert.ok(!kinds(w).includes("limiter.refuelled"));
  assert.equal(w.g.db.get("voyages.byId", { id: r.voyageId }).provider, "fake");
  finish(w);
});

test("a held survey is rerouted down roles.plan", async () => {
  const w = await world([A], (c) => { windowPools(c); c.roles.plan = ["fake", "spare"]; });
  w.g.adapters.spare = createFakeAdapter(w.scriptsDir, { id: "spare" });
  chart(w, "a", two);
  reading(w, "fake", 0.9); reading(w, "spare", 0.1);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "charted");
  assert.equal(w.g.db.get("voyages.byId", { id: r.voyageId }).provider, "spare");
  const rerouted = since(w, 0).find((e) => e.kind === "limiter.rerouted");
  assert.deepEqual([rerouted.planet_id, rerouted.moon_id, rerouted.payload], [w.planetOf("a"), null, { planet_id: w.planetOf("a"), from: "fake", to: "spare", reason: "low" }]);
  finish(w);
});

test("out of fuel, then sent again after the reset; a second wall hit in a row opens rate_limited on the planet", async () => {
  const w = await world();
  const wallScript = (name, extra = {}) => fs.writeFileSync(path.join(w.scriptsDir, `${name}.json`), JSON.stringify({ name, role: "plan", steps: [{ error: { classification: "rate_limited", message: "usage limit reached", resets_in_ms: 200 } }], ...extra }));
  wallScript("survey-a");
  const first = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([first.outcome, first.reason], ["out_of_fuel", "out_of_fuel"]);
  assert.deepEqual(pending(w), []); assert.deepEqual(moonsOf(w), []);
  assert.equal(planetState(w.g, w.planetOf("a")).line, "ready for survey");
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), refused(/is waiting on fake fuel \(dry\)/));
  const clock = w.g.now; w.g.now = () => clock() + 120_000;   // past the 60 s floor of the hold

  const second = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([second.outcome, second.reason], ["adrift", "rate_limited"]);
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind, decision.target_id], ["rate_limited", "planet", w.planetOf("a")]);
  assert.equal(planetState(w.g, w.planetOf("a")).line, "survey adrift: rate_limited");

  // sending again is the reply: the adrift voyage is superseded, its ship released, the decision resolved
  w.g.now = () => clock() + 400_000;
  chart(w, "a", two);
  const start = maxId(w);
  const third = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(third.outcome, "charted");
  assert.deepEqual(kinds(w, start).slice(0, 5), ["voyage.superseded", "ship.released", "decision.resolved", "ship.commissioned", "voyage.launched"]);
  assert.equal(w.g.db.get("voyages.byId", { id: second.voyageId }).status, "superseded");
  assert.deepEqual(pending(w), []);
  finish(w);
});

// ---- a survey ship in trouble (design §6.2) ----

test("a crash sets the survey ship adrift; sending again supersedes it and resolves the decision", async () => {
  const w = await world();
  fs.writeFileSync(path.join(w.scriptsDir, "survey-a.json"), JSON.stringify({ name: "survey-a", role: "plan", steps: [{ crash: "socket hang up" }] }));
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.deepEqual([r.outcome, r.reason], ["adrift", "backend_failure"]);
  const [decision] = pending(w);
  assert.deepEqual([decision.kind, decision.target_kind], ["adrift", "planet"]);
  assert.equal(planetState(w.g, w.planetOf("a")).line, "survey adrift: backend_failure");
  assert.deepEqual(untracked(w), []);
  chart(w, "a", two);
  const again = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(again.outcome, "charted");
  assert.equal(w.g.db.get("voyages.byId", { id: r.voyageId }).status, "superseded");
  assert.deepEqual(pending(w), []);
  assert.equal(w.g.db.all("ships.all").filter((s) => s.status !== "idle").length, 0);
  finish(w);
});

test("a recalled survey records nothing and leaves the planet ready", async () => {
  const w = await world();
  scriptSurvey(w, "a", surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01") }] }));
  const script = path.join(w.scriptsDir, "survey-a.json"); const s = JSON.parse(fs.readFileSync(script, "utf8")); s.steps[0].delay_ms = 2000; fs.writeFileSync(script, JSON.stringify(s));
  const flying = sendSurvey(w.g, { planetId: w.planetOf("a"), recallPollMs: 20 }); await sleep(80);
  assert.equal(planetState(w.g, w.planetOf("a")).survey.status, "in_flight");
  stopTraffic(w.g, { target: "planet", id: w.planetOf("a") });
  const r = await flying;
  assert.deepEqual([r.outcome, r.reason], ["recalled", "recalled"]);
  assert.deepEqual(pending(w), []); assert.deepEqual(untracked(w), []); assert.deepEqual(moonsOf(w), []);
  resumeTraffic(w.g, { target: "planet", id: w.planetOf("a") });
  assert.equal(planetState(w.g, w.planetOf("a")).line, "ready for survey");
  finish(w);
});

// ---- the main tree (design §6.3) ----

/** The world's fake adapter, with a stray file dropped into the main tree during every plan flight. */
function strayDuringSurvey(w) {
  const real = w.g.adapters.fake;
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { if (job.role === "plan") fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n"); return real.dispatch(job, ctx); } };
}

test("a main-tree change during the flight holds the reply; mine records it", async () => {
  const w = await world(); chart(w, "a", two); strayDuringSurvey(w);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "tree_question");
  const [decision] = pending(w);
  assert.deepEqual([decision.id, decision.kind, decision.target_kind, decision.target_id], [r.decisionId, "main_tree_changed", "planet", w.planetOf("a")]);
  assert.ok(!exists(w, specRel("a.01"))); assert.deepEqual(moonsOf(w), []);
  assert.deepEqual(planetActions(w.g, w.planetOf("a")), [], "the planet offers no action while the question is open");
  assert.equal(planetState(w.g, w.planetOf("a")).line, "survey returned: answer the main-tree question first");
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), refused(new RegExp(`unanswered main-tree question \\(decision ${decision.id}\\)`)));
  assert.equal(planVoyages(w).length, 1);

  const answered = answerQuestion(w.g, { decisionId: decision.id, answer: "mine" });
  assert.deepEqual([answered.moonStatus, answered.parked, answered.survey.outcome, answered.survey.tasks], [null, false, "charted", ["a.01", "a.02"]]);
  assert.ok(exists(w, specRel("a.01"))); assert.equal(moonsOf(w).length, 2); assert.deepEqual(pending(w), []);
  assert.equal(planVoyages(w).length, 1, "no second flight");
  finish(w);
});

test("not mine discards the reply as a check rejection", async () => {
  const w = await world(); chart(w, "a", two); strayDuringSurvey(w);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  const start = maxId(w);
  const answered = answerQuestion(w.g, { decisionId: r.decisionId, answer: "not_mine" });
  assert.deepEqual(answered.survey, { outcome: "rejected", voyageId: r.voyageId, kind: "check", findings: ["main tree changed during the survey"], decision: false });
  assert.deepEqual(kinds(w, start), ["survey.rejected", "decision.resolved"]);
  assert.deepEqual(pending(w), []); assert.deepEqual(moonsOf(w), []); assert.ok(!exists(w, specRel("a.01")));
  assert.equal(planetState(w.g, w.planetOf("a")).line, "survey rejected: main tree changed during the survey");
  assert.throws(() => answerQuestion(w.g, { decisionId: r.decisionId, answer: "mine" }), refused(/only a pending decision can be answered/));
  finish(w);
});

test("answerQuestion still answers a moon's question as before", async () => {
  const w = await world([{ id: "b", moons: [{ id: "B1" }] }]);
  const real = w.g.adapters.fake;
  w.g.adapters.fake = { ...real, dispatch: (job, ctx) => { fs.writeFileSync(path.join(w.dir, "stray.txt"), "x\n"); return real.dispatch(job, ctx); } };
  await sendDelivery(w.g, { taskId: "B1" });
  const id = pendingTreeDecision(w.g, "B1").id;
  const answered = answerQuestion(w.g, { decisionId: id, answer: "mine" });
  assert.deepEqual([answered.moonStatus, answered.parked, answered.survey], ["audited", false, undefined]);
  assert.throws(() => answerQuestion(w.g, { decisionId: 9999, answer: "mine" }), refused(/no decision 9999/));
  finish(w);
});

// ---- Review Focus 1: the process flying a survey dies ----

/** A survey voyage left in flight by a process with this pid. */
function strandedSurvey(w, ownerPid) {
  const ship = idleShip(w.g.db, "fake", "survey", "standard"); const voyageId = `${ship.id}/a/plan/1`;
  append(w.g.db, { kind: "voyage.launched", system_id: w.systemId, planet_id: w.planetOf("a"), voyage_id: voyageId, ship_id: ship.id, provider: "fake",
    payload: { role: "plan", round: 1, provider: "fake", ship_id: ship.id, worktree: "wt", owner_pid: ownerPid } });
  return { voyageId, shipId: ship.id };
}
const DEAD_PID = 2 ** 22 + 12345;   // above any pid this machine hands out

test("a survey whose process died is set adrift by the next send, which then flies", async () => {
  const w = await world(); chart(w, "a", two);
  const dead = strandedSurvey(w, DEAD_PID);
  assert.equal(planetState(w.g, w.planetOf("a")).survey.stale, true);
  const start = maxId(w);
  const r = await sendSurvey(w.g, { planetId: w.planetOf("a") });
  assert.equal(r.outcome, "charted"); assert.notEqual(r.voyageId, dead.voyageId);
  assert.deepEqual(kinds(w, start).slice(0, 8), ["voyage.adrift", "ship.adrift", "decision.opened", "voyage.superseded", "ship.released", "decision.resolved", "ship.commissioned", "voyage.launched"]);
  const adrift = since(w, start).find((e) => e.kind === "voyage.adrift");
  assert.deepEqual([adrift.voyage_id, adrift.payload.reason], [dead.voyageId, "stale"]);
  assert.equal(w.g.db.get("voyages.byId", { id: dead.voyageId }).status, "superseded");
  assert.deepEqual(pending(w), []); assert.deepEqual(w.g.db.all("voyages.inFlight"), []);
  finish(w);
});

test("a live flight in another process is refused, not parked; parkStaleSurvey refuses it too", async () => {
  const w = await world(); chart(w, "a", two);
  const live = strandedSurvey(w, process.ppid);
  const start = maxId(w);
  await assert.rejects(sendSurvey(w.g, { planetId: w.planetOf("a") }), refused(new RegExp(`a survey of planet \\S+ is already in flight \\(${live.voyageId.replaceAll("/", "\\/")}\\)`)));
  assert.throws(() => parkStaleSurvey(w.g, { planetId: w.planetOf("a") }), refused(/is flying in a live process/));
  assert.equal(maxId(w), start);
  finish(w);
});

test("recallStaleSurvey ends a dead survey recalled under a stop, and only under a stop", async () => {
  const w = await world();
  const dead = strandedSurvey(w, DEAD_PID);
  assert.throws(() => recallStaleSurvey(w.g, { planetId: w.planetOf("a") }), refused(/no ground stop covers planet/));
  stopTraffic(w.g, { target: "system", id: w.systemId });
  const start = maxId(w);
  assert.deepEqual(recallStaleSurvey(w.g, { planetId: w.planetOf("a") }), { voyageId: dead.voyageId });
  assert.deepEqual(kinds(w, start), ["voyage.recalled", "ship.released"]);
  const recalled = since(w, start)[0];
  assert.deepEqual(recalled.payload, { stop: { target_kind: "system", target_id: w.systemId }, stale: true });
  assert.equal(w.g.db.get("ships.byId", { id: dead.shipId }).status, "idle"); assert.deepEqual(pending(w), []);
  assert.throws(() => recallStaleSurvey(w.g, { planetId: w.planetOf("a") }), refused(/has no survey in flight/));
  finish(w);
});

// ---- Review Focus 3: two senders at once ----

test("two senders, one survey", async () => {
  const w = await world();
  scriptSurvey(w, "a", surveyReply({ specs: [{ taskId: "a.01", text: surveySpec("a.01") }] }));
  const script = path.join(w.scriptsDir, "survey-a.json"); const s = JSON.parse(fs.readFileSync(script, "utf8")); s.steps[0].delay_ms = 300; fs.writeFileSync(script, JSON.stringify(s));
  const other = openGalaxy(w.dir, { scriptsDir: w.scriptsDir });
  try {
    const results = await Promise.allSettled([sendSurvey(w.g, { planetId: w.planetOf("a") }), sendSurvey(other, { planetId: w.planetOf("a") })]);
    const ok = results.filter((r) => r.status === "fulfilled"), no = results.filter((r) => r.status === "rejected");
    assert.equal(ok.length, 1); assert.equal(no.length, 1);
    assert.equal(ok[0].value.outcome, "charted");
    assert.ok(no[0].reason instanceof Refusal, String(no[0].reason)); assert.match(no[0].reason.message, /already in flight|has been surveyed|already has moons assigned/);
    assert.equal(planVoyages(w).length, 1, "one ship flew");
    assert.equal(since(w, 0).filter((e) => e.kind === "planet.surveyed").length, 1);
  } finally { other.close(); }
  finish(w);
});

test("a hand-assigned spec on a surveyed planet still works, and the surveyed specs parse as any spec does", async () => {
  const w = await world(); chart(w, "a", two);
  await sendSurvey(w.g, { planetId: w.planetOf("a") });
  for (const id of ["a.01", "a.02"]) assert.equal(parseSpec(fs.readFileSync(path.join(w.dir, specRel(id)), "utf8")).taskId, id);
  fs.writeFileSync(path.join(w.dir, ".nexus", "specs", "HAND.md"), surveySpec("x.01", { touch: ["src/a/hand.js"] }).replaceAll("x.01", "HAND"));
  assert.equal(assignMoon(w.g, { planetId: w.planetOf("a"), specPath: ".nexus/specs/HAND.md" }).taskId, "HAND");
  finish(w);
});
