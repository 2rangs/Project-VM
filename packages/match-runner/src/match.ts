/**
 * Match-level simulation (README §28, Handoff §17): extends the round loop to a full map.
 *
 *   pistol → first half → side swap after `roundsPerHalf` → second half → first to
 *   `roundsToWinRegulation` with a 2-round lead → overtime (win by `overtimeWinMargin`).
 *
 * Economy, loss-bonus ladder and ultimate points carry ACROSS rounds (see ./economy.ts);
 * credits reset at the half and each OT round. Decisions go through PV-3's
 * TeamDecisionPolicy for both sides (DECISION-004: policy input is a PolicyView — no
 * WorldState). Per-round RNG is derived from the match seed so the whole match is
 * deterministic (DECISION-010) yet rounds differ.
 */
import { ROUND_RULES } from "@pv/game-rules";
import {
  runMatchRound,
  deriveSeed,
  mulberry32,
  type TacticalTraits,
  toPv6ReplayFormat,
  type RoundEndReason,
  type SimEvent,
  type Pv6SimEventLog,
  type MatchRoundPlayer,
  type RoundAbilityLoadout,
  type MatchRoundTeam,
  type NavTraceEvent,
  type RoundStats,
  type EngagementRecord, type PlantRecord,
  type RoundCombatTally,
  type AttrHookParams,
} from "@pv/round-simulator";
import { computeBoxScore, type MatchBoxScore, type RoundInput, type RoundPlayer } from "./box-score.js";
import { lossBonusTierFor, type TeamEconomyState } from "@pv/economy-engine";
import {
  loadSpatial,
  loadTactics,
  loadWeapons,
  makeSpatialQuery,
  makeSimPolicies,
  toSimPolicies,
  NO_ABILITIES,
  loadUltOrbs,
  type SightTable,
} from "./setup.js";
import { loadAbilityCatalog, agentAbilityLoadout, effectFamiliesOf, agentRoleOf, chargedLoadout, ASCENT_COMP } from "./abilities.js";
import type { AbilityMechanicsTable } from "@pv/ability-engine";
import { mapSiteBias, compUtilityBudget, attackPlanWeights } from "./comp-tactics.js";
import { chooseComp, spikeCarrierSeat, type CompChoice, type CompChoiceTuning } from "./comp-select.js";
import {
  newTeamEconomy,
  decideTeamBuy,
  afterBuy,
  settleRound,
  saveWorth,
  postRoundPickups,
  floorAfterRound,
  halfReset,
  overtimeReset,
  ultCost,
  type TeamEconomy,
  type BuyDecision,
  type EconomyOptions,
  type Pickup,
  type PlayerContext,
  type TeamDecisionTraits,
} from "./economy.js";
import { getAbilityMechanics, getLineups } from "@pv/game-data";
import type { AbilityMechanicsData, UtilityAttributes } from "@pv/round-simulator";
import { applyRoundForm, rosterAgentMastery, rosterConsistency, rosterUtility, rosterHumanity, rosterInfoProfiles, rosterPlayerIds, rosterProfiles, rosterSkills, rosterTraits, type RosterPlayer, type RosterProfile } from "./teams.js";
import { shotProfileShift, pressureClutchPenalty, type PlayerHumanity } from "@pv/player-humanity";
import { CommsLedger, type InfoProfile } from "@pv/decision-engine";
import { resolveMidPlan, type PlayerProfile, type ResolvedMidSidePlan } from "@pv/shared-types";
import { MidControlTracker, OpponentModel, decideMidCall, defenderStartsFor, forwardHoldStarts, type MidControlRecord, type OpponentRead, type PlanSummary, type PolicyTuning, type RoundObservation, type SiteKey, type StrategyInputs } from "@pv/team-engine";
import { MAP_IDS, isMapId } from "@pv/spatial-engine";
import { toPolicyOrder, type TeamOrder } from "./orders.js";
// [series] per-team inputs + series metadata (additive; see ./team-inputs.ts)
import { applyTraitDelta, type RoundTeamInputs, type SeriesGameContext, type TeamMatchInputs } from "./team-inputs.js";
import { FORM_SIGMA_MAX } from "./teams.js";
import { DEFAULT_POLICY_TUNING } from "@pv/team-engine";

/** The map whose geometry a match is simulated on (see MatchConfig.geometry). */
export function geometryOf(config: Pick<MatchConfig, "map" | "geometry">): string {
  if (config.geometry !== "own") return "ascent";
  const id = config.map.trim().toLowerCase();
  if (!isMapId(id)) throw new Error(`MatchConfig.geometry "own": no spatial data for map "${config.map}" (available: ${MAP_IDS.join(", ")})`);
  return id;
}

/** Defender anchor spawns (mirror of the round-simulator's SYNTHETIC_DEFENSE_ANCHORS). */
const DEFENDER_SPAWNS = ["a-site", "a-site", "b-site", "b-site", "mid-courtyard"] as const;
/** Points cost a held ultimate is shown to the simulator with, so it is not cast this round. */
const HELD_ULT_COST = 99;
/** Per-slot agent + ability loadout for one comp (agent slugs → the five roster slots). */
function loadoutsForComp(agents: readonly string[]): Array<{ agent: string; abilities: ReturnType<typeof agentAbilityLoadout> }> {
  return agents.map((agent) => ({ agent, abilities: agentAbilityLoadout(agent) }));
}
/** Precomputed per-slot loadout for the fixed comp (the default both teams use). */
const COMP_LOADOUTS = loadoutsForComp(ASCENT_COMP);

export type TeamSlot = "A" | "B";
export type Side = "attack" | "defense";

export interface TeamRef {
  readonly id: string;
  readonly name: string;
}

/**
 * Pre-match engine options (all optional; omitted fields use the calibrated defaults). See
 * docs/STAT_OUTCOME_MATRIX.md for the formula each one feeds.
 */
export interface MatchTuning extends Partial<PolicyTuning>, CompChoiceTuning {
  /** Crossfire (Hick–Hyman) slope b in ms per bit. Default 60. */
  readonly crossfireMsPerBit?: number;
  /** Info half-life in ms. Default 2000. */
  readonly infoHalfLifeMs?: number;
  /** Round-form σ for a player with consistency 0. Default 0.08. */
  readonly formSigmaMax?: number;
  /** Attrition: share of duel damage a survivor carries into the next fight (0..1). Default 0.4 (round-simulator DEFAULT_CONFIG). */
  readonly damageCarryover?: number;
  /**
   * Multiplier on the time a shooter caught on the move needs before it fights like a set player
   * (combat-engine accuracy.stopMs with the gaze model: 260 ms from a run, 220 ms from a walk at movement skill 0.5; the legacy model 700 / 350).
   * Default 1. Larger = moving into a held angle costs more; Infinity = a mover never settles.
   */
  readonly movingStopScale?: number;
  /** Simulator peeker's-advantage constant (ms; round-simulator SimConfig.peekerAdvantageMs). Default 180. */
  readonly peekerAdvantageMs?: number;
  /**
   * Attribute hooks (round-simulator SimConfig.attrHooks; docs/STAT_OUTCOME_MATRIX.md "Attribute hooks"):
   * positioning, lurking, anchoring, utilityUsage, agentMastery, weaponControl, movement and the leg share
   * each drive one named term, zero for a 0.6 player. `true` = defaults; an object overrides coefficients.
   * Also fills the players' lurking / anchoring profile (team-engine lurker designation, throw hazard;
   * coefficients lurkSelectWeight / anchorHoldWeight). Default off.
   */
  readonly attrHooks?: boolean | Partial<AttrHookParams>;
  /** Half-defuse checkpoint (ms; SimConfig.defuseHalfwayMs). Default off. */
  readonly defuseHalfwayMs?: number;
  /**
   * Post-plant guard crosshair (SimConfig.guardCrosshairPost, gaze off): share of the peeker's advantage a
   * stationary attacker pays while the spike is down, before its crosshairPlacement term. 1 = off.
   * Default GUARD_CROSSHAIR_POST (0.55, the gaze model's post-plant floor; recalibrate 2026-12-07).
   */
  readonly guardCrosshairPost?: number;
  /** Ability-mechanics tunables (lineup Rasch difficulty, throw scatter, device hazard…; ability-engine mechanics.ts). */
  readonly abilityMechanics?: Partial<import("@pv/ability-engine").AbilityMechanicsTuning>;
}

/** Movement style with only the buy-phase script on (see MatchConfig.movementStyle). */
export const BUY_PHASE_ONLY_STYLE = { lanes: false, spacing: false, routes: false, checks: false, lurk: false } as const;

