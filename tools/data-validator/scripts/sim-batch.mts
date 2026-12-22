// PROJECT V — `sim:batch` runner (PV-2 Data).
//
// Runs N full matches through @pv/match-runner, bundles every round into the SimRun contract, and
// feeds it to `sim:validate` (pv-validate-sim) for a batch report comparing the simulator against
// the real VCT baselines. Use this to snapshot the engine's behaviour and to measure PV-3 / PV-4
// improvements (e.g. the timeExpired-rate fix) against a fixed baseline.
//
// Run (tsx resolves the workspace TS packages via relative imports):
//   npx tsx tools/data-validator/scripts/sim-batch.mts --matches 20
//   (root wiring, owned by the root-config owner:  "sim:batch": "tsx tools/data-validator/scripts/sim-batch.mts")
//
// Options:
//   --matches N        number of matches to simulate (default 20); seeds are seedStart..seedStart+N-1
//   --seed-start S     first seed (default 1) — deterministic per seed (DECISION-010)
//   --map NAME         map (default Ascent)
//   --mid-control      turn mid control on (MatchConfig.midControl; default off): the "on" arm of its measurement
//   --geometry own     simulate on the named map's own geometry (zone graph, roadmap, sight table);
//                      default: every map is simulated on Ascent's geometry (MatchConfig.geometry)
//   --ult-orbs         ultimate-orb pickup on (MatchConfig.ultOrbs; default off): orbs from the map's
//                      objects.json credit one ult point each (positions zone-level, verified:false)
//   --max-rounds R     safety cap on rounds per match passed to runMatch (default: engine default 60)
//   --out FILE         SimRun bundle path (default reports/sim-batch-run.json)
//   --report PREFIX    report path prefix for sim:validate (default reports/sim-batch)
//   --era ERA          baseline era for sim:validate: "all" (default) | "patch>=9"
//   --compare FILE     a prior report JSON (e.g. docs/research/SIM_BASELINE_2026-11-18.json) to diff
//                      against — the report gains Δ-vs-baseline + improved/worsened columns
//   --no-validate      only write the SimRun bundle + print the summary; skip sim:validate
//   --sight-table T    node-to-node sight table (MatchConfig.sightTable): "art" (default, <map>.vis.json)
//                      or "pawn" (<map>.vis-pawn.json, three-mesh-bvh on the in-game collision mesh)
//   --workers N        play matches on N worker threads (default: min(2, cores/2), at least 1 — kept small for shared machines; 1 = in-process).
//                      Every match is a pure function of its seed and the results are consumed in
//                      match order, so the bundle and the report are byte-identical for any N.
//   --python BIN       Python interpreter for sim:validate (default: $PYTHON or python3)
//   (env) PV_ENGINE_ESTIMATES=0   engine reads raw dataset attributes instead of the estimated spread
//                      (ON by default since the PV9 ESTIMATES re-gate — docs/handoff/vct-flow.md §4.8;
//                      =0 is byte-identical to the pre-promotion default). PV_ATTR_ESTIMATES=0 goes
//                      further and loads the raw dataset for the UI/career too.
//   --tuning JSON      MatchConfig.tuning for every match (pre-match engine options, e.g. '{"damageCarryover":0.5}')
//   --sound            sound detail on (SimConfig.soundDetail: landings off drops, gunfire masking)
//   --gaze             gaze model on (SimConfig.gaze: turn-rate gaze, peek points, Fitts aim time)
//   --no-buy-phase     players start where the match sets them (no buy-phase movement)
//   --plant-tactics    plant spots, post-plant and retake plans (MatchConfig.plantTactics, off by default)
//   --map-aware-retake post-plant guard pre-aim scales with the site's retake geometry
//                      (MatchConfig.mapAwareRetake, off by default; needs --gaze --plant-tactics)
//   --drawn-weapon     knife / gun in hand decides run speed; contact mid-draw owes equip time
//                      (MatchConfig.drawnWeapon, ON by default since the recalibration — the bare flag
//                      is a no-op). With a JSON value it overrides parameters: --drawn-weapon '{"marginMs":1200}'
//   --no-drawn-weapon  one run speed for all (drawnWeapon=false, the pre-recalibration path)
//   --style            per-player movement style on, every part (now the default; flag is a no-op)
//   --no-style         every player moves the executor's one way (no per-player movement style)
//   --style-off LIST   switch parts of the movement style off: lanes,spacing,routes,checks,lurk
//   --weapon-modes     catalogue run-and-gun + Classic burst on (now the default; flag is a no-op)
//   --no-weapon-modes  the six v1.2 guns duel as before (no run-and-gun, no alt-fire)
//   --abilities        agent abilities on (default off — as the desktop game plays today)
//   --ability-mechanics  ability mechanics on (MatchConfig.abilityMechanics; needs --abilities)
//   --no-humanity      player humanity off (playerHumanity=false, the pre-recalibration path)
//   --humanity         player humanity (MatchConfig.playerHumanity; ON by default since the
//                      recalibration — the bare flag is a no-op): per-player,
//                      per-agent tendencies — agent mastery degrades cast quality, shot reliance
//                      drives dry peeks, low composure adds pressure noise (docs/handoff/player-humanity.md)
//   --information      information layer on (MatchConfig.informationLayer; default off)
//   --eco-stack        eco-defence pre-contact stack on (MatchConfig.ecoDefenseStack; default off)
//   --eco-utility      eco utility realism on (MatchConfig.ecoUtility; default off; ability-mechanics only):
//                      on a no-utility round a zero-price ability is held to its free allotment
//   --flash-combat     flash-combat decoupling on (MatchConfig.flashCombat; default off; ability-mechanics
//                      only): the experienced blind is continuized by the pop geometry (view angle +
//                      distance), so a flashed duel is not a near-certain loss (docs/handoff/abilities2.md §9)
//   --eco-close-hold   eco close hold on (MatchConfig.ecoCloseHold; default off): a defender holding a
//                      way in before the plant with a short-range gun (shotgun/SMG/sidearm) pulls its
//                      angle inside the gun's full-damage range
//   --no-wall-sight    wall-aware LoS OFF (MatchConfig.wallSight=false): the pre-fix node-snap path
//   --wall-sight       wall-aware LoS ON (now the default; flag is explicit)
//   --utility-intel    IGL utility-intel hypothesis on (MatchConfig.utilityIntel; default off):
//                      reads skill sounds/footsteps/sight into an explicit per-site headcount
//                      hypothesis and steers the pre-plant attack call toward the thin site
//   --no-igl-utility   the legacy weighted opening call (iglUtility=false, the pre-recalibration path)
//   --igl-utility      IGL utility-based opening call (MatchConfig.iglUtility; ON by default since the
//                      recalibration — the bare flag is a no-op):
//                      softmax over playbook prior + belief expected win + mastery − risk, eco/force
//                      choose pick play vs stack-rush, opponent style learned from what players saw
//   --saver-hunt       force attack post-plant saver hunt ON (MatchConfig.saverHunt): 1-2 guns
//                      leave the spike to dig out a hidden saver when a retake is read as abandoned.
//                      Unset, the engine defaults it ON for own geometry and OFF on Ascent.
//   --no-saver-hunt    force saver hunt OFF (the pre-gate behaviour on every map)
//   --forward-holds    forward defensive holds on (MatchConfig.forwardHolds; default off): a subset
//                      of defenders start on a forward off-site angle (open-aim) instead of stacking
//                      on the site, chosen per round by role / economy / count / opponent
//   --post-kill-reacquire  after a kill the killer must swing onto a new target before it threatens it
//                      (MatchConfig.postKillReacquire; perception + Fitts flick over the real angle), so one
//                      gun can't win several 1v1s in successive ticks and a trader gets the jump. Default off.
//   --comp-tactics     comp-/map-aware tactics on (MatchConfig.compTactics; default off): the attack's
//                      full-buy site choice is tilted by the map's cited plant-site prior, and each
//                      team's comp utility budget tilts its mid/split + fake weights (comp-tactics.ts)
//   --comp-a LIST      field this comp (agent slugs, comma-separated) for team A instead of ASCENT_COMP
//   --comp-b LIST      field this comp for team B (use with --comp-tactics to see comp sensitivity)
//   --comp-select      per-map comp choice (MatchConfig.compSelection; ON by default since the PV9
//                      re-gate — the bare flag is a no-op): each team without --comp-a/b picks its
//                      five agents from the map's proven comps and its players' pools (comp-select.ts;
//                      mastery x meta, IGL softmax, per seed)
//   --no-comp-select   per-map comp choice off (compSelection=false): the fixed ASCENT_COMP (the
//                      pre-promotion path, byte-identical to the old default)
//   --teams-only       print the paired teams' first-five combat skills as JSON and exit (the
//                      roster check in tests/test_sim_batch_runner.py uses it)
//   --mirror           both teams league-average players (every attribute and trait at the
//                      fallback 0.6) instead of real rosters. Every batch before 2026-11-23 ran this
//                      way by accident (team ids were read as `t.id`, which game-data does not have),
//                      so use --mirror to reproduce those older numbers.
//
// Teams: real game-data rosters (`simulatableTeamRefs`, 46 teams), paired in a fixed order —
// match i plays teams[2i mod n] vs teams[2i+1 mod n]. The MatchConfig is otherwise what the desktop
// Match Day sends with default options (no tuning, abilities off, opponent memory on).
//
// Report-only engine metrics (engine-metrics.mts: first kill, flawless, force buys, round duration,
// site arrival spread, path diversity, body overlap, crowd counters, outcome by strength gap) are
// written next to the report as <report>.engine.json and appended to <report>.md. They are never
// judged and never change the exit code. The same summary rides in the bundle (`engine`) so the
// harness can list the positional ones (arrival spread, route diversity, body overlap) as rows of
// the report next to the play metrics it computes from the events (first-kill time, flawless
// rounds, round duration, plant-to-end, 3 s trades, clutches, post-plant by man-advantage, KAST,
// kills by role — docs/VALIDATION_BASELINES.md §"Report-only play metrics").
//
// Exit codes: 0 all judged metrics pass · 1 a judged metric fails · 2 usage error · 3 the Python
// environment for sim:validate is broken — checked BEFORE the batch is simulated, so a missing or
// broken interpreter costs a second, not the whole run (use --no-validate to skip validation).
//
// Players are side-named (atk1..atk5 / def1..def5) by the round simulator, so the per-round roster
// is constant; buyTiers come from the match-runner's per-team BuyDecision for the round's attacker.

import { spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { rosterSkills, runMatch, simulatableTeamRefs, type MatchConfig, type TeamRef, type TeamSlot } from "../../../packages/match-runner/src/index.ts";
import { ASCENT_COMP } from "../../../packages/match-runner/src/abilities.ts";
import { getAgent } from "../../../packages/game-data/src/index.ts";
// @ts-expect-error — plain .mjs helper shared with sim-validate.mjs (no type declarations)
import { checkPythonEnv, formatEnvError, resolvePython, ENV_ERROR_EXIT } from "./python-env.mjs";
import { toSimGameEvents } from "../../../packages/round-simulator/src/index.ts";
import { EngineMetrics, renderEngineMetrics } from "./engine-metrics.mts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const TOOL_DIR = resolve(SCRIPT_DIR, "..");       // tools/data-validator
const REPO_ROOT = resolve(TOOL_DIR, "..", "..");  // repo root

type Args = Record<string, string | boolean>;
function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else out[key] = argv[++i];
  }
  return out;
}

function resolvePath(p: string): string {
  return isAbsolute(p) ? p : join(REPO_ROOT, p);
}

/** Constant per-round roster: the round simulator names players by side (atk1..5 / def1..5). */
function rosterFor(): Record<string, "attack" | "defense"> {
  const r: Record<string, "attack" | "defense"> = {};
  for (let i = 1; i <= 5; i++) { r[`atk${i}`] = "attack"; r[`def${i}`] = "defense"; }
  return r;
}