export interface MatchConfig {
  readonly teamA: TeamRef;
  readonly teamB: TeamRef;
  readonly map: string;
  /**
   * The geometry the match is simulated on.
   *  - "ascent" (default): Ascent's zone graph, roadmap and sight, whatever `map` says — `map`
   *    then only selects that map's mastery, scouting and records. The tactical layer (defender
   *    setups, smoke and aim targets, A/B sites) is written for Ascent.
   *  - "own": the map named in `map` — its own zone graph, navigation roadmap and, where it has
   *    one, its table of sight between real positions (else the zone sightline table). The engine
   *    RUNS on every map this way, but the tactical layer is still Ascent's: a zone id it names
   *    that the map lacks is skipped, a third site is never played, and some zones cannot be
   *    reached on some maps. For measurement (sim-batch --geometry own), not for the product yet.
   */
  readonly geometry?: "ascent" | "own";
  readonly seed: number;
  /** Safety cap on total rounds (OT can in principle run long). Default 60. */
  readonly maxRounds?: number;
  /**
   * Record per-tick perception (observation/belief) time series for PV-6's fog-of-war + belief
   * heatmap. Default false — off has no effect on determinism or performance. When on, each
   * round's `replay.meta.perception` is populated (round-simulator → toPv6ReplayFormat).
   */
  readonly recordPerception?: boolean;
  /**
   * Record every player's position on every tick (RoundResult.tracks → `move` events in each
   * round's replay). Passive: outcomes are identical with and without it. Default false.
   */
  readonly recordTracks?: boolean;
  /**
   * Collect report-only movement / crowd measurements per round (RoundRecord.stats, round-simulator
   * RoundStats) for the validator. Passive: outcomes are identical with and without it. Default false.
   */
  readonly collectStats?: boolean;
  /** Keep every duel's engagement record (RoundRecord.engagements; round-simulator traceCommands). Diagnostics; passive. */
  readonly traceEngagements?: boolean;
  /**
   * Compute the post-match player box score (MatchResult.boxScore) and keep each round's gunfire
   * tally (RoundRecord.combat → round-simulator collectBoxScore): K/D, KAST, ADR, headshot %, first
   * kills/deaths, multikills, clutches, trades and economy efficiency. Default false. Passive — the
   * tally only sums already-resolved duels (zero tick cost) and the box score is aggregated once
   * after the match, so outcomes are byte-identical with and without it.
   */
  readonly boxScore?: boolean;
  /**
   * Plant tactics (docs/ENGINE_TRUTH.md §12): the carrier chooses the plant spot (plant-spot.ts),
   * post-plant guards take posts by the spike's position, the retake reads the spike position, and
   * the teams' plant preference / post-plant / retake plans (teamInputs) are played. Default OFF
   * until it passes the real-roster gate: without it those team inputs are ignored. Where the spike
   * went down is recorded either way (RoundRecord.plant).
   */
  readonly plantTactics?: boolean;
  /** Record each ability's landing point in the replay (round-simulator SimConfig.abilityLanding) so
   *  the viewer draws utility where it sits. Output only; default off (byte-identical without it). */
  readonly abilityLanding?: boolean;
  /**
   * Map-aware retake execution (round-simulator SimConfig.mapAwareRetake, docs/handoff/
   * map-aware-retake.md): the post-plant guard's pre-aim advantage over the retaker's swing scales
   * with the site's measured retake geometry instead of a single Ascent-calibrated constant —
   * weaker retakes on short/covered geometry, stronger on open geometry. Requires gaze +
   * plantTactics. Default off; the bundle is byte-identical without it.
   */
  readonly mapAwareRetake?: boolean;
  /** Gaze model (round-simulator SimConfig.gaze; docs/ENGINE_TRUTH.md §8). Default off. */
  readonly gaze?: boolean;
  /**
   * Wall-aware line of sight (round-simulator SimConfig.wallSight): verify a positive sight against the
   * map geometry along the real eye-line, not just between the two snapped roadmap nodes, so a body
   * cannot see through a wall by snapping to the open node beside its cover. Committed data only
   * (nav + vis). Default OFF: the check is correct (wall shots 11.8%→0 on Ascent) but on the current
   * pre-fix-calibrated constants it shifts the engagement mix defense-ward past the Ascent gate, so it
   * ships behind this flag pending a recalibration pass. docs/handoff/pv7-wall-sight.md.
   */
  readonly wallSight?: boolean;
  /**
   * Node-to-node sight table (setup.ts SightTable): "pawn" reads `<map>.vis-pawn.json`, measured with
   * three-mesh-bvh against the in-game solid collision mesh, instead of the art-mesh `<map>.vis.json`
   * (OPEN_AIM_DEEP.md §1: 8 % (Ascent) to 51 % (Lotus) of the art table's visible pairs pass a wall).
   * Default "art" — byte-identical. docs/handoff/sim-perf.md.
   */
  readonly sightTable?: SightTable;
  /**
   * Drawn weapon (round-simulator SimConfig.drawnWeapon; docs/ENGINE_TRUTH.md §13): a runner holds the
   * knife while no enemy can reach it sooner than its gun takes to raise, and runs faster for it; a gun
   * up runs at its class's share of that speed; contact mid-draw owes the rest of the equip time.
   * `true` uses the default parameters, an object overrides them. Default ON since the recalibration
   * (docs/handoff/recalibrate.md); `false` turns it off (one run speed for all).
   */
  readonly drawnWeapon?: boolean | Partial<import("@pv/round-simulator").DrawnWeaponParams>;
  /**
   * Map-sense pre-aim (round-simulator SimConfig.attackPreaim): a wallSight-ON compensator that gives a
   * blind-entering attacker a map-knowledge crosshair pre-placement discount on its surprise delay.
   * Default OFF; only meaningful with wallSight. docs/handoff/pv7-wall-sight.md §6.
   */
  readonly attackPreaim?: boolean;
  /**
   * Entry trade (round-simulator SimConfig.entryTrade): a wallSight-ON compensator — a teammate's death
   * seeds a high-confidence trade call on the killer so the next teammate swings pre-aimed. Default OFF.
   * docs/handoff/pv7-wall-sight.md §9.
   */
  readonly entryTrade?: boolean;
  /**
   * Post-kill re-acquire (round-simulator SimConfig.postKillReacquire; docs/handoff/vct-flow.md §4.3):
   * after a kill the killer must physically swing onto a NEW target before it threatens it (perception +
   * Fitts flick over the real angle), so one entry gun can no longer win several 1v1s in successive
   * ticks and a trader with eyes on it gets the jump. Grounded in combat-engine's aim model; default OFF.
   */
  readonly postKillReacquire?: boolean;
  /**
   * Ability mechanics (round-simulator ability-mechanics.ts; docs/handoff/ability-mechanics.md): lineups
   * and throw scatter from utility skill, info devices (recon pulses, drone, knife, dogs) that can be
   * shot off, reveals reaching the revealer first and the team by voice, Fault Line strips, Viper walls.
   * Needs enableAbilities. Tunables: tuning.abilityMechanics. Default off.
   */
  readonly abilityMechanics?: boolean;
  /** Sound detail: landings off drops, gunfire masking (SimConfig.soundDetail; ENGINE_TRUTH §9). Default off. */
  readonly soundDetail?: boolean;
  /**
   * Simulate the buy phase (ROUND_RULES.buyPhaseMs) before each round: both teams move behind their
   * barriers into the round plan's setup (round-simulator buy-phase.ts). Default true; false starts
   * every round with the players where the match sets them down.
   */
  readonly buyPhase?: boolean;
  /**
   * Per-player movement style (round-simulator movement-style.ts). true = every part on; an object
   * turns it on with the listed parts off; false = none (the buy phase then has no per-player script).
   * Default true (2026-11-25, PV-2 2차): every live part on. Alone it costs pistol (0.469 → 0.438),
   * but paired with the default `weaponModes` run-and-gun the moving attacker keeps its accuracy and
   * pistol passes both real-roster seed ranges (1–160 0.463, 161–320 0.397 → 0.456, each core 8/8);
   * docs/handoff/pistol-movement.md §4. `BUY_PHASE_ONLY_STYLE` (live parts off) or false to opt out.
   */
  readonly movementStyle?: boolean | { readonly lanes?: boolean; readonly spacing?: boolean; readonly routes?: boolean; readonly checks?: boolean; readonly lurk?: boolean };
  /**
   * Floor items in the round (round-simulator floor-items.ts): dropped guns picked up mid-round.
   * Default true; false → guns are picked up only after the round, as before.
   * NOTE: ultimate-orb pickup is a SEPARATE opt-in — see `ultOrbs` below. Guns stay on here even
   * when orbs are off.
   */
  readonly floorItems?: boolean;
  /**
   * Ultimate-orb pickup during the round: an orb at the map's `<map>.objects.json` `ultOrbs` point
   * is taken by the first player who reaches it, crediting one ultimate point (floor-items.ts, then
   * economy.ts `orbPoint`). Default FALSE — the orb positions are zone-level and `verified:false`
   * (docs/research/ULT_ORBS.md), and the point feeds buy decisions (`ultHold`) even with abilities
   * off, so it is held behind this flag until the positions are confirmed. Needs `floorItems` on.
   */
  readonly ultOrbs?: boolean;
  /**
   * Weapon modes from the catalogue: the Classic's close burst (altFire) and run-and-gun accuracy
   * (movingAccuracy on Classic, shotguns, Frenzy, Stinger). Default true (2026-11-25, PV-2 2차):
   * the Classic's run-and-gun restores the moving attacker's accuracy, which is what lets the
   * default `movementStyle` run without a pistol loss — together they pass both real-roster seed
   * ranges core 8/8 (pistol 161–320 0.397 → 0.456). Alone it drops elimination at 1–160 (0.681 →
   * 0.670); the eco shotgun run-and-gun also shifts 161–320 eco cells (follow-up, session B).
   * docs/handoff/pistol-movement.md §2,§4. false to opt out (sim-batch --no-weapon-modes).
   */
  readonly weaponModes?: boolean;
  /**
   * Deploy agent abilities (game-data comp + ability catalog). Default false. WIP: abilities
   * deploy correctly and bring opening-duel to the real rate (~0.45), but the policy does not yet
   * coordinate ATTACKER utility to execute, so enabling it makes defense dominant (attack win
   * ~0.02). Kept off until attacker util-for-executes is modelled; on is for ability experiments.
   */
  readonly enableAbilities?: boolean;
  /**
   * Cross-round opponent memory: each team learns where the other attacks / defends from what it
   * observed in earlier rounds and uses it as the prior behind its opening calls. Default true;
   * false makes both teams play every round as if it were the first.
   */
  readonly opponentMemory?: boolean;
  /**
   * Mid control (docs/MID_CONTROL.md): teams track who holds the map's mid and play on it — a mid
   * party and split hits on attack, rotations through or round mid on defence, the mid player
   * given up on an eco. Default FALSE — it has not been through the real-roster gate yet; off,
   * mid is only a label and matches are byte-identical to before the feature existed.
   */
  readonly midControl?: boolean;
  /** Pre-match engine options: override any of the calibrated formula constants. */
  readonly tuning?: MatchTuning;
  /**
   * Information layer (docs/INFORMATION_LAYER.md): each player knows what they sensed, the team
   * knows what was called, the IGL decides on the fused picture. Default false — the pooled
   * picture, as calibrated. Experimental: at 12/15 on the real-roster gate (elimination 0.672).
   */
  readonly informationLayer?: boolean;
  /**
   * Eco-defence stack (docs/handoff/attack-closing.md): on a save/eco defence, group a close
   * crossfire onto the likely site before contact instead of holding five spread 1v1s. Eco rounds
   * only. Default false until gated.
   */
  readonly ecoDefenseStack?: boolean;
  /**
   * Eco close hold (round-simulator SimConfig.ecoCloseHold, docs/handoff/recal2.md §1.3): a defender
   * holding a way in before the plant with a short-range weapon (a shotgun, SMG or sidearm) takes the
   * fight inside its gun's effective range — it pulls its hold spot in so the way in is seen from
   * within the weapon's full-damage range, keeping a covered angle. Rifles/snipers are unchanged, so
   * only weak-buy (eco) holds move. Default false; the bundle is byte-identical without it.
   */
  readonly ecoCloseHold?: boolean;
  /**
   * Eco utility realism (PV9-A, docs/handoff/abilities2.md §7.4). Ability-mechanics only; byte-identical
   * without abilities. Lever (a): on a round that bought no utility (an eco / save), each zero-price
   * ability is held to its real free allotment (`buy.freeCharges`) instead of the maxCharges the charge
   * table hands out for free — so an eco controller fields one free smoke, not its whole free kit (only
   * Astra's stars, whose free < max at price 0, actually move). The point: an eco / save defence steals
   * fewer full buys with free smoke it would not have in the real game. Default false until gated; a round
   * with a utility buy and the attack path are unchanged.
   */
  readonly ecoUtility?: boolean;
  /**
   * flashCombat (docs/handoff/abilities2.md §9, PV9). Ability-mechanics only. Continuizes a flash's
   * experienced blind by the geometry at the pop (view angle + distance) so a flashed duel is no
   * longer a near-certain loss — a holder looking off-angle or far is barely blinded. Default false
   * until gated; the abilities-off path and the mechanics-on path without the flag are byte-identical.
   */
  readonly flashCombat?: boolean;
  /**
   * Saver hunt (docs/handoff/maps-own-geometry.md, HANDOFF §5 P0-4): after the plant, when the
   * attack reads that the defence has given up the retake (no contact + a sub-threshold retake by
   * its own mirror of the give-up line), 1–2 spare guns leave the spike to dig out the hidden saver
   * (where saveZone hides it — out of the spike's sight, on the defenders' side) — turning a save-
   * round detonation into an elimination and keeping the spike-sightline watchers. Unset defaults
   * to ON for a map on its own geometry and OFF on Ascent's default geometry (where it is unneeded
   * and marginally negative); set true/false to force it either way regardless of geometry.
   */
  readonly saverHunt?: boolean;
  /**
   * Comp-/map-aware tactics (comp-tactics.ts; default false until gated). When on, the attack IGL's
   * full-buy site choice is tilted by the map's cited plant-site preference (`MapTactics.siteBias`),
   * so the simulated plant-site distribution matches real pro play per map instead of the flat
   * ~50/50 the default path gives. Only maps with a cited prior are affected; the rest are
   * unchanged. Off → byte-identical to before (no siteBias is attached to the tactics).
   *
   * compTactics also turns on the comp utility budget → attack plan weights: the attacking team's
   * `comps` utility inventory tilts its midControl / split and fake weights (comp-tactics.ts
   * attackPlanWeights). With the default ASCENT_COMP on both teams this is ≈ a no-op (that comp
   * scores ≈ league average); it bites once the comps differ.
   */
  readonly compTactics?: boolean;
  /**
   * The five agents each team fields (agent slugs), per team slot. Omitted / per-slot omitted → the
   * fixed ASCENT_COMP, exactly as before (byte-identical). Lets a batch vary the comp to measure comp
   * sensitivity; with compTactics on, the comp's utility budget shapes the attack plan.
   */
  readonly comps?: Readonly<Partial<Record<TeamSlot, readonly string[]>>>;
  /**
   * Per-map comp choice (comp-select.ts; docs/STAT_OUTCOME_MATRIX.md "CC"): a team without a
   * `comps` entry picks its five agents for this map from the map's proven comps and comps built
   * from its players' pools, weighted by player→agent mastery and map meta, softmax over the IGL's
   * temperature, deterministic per seed. `comps` (the manager's pick) always wins for its slot.
   * Default ON (2026-12-22, PV9 re-gate): explicit `false` fields the fixed ASCENT_COMP (the
   * pre-promotion path, byte-identical to the old default). The agent matters with abilities off too
   * (utility kit price and ultimate cost feed the economy).
   * Tunables: MatchTuning.comp* (CompChoiceTuning).
   */
  readonly compSelection?: boolean;
  /**
   * Player humanity (docs/handoff/player-humanity.md): per-player, per-agent human tendencies —
   * agent mastery degrades ability-cast quality (misplaced / late / forgotten casts, teammate
   * flashes, missed lineups), shot reliance drives dry peeks, low composure adds pressure noise.
   * Derived from committed data (agent pool, role, experience, attributes). Default ON since the
   * recalibration (docs/handoff/recalibrate.md); `false` turns it off. Mastery effects need abilities on; dry-peek / pressure apply
   * on the default path too.
   */
  readonly playerHumanity?: boolean;
  /**
   * Utility-intel (docs/handoff/utility-intel.md): the IGL forms an explicit hypothesis from heard
   * skill sounds (identity-tiered), footsteps and sight, then steers the pre-plant attack call
   * toward the thin site it reads (fake the stacked one, hit the thin one, split on a mid read).
   * Default false — off, no hypothesis is built and matches are byte-identical. Most informative
   * with `enableAbilities` on (then casts carry identity); on its own it reads footsteps and sight.
   */
  readonly utilityIntel?: boolean;
  /**
   * Forward defensive holds (docs/handoff/forward-holds.md): before the plant, a principled subset
   * of defenders start on a forward (off-site) angle from the map's `forwardHolds` candidates
   * (open-aim) instead of stacking on the site — catching the attack's entry earlier. Which
   * defenders go forward is chosen per round by role (aggression), economy (one controlled pick on
   * an eco), count (more on a full buy) and the opponent's attack-site tendency; a deep anchor is
   * always kept on each site. Behind a flag; default false until gated. Breeze/Fracture have no
   * forward-hold data and are unaffected.
   */
  readonly forwardHolds?: boolean;
  /**
   * IGL utility (team-engine igl-utility.ts, docs/DECISION_MODEL.md §8): the opening call is chosen
   * by utility — playbook prior + belief-based expected win + map mastery × familiarity − risk −
   * own predictability — through softmax(U/T), with the read and temperature from the IGL's
   * decisionMaking / callQuality / awareness and the manager's tactical; eco and force rounds choose
   * between the pick play and a stack-rush. Teams learn the opponent's style (rush / stack / forward)
   * from what their own players saw. Each round's choice and alternatives are recorded on
   * decisions.plans[slot].choice. Per-team inputs: teamInputs[slot].managerTactical / playbook /
   * mapMastery. Default ON since the recalibration (docs/handoff/recalibrate.md); `false` runs the
   * legacy weighted draw.
   */
  readonly iglUtility?: boolean;
  /**
   * Minimum throw rates (throws per second of holding a post-plant posture). A player's floor is
   * the larger of their team's and their own entry; nobody throws less often than their floor,
   * however disciplined their ratings. Keys are game-data team ids / player ids.
   */
  readonly minThrowRates?: {
    readonly teams?: Readonly<Record<string, number>>;
    readonly players?: Readonly<Record<string, number>>;
  };
  /**
   * [series] Per-team values for the existing formulas (map mastery, scouting prior, game plan —
   * see ./team-inputs.ts and docs/SERIES_AND_VETO.md). Omitted → both teams run on `tuning` and a
   * blank opponent model, exactly as before.
   */
  readonly teamInputs?: Readonly<Partial<Record<TeamSlot, TeamMatchInputs>>>;
  /**
   * Field these players instead of the team's game-data roster (first five play), per team slot —
   * e.g. a career world's squad including generated players (@pv/career `startingFive`). Omitted →
   * the game-data roster, exactly as before. Ratings are read exactly as for game-data players.
   */
  readonly rosters?: Readonly<Partial<Record<TeamSlot, readonly RosterPlayer[]>>>;
  /** [series] Series metadata of this map (who picked it, starting sides). Not read by the engine. */
  readonly series?: SeriesGameContext;
  /** Economy decision tunables (docs/ECONOMY_MODEL.md); omitted fields use the defaults. */
  readonly economy?: Partial<EconomyOptions>;
}