/**
 * Role of every sim player this round. The match-runner fields one fixed comp for both teams
 * (ASCENT_COMP, by roster slot), so atkN / defN plays the N-th agent of it; the role is the
 * agent's (game-data agents catalog). Feeds the per-role K/D metric.
 */
function rolesFor(): Record<string, string> {
  const r: Record<string, string> = {};
  ASCENT_COMP.forEach((agent, i) => {
    const role = getAgent(agent)?.role?.toLowerCase();
    if (role) { r[`atk${i + 1}`] = role; r[`def${i + 1}`] = role; }
  });
  return r;
}

/**
 * The teams a batch plays. Real rosters by default; `mirror` gives two ids game-data does not know,
 * which the match-runner plays with league-average players (the pre-2026-11-23 batch condition).
 */
function batchTeams(mirror: boolean): TeamRef[] {
  // The id is the literal string the old batches' `${undefined}` produced: the match id
  // ("undefined-vs-undefined") seeds every round, so --mirror reproduces those runs exactly.
  if (mirror) return [{ id: "undefined", name: "Mirror A" }, { id: "undefined", name: "Mirror B" }];
  const teams = simulatableTeamRefs();
  if (teams.length < 2) throw new Error("sim:batch: game-data has fewer than two simulatable teams");
  return teams;
}

/** Site letter (A/B/C) a zone id belongs to by prefix; mid/other/null → null. Report-only. */
function siteOfZone(zone: string | null | undefined): "A" | "B" | "C" | null {
  if (!zone) return null;
  const s = String(zone);
  if (s.startsWith("a-")) return "A";
  if (s.startsWith("b-")) return "B";
  if (s.startsWith("c-")) return "C";
  return null;
}

/** The site label of the defence's last pre-plant rotation (report-only); null if it never rotated. */
function lastRotationSite(rotations: ReadonlyArray<{ site: string | null }> | undefined): string | null {
  if (!rotations || rotations.length === 0) return null;
  return rotations[rotations.length - 1]!.site;
}

/** Mean combat skill of a team's first five (what the round fields). */
function strengthOf(team: TeamRef): number {
  const five = rosterSkills(team.id, 5);
  const vals = five.flatMap((s) => Object.values(s) as number[]);
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

/**
 * Real rosters must actually reach the engine: if every player of every team comes out at the
 * league-average fallback, the team ids are not being resolved (the pre-2026-11-23 bug). Fail loudly.
 */
function assertRealRosters(teams: readonly TeamRef[]): void {
  const values = new Set<number>();
  for (const t of teams) for (const s of rosterSkills(t.id, 5)) for (const v of Object.values(s) as number[]) values.add(v);
  if (values.size <= 1) throw new Error(`sim:batch: real-roster mode but every rating is ${[...values][0]} — team ids are not resolving to rosters`);
}

type MatchResult = ReturnType<typeof runMatch>;

/**
 * Play `configs` and yield the results in config order. With workers > 1 the matches run on a
 * worker_threads pool (sim-batch-worker.mts); a match depends only on its MatchConfig, and results
 * are handed out strictly in order, so the caller sees exactly what an in-process loop would.
 */
async function* playInOrder(configs: readonly MatchConfig[], workers: number): AsyncGenerator<MatchResult> {
  if (workers <= 1 || configs.length <= 1) { for (const c of configs) yield runMatch(c); return; }
  type Slot = { promise: Promise<MatchResult>; resolve: (m: MatchResult) => void; reject: (e: Error) => void };
  const slots: Slot[] = configs.map(() => {
    let resolve!: Slot["resolve"], reject!: Slot["reject"];
    const promise = new Promise<MatchResult>((res, rej) => { resolve = res; reject = rej; });
    promise.catch(() => undefined); // surfaced when awaited in order
    return { promise, resolve, reject };
  });
  let next = 0;
  const pool: Worker[] = [];
  const feed = (w: Worker): void => {
    if (next >= configs.length) return;
    const i = next++;
    w.postMessage({ i, config: configs[i] });
  };
  for (let k = 0; k < Math.min(workers, configs.length); k++) {
    const w = new Worker(new URL("./sim-batch-worker.mjs", import.meta.url));
    w.on("message", (msg: { i: number; m?: MatchResult; error?: string }) => {
      if (msg.error !== undefined) slots[msg.i]!.reject(new Error(`match ${msg.i}: ${msg.error}`));
      else slots[msg.i]!.resolve(msg.m!);
      feed(w);
    });
    w.on("error", (e) => { for (const s of slots) s.reject(e); });
    pool.push(w);
    feed(w);
  }
  try {
    for (let i = 0; i < slots.length; i++) {
      const m = await slots[i]!.promise;
      slots[i]!.promise = Promise.resolve(undefined as never); // drop the reference once consumed
      yield m;
    }
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const matches = Number(args["matches"] ?? 20);
  const seedStart = Number(args["seed-start"] ?? 1);
  const map = String(args["map"] ?? "Ascent");
  const ownGeometry = String(args["geometry"] ?? "") === "own";
  if (args["geometry"] !== undefined && !ownGeometry) { console.error('sim:batch: --geometry takes "own"'); process.exit(2); }
  const maxRounds = args["max-rounds"] !== undefined ? Number(args["max-rounds"]) : undefined;
  const outPath = resolvePath(String(args["out"] ?? "reports/sim-batch-run.json"));
  const reportPrefix = resolvePath(String(args["report"] ?? "reports/sim-batch"));
  const era = String(args["era"] ?? "all");
  const comparePath = args["compare"] !== undefined ? resolvePath(String(args["compare"])) : undefined;
  const doValidate = args["no-validate"] !== true;
  const enableAbilities = args["abilities"] === true; // --abilities: run with agent abilities on (PV-3)
  const playerHumanity = args["no-humanity"] !== true; // default on; --no-humanity turns it off
  const mirror = args["mirror"] === true;
  // --belief-beta B --belief-tau T: the teams' round-win belief curve (economy option; default sim fit).
  // --economy '{"ecoSidearms":true}': any other economy options (JSON), merged under the belief flags.
  const economyJson = args["economy"] !== undefined ? JSON.parse(String(args["economy"])) as Record<string, unknown> : {};
  const economy = args["belief-beta"] !== undefined || args["economy"] !== undefined
    ? { ...economyJson, ...(args["belief-beta"] !== undefined ? { winBelief: { beta: Number(args["belief-beta"]), tauCredits: Number(args["belief-tau"] ?? 10000) } } : {}) } : undefined;
  const tuning = typeof args["tuning"] === "string" ? JSON.parse(args["tuning"]) : undefined;

  if (!Number.isFinite(matches) || matches < 1) { console.error("sim:batch: --matches must be >= 1"); process.exit(2); }
  if (outPath === `${reportPrefix}.json`) {
    console.error(`sim:batch: --out and --report would both write ${outPath}; choose distinct paths`); process.exit(2);
  }

  // Fail early: a batch takes minutes, the validator's environment check a fraction of a second.
  if (doValidate && args["teams-only"] !== true) {
    const pyEnv = checkPythonEnv(resolvePython(typeof args["python"] === "string" ? args["python"] : undefined), TOOL_DIR);
    if (!pyEnv.ok) { console.error(formatEnvError(pyEnv, "sim:batch")); console.error("  (--no-validate writes the bundle and the engine metrics without the Python report.)"); process.exit(ENV_ERROR_EXIT); }
  }

  const teams = batchTeams(mirror);
  if (!mirror) assertRealRosters(teams);
  if (args["teams-only"] === true) {
    process.stdout.write(JSON.stringify({ mirror, teams: teams.map((t) => ({ id: t.id, name: t.name, firstFive: rosterSkills(t.id, 5) })) }) + "\n");
    return;
  }
  const rosters = mirror ? "league-average mirror" : `real rosters (${teams.length} teams)`;
  const pairFor = (i: number): [TeamRef, TeamRef] =>
    [teams[(2 * i) % teams.length]!, teams[(2 * i + 1) % teams.length]!];

  const roles = rolesFor();
  const rounds: unknown[] = [];
  const reasonCounts: Record<string, number> = {};
  let attackRoundWins = 0, totalRounds = 0, pistolRounds = 0, pistolAttackWins = 0, otMatches = 0;
  const metrics = new EngineMetrics();

  // --comp-a / --comp-b: field a non-default comp (agent slugs, comma-separated) for A / B. Lets a
  // batch measure comp sensitivity (same seeds, different comp). Omitted → the fixed ASCENT_COMP.
  const parseComp = (k: string): readonly string[] | undefined =>
    typeof args[k] === "string" ? String(args[k]).split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  const compA = parseComp("comp-a");
  const compB = parseComp("comp-b");
  const comps = compA || compB ? { ...(compA ? { A: compA } : {}), ...(compB ? { B: compB } : {}) } : undefined;

  console.error(`sim:batch: simulating ${matches} match(es) on ${map}${ownGeometry ? " (its own geometry)" : map.toLowerCase() === "ascent" ? "" : " (on Ascent's geometry)"}, seeds ${seedStart}..${seedStart + matches - 1}, ${rosters}${enableAbilities ? ", abilities on" : ""}${playerHumanity ? "" : ", humanity off"}${args["ability-mechanics"] === true ? ", ability mechanics" : ""}`);
  const t0 = Date.now();
  const configFor = (i: number): MatchConfig => {
    const [teamA, teamB] = pairFor(i);
    return { teamA, teamB, map, seed: seedStart + i, collectStats: true, boxScore: true, ...(args["gaze"] === true ? { gaze: true } : {}), ...(args["mid-control"] === true ? { midControl: true } : {}), ...(args["plant-tactics"] === true ? { plantTactics: true } : {}), ...(args["map-aware-retake"] === true ? { mapAwareRetake: true } : {}), ...(args["no-drawn-weapon"] === true ? { drawnWeapon: false } : args["drawn-weapon"] === true ? { drawnWeapon: true } : typeof args["drawn-weapon"] === "string" ? { drawnWeapon: JSON.parse(args["drawn-weapon"] as string) } : {}), ...(args["sound"] === true ? { soundDetail: true } : {}), ...(args["no-buy-phase"] === true ? { buyPhase: false } : {}), ...(args["style"] === true ? { movementStyle: true } : args["no-style"] === true ? { movementStyle: false } : args["style-off"] ? { movementStyle: Object.fromEntries(String(args["style-off"]).split(",").map((k) => [k.trim(), false])) } : {}), ...(tuning ? { tuning } : {}), ...(maxRounds ? { maxRounds } : {}), ...(enableAbilities ? { enableAbilities: true } : {}), ...(playerHumanity ? {} : { playerHumanity: false }), ...(args["ult-orbs"] === true ? { ultOrbs: true } : {}), ...(ownGeometry ? { geometry: "own" as const } : {}), ...(economy ? { economy } : {}), ...(args["no-weapon-modes"] === true ? { weaponModes: false } : args["weapon-modes"] === true ? { weaponModes: true } : {}), ...(args["information"] === true ? { informationLayer: true } : {}), ...(args["eco-stack"] === true ? { ecoDefenseStack: true } : {}), ...(args["eco-close-hold"] === true ? { ecoCloseHold: true } : {}), ...(args["eco-utility"] === true ? { ecoUtility: true } : {}), ...(args["flash-combat"] === true ? { flashCombat: true } : {}), ...(args["no-wall-sight"] === true ? { wallSight: false } : args["wall-sight"] === true ? { wallSight: true } : {}), ...(args["attack-preaim"] === true ? { attackPreaim: true } : {}), ...(args["entry-trade"] === true ? { entryTrade: true } : {}), ...(args["post-kill-reacquire"] === true ? { postKillReacquire: true } : {}), ...(args["saver-hunt"] === true ? { saverHunt: true } : args["no-saver-hunt"] === true ? { saverHunt: false } : {}), ...(args["forward-holds"] === true ? { forwardHolds: true } : {}), ...(args["utility-intel"] === true ? { utilityIntel: true } : {}), ...(args["comp-tactics"] === true ? { compTactics: true } : {}), ...(args["ability-mechanics"] === true ? { abilityMechanics: true } : {}), ...(comps ? { comps } : {}), ...(args["no-igl-utility"] === true ? { iglUtility: false } : args["igl-utility"] === true ? { iglUtility: true } : {}), ...(typeof args["sight-table"] === "string" ? { sightTable: args["sight-table"] as "art" | "pawn" } : {}), ...(args["no-comp-select"] === true ? { compSelection: false } : args["comp-select"] === true ? { compSelection: true } : {}) };
  };
  const workersArg = args["workers"] !== undefined ? Number(args["workers"]) : Math.min(2, Math.max(1, Math.floor(availableParallelism() / 2)));
  if (!Number.isInteger(workersArg) || workersArg < 1) { console.error("sim:batch: --workers must be an integer >= 1"); process.exit(2); }
  const configs = Array.from({ length: matches }, (_, i) => configFor(i));
  console.error(`sim:batch: ${Math.min(workersArg, matches)} worker(s)`);
  let i = -1;
  for await (const m of playInOrder(configs, workersArg)) {
    i++;
    const [teamA, teamB] = pairFor(i);
    if (m.wentToOvertime) otMatches++;
    metrics.addMatch(m.boxScore); // report-only per-player box-score distributions
    const strength = { A: strengthOf(teamA), B: strengthOf(teamB) };
    for (const r of m.rounds) {
      const atk: TeamSlot = r.attacker;
      const def: TeamSlot = atk === "A" ? "B" : "A";
      metrics.add({ record: r, attackStrength: strength[atk], defenseStrength: strength[def] });
      rounds.push({
        roundNumber: r.roundNumber,
        map,
        roster: rosterFor(),
        roles,
        match: i,
        // Which team (slot A/B) plays each side this round: the map-flow metrics (momentum, streaks,
        // comebacks, half/map scores) follow teams across the side switch. Report-only.
        teams: { attack: atk, defense: def },
        // VCT buy tiers from the team loadout value (eco < 5000, semi 5000–20000, full >= 20000;
        // pistol rounds stay "pistol"), the definition the real economy-matchup table uses.
        buyTiers: { attack: r.buys[atk].vctTier, defense: r.buys[def].vctTier },
        // The team's own call (pistol / full / half / force / eco / bonus) and what it bought.
        plans: { attack: r.buys[atk].tier, defense: r.buys[def].tier },
        econ: {
          attack: { value: r.buys[atk].loadoutValue, bank: r.buys[atk].players.reduce((s, b) => s + b.creditsAfter, 0), drops: r.buys[atk].drops, pickups: r.pickups.filter((p) => p.team === atk).length, roundPickups: r.events.filter((e) => (e.kind as string) === "weaponPickup" && String(e.actor).startsWith("atk")).length },
          defense: { value: r.buys[def].loadoutValue, bank: r.buys[def].players.reduce((s, b) => s + b.creditsAfter, 0), drops: r.buys[def].drops, pickups: r.pickups.filter((p) => p.team === def).length, roundPickups: r.events.filter((e) => (e.kind as string) === "weaponPickup" && String(e.actor).startsWith("def")).length },
        },
        events: toSimGameEvents({ events: r.events, winner: r.winnerSide, reason: r.reason } as never),
        // Mid control (report-only): each side's decision and own estimate, the attack's call, and the true record.
        ...(r.mid || r.decisions.plans[atk]?.mid || r.decisions.plans[def]?.mid ? { mid: {
          call: r.decisions.plans[atk]?.opening ?? null,
          attack: r.decisions.plans[atk]?.mid ?? null,
          defense: r.decisions.plans[def]?.mid ?? null,
          truth: r.mid ? { final: r.mid.final, heldMs: r.mid.heldMs, firstHeld: r.mid.firstHeld } : null,
        } } : {}),
        // Tactical plan (report-only, never judged): the IGL's opening call and final strategy for each
        // side, the attack's objective site, its fake show, and the defence's final pre-plant rotation.
        // Feeds the comp/map diversity analysis (site-selection, execution-type and rotation entropy).
        // Derived from decisions.plans only — it does NOT change the simulation.
        tactics: {
          attack: {
            opening: r.decisions.plans[atk]?.opening ?? null,
            strategy: r.decisions.plans[atk]?.strategy ?? null,
            site: siteOfZone(r.decisions.plans[atk]?.objective ?? null),
            feint: r.decisions.plans[atk]?.feint ?? null,
            showers: r.decisions.plans[atk]?.showers ?? null,
          },
          defense: {
            opening: r.decisions.plans[def]?.opening ?? null,
            strategy: r.decisions.plans[def]?.strategy ?? null,
            shownSite: r.decisions.plans[def]?.shownSite ?? null,
            // Pre-plant rotations: how many times the defence re-committed bodies, and where it last
            // sent them. (The initial 2-1-2 placement is geometry-derived; see engine `defenderStarts`.)
            rotations: r.decisions.plans[def]?.rotations?.length ?? 0,
            lastRotationSite: lastRotationSite(r.decisions.plans[def]?.rotations),
            retake: r.decisions.plans[def]?.retake?.approach ?? null,
          },
        },
      });
      totalRounds++;
      reasonCounts[r.reason] = (reasonCounts[r.reason] ?? 0) + 1;
      if (r.winnerSide === "attack") attackRoundWins++;
      if (r.phase === "pistol") { pistolRounds++; if (r.winnerSide === "attack") pistolAttackWins++; }
    }
  }
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  const engine = metrics.report();

  const bundle = {
    meta: {
      synthetic: true,
      label: `sim-batch ${matches} matches (seeds ${seedStart}..${seedStart + matches - 1}, ${map}, ${rosters}${enableAbilities ? ", abilities on" : ""}${playerHumanity ? "" : ", humanity off"}${args["ability-mechanics"] === true ? ", ability mechanics" : ""}${tuning ? `, tuning ${JSON.stringify(tuning)}` : ""}${args["gaze"] === true ? ", gaze model" : ""}${args["sound"] === true ? ", sound detail" : ""}${args["no-buy-phase"] === true ? ", no buy phase" : ""}${args["style"] === true ? ", movement style" : ""}${args["no-style"] === true ? ", no movement style" : ""}${args["style-off"] ? `, style off: ${args["style-off"]}` : ""})`,
      rounds: rounds.length, matches, map, seedStart,
      generatedAt: new Date().toISOString(),
    },
    // Engine-measured summary (positional metrics need the simulator's own stats, not the events).
    engine,
    rounds,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(bundle));

  // Stdout summary (easy to paste into a baseline snapshot).
  const pct = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) + "%" : "n/a");
  console.error(`\nsim:batch summary (${matches} matches, ${totalRounds} rounds, ${otMatches} to OT, ${elapsed}s)`);
  console.error(`  attack round win rate : ${pct(attackRoundWins, totalRounds)}  (${attackRoundWins}/${totalRounds})`);
  console.error(`  pistol attack win rate: ${pct(pistolAttackWins, pistolRounds)}  (${pistolAttackWins}/${pistolRounds})`);
  console.error(`  round-end reasons     :`);
  for (const [k, v] of Object.entries(reasonCounts).sort((a, b) => b[1] - a[1])) {
    console.error(`     ${k.padEnd(16)} ${v}  (${pct(v, totalRounds)})`);
  }
  console.error(`  wrote SimRun bundle   : ${outPath.replace(REPO_ROOT + "/", "")}`);

  const engineMd = renderEngineMetrics(engine);
  mkdirSync(dirname(reportPrefix), { recursive: true });
  writeFileSync(`${reportPrefix}.engine.json`, JSON.stringify(engine, null, 2));
  console.error(engineMd);
  const appendEngine = () => { if (existsSync(`${reportPrefix}.md`)) appendFileSync(`${reportPrefix}.md`, engineMd); };

  if (!doValidate) return;
  console.error(`\nsim:batch: running sim:validate (era=${era}${comparePath ? `, compare=${comparePath.replace(REPO_ROOT + "/", "")}` : ""}) ...`);
  const res = spawnSync("node", [join(TOOL_DIR, "scripts", "sim-validate.mjs"),
    "--logs", outPath, "--era", era, "--out", reportPrefix, "--stdout",
    ...(typeof args["python"] === "string" ? ["--python", args["python"]] : []),
    ...(comparePath ? ["--compare", comparePath] : [])], { cwd: REPO_ROOT, stdio: "inherit" });
  appendEngine();
  process.exit(res.status ?? 1);
}

main().catch((e) => { console.error("sim:batch failed:", e); process.exit(1); });