export interface RoundRecord {
  readonly roundNumber: number;
  readonly phase: "pistol" | "regulation" | "overtime";
  readonly attacker: TeamSlot;
  readonly buys: Readonly<Record<TeamSlot, BuyDecision>>;
  readonly winner: TeamSlot;
  readonly winnerSide: Side;
  readonly reason: RoundEndReason;
  readonly planted: boolean;
  readonly kills: Readonly<Record<TeamSlot, number>>;
  readonly score: Readonly<Record<TeamSlot, number>>;
  /** Each team's economy after the round (per-player credits, carried weapons, ult points). */
  readonly economy: Readonly<Record<TeamSlot, TeamEconomy>>;
  /** Weapons picked up off the floor after the round (kept into the next one). */
  readonly pickups: readonly (Pickup & { readonly team: TeamSlot; readonly index: number })[];
  readonly events: readonly SimEvent[];
  /**
   * Why each team played the round the way it did: its plan (opening call → revisions → final
   * call), the cross-round read of the opponent it went in with, and what both teams could
   * observe of the round (which is what the models learn from).
   */
  readonly decisions: {
    readonly plans: Readonly<Record<TeamSlot, PlanSummary | null>>;
    readonly opponentReadBefore: Readonly<Record<TeamSlot, OpponentRead | null>>;
    readonly observed: ReturnType<typeof observedTendencies>;
  };
  /** PV-6 replay-engine bridge input for this round (EventLog → replay). */
  readonly replay: Pv6SimEventLog;
  /**
   * What the navigation layer did this round — every planned path (goal, preference, length,
   * time), replan, blocked step and unreachable goal. Present only when `recordTracks` is on;
   * it is what the navigation debug view draws.
   */
  readonly navTrace?: readonly NavTraceEvent[];
  /** Drawn-weapon tally of the round (config.drawnWeapon): knife time, draws, contacts that owed equip time. */
  readonly drawnWeapon?: NonNullable<import("@pv/round-simulator").RoundResult["drawnWeapon"]>;
  /** Ability-mechanics counts of the round (config.abilityMechanics): reveals by channel, devices shot off, lineups known / improvised, clear calls. */
  readonly abilityMechanics?: NonNullable<import("@pv/round-simulator").RoundResult["abilityMechanics"]>;
  /** Report-only movement / crowd measurements of the round; present only when `collectStats` is on. */
  readonly stats?: RoundStats;
  /** Per-player gunfire tally (damage / headshots / shots) of the round; present only when `boxScore` is on. */
  readonly combat?: RoundCombatTally;
  /** Every duel of the round (round-simulator EngagementRecord); present only with `traceEngagements`. */
  readonly engagements?: readonly EngagementRecord[];
  /** Where the spike went down: position, site, candidate spot and its kind, who chose it (planted rounds only). */
  readonly plant?: PlantRecord;
  /**
   * Mid control over the round as it truly was — from every player's position and the kills in
   * mid (team-engine MidControlTracker). Present with `collectStats` on a map that has a mid. Each
   * team's own estimate, which can differ, is in `decisions.plans[slot].mid`.
   */
  readonly mid?: MidControlRecord;
}

/**
 * IGL opponent memory (README §18): what each team has observed of the other across the
 * match. v0 records the opponent's buy tiers and round outcomes; a later pass can feed this
 * into strategy selection (the TeamDecisionPolicy does not yet consume it — TODO).
 */
export interface OpponentMemory {
  readonly buyTiers: string[];
  pistolWon: boolean | null;
  roundsWon: number;
  roundsLost: number;
}

export interface MatchResult {
  readonly config: MatchConfig;
  readonly winner: TeamSlot;
  readonly score: Readonly<Record<TeamSlot, number>>;
  readonly rounds: readonly RoundRecord[];
  readonly memory: Readonly<Record<TeamSlot, OpponentMemory>>;
  readonly wentToOvertime: boolean;
  /** Post-match player box score (per real player id); present only when `config.boxScore` is on. */
  readonly boxScore?: MatchBoxScore;
  /** The five agents each team fielded (roster-seat order) and where they came from. */
  readonly comps: Readonly<Record<TeamSlot, CompChoice>>;
}

export interface RunMatchOptions {
  /** Progress callback invoked after each round resolves (PV-6 desktop drives the UI from this). */
  readonly onRound?: (record: RoundRecord, score: Readonly<Record<TeamSlot, number>>) => void;
}

const ROUNDS_PER_HALF = ROUND_RULES.roundsPerHalf.value; // 12
const ROUNDS_TO_WIN = ROUND_RULES.roundsToWinRegulation.value; // 13
const OT_MARGIN = ROUND_RULES.overtimeWinMargin.value; // 2
const REGULATION_ROUNDS = ROUNDS_PER_HALF * 2; // 24

/** Which team attacks in a given 1-based round. A attacks the first half; swap at the half; alternate in OT. */
export function attackerFor(roundNumber: number): TeamSlot {
  if (roundNumber <= ROUNDS_PER_HALF) return "A";
  if (roundNumber <= REGULATION_ROUNDS) return "B";
  // OT: round 25 → A, 26 → B, 27 → A, ...
  return (roundNumber - REGULATION_ROUNDS) % 2 === 1 ? "A" : "B";
}

function isPistol(roundNumber: number): boolean {
  return roundNumber === 1 || roundNumber === ROUNDS_PER_HALF + 1;
}
function isOvertime(roundNumber: number): boolean {
  return roundNumber > REGULATION_ROUNDS;
}

/** A team has won iff it has ≥13 rounds and leads by ≥2 (covers regulation first-to-13 and OT win-by-2). */
function matchWinner(score: Record<TeamSlot, number>): TeamSlot | null {
  if (score.A >= ROUNDS_TO_WIN && score.A - score.B >= OT_MARGIN) return "A";
  if (score.B >= ROUNDS_TO_WIN && score.B - score.A >= OT_MARGIN) return "B";
  return null;
}

function other(slot: TeamSlot): TeamSlot {
  return slot === "A" ? "B" : "A";
}

function emptyMemory(): OpponentMemory {
  return { buyTiers: [], pistolWon: null, roundsWon: 0, roundsLost: 0 };
}

/** Our light TeamEconomy → the economy-engine TeamEconomyState surfaced to PolicyView.economy. */
function toEconomyState(eco: TeamEconomy, side: Side, buy: BuyDecision): TeamEconomyState {
  return { teamId: "", side, credits: eco.credits, consecutiveLosses: eco.consecutiveLosses, lossBonusTier: lossBonusTierFor(eco.consecutiveLosses), buyCall: buy.tier };
}

/**
 * Build a 5-player roster for one side (ids atk1..5 / def1..5 so the SimRun roster is stable).
 * Defenders spawn on their anchors (a/b/mid); attackers use the default attacker spawn. Per-player
 * skills come from the team's real ratings. Abilities/ults are the next layer (Stage 2).
 */
function makeRoster(side: Side, buy: BuyDecision, eco: TeamEconomy, skills: readonly ReturnType<typeof rosterSkills>[number][], withAbilities: boolean, defenderSpawns: readonly string[] = DEFENDER_SPAWNS, traits: readonly TacticalTraits[] = [], compLoadouts: ReturnType<typeof loadoutsForComp> = COMP_LOADOUTS, humanity: readonly PlayerHumanity[] = [], utility: readonly UtilityAttributes[] = [], chargeTable: AbilityMechanicsTable | null = null, ecoStrict = false): MatchRoundPlayer[] {
  const prefix = side === "attack" ? "atk" : "def";
  return Array.from({ length: 5 }, (_, i): MatchRoundPlayer => {
    const comp = compLoadouts[i]!;
    const pb = buy.players[i]!;
    return {
      id: `${prefix}${i + 1}`,
      agentId: comp.agent,
      skills: skills[i],
      ...(traits[i] ? { traits: traits[i] } : {}),
      ...(humanity[i] ? { humanity: humanity[i] } : {}),
      ...(utility[i] ? { utility: utility[i] } : {}),
      ...(side === "defense" ? { spawnZoneId: defenderSpawns[i] ?? DEFENDER_SPAWNS[i] } : {}),
      loadout: {
        weaponId: pb.weapon,
        armor: pb.armor,
        ...(withAbilities ? { abilities: chargeTable ? chargedLoadout(comp.abilities, pb.utility, chargeTable, ecoStrict) : paidAbilities(comp.abilities, pb.utility > 0) } : {}),
        ultimatePoints: eco.players[i]?.ultPoints ?? 0,
        ultimateCost: pb.ultHeld ? HELD_ULT_COST : ultCost(comp.agent),
      },
    };
  });
}

/**
 * The abilities a player takes into the round: what it paid for. The economy charges each player
 * for its agent's buyable kit (game-rules utilityKitCost, `PlayerBuy.utility`); a player who did
 * not buy it has only what the game gives every round for free — the signature's free charge — and
 * its ultimate when it has the points. Basic abilities come only with a bought kit.
 */
function paidAbilities(kit: readonly RoundAbilityLoadout[], boughtKit: boolean): RoundAbilityLoadout[] {
  return boughtKit ? kit.slice() : kit.filter((a) => a.slot === "signature" || a.slot === "ultimate");
}

/** Site letter of a zone id ("a-site" → A, "b-main" → B), or null for mid / spawns. */
function siteOf(zoneId: string | undefined): SiteKey | null {
  if (!zoneId) return null;
  return zoneId.startsWith("a-") ? "A" : zoneId.startsWith("b-") ? "B" : null;
}

/**
 * What BOTH teams could observe of a finished round — nothing here is hidden state: the plant is
 * public, and a kill happens in front of the two players involved (the kill event's zone is where
 * the victim stood).
 *  - plantSite / firstContactSite: where the attack showed up (the defenders' evidence).
 *  - defendersMet: how many defenders the attackers killed on each site (the attackers' evidence
 *    of where the defense was set up).
 */
/** IGL utility inputs from a team's match inputs (all optional). */
function strategyInputsOf(inp: TeamMatchInputs | undefined): StrategyInputs {
  return {
    ...(inp?.managerTactical !== undefined ? { managerTactical: inp.managerTactical } : {}),
    ...(inp?.playbook ? { playbook: inp.playbook } : {}),
    ...(inp?.mapMastery !== undefined ? { mapMastery: inp.mapMastery } : {}),
  };
}

export function observedTendencies(events: readonly SimEvent[]): Required<Pick<RoundObservation, "plantSite" | "firstContactSite" | "defendersMet">> {
  let plantSite: SiteKey | null = null;
  let firstContactSite: SiteKey | null = null;
  const defendersMet: Partial<Record<SiteKey, number>> = {};
  for (const e of events) {
    if (e.kind === "planted") plantSite = siteOf(e.zoneId);
    if (e.kind !== "kill") continue;
    const site = siteOf(e.zoneId);
    if (!site) continue;
    firstContactSite ??= site;
    if (String(e.target).startsWith("def")) defendersMet[site] = (defendersMet[site] ?? 0) + 1;
  }
  return { plantSite, firstContactSite, defendersMet };
}

/**
 * Run a full match. Pure given its config: no I/O, no clock — only the seeded RNG.
 */
export function runMatch(config: MatchConfig, options: RunMatchOptions = {}): MatchResult {
  const engine = new MatchEngine(config, options);
  while (!engine.isFinished()) engine.playRound();
  return engine.result();
}

/**
 * Default post-plant guard crosshair share (MatchTuning.guardCrosshairPost): the gaze model's dead-on
 * post-plant floor, applied on the gaze-off path. Recalibrate 2026-12-07 (docs/handoff/recalibrate.md).
 */
export const GUARD_CROSSHAIR_POST = 0.55;

/**
 * The shared match engine: owns the mutable match state and plays one round at a time. `runMatch`
 * loops it to completion; the interactive session (createMatchSession) drives it round-by-round and
 * injects per-round coach orders. With no orders, playRound reproduces the original loop exactly
 * (byte-identical output), so the default runMatch / sim-batch are unchanged.
 */
export class MatchEngine {
  private readonly spatial: ReturnType<typeof loadSpatial>;
  private readonly weapons: ReturnType<typeof loadWeapons>;
  private readonly sq: ReturnType<typeof makeSpatialQuery>;
  /** The map's tactical data, derived from its geometry (sites, entries, aims, defender starts). */
  private readonly tactics: ReturnType<typeof loadTactics>;
  private readonly orbs: ReturnType<typeof loadUltOrbs>;
  private readonly maxRounds: number;
  private readonly skillsBySlot: Record<TeamSlot, ReturnType<typeof rosterSkills>>;
  private readonly traitsBySlot: Record<TeamSlot, TacticalTraits[]>;
  /** Per-player humanity (empty when config.playerHumanity is false). Assigned agents are the comp slots. */
  private readonly humanityBySlot: Record<TeamSlot, PlayerHumanity[]>;
  private readonly profilesBySlot: Record<TeamSlot, RosterProfile[]>;
  /** Per-player information attributes (comms / awareness / composure / call quality). */
  private readonly infoBySlot: Record<TeamSlot, ReturnType<typeof rosterInfoProfiles>>;
  /** Every player's call track record this match (both side policies read and write it). */
  private readonly commsLedger = new CommsLedger();
  private readonly consistencyBySlot: Record<TeamSlot, number[]>;
  /** What each team has learned about the other so far this match. */
  private readonly opponentModels: Record<TeamSlot, OpponentModel>;
  private readonly simTuning: { crossfirePenaltyMs?: number; infoWindowMs?: number; damageCarryover?: number; peekerAdvantageMs?: number; defuseHalfwayMs?: number; guardCrosshairPost?: number; attrHooks?: boolean | Partial<AttrHookParams>; combatCalibration?: { stopTimeScale?: number } };
  private readonly formSigmaMax: number | undefined;
  /** Per roster index: the player's minimum throw rate (max of team and player entries). */
  private readonly throwFloorsBySlot: Record<TeamSlot, number[]>;
  private readonly abilitiesOn: boolean;
  private readonly mechanics: { data: AbilityMechanicsData; tuning: Partial<import("@pv/ability-engine").AbilityMechanicsTuning> | null; utility: Record<TeamSlot, UtilityAttributes[]> } | null;
  /** Ability mechanics v2: real charges bought per round (CB) — the mechanics table, unless "charges" is switched off. */
  private readonly chargeTable: AbilityMechanicsTable | null;
  /** PV9-A lever (a): hold zero-price abilities to their free allotment on a no-utility (eco / save) round. */
  private readonly ecoUtility: boolean;
  private readonly abilities: ReturnType<typeof loadAbilityCatalog>;
  private readonly policies: ReturnType<typeof makeSimPolicies>;
  private readonly matchId: string;
  /** Per-slot comp loadout (agents + abilities): the team's `comps` entry, else the fixed comp. */
  private readonly compLoadoutsBySlot: Record<TeamSlot, ReturnType<typeof loadoutsForComp>>;
  /** Each team's comp and where it came from (manager / selected / default). */
  private readonly compChoices: Record<TeamSlot, CompChoice>;
  /** Per-slot attack comp utility → plan weights (compTactics only; null = off, no tilt). */
  private readonly utilityWeightsBySlot: Record<TeamSlot, { readonly mid: number; readonly fake: number }> | null;

  private readonly economy: Record<TeamSlot, TeamEconomy> = { A: newTeamEconomy(), B: newTeamEconomy() };
  private readonly score: Record<TeamSlot, number> = { A: 0, B: 0 };
  private readonly memory: Record<TeamSlot, OpponentMemory> = { A: emptyMemory(), B: emptyMemory() };
  private readonly rounds: RoundRecord[] = [];
  private wentToOvertime = false;
  private roundNumber = 1; // the next round to play
  private lastWinner: TeamSlot | null = null;
  /** Per roster index: agent and star rating (who gets the rifle first). */
  private readonly econPlayersBySlot: Record<TeamSlot, PlayerContext[]>;
  /** Team means of the traits the buy decision reads. */
  private readonly econTraitsBySlot: Record<TeamSlot, TeamDecisionTraits>;

  constructor(private readonly config: MatchConfig, private readonly options: RunMatchOptions = {}) {
    this.weapons = loadWeapons({ modes: config.weaponModes !== false });
    this.spatial = loadSpatial(geometryOf(config), config.sightTable);
    this.sq = makeSpatialQuery(this.spatial);
    this.tactics = loadTactics(geometryOf(config), this.spatial);
    // compTactics (default off): tilt the attack's full-buy site choice by the map's cited plant-site
    // prior. Off → no siteBias on the tactics, so the IGL keeps its flat per-site choice (unchanged).
    if (config.compTactics === true) {
      const siteBias = mapSiteBias(config.map, this.tactics.sites.map((s) => s.site));
      if (siteBias) this.tactics = { ...this.tactics, siteBias };
    }
    // Per-team comp: the manager's `comps` entry, else (compSelection) the team's own per-map choice
    // (comp-select.ts), else the fixed ASCENT_COMP (default → byte-identical). compTactics also derives
    // each team's attack plan weights from its comp utility budget; off → no weights, no tilt.
    this.compChoices = { A: this.compChoiceFor("A"), B: this.compChoiceFor("B") };
    this.compLoadoutsBySlot = {
      A: this.compChoices.A.source === "default" ? COMP_LOADOUTS : loadoutsForComp(this.compChoices.A.agents),
      B: this.compChoices.B.source === "default" ? COMP_LOADOUTS : loadoutsForComp(this.compChoices.B.agents),
    };
    this.utilityWeightsBySlot = config.compTactics === true
      ? { A: attackPlanWeights(compUtilityBudget(this.compLoadoutsBySlot.A.map((c) => c.agent), effectFamiliesOf)),
          B: attackPlanWeights(compUtilityBudget(this.compLoadoutsBySlot.B.map((c) => c.agent), effectFamiliesOf)) }
      : null;
    this.orbs = loadUltOrbs(geometryOf(config));
    this.maxRounds = config.maxRounds ?? 60;
    const ro = config.rosters ?? {};
    this.skillsBySlot = { A: rosterSkills(config.teamA.id, 5, ro.A), B: rosterSkills(config.teamB.id, 5, ro.B) };
    // Attribute hooks ON by default since 2026-12-22 (flow recalibration opened the elim headroom
    // that blocked them; gate 15/15 · 15/15 on the new default — docs/handoff/vct-flow.md §4.6).
    // Explicit `tuning.attrHooks === false` is the pre-recal path (flat 0.6, no attribute spread).
    const attrHooksOn = config.tuning?.attrHooks !== false;
    this.traitsBySlot = { A: rosterTraits(config.teamA.id, 5, ro.A, attrHooksOn), B: rosterTraits(config.teamB.id, 5, ro.B, attrHooksOn) };
    // Humanity / utility attributes read the agent each seat actually plays (its team's comp).
    const compAgents = (slot: TeamSlot) => this.compLoadoutsBySlot[slot].map((c) => c.agent);
    this.humanityBySlot = config.playerHumanity !== false
      ? { A: rosterHumanity(config.teamA.id, 5, compAgents("A"), ro.A), B: rosterHumanity(config.teamB.id, 5, compAgents("B"), ro.B) }
      : { A: [], B: [] };
    this.profilesBySlot = { A: rosterProfiles(config.teamA.id, 5, ro.A, attrHooksOn), B: rosterProfiles(config.teamB.id, 5, ro.B, attrHooksOn) };
    this.infoBySlot = { A: rosterInfoProfiles(config.teamA.id, 5, ro.A), B: rosterInfoProfiles(config.teamB.id, 5, ro.B) };
    this.consistencyBySlot = { A: rosterConsistency(config.teamA.id, 5, ro.A), B: rosterConsistency(config.teamB.id, 5, ro.B) };
    this.abilitiesOn = config.enableAbilities ?? false;
    // One catalog spanning both teams' agents (A's order, then B's extras; the default comp → as before).
    const catalogAgents = [...new Set([...compAgents("A"), ...compAgents("B")])];
    this.abilities = this.abilitiesOn ? loadAbilityCatalog(catalogAgents) : NO_ABILITIES;
    const abilityEffect = this.abilitiesOn ? (id: string): string | undefined => this.abilities[id]?.effectType : undefined;
    // Saver hunt defaults ON for a map on its OWN geometry and OFF on Ascent's (the default): the
    // hunt exists to pull the big-map save-round detonation over-shoot back toward VCT, and on
    // Ascent it is unneeded and marginally negative (detonation +~0.01, the semi/eco cell nudged),
    // so coupling it to the geometry keeps the Ascent reference byte-identical while every own-
    // geometry map gets it. An explicit config.saverHunt (sim-batch --saver-hunt / --no-saver-hunt)
    // overrides either way. See docs/handoff/maps-own-geometry.md §saver-hunt.
    const saverHunt = config.saverHunt ?? (geometryOf(config) !== "ascent");
    this.policies = makeSimPolicies(this.sq, abilityEffect, this.spatial, this.tactics, config.plantTactics === true, config.midControl === true, config.informationLayer === true, config.ecoDefenseStack === true, saverHunt, config.utilityIntel === true, config.mapAwareRetake === true, config.flashCombat === true);
    this.playerIdsBySlot = { A: rosterPlayerIds(config.teamA.id, 5, ro.A), B: rosterPlayerIds(config.teamB.id, 5, ro.B) };
    this.matchId = `${config.teamA.id}-vs-${config.teamB.id}`;
    // comp* keys are read by compChoiceFor, not by the policy
    const { crossfireMsPerBit, infoHalfLifeMs, formSigmaMax, damageCarryover, movingStopScale, peekerAdvantageMs, defuseHalfwayMs, guardCrosshairPost, attrHooks, abilityMechanics: mechTuning, compFitWeight: _cf, compMetaWeight: _cm, compProvenWeight: _cp, compWinRateWeight: _cw, compTemperature: _ct, compTasteSpread: _cs, ...policyTuning } = config.tuning ?? {};
    this.policies.attack.setTuning(policyTuning);
    this.policies.defense.setTuning(policyTuning);
    this.simTuning = {
      ...(crossfireMsPerBit !== undefined ? { crossfirePenaltyMs: crossfireMsPerBit } : {}),
      ...(infoHalfLifeMs !== undefined ? { infoWindowMs: infoHalfLifeMs } : {}),
      ...(damageCarryover !== undefined ? { damageCarryover } : {}),
      ...(peekerAdvantageMs !== undefined ? { peekerAdvantageMs } : {}),
      ...(defuseHalfwayMs !== undefined ? { defuseHalfwayMs } : {}),
      guardCrosshairPost: guardCrosshairPost ?? GUARD_CROSSHAIR_POST,
      attrHooks: attrHooks ?? true, // default ON (2026-12-22); explicit false = pre-recal flat path

      ...(movingStopScale !== undefined ? { combatCalibration: { stopTimeScale: movingStopScale } } : {}),
    };
    this.formSigmaMax = formSigmaMax;
    // Ability mechanics: the table, this geometry's lineup library, and each player's utility attributes.
    this.mechanics = this.abilitiesOn && config.abilityMechanics === true
      ? { data: { mechanics: getAbilityMechanics() as never, lineups: getLineups(this.spatial.mapId) as never }, tuning: mechTuning ?? null,
          utility: { A: rosterUtility(config.teamA.id, 5, this.compLoadoutsBySlot.A.map((c) => c.agent), ro.A), B: rosterUtility(config.teamB.id, 5, this.compLoadoutsBySlot.B.map((c) => c.agent), ro.B) } }
      : null;
    this.chargeTable = this.mechanics && !(this.mechanics.tuning?.disabled ?? []).includes("charges") ? this.mechanics.data.mechanics : null;
    this.ecoUtility = config.ecoUtility ?? false;
    const recognition = (slot: TeamSlot) => {
      const pr = this.profilesBySlot[slot];
      return pr.reduce((s, p) => s + p.decisionMaking, 0) / Math.max(1, pr.length);
    };
    this.opponentModels = { A: new OpponentModel(recognition("A")), B: new OpponentModel(recognition("B")) };
    this.throwFloorsBySlot = { A: this.throwFloors(config.teamA.id, ro.A), B: this.throwFloors(config.teamB.id, ro.B) };
    const econPlayers = (slot: TeamSlot): PlayerContext[] => this.skillsBySlot[slot].map((sk, i) => ({
      agent: this.compLoadoutsBySlot[slot][i]!.agent,
      priority: (sk.aim + sk.reaction + sk.firstBulletAccuracy + sk.crosshairPlacement) / 4,
    }));
    const econTraits = (slot: TeamSlot): TeamDecisionTraits => {
      const pr = this.profilesBySlot[slot];
      const mean = (f: (p: RosterProfile) => number) => pr.reduce((s, p) => s + f(p), 0) / Math.max(1, pr.length);
      return { discipline: mean((p) => p.discipline), gameSense: mean((p) => p.decisionMaking) };
    };
    this.econPlayersBySlot = { A: econPlayers("A"), B: econPlayers("B") };
    this.econTraitsBySlot = { A: econTraits("A"), B: econTraits("B") };
    // [series] Per-team inputs: re-derive the affected values for the slots that have any.
    this.basePolicyTuning = policyTuning;
    for (const slot of ["A", "B"] as const) {
      const inp = config.teamInputs?.[slot];
      if (!inp) continue;
      if (inp.traitDelta) this.traitsBySlot[slot] = applyTraitDelta(this.traitsBySlot[slot], inp.traitDelta);
      if (inp.patternRecognitionDelta || inp.opponentPrior || inp.standingPrior) {
        const model = new OpponentModel(Math.min(1, Math.max(0, recognition(slot) + (inp.patternRecognitionDelta ?? 0))));
        if (inp.opponentPrior) model.seed(inp.opponentPrior);
        if (inp.standingPrior) model.seed(inp.standingPrior, { standing: true });
        this.opponentModels[slot] = model;
      }
    }
  }

  /**
   * A team's comp for this map: the manager's MatchConfig.comps entry (as given), else with
   * compSelection its own choice (comp-select.ts chooseComp — mastery × map meta, IGL softmax,
   * deterministic per seed), else the fixed ASCENT_COMP.
   */
  private compChoiceFor(slot: TeamSlot): CompChoice {
    const config = this.config;
    const given = config.comps?.[slot];
    if (given) return { agents: [...given], source: "manager" };
    // compSelection is ON by default (2026-12-22, PV9 re-gate: 15/15 both seed ranges + 481-640 on
    // the attrHooks-ON default); explicit false = the fixed ASCENT_COMP (pre-promotion path).
    if (config.compSelection !== false) {
      const team = slot === "A" ? config.teamA : config.teamB;
      const roster = config.rosters?.[slot];
      const profiles = rosterProfiles(team.id, 5, roster);
      const t = config.tuning ?? {};
      const choice = chooseComp({
        map: config.map,
        mastery: rosterAgentMastery(team.id, 5, roster),
        decisionMaking: profiles.reduce((s, p) => s + p.decisionMaking, 0) / Math.max(1, profiles.length),
        seed: config.seed,
        salt: slot,
        teamId: team.id,
        tuning: { compFitWeight: t.compFitWeight, compMetaWeight: t.compMetaWeight, compProvenWeight: t.compProvenWeight, compWinRateWeight: t.compWinRateWeight, compTemperature: t.compTemperature, compTasteSpread: t.compTasteSpread },
      });
      if (choice) return choice;
    }
    return { agents: [...ASCENT_COMP], source: "default" };
  }

  /** The five agents each team fields this match (roster-seat order) and their source. */
  get comps(): Readonly<Record<TeamSlot, CompChoice>> {
    return this.compChoices;
  }

  /** Roster player ids by slot and roster index (null where a seat has no game-data player). */
  private readonly playerIdsBySlot: Record<TeamSlot, Array<string | null>>;

  /**
   * A team's mid plan for the side it plays this round, resolved for the map (its own id, then the
   * geometry's, then "*") with named players re-keyed to this round's sim ids.
   */
  private midPlanFor(slot: TeamSlot, side: Side): ResolvedMidSidePlan {
    const plans = this.config.teamInputs?.[slot]?.midPlans;
    const key = plans && plans[this.config.map] ? this.config.map : plans && plans[this.config.map.toLowerCase()] ? this.config.map.toLowerCase() : this.tactics.mapId;
    const plan = resolveMidPlan(plans, key, side === "attack" ? "attack" : "defense");
    if (plan.who === "auto" || !("players" in plan.who)) return plan;
    const prefix = side === "attack" ? "atk" : "def";
    const ids = this.playerIdsBySlot[slot];
    const players = plan.who.players.map((id) => ids.indexOf(id)).filter((i) => i >= 0).map((i) => `${prefix}${i + 1}`);
    return { ...plan, who: { players } };
  }

  /**
   * Where the five defenders start under the team's mid stance (team-engine defenderStartsFor):
   * the mid player on a site when mid is given up, more players in mid when it is contested, and
   * the players the manager named put on the mid starts.
   */
  private defenderStarts(slot: TeamSlot, plan: ResolvedMidSidePlan, eco: boolean): readonly string[] {
    const mid = this.tactics.midArea;
    if (this.config.midControl !== true || !mid || !this.tactics.mid) return this.tactics.defenderStarts;
    const call = decideMidCall(plan, mid, { side: "defense", eco, partialBuy: false, calledMid: false, alive: 5 });
    const starts = defenderStartsFor(this.tactics, call.stance, call.count);
    const midZone = this.tactics.mid.zone;
    // who goes: named players (already sim ids), or roles by the defence's own order of aggression
    // (the two most aggressive are its anchors, the rest rotators — igl.ts assignRoles)
    let wanted: number[] = [];
    if (plan.who !== "auto" && "players" in plan.who) wanted = plan.who.players.map((id) => Number(id.slice(3)) - 1);
    else if (plan.who !== "auto" && "roles" in plan.who) {
      const order = this.profilesBySlot[slot].map((p, i) => ({ i, a: p.aggression })).sort((p, q) => q.a - p.a || p.i - q.i).map((p) => p.i);
      const roleOf = (i: number): string => (order.indexOf(i) <= 1 ? "anchor" : "rotator");
      wanted = plan.who.roles.flatMap((r) => order.filter((i) => roleOf(i) === r));
    }
    for (const i of [...new Set(wanted)]) {
      if (i < 0 || i >= starts.length || starts[i] === midZone) continue;
      const j = starts.findIndex((z, k) => z === midZone && !wanted.includes(k));
      if (j < 0) break;
      [starts[i], starts[j]] = [starts[j]!, starts[i]!];
    }
    return starts;
  }

  /** Mid control over the round as it truly was (positions and kills), from the round's stats. */
  private midRecord(stats: RoundStats | undefined, events: readonly SimEvent[]): MidControlRecord | null {
    const mid = this.tactics.midArea;
    if (!mid || !stats?.zonePresence) return null;
    const zones = new Set(mid.zones);
    const sideOf = (id: string | undefined): Side | null => (id?.startsWith("atk") ? "attack" : id?.startsWith("def") ? "defense" : null);
    const kills = events.filter((e) => e.kind === "kill" && e.zoneId !== undefined && zones.has(e.zoneId));
    const tracker = new MidControlTracker();
    let prevMs = 0;
    for (const s of stats.zonePresence) {
      const k = kills.filter((e) => e.elapsedMs > prevMs && e.elapsedMs <= s.atMs);
      tracker.step({
        attack: s.attack.filter((z) => zones.has(z)).length, defense: s.defense.filter((z) => zones.has(z)).length,
        killsByAttack: k.filter((e) => sideOf(e.actor as string | undefined) === "attack").length,
        killsByDefense: k.filter((e) => sideOf(e.actor as string | undefined) === "defense").length,
      }, s.atMs - prevMs, s.atMs);
      prevMs = s.atMs;
    }
    return tracker.summary();
  }

  /** [series] Policy tunables shared by both teams (config.tuning minus the simulator-side fields). */
  private readonly basePolicyTuning: Partial<PolicyTuning>;

  /** [manager] Per-round inputs set between rounds by a manager layer (setRoundInputs). */
  private readonly roundInputs: Partial<Record<TeamSlot, RoundTeamInputs>> = {};
  /** [manager] Once any round inputs were set, side policies are re-tuned every round (so a cleared input does not linger). */
  private perTeamTuning = false;

  /**
   * [manager] Set (or clear with null) a team's per-round inputs for the rounds that follow —
   * state of mind and risk shouts (manager.ts). They compose with config.teamInputs: scales
   * multiply, deltas add. Neutral / null → rounds play exactly as without a manager layer.
   */
  setRoundInputs(slot: TeamSlot, inputs: RoundTeamInputs | null): void {
    if (inputs) this.roundInputs[slot] = inputs; else delete this.roundInputs[slot];
    this.perTeamTuning = true;
  }

  /** [manager] This round's traits: the match traits with the round's trait delta applied. */
  private traitsFor(slot: TeamSlot): TacticalTraits[] {
    const d = this.roundInputs[slot]?.traitDelta;
    return d ? applyTraitDelta(this.traitsBySlot[slot], d) : this.traitsBySlot[slot];
  }

  /** [series] The side policy's tunables for the team playing that side this round. */
  private policyTuningFor(slot: TeamSlot): Partial<PolicyTuning> {
    const round = this.roundInputs[slot]; // [manager]
    const scale = (this.config.teamInputs?.[slot]?.throwRateScale ?? 1) * (round?.throwRateScale ?? 1);
    const base = round?.tuning ? { ...this.basePolicyTuning, ...round.tuning } : this.basePolicyTuning;
    if (scale === 1) return base;
    const rate = base.throwRatePerSec ?? DEFAULT_POLICY_TUNING.throwRatePerSec;
    return { ...base, throwRatePerSec: rate * Math.max(0, scale) };
  }

  /** [series] Form σ ceiling for a team: the match value, scaled by the team's formSigmaScale. */
  private formSigmaFor(slot: TeamSlot): number | undefined {
    const scale = (this.config.teamInputs?.[slot]?.formSigmaScale ?? 1) * (this.roundInputs[slot]?.formSigmaScale ?? 1); // [manager] × round
    if (scale === 1) return this.formSigmaMax;
    return (this.formSigmaMax ?? FORM_SIGMA_MAX) * Math.max(0, scale);
  }

  /**
   * This round's mechanical skills: the roster's ratings with each player's consistency-sized form
   * swing, plus the clutch-driven nerve shift when the round is a pressure round.
   */
  private formSkills(slot: TeamSlot, roundSeed: number, pressure: boolean): ReturnType<typeof rosterSkills> {
    return this.skillsBySlot[slot].map((sk, i) => {
      const rng = mulberry32(deriveSeed(roundSeed, `form:${slot}:${i}`));
      // [humanity] "압박 속 실수": only on PRESSURE rounds, a low-composure player's effective clutch
      // is pulled down so the existing form nerve hits them harder. Normal rounds are untouched
      // (no broad variance change). No-op unless humanity is on.
      const h = this.humanityBySlot[slot][i];
      const baseClutch = this.traitsFor(slot)[i]?.clutch ?? 0.6; // [manager] round traits
      const clutch = h ? Math.max(0, baseClutch - pressureClutchPenalty(h)) : baseClutch;
      return applyRoundForm(
        sk,
        this.consistencyBySlot[slot][i] ?? 0.6,
        rng(),
        rng(),
        pressure ? { clutch } : undefined,
        this.formSigmaFor(slot), // [series] was this.formSigmaMax — identical when no teamInputs
      );
    });
  }

  /** Pressure round: overtime, or either team one round from winning the map. */
  private isPressureRound(roundNumber: number): boolean {
    return roundNumber > REGULATION_ROUNDS || this.score.A >= ROUNDS_TO_WIN - 1 || this.score.B >= ROUNDS_TO_WIN - 1;
  }

  private throwFloors(teamId: string, override?: readonly RosterPlayer[]): number[] {
    const m = this.config.minThrowRates;
    const team = m?.teams?.[teamId] ?? 0;
    return rosterPlayerIds(teamId, 5, override).map((pid) => Math.max(team, (pid && m?.players?.[pid]) || 0));
  }

  private floorMap(slot: TeamSlot, prefix: "atk" | "def"): ReadonlyMap<string, number> {
    return new Map(this.throwFloorsBySlot[slot].map((rate, i) => [`${prefix}${i + 1}`, rate]));
  }

  private profileMap(slot: TeamSlot, prefix: "atk" | "def"): ReadonlyMap<string, PlayerProfile> {
    const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
    return new Map(this.profilesBySlot[slot].map((pr, i) => {
      const id = `${prefix}${i + 1}`;
      // [humanity] Shot reliance is a personality shift (more aggression, less discipline) applied
      // to the profile the policy already reads, so dry peeks / broken setups emerge wherever the
      // engine weighs aggression (throws, peek-vs-hold, IGL order). ONLY with abilities on: "유틸 대신
      // 총" needs utility to exist, and measurement showed the always-on shift slightly degraded
      // big-map attack with no measurable dry-peek benefit on shrunk pro data (docs §5). No-op unless
      // humanity is on.
      const h = this.abilitiesOn ? this.humanityBySlot[slot][i] : undefined;
      const shifted = h ? (() => { const s = shotProfileShift(h); return { ...pr, aggression: clamp01(pr.aggression + s.aggression), discipline: clamp01(pr.discipline + s.discipline) }; })() : pr;
      return [id, { playerId: id as PlayerProfile["playerId"], ...shifted }];
    }));
  }

  /** Information attributes keyed by this round's sim ids; the ledger key is the real player (slot-qualified when unknown). */
  private infoMap(slot: TeamSlot, prefix: "atk" | "def"): ReadonlyMap<string, InfoProfile> {
    return new Map(this.infoBySlot[slot].map((pr, i) => [`${prefix}${i + 1}`, { ...pr, key: pr.key ?? `${slot}:${i + 1}` }]));
  }

  private teamRef(slot: TeamSlot): TeamRef { return slot === "A" ? this.config.teamA : this.config.teamB; }

  /** Round the engine will play next (1-based). */
  get currentRound(): number { return this.roundNumber; }
  /** The attacking team for the next round. */
  get nextAttacker(): TeamSlot { return attackerFor(this.roundNumber); }
  snapshotEconomy(): Record<TeamSlot, TeamEconomy> { return { A: this.economy.A, B: this.economy.B }; }
  snapshotScore(): Record<TeamSlot, number> { return { ...this.score }; }
  /** What `slot` currently believes about its opponent's tendencies. */
  opponentRead(slot: TeamSlot): OpponentRead { return this.opponentModels[slot].read(); }

  isFinished(): boolean {
    return matchWinner(this.score) !== null || this.roundNumber > this.maxRounds;
  }

  /** Play one round. `orders` (optional) are coach orders for THIS round, per team slot. */
  playRound(orders: Partial<Record<TeamSlot, TeamOrder>> = {}): RoundRecord {
    const roundNumber = this.roundNumber;
    const { config, economy, score, memory } = this;

    // --- Credits reset at the half boundary and each OT round ---
    if (roundNumber === ROUNDS_PER_HALF + 1) {
      economy.A = halfReset(economy.A);
      economy.B = halfReset(economy.B);
    }
    if (isOvertime(roundNumber)) {
      this.wentToOvertime = true;
      economy.A = overtimeReset(economy.A);
      economy.B = overtimeReset(economy.B);
    }

    const attacker = attackerFor(roundNumber);
    const defender = other(attacker);
    const pistol = isPistol(roundNumber);

    // --- Buy phase: per-player buys inside a team plan (an economy call order restricts the plan) ---
    const preBuy: Record<TeamSlot, TeamEconomy> = { A: economy.A, B: economy.B };
    const buyFor = (slot: TeamSlot): BuyDecision => {
      const opp = other(slot);
      const call = orders[slot]?.economy;
      return decideTeamBuy({
        roundNumber,
        score: [score[slot], score[opp]],
        own: economy[slot],
        opp: economy[opp],
        ownPlayers: this.econPlayersBySlot[slot],
        oppPlayers: this.econPlayersBySlot[opp],
        ownTraits: this.econTraitsBySlot[slot],
        oppTraits: this.econTraitsBySlot[opp],
        pistol,
        side: slot === attacker ? "attack" : "defense",
        wonLastRound: this.lastWinner === slot && !pistol && roundNumber !== ROUNDS_PER_HALF + 1,
        ...(call ? { call } : {}),
        abilities: this.abilitiesOn,
        ...(config.economy ? { options: config.economy } : {}),
      });
    };
    const buys: Record<TeamSlot, BuyDecision> = { A: buyFor("A"), B: buyFor("B") };
    economy.A = afterBuy(economy.A, buys.A);
    economy.B = afterBuy(economy.B, buys.B);

    // --- Coach orders → policy (attacker's order to the attack policy, defender's to defense) ---
    this.policies.attack.setOrder(toPolicyOrder(orders[attacker]));
    this.policies.defense.setOrder(toPolicyOrder(orders[defender]));

    // --- Run the round through PV-4's runMatchRound (the match-loop seam) ---
    const seed = deriveSeed(config.seed, `${this.matchId}:round:${roundNumber}`);
    const pressure = this.isPressureRound(roundNumber);
    // Real-roster decision profiles, re-keyed to this round's side-named sim ids (atk1.. / def1..).
    this.policies.attack.setProfiles(this.profileMap(attacker, "atk"));
    this.policies.defense.setProfiles(this.profileMap(defender, "def"));
    this.policies.attack.setInfoProfiles(this.infoMap(attacker, "atk"), this.commsLedger);
    this.policies.defense.setInfoProfiles(this.infoMap(defender, "def"), this.commsLedger);
    const readBefore: Record<TeamSlot, OpponentRead | null> = { A: null, B: null };
    const useMemory = config.opponentMemory ?? true;
    readBefore[attacker] = useMemory ? this.opponentModels[attacker].read() : null;
    readBefore[defender] = useMemory ? this.opponentModels[defender].read() : null;
    this.policies.attack.setOpponentRead(readBefore[attacker]);
    this.policies.defense.setOpponentRead(readBefore[defender]);
    if (config.iglUtility !== false) { // IGL utility: each side's team inputs (manager tactical, playbook, map mastery)
      this.policies.attack.setStrategyInputs(strategyInputsOf(config.teamInputs?.[attacker]));
      this.policies.defense.setStrategyInputs(strategyInputsOf(config.teamInputs?.[defender]));
    }
    // [series] The side policies are shared, so per-team tunables are re-bound to whoever plays the side.
    if (config.teamInputs || this.perTeamTuning) { // [manager] or round inputs were ever set
      this.policies.attack.setTuning(this.policyTuningFor(attacker));
      this.policies.defense.setTuning(this.policyTuningFor(defender));
    }
    // Per-player save worth from the match economy (a rich player plays a lost round out).
    const saveByCredits = config.economy?.saveByCredits ?? true;
    const worthMap = (slot: TeamSlot, prefix: string): ReadonlyMap<string, boolean> | null =>
      saveByCredits ? new Map(saveWorth(economy[slot], buys[slot]).map((w, i) => [`${prefix}${i + 1}`, w])) : null;
    this.policies.attack.setSaveWorth(worthMap(attacker, "atk"));
    this.policies.defense.setSaveWorth(worthMap(defender, "def"));
    this.policies.attack.setThrowFloors(this.floorMap(attacker, "atk"));
    this.policies.defense.setThrowFloors(this.floorMap(defender, "def"));
    // the manager's post-plant plan of the attacking team, retake plan of the defending one
    this.policies.attack.setSpotPlans({ postPlant: config.teamInputs?.[attacker]?.postPlantPlans ?? null });
    this.policies.defense.setSpotPlans({ retake: config.teamInputs?.[defender]?.retakePlans ?? null });
    const attackers: MatchRoundTeam = {
      teamId: this.teamRef(attacker).id,
      // Pre-buy bank (what the team could field this round), not the leftover after buying.
      economy: toEconomyState(preBuy[attacker], "attack", buys[attacker]),
      players: makeRoster("attack", buys[attacker], preBuy[attacker], this.formSkills(attacker, seed, pressure), this.abilitiesOn, undefined, this.traitsFor(attacker), this.compLoadoutsBySlot[attacker], this.humanityBySlot[attacker], this.mechanics?.utility[attacker], this.chargeTable, this.ecoUtility), // [manager] round traits
    };
    // Where the five defenders start: the map's derived starts (on Ascent: its two sites twice and
    // mid courtyard), with abilities on or off — abilities change what players can do, not where the
    // defense sets up (the scripted VCT setups of the old abilities mode measured the setups, not the
    // abilities: with no utility cast at all they moved the attack from 0.50 to 0.67).
    const midPlans = { attack: this.midPlanFor(attacker, "attack"), defense: this.midPlanFor(defender, "defense") };
    this.policies.attack.setMidPlan(midPlans.attack);
    this.policies.defense.setMidPlan(midPlans.defense);
    // compTactics: the attacking team's comp utility budget tilts its mid/split and fake weights.
    // Off → utilityWeightsBySlot is null and the attack policy is never given weights (no tilt).
    if (this.utilityWeightsBySlot) this.policies.attack.setUtilityWeights(this.utilityWeightsBySlot[attacker]);
    const defenseEco = !pistol && buys[defender].tier === "eco";
    let defSpawns = this.defenderStarts(defender, midPlans.defense, defenseEco);
    // Forward holds: swap a principled subset of the site-stacked starts for forward angles
    // (role / economy / count / opponent — team-engine forwardHoldStarts). Precomputed candidates
    // (this.tactics.forwardHolds); the per-round pick is O(defenders).
    if (config.forwardHolds) {
      defSpawns = forwardHoldStarts(this.tactics, defSpawns, {
        aggression: this.profilesBySlot[defender].map((p) => p.aggression),
        buy: buys[defender].tier,
        attackSite: readBefore[defender]?.attackSite.probability ?? null,
      });
    }
    const defenders: MatchRoundTeam = {
      teamId: this.teamRef(defender).id,
      economy: toEconomyState(preBuy[defender], "defense", buys[defender]),
      players: makeRoster("defense", buys[defender], preBuy[defender], this.formSkills(defender, seed, pressure), this.abilitiesOn, defSpawns, this.traitsFor(defender), this.compLoadoutsBySlot[defender], this.humanityBySlot[defender], this.mechanics?.utility[defender], this.chargeTable, this.ecoUtility), // [manager] round traits
    };
    const out = runMatchRound({
      spatial: this.spatial,
      weapons: this.weapons,
      abilities: this.abilities,
      roleOf: agentRoleOf,
      ...(this.mechanics ? { abilityMechanics: this.mechanics.data } : {}),
      policies: toSimPolicies(this.policies),
      attackers,
      defenders,
      seed,
      roundNumber,
      // With abilities on the spike goes to the seat the execute needs least (comp-select spikeCarrierSeat:
      // the sentinel — atk4 on the fixed comp, as before), so the utility players stay free to cast.
      ...(this.abilitiesOn ? { spikeCarrierId: `atk${spikeCarrierSeat(this.compLoadoutsBySlot[attacker].map((c) => c.agent)) + 1}` } : {}),
      mapId: config.map,
      matchId: this.matchId,
      roundId: `r${roundNumber}`,
      config: { recordPerception: config.recordPerception ?? false, recordTracks: config.recordTracks ?? false, ...(config.utilityIntel ? { utilityIntel: true } : {}), ...(config.collectStats ? { collectStats: true } : {}), ...(config.boxScore ? { collectBoxScore: true } : {}), ...(config.traceEngagements ? { traceCommands: true } : {}), ...(config.gaze ? { gaze: true } : {}), ...(config.wallSight ? { wallSight: true } : {}), ...(config.attackPreaim ? { attackPreaim: true } : {}), ...(config.entryTrade ? { entryTrade: true } : {}), ...(config.postKillReacquire ? { postKillReacquire: true } : {}), ...(config.soundDetail ? { soundDetail: true } : {}), ...(config.floorItems !== false ? { floorItems: config.ultOrbs ? { orbs: this.orbs } : {} } : {}), ...(config.plantTactics ? { plantTactics: true, ...(config.teamInputs?.[attacker]?.plantPreference ? { plantPreference: config.teamInputs[attacker]!.plantPreference! } : {}) } : {}), ...(config.mapAwareRetake ? { mapAwareRetake: true } : {}), ...(config.ecoCloseHold ? { ecoCloseHold: true } : {}), ...(config.flashCombat ? { flashCombat: true } : {}), ...(config.abilityLanding ? { abilityLanding: true } : {}), ...(config.drawnWeapon !== false ? { drawnWeapon: config.drawnWeapon ?? true } : {}), buyPhaseMs: config.buyPhase === false ? 0 : ROUND_RULES.buyPhaseMs.value, movementStyle: config.movementStyle ?? true, ...(config.playerHumanity !== false ? { playerHumanity: true } : {}), ...(this.mechanics ? { abilityMechanics: this.mechanics.tuning ?? true } : {}), ...this.simTuning },
    });
    // Clear orders so they do not leak into the next round (the session re-sets them each round).
    this.policies.attack.setOrder(null);
    this.policies.defense.setOrder(null);
    const result = out.round;

    const plans = { [attacker]: this.policies.attack.planSummary(), [defender]: this.policies.defense.planSummary() } as Record<TeamSlot, PlanSummary | null>;
    const midTruth = config.midControl === true ? this.midRecord(result.stats, out.events) : null;
    // --- Each team folds what it OBSERVED this round into its model of the other ---
    const seen = observedTendencies(out.events);
    // Where the attack first SHOWED is what the defense itself heard and saw (its plan keeps it);
    // against the plant site it tells a fake from a straight hit.
    const shown = plans[defender]?.shownSite;
    this.opponentModels[defender].observeRound({
      opponentSide: "attack", plantSite: seen.plantSite, firstContactSite: seen.firstContactSite,
      shownSite: shown === "A" || shown === "B" ? shown : null,
    });
    this.opponentModels[attacker].observeRound({ opponentSide: "defense", defendersMet: seen.defendersMet });

    // --- Resolve outcome onto teams ---
    const winner: TeamSlot = out.winner === "attack" ? attacker : defender;
    const planted = out.events.some((e) => e.kind === "planted");
    const killsOf = (side: Side) => out.players.filter((p) => p.side === side).reduce((s, p) => s + p.kills, 0);
    const kills: Record<TeamSlot, number> = {
      [attacker]: killsOf("attack"),
      [defender]: killsOf("defense"),
    } as Record<TeamSlot, number>;

    // --- Post-round: pickups, then per-player credits / kept equipment / ultimate points ---
    const outcomeById = new Map(out.players.map((p) => [p.id, p]));
    const simId = (slot: TeamSlot, i: number) => `${slot === attacker ? "atk" : "def"}${i + 1}`;
    const startWeapon = new Map<string, string>();
    for (const slot of [attacker, defender]) buys[slot].players.forEach((b, i) => startWeapon.set(simId(slot, i), b.weapon));
    const survivors = new Map(out.players.filter((p) => p.alive).map((p) => [p.id, p.weaponRetained ?? "Classic"]));
    const endZone = new Map(out.players.map((p) => [p.id, p.endZoneId]));
    const picked = postRoundPickups({
      kills: out.events.filter((e) => e.kind === "kill" && e.target).map((e) => ({ ...(e.actor ? { killer: String(e.actor) } : {}), victim: String(e.target), ...(e.zoneId ? { zoneId: e.zoneId } : {}) })),
      startWeapon: floorAfterRound(startWeapon, out.events), survivors, endZone,
    });
    const pickedBy = new Map(picked.map((p) => [p.playerId, p.weapon]));
    const orbs = (id: string) => out.events.filter((e) => (e.kind as string) === "orbPickup" && e.actor === id).length;
    for (const slot of [attacker, defender]) {
      economy[slot] = settleRound(economy[slot], {
        won: winner === slot,
        planted,
        attacking: slot === attacker,
        ultCosts: this.compLoadoutsBySlot[slot].map((c) => ultCost(c.agent)),
        players: buys[slot].players.map((_, i) => {
          const id = simId(slot, i);
          const o = outcomeById.get(id);
          return {
            alive: o?.alive ?? false,
            kills: o?.kills ?? 0,
            weaponAfter: pickedBy.get(id) ?? o?.weaponRetained ?? null,
            armorRetained: o?.armorRetained ?? 0,
            ultimatePointsEnd: o?.ultimatePointsEnd ?? 0,
            orbs: orbs(id),
            ultimatePointsEarned: o?.ultimatePointsEarned ?? 0,
          };
        }),
      });
    }
    const pickups = picked.map((p) => {
      const slot: TeamSlot = p.playerId.startsWith("atk") ? attacker : defender;
      return { ...p, team: slot, index: Number(p.playerId.slice(3)) - 1 };
    });
    this.lastWinner = winner;

    score[winner] += 1;

    for (const slot of ["A", "B"] as const) {
      const opp = other(slot);
      memory[slot].buyTiers.push(buys[opp].tier);
      if (pistol && memory[slot].pistolWon === null) memory[slot].pistolWon = winner === slot;
      if (winner === slot) memory[slot].roundsWon += 1;
      else memory[slot].roundsLost += 1;
    }

    const record: RoundRecord = {
      roundNumber,
      phase: pistol ? "pistol" : isOvertime(roundNumber) ? "overtime" : "regulation",
      attacker,
      buys,
      winner,
      winnerSide: result.winner,
      reason: result.reason,
      planted,
      kills,
      score: { ...score },
      economy: { A: economy.A, B: economy.B },
      pickups,
      events: result.events,
      decisions: { plans, opponentReadBefore: readBefore, observed: seen },
      replay: toPv6ReplayFormat(result, {
        mapId: config.map,
        mapDisplayName: config.map,
        seed,
        matchId: `${config.teamA.id}-vs-${config.teamB.id}`,
      }),
      ...(result.navTrace ? { navTrace: result.navTrace } : {}),
      ...(result.stats ? { stats: result.stats } : {}),
      ...(result.drawnWeapon ? { drawnWeapon: result.drawnWeapon } : {}),
      ...(result.abilityMechanics ? { abilityMechanics: result.abilityMechanics } : {}),
      ...(result.combat ? { combat: result.combat } : {}),
      ...(config.traceEngagements && result.engagementTrace ? { engagements: result.engagementTrace } : {}),
      ...(result.plant ? { plant: result.plant } : {}),
      ...(midTruth ? { mid: midTruth } : {}),
    };
    this.rounds.push(record);
    this.options.onRound?.(record, { ...score });
    this.roundNumber += 1;
    return record;
  }

  /** Each round as the box score reads it: the ten players with their real identity + this round's events/tally. */
  private boxScoreRoundInputs(): RoundInput[] {
    return this.rounds.map((r) => {
      const defender = other(r.attacker);
      const players: RoundPlayer[] = [];
      for (const slot of [r.attacker, defender] as const) {
        const side: Side = slot === r.attacker ? "attack" : "defense";
        const prefix = side === "attack" ? "atk" : "def";
        const ids = this.playerIdsBySlot[slot];
        const teamId = this.teamRef(slot).id;
        for (let i = 0; i < 5; i++) {
          players.push({
            simId: `${prefix}${i + 1}`,
            side,
            playerId: ids[i] ?? `${teamId}:${i + 1}`,
            teamId,
            teamSlot: slot,
            agentId: this.compLoadoutsBySlot[slot][i]!.agent,
            creditsSpent: r.buys[slot].players[i]?.spent ?? 0,
          });
        }
      }
      return { events: r.events, winnerSide: r.winnerSide, players, ...(r.combat ? { combat: r.combat } : {}) };
    });
  }

  result(): MatchResult {
    const won = matchWinner(this.score);
    const winner: TeamSlot = won ?? (this.score.A >= this.score.B ? "A" : "B");
    return {
      config: this.config,
      winner,
      score: { ...this.score },
      rounds: this.rounds,
      memory: this.memory,
      wentToOvertime: this.wentToOvertime,
      comps: this.compChoices,
      ...(this.config.boxScore ? { boxScore: computeBoxScore(this.boxScoreRoundInputs()) } : {}),
    };
  }
}
